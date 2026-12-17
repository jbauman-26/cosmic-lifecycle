import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { spawnSync } from 'node:child_process'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { PGlite } from '@electric-sql/pglite'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js'
import { migrate, openDb, wrapPglite, type Db } from '../src/db.js'
import { buildMcpServer } from '../src/mcp.js'
import { reconcile, storeOrderHeld, TOLERANCE, type Tolerances } from '../src/reconcile.js'
import { syncShopify } from '../src/sync.js'
import { winsPath } from '../src/wins.js'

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

const REASON = 'Klaviyo orders stopped matching Northwind store orders'
const T = (today: string): Tolerances => ({ ...TOLERANCE, days: 90, today, connected: ['shopify', 'klaviyo'] })
const ws = { type: 'shopify', reference: 'shopify' } as never
const TSX = join('node_modules', 'tsx', 'dist', 'cli.mjs')
const order = (i: number) => ({
  processedAt: `${fx.orderDay}T12:00:00Z`,
  cancelledAt: null,
  customer: { id: `${fx.store}-${i}` },
  currentTotalPriceSet: { shopMoney: { amount: '40.00' } },
  totalDiscountsSet: { shopMoney: { amount: '0.00' } },
})

let home: string

beforeEach(() => {
  home = mkdtempSync(join(tmpdir(), 'lc-wins-held-'))
  process.env.LIFECYCLE_HOME = home
  process.env.LIFECYCLE_NO_KEYCHAIN = '1'
  process.env.LIFECYCLE_NO_UPDATE_CHECK = '1'
  delete process.env.LIFECYCLE_WORKSPACE
  writeFileSync(join(home, 'config.json'), JSON.stringify({ database: { kind: 'local' } }) + '\n')
})

afterEach(() => {
  rmSync(home, { recursive: true, force: true })
  for (const k of ['LIFECYCLE_HOME', 'LIFECYCLE_NO_KEYCHAIN', 'LIFECYCLE_NO_UPDATE_CHECK', 'LIFECYCLE_WORKSPACE']) delete process.env[k]
})

async function withStore<T>(fn: (db: Db) => Promise<T>): Promise<T> {
  const db = await openDb()
  try {
    await migrate(db)
    return await fn(db)
  } finally {
    await db.close()
  }
}

async function seed(db: Db, sourceOrders: number) {
  await syncShopify(db, async () => Array.from({ length: fx.shopifyOrders }, (_, i) => order(i)), async () => fx.shopifyOrders)
  await db.query(`INSERT INTO meta_sync_run (run_id, source, started_at, finished_at, status) VALUES ('k', 'klaviyo', now(), now(), 'ok')`)
  await db.query(`INSERT INTO meta_source_window VALUES ('klaviyo', 'placed_orders', '2026-01-01', '2026-12-31', now())`)
  await db.query(`INSERT INTO fact_klaviyo_orders_daily VALUES ($1, $2, 0, now())`, [fx.orderDay, sourceOrders])
  await db.query(`INSERT INTO fact_flow_daily (flow_id, flow_message_id, channel, date, source_synced_at) VALUES ('F', 'M', 'email', $1, now())`, [fx.orderDay])
}

const cosmic = (args: string[]) => spawnSync(process.execPath, [TSX, join('src', 'cli.ts'), ...args], {
  encoding: 'utf8',
  env: {
    ...process.env,
    LIFECYCLE_HOME: home,
    LIFECYCLE_NO_KEYCHAIN: '1',
    LIFECYCLE_NO_UPDATE_CHECK: '1',
    LIFECYCLE_WORKSPACE: '',
  },
})

function addWin(change: string, held: { reason: string } | null) {
  const args = [
    'wins', 'add', change,
    '--kind', 'fix',
    '--method', 'before_after',
    '--metric', 'klaviyo_placed_orders',
    '--value', String(fx.sourceOrdersWhenStopped),
    '--unit', 'count',
    '--source', 'Northwind fixture, Klaviyo placed orders',
    '--compare-label', 'before',
    '--compare-value', String(fx.sourceOrdersWhenMatched),
    '--compare-unit', 'count',
    '--compare-source', 'Northwind fixture, Klaviyo placed orders when they matched store orders',
    '--window-start', '2026-11-01',
    '--window-end', '2026-11-20',
    '--example',
  ]
  if (held) args.push('--held', '--held-reason', held.reason)
  return cosmic(args)
}

