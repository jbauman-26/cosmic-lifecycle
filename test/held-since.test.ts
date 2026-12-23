import { readFileSync } from 'node:fs'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { PGlite } from '@electric-sql/pglite'
import { migrate, wrapPglite, type Db } from '../src/db.js'
import { formatValue, runMetric } from '../src/metrics.js'
import { reconcile, TOLERANCE, type Tolerances } from '../src/reconcile.js'
import { syncShopify } from '../src/sync.js'

// Northwind / test_brand only. Counts are fixture figures, not a live store.
const fx = JSON.parse(readFileSync(new URL('./fixtures/northwind/store-orders.json', import.meta.url), 'utf8')) as {
  brand: string
  store: string
  source: string
  orderDay: string
  matchedOn: string
  stoppedOn: string
  stillHeldOn: string
  matchedAgainOn: string
  shopifyOrders: number
  sourceOrdersWhenMatched: number
  sourceOrdersWhenStopped: number
}

const T = (today: string): Tolerances => ({ ...TOLERANCE, days: 90, today, connected: ['shopify', 'klaviyo'] })
const ws = { type: 'shopify', reference: 'shopify' } as never
const order = (i: number) => ({
  processedAt: `${fx.orderDay}T12:00:00Z`,
  cancelledAt: null,
  customer: { id: `${fx.store}-${i}` },
  currentTotalPriceSet: { shopMoney: { amount: '40.00' } },
  totalDiscountsSet: { shopMoney: { amount: '0.00' } },
})

let db: Db
beforeEach(async () => {
  db = wrapPglite(await PGlite.create())
  await migrate(db)
})
afterEach(() => db.close())

async function seed(sourceOrders: number) {
  await syncShopify(db, async () => Array.from({ length: fx.shopifyOrders }, (_, i) => order(i)), async () => fx.shopifyOrders)
  await db.query(`INSERT INTO meta_sync_run (run_id, source, started_at, finished_at, status) VALUES ('k', 'klaviyo', now(), now(), 'ok')`)
  await db.query(`INSERT INTO meta_source_window VALUES ('klaviyo', 'placed_orders', '2026-01-01', '2026-12-31', now())`)
  await db.query(`INSERT INTO fact_klaviyo_orders_daily VALUES ($1, $2, 0, now())`, [fx.orderDay, sourceOrders])
  await db.query(`INSERT INTO fact_flow_daily (flow_id, flow_message_id, channel, date, source_synced_at) VALUES ('F', 'M', 'email', $1, now())`, [fx.orderDay])
}

const klaviyo = (r: Awaited<ReturnType<typeof reconcile>>) => r.checks.find((c) => c.name === 'klaviyo_orders')
const line = (m: Awaited<ReturnType<typeof runMetric>>) => `${m.title}, last ${m.days} days: ${formatValue(m.unit, m.value)}. ${m.detail}`

describe('held since the daily check stopped matching store orders', () => {
  it('records the day a Northwind source stops matching, keeps that day, and clears it when the source matches again', async () => {
    expect(fx.brand).toBe('test_brand')
    expect(fx.store).toBe('Northwind')
    await seed(fx.sourceOrdersWhenMatched)

    const matched = klaviyo(await reconcile(db, T(fx.matchedOn), ws))
    expect(matched?.status).toBe('pass')
    expect(matched?.heldSince ?? null).toBeNull()

    await db.query(`UPDATE fact_klaviyo_orders_daily SET placed_orders = $1 WHERE date = $2`, [fx.sourceOrdersWhenStopped, fx.orderDay])
    const stopped = klaviyo(await reconcile(db, T(fx.stoppedOn), ws))
    expect(stopped?.status).toBe('fail')
    expect(stopped?.heldSince).toBe(fx.stoppedOn)

    const metric = await runMetric(db, 'klaviyo_placed_orders', 90, Date.parse(`${fx.stoppedOn}T12:00:00Z`))
    const text = line(metric)
    expect(text).toContain(String(fx.sourceOrdersWhenStopped))
    expect(text).toContain('held')
    expect(text).toContain(`since ${fx.stoppedOn}`)
    expect(text).toContain(stopped?.detail ?? '')

    const later = klaviyo(await reconcile(db, T(fx.stillHeldOn), ws))
    expect(later?.status).toBe('fail')
    expect(later?.heldSince).toBe(fx.stoppedOn)
    expect(line(await runMetric(db, 'klaviyo_placed_orders', 90, Date.parse(`${fx.stillHeldOn}T12:00:00Z`)))).toContain(`since ${fx.stoppedOn}`)

    await db.query(`UPDATE fact_klaviyo_orders_daily SET placed_orders = $1 WHERE date = $2`, [fx.sourceOrdersWhenMatched, fx.orderDay])
    const again = klaviyo(await reconcile(db, T(fx.matchedAgainOn), ws))
    expect(again?.status).toBe('pass')
    expect(again?.heldSince ?? null).toBeNull()
    expect(line(await runMetric(db, 'klaviyo_placed_orders', 90, Date.parse(`${fx.matchedAgainOn}T12:00:00Z`)))).not.toContain('held')
  })
})
