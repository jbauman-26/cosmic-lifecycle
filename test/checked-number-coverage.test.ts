import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { spawnSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { PGlite } from '@electric-sql/pglite'
import { migrate, wrapPglite, openDb, type Db } from '../src/db.js'
import { writeShopify } from '../src/sync.js'
import { setCost, writeCosts } from '../src/costs.js'
import { runMetric } from '../src/metrics.js'
import { computeMargin } from '../src/margin.js'
import type { CostOrder } from '../src/sources/shopify-costs.js'

// Northwind / QA fake / test_brand only. Figures come from the fixture file, not from a business.
const fx = JSON.parse(readFileSync(new URL('./fixtures/northwind/margin.json', import.meta.url), 'utf8')) as {
  note: string
  brand: string
  store: string
  qa: string
  currency: string
  orders: { total: string; tax: string; sku: string; qty: number; price: string; unitCost: string }[]
  revenue: number
  cogs: number
  shippingPerOrder: number
  shipping: number
  handlingPerOrder: number
  handling: number
  paymentFeePercent: number
  paymentFeePerOrder: number
  paymentFees: number
  adSpend: number
  cm3: number
  shopifyOrders: number
}

const DAY = new Date(Date.now() - 3 * 86400000).toISOString().slice(0, 10)
const PRIOR = new Date(Date.now() - 10 * 86400000).toISOString().slice(0, 10)

let home: string
beforeEach(() => {
  home = mkdtempSync(join(tmpdir(), 'lc-checked-'))
  process.env.LIFECYCLE_HOME = home
  process.env.LIFECYCLE_NO_KEYCHAIN = '1'
})
afterEach(() => {
  rmSync(home, { recursive: true, force: true })
  for (const k of ['LIFECYCLE_HOME', 'LIFECYCLE_NO_KEYCHAIN', 'LIFECYCLE_WORKSPACE']) delete process.env[k]
})

const cosmic = (args: string[]) => {
  const r = spawnSync(process.execPath, [resolve('node_modules', 'tsx', 'dist', 'cli.mjs'), resolve('src', 'cli.ts'), ...args], {
    env: { ...process.env, LIFECYCLE_HOME: home, HOME: home, LIFECYCLE_NO_KEYCHAIN: '1', LIFECYCLE_NO_UPDATE_CHECK: '1', LIFECYCLE_WORKSPACE: '' },
    encoding: 'utf8',
    input: '',
  })
  return { out: r.stdout, err: r.stderr, code: r.status }
}

const order = (total: string, day = DAY) => ({
  processedAt: `${day}T12:00:00Z`,
  cancelledAt: null,
  customer: { id: `${fx.store}-c` },
  currentTotalPriceSet: { shopMoney: { amount: total } },
  totalDiscountsSet: { shopMoney: { amount: '0.00' } },
})
const line = (sku: string, qty: number, price: string, cost: string | null) => ({
  sku,
  currentQuantity: qty,
  discountedUnitPriceAfterAllDiscountsSet: { shopMoney: { amount: price } },
  variant: cost === null || cost === '' ? null : { inventoryItem: { unitCost: { amount: cost } } },
})
const costOrder = (tax: string, lines: ReturnType<typeof line>[], day = DAY): CostOrder => ({
  processedAt: `${day}T12:00:00Z`,
  cancelledAt: null,
  currentTotalTaxSet: { shopMoney: { amount: tax } },
  lineItems: { nodes: lines },
})

async function seedStore(db: Db, opts: { handling?: boolean; priorSpend?: boolean } = {}) {
  await writeShopify(db, fx.orders.map((o) => order(o.total)))
  await writeCosts(
    db,
    fx.orders.map((o) => costOrder(o.tax, [line(o.sku, o.qty, o.price, o.unitCost)])),
    fx.currency,
  )
  for (const [k, v] of [
    ['currency', fx.currency],
    ['cogs', 'shopify'],
    ['shipping', `per_order:${fx.shippingPerOrder.toFixed(2)}`],
    ['payment_fee_percent', String(fx.paymentFeePercent)],
    ['payment_fee_per_order', fx.paymentFeePerOrder.toFixed(2)],
    ['ad_spend', 'meta'],
  ] as const) setCost(k, v)
  if (opts.handling) setCost('handling', `per_order:${fx.handlingPerOrder.toFixed(2)}`)
  await db.query(`INSERT INTO fact_meta_ads_daily VALUES ($1, 'C1', 'c', $2, 1000, 10, 1, 50, 'USD', 'a', now())`, [DAY, fx.adSpend])
  if (opts.priorSpend) await db.query(`INSERT INTO fact_meta_ads_daily VALUES ($1, 'C1', 'c', $2, 1000, 10, 1, 50, 'USD', 'a', now())`, [PRIOR, fx.adSpend])
}

async function openHomeDb() {
  writeFileSync(join(home, 'config.json'), JSON.stringify({ database: { kind: 'local' } }))
  const db = await openDb()
  await migrate(db)
  return db
}

describe('checked-number coverage', { timeout: 60_000 }, () => {
  it('prints source and check status on every metrics run number', async () => {
    expect(fx.brand).toBe('test_brand')
    expect(fx.store).toBe('Northwind')
    expect(fx.qa).toBe('QA fake')
    const db = await openHomeDb()
    try {
      await seedStore(db)
    } finally {
      await db.close()
    }
    const text = cosmic(['metrics', 'run', 'shopify_orders', '--days', '30'])
    expect(text.code, text.err).toBe(0)
    expect(text.out).toMatch(/Shopify orders, last 30 days: 2/)
    expect(text.out).toMatch(/Source: Shopify/)
    expect(text.out).toMatch(/Check: (checked|held)/)
    const json = JSON.parse(cosmic(['--format', 'json', 'metrics', 'run', 'shopify_orders', '--days', '30']).out)
    expect(json).toMatchObject({ metric: 'shopify_orders', value: fx.shopifyOrders, source: expect.stringMatching(/Shopify/), check: expect.stringMatching(/^(checked|held)$/) })
    expect(json.source.length).toBeGreaterThan(0)
    if (json.check === 'held') expect(String(json.held_reason ?? json.reason ?? '')).toMatch(/\S/)
  })

  it('prints source and check status on report, demo, query, verdict and dashboard numbers', async () => {
    const db = await openHomeDb()
    try {
      await seedStore(db)
      await db.query(`INSERT INTO dim_flow (flow_id, name, status, archived, source_synced_at) VALUES ('F1', 'Welcome Series', 'live', false, now())`)
      await db.query(`INSERT INTO fact_flow_daily (flow_id, flow_message_id, channel, date, recipients, revenue, source_synced_at) VALUES ('F1', 'M1', 'email', $1, 10, 50, now())`, [DAY])
    } finally {
      await db.close()
    }

    const report = cosmic(['report', 'revenue-per-flow', '--days', '30'])
    expect(report.code, report.err).toBe(0)
    expect(report.out).toMatch(/Source: Klaviyo/)
    expect(report.out).toMatch(/Check: (checked|held)/)

    const query = cosmic(['query', 'SELECT orders FROM fact_orders_daily'])
    expect(query.code, query.err).toBe(0)
    expect(query.out).toMatch(/Source: /)
    expect(query.out).toMatch(/Check: (checked|held)/)

    const dashFile = join(home, 'lifecycle-dashboard.html')
    const dash = cosmic(['dashboard', '--days', '30', '--html', dashFile])
    expect(dash.code, dash.err).toBe(0)
    const written = readFileSync(dashFile, 'utf8')
    expect(written).toMatch(/Source:/)
    expect(written).toMatch(/Check:/)

    const demo = cosmic(['demo'])
    expect(demo.code, demo.err).toBe(0)
    expect(demo.out).toMatch(/Source: /)
    expect(demo.out).toMatch(/Check: (checked|held)/)
  })

  it('marks a failed reconcile as held with the reason on the printed number', async () => {
    const db = await openHomeDb()
    try {
      await seedStore(db)
      await db.query(`INSERT INTO meta_reconcile_result (check_name, status, detail, checked_at) VALUES ('orders_complete', 'fail', 'Shopify reports more orders than the sync received.', now())`)
    } finally {
      await db.close()
    }
    const text = cosmic(['metrics', 'run', 'shopify_orders', '--days', '30'])
    expect(text.code, text.err).toBe(0)
    expect(text.out).toMatch(/Check: held/)
    expect(text.out).toMatch(/orders_complete|DO NOT TRUST|Failed checks/)
    const json = JSON.parse(cosmic(['--format', 'json', 'metrics', 'run', 'shopify_orders', '--days', '30']).out)
    expect(json.check).toBe('held')
    expect(String(json.held_reason)).toMatch(/orders_complete|Failed checks|DO NOT TRUST/)
  })
})

describe('zero cost input holds contribution margin', { timeout: 60_000 }, () => {
  it('reproduces an inflated margin when shipping, handling or ad spend drops to 0.00, then holds the row', async () => {
    const db = wrapPglite(await PGlite.create())
    await migrate(db)
    try {
      await seedStore(db, { handling: true })
      const before: any = await runMetric(db, 'contribution_margin', 30)
      expect(before.status).toBe('ok')
      expect(before.total.shipping).toBe(fx.shipping)
      expect(before.total.ad_spend).toBe(fx.adSpend)

      // Drop normally non-zero cost inputs to 0.00, the P&L failure mode.
      setCost('shipping', 'per_order:0.00')
      setCost('handling', 'per_order:0.00')
      await db.query(`UPDATE fact_meta_ads_daily SET spend = 0 WHERE date = $1`, [DAY])

      const held: any = await computeMargin(db, new Date(Date.now() - 30 * 86400000).toISOString().slice(0, 10), 30)
      expect(held.status).toBe('held')
      expect(String(held.detail || held.held_reason)).toMatch(/0\.00|shipping|handling|ad spend/i)
      const row = (held.rows as { day: string; status?: string; held_reason?: string; cm3: number | null }[]).find((r) => r.day === DAY)
      expect(row?.status).toBe('held')
      expect(String(row?.held_reason)).toMatch(/0\.00|shipping|handling|ad spend/i)
      expect(row?.cm3).toBeNull()

      const metric: any = await runMetric(db, 'contribution_margin', 30)
      expect(metric.status).toBe('held')
      expect(metric.value).toBeNull()
      expect(metric.check).toBe('held')
      expect(String(metric.held_reason)).toMatch(/0\.00|shipping|handling|ad spend/i)
    } finally {
      await db.close()
    }
  })

  it('holds the printed contribution margin instead of showing the inflated profit', async () => {
    const db = await openHomeDb()
    try {
      await seedStore(db, { handling: true })
      setCost('shipping', 'none')
      setCost('handling', 'none')
      await db.query(`UPDATE fact_meta_ads_daily SET spend = 0`)
    } finally {
      await db.close()
    }
    const text = cosmic(['metrics', 'run', 'contribution_margin', '--days', '30'])
    expect(text.code, text.err).toBe(0)
    expect(text.out).toMatch(/Check: held/)
    expect(text.out).toMatch(/0\.00|shipping|handling|ad spend/i)
    expect(text.out).not.toMatch(/\$1[0-9]{2}\./)
    const json = JSON.parse(cosmic(['--format', 'json', 'metrics', 'run', 'contribution_margin', '--days', '30']).out)
    expect(json.status).toBe('held')
    expect(json.value).toBeNull()
    expect(json.check).toBe('held')
    expect(String(json.held_reason)).toMatch(/\S/)
  })
})