type ListedWin = { change: string; status: string; held_reason: string | null; held_since?: string | null }

function listed(): { text: string; wins: ListedWin[] } {
  const text = cosmic(['wins', 'list'])
  expect(text.status).toBe(0)
  const json = cosmic(['--format', 'json', 'wins', 'list'])
  expect(json.status).toBe(0)
  return { text: text.stdout, wins: (JSON.parse(json.stdout) as { wins: ListedWin[] }).wins }
}

async function mcpText(): Promise<string> {
  const db = wrapPglite(await PGlite.create())
  await migrate(db)
  const [c, s] = InMemoryTransport.createLinkedPair()
  await buildMcpServer(db).connect(s)
  const client = new Client({ name: 'test', version: '0' })
  await client.connect(c)
  try {
    return ((await client.callTool({ name: 'list_wins', arguments: {} })) as { content: { text: string }[] }).content[0]!.text
  } finally {
    await db.close()
  }
}

describe('win ledger held rows show the stopped-matching date', { timeout: 120_000 }, () => {
  it('stores and shows the date a Northwind source stopped matching store orders', async () => {
    expect(fx.brand).toBe('test_brand')
    expect(fx.store).toBe('Northwind')
    await withStore(async (db) => {
      await seed(db, fx.sourceOrdersWhenMatched)
      await reconcile(db, T(fx.matchedOn), ws)
      await db.query(`UPDATE fact_klaviyo_orders_daily SET placed_orders = $1 WHERE date = $2`, [fx.sourceOrdersWhenStopped, fx.orderDay])
      await reconcile(db, T(fx.stoppedOn), ws)
      const recorded = await storeOrderHeld(db, ['klaviyo'])
      expect(recorded?.since).toBe(fx.stoppedOn)
    })

    const added = addWin('Northwind Klaviyo orders held', { reason: REASON })
    expect(added.status, added.stderr).toBe(0)
    const row = listed()
    const held = row.wins.find((w) => w.change === 'Northwind Klaviyo orders held')
    expect(held?.status).toBe('held')
    expect(held?.held_since).toBe(fx.stoppedOn)
    expect(held?.held_reason).toBe(REASON)
    expect(row.text).toContain(`Held since ${fx.stoppedOn}: ${REASON}`)
    const stored = JSON.parse(readFileSync(winsPath(), 'utf8')) as { wins: ListedWin[] }
    expect(stored.wins.find((w) => w.change === 'Northwind Klaviyo orders held')?.held_since).toBe(fx.stoppedOn)

    const mcp = await mcpText()
    expect(mcp).toContain(`Held since ${fx.stoppedOn}: ${REASON}`)
    const parsed = JSON.parse(mcp) as { wins: ListedWin[] }
    expect(parsed.wins.find((w) => w.change === 'Northwind Klaviyo orders held')?.held_since).toBe(fx.stoppedOn)
  })

  it('does not invent a date when the store-order record has none, and does not treat that as a pass', async () => {
    await withStore(async (db) => {
      await seed(db, fx.sourceOrdersWhenStopped)
      await reconcile(db, T(fx.stoppedOn), ws)
      const recorded = await storeOrderHeld(db, ['klaviyo'])
      expect(recorded).not.toBeNull()
      expect(recorded?.since ?? null).toBeNull()
    })

    const added = addWin('Northwind Klaviyo orders held with no date', { reason: REASON })
    expect(added.status, added.stderr).toBe(0)
    const row = listed()
    const held = row.wins.find((w) => w.change === 'Northwind Klaviyo orders held with no date')
    expect(held?.status).toBe('held')
    expect(held?.status).not.toBe('recorded')
    expect(held?.held_since ?? null).toBeNull()
    expect(row.text).toContain(`Held since date unknown: ${REASON}`)
    expect(row.text).not.toMatch(/Held since \d{4}-\d{2}-\d{2}/)
    expect(row.text).not.toContain(fx.stoppedOn)
    expect(row.text).not.toContain(fx.matchedOn)
    const mcp = await mcpText()
    expect(mcp).toContain('Held since date unknown:')
    expect(mcp).not.toMatch(/Held since \d{4}-\d{2}-\d{2}/)
    const parsed = JSON.parse(mcp) as { wins: ListedWin[] }
    expect(parsed.wins[0]?.status).toBe('held')
    expect(parsed.wins[0]?.held_since ?? null).toBeNull()
  })

  it('leaves a recorded row unchanged while its source is held', async () => {
    await withStore(async (db) => {
      await seed(db, fx.sourceOrdersWhenMatched)
      await reconcile(db, T(fx.matchedOn), ws)
      await db.query(`UPDATE fact_klaviyo_orders_daily SET placed_orders = $1 WHERE date = $2`, [fx.sourceOrdersWhenStopped, fx.orderDay])
      await reconcile(db, T(fx.stoppedOn), ws)
      expect((await storeOrderHeld(db, ['klaviyo']))?.since).toBe(fx.stoppedOn)
    })

    const added = addWin('Northwind Klaviyo orders recorded', null)
    expect(added.status, added.stderr).toBe(0)
    const row = listed()
    const recorded = row.wins.find((w) => w.change === 'Northwind Klaviyo orders recorded')
    expect(recorded?.status).toBe('recorded')
    expect(recorded?.held_reason ?? null).toBeNull()
    expect(recorded?.held_since ?? null).toBeNull()
    expect(row.text).not.toContain('Held since')
    expect(row.text).not.toContain('date unknown')
    expect(row.text).not.toContain(fx.stoppedOn)
    const mcp = JSON.parse(await mcpText()) as { wins: ListedWin[] }
    expect(mcp.wins[0]?.status).toBe('recorded')
    expect(mcp.wins[0]?.held_since ?? null).toBeNull()
    expect(mcp.wins[0]?.held_reason ?? null).toBeNull()
  })

  it('does not keep a stale stopped-matching date on a new row after the source matches again', async () => {
    await withStore(async (db) => {
      await seed(db, fx.sourceOrdersWhenMatched)
      await reconcile(db, T(fx.matchedOn), ws)
      await db.query(`UPDATE fact_klaviyo_orders_daily SET placed_orders = $1 WHERE date = $2`, [fx.sourceOrdersWhenStopped, fx.orderDay])
      await reconcile(db, T(fx.stoppedOn), ws)
    })
    expect(addWin('Northwind Klaviyo orders held', { reason: REASON }).status).toBe(0)

    await withStore(async (db) => {
      await db.query(`UPDATE fact_klaviyo_orders_daily SET placed_orders = $1 WHERE date = $2`, [fx.sourceOrdersWhenMatched, fx.orderDay])
      await reconcile(db, T(fx.matchedAgainOn), ws)
      expect(await storeOrderHeld(db, ['klaviyo'])).toBeNull()
    })
    const added = addWin('Northwind Klaviyo orders held after the source matched again', { reason: 'VAT input missing' })
    expect(added.status, added.stderr).toBe(0)

    const row = listed()
    const earlier = row.wins.find((w) => w.change === 'Northwind Klaviyo orders held')
    const later = row.wins.find((w) => w.change === 'Northwind Klaviyo orders held after the source matched again')
    expect(earlier?.held_since).toBe(fx.stoppedOn)
    expect(later?.status).toBe('held')
    expect(later?.held_since ?? null).toBeNull()
    expect(JSON.stringify(later)).not.toContain(fx.stoppedOn)
    const start = row.text.indexOf('matched again')
    const next = row.text.indexOf('\n\n[', start)
    const after = row.text.slice(start, next === -1 ? undefined : next)
    expect(after).not.toContain(fx.stoppedOn)
    expect(after).not.toMatch(/Held since \d{4}-\d{2}-\d{2}/)
    const mcp = JSON.parse(await mcpText()) as { wins: ListedWin[] }
    const mcpLater = mcp.wins.find((w) => w.change === 'Northwind Klaviyo orders held after the source matched again')
    expect(mcpLater?.status).toBe('held')
    expect(mcpLater?.held_since ?? null).toBeNull()
    expect(JSON.stringify(mcpLater)).not.toContain(fx.stoppedOn)
  })
})
