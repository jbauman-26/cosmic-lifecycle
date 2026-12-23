import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { spawnSync } from 'node:child_process'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { migrate, openDb, type Db } from '../src/db.js'
import { reconcile, storeOrderHeld, TOLERANCE, type Tolerances } from '../src/reconcile.js'
import { syncShopify } from '../src/sync.js'

// Northwind / test_brand only. Figures are fixture numbers, not a live store.
const fx = JSON.parse(readFileSync(new URL('./fixtures/northwind/store-orders.json', import.meta.url), 'utf8')) as {
  brand: string
  store: string
  orderDay: string
  matchedOn: string
  stoppedOn: string
  shopifyOrders: number
}

const BEFORE = 14
const AFTER = 11
const WINDOW_START = '2026-11-01'
const WINDOW_END = '2026-11-20'
const CLI = join(process.cwd(), 'dist', 'cli.js')
const T = (today: string): Tolerances => ({ ...TOLERANCE, days: 90, today, connected: ['shopify'] })
const ws = { type: 'shopify', reference: 'shopify' } as never
const order = (i: number) => ({
  processedAt: `${fx.orderDay}T12:00:00Z`,
  cancelledAt: null,
  customer: { id: `${fx.store}-${i}` },
  currentTotalPriceSet: { shopMoney: { amount: '40.00' } },
  totalDiscountsSet: { shopMoney: { amount: '0.00' } },
})

let home: string

beforeEach(() => {
  home = mkdtempSync(join(tmpdir(), 'lc-wins-e2e-'))
  process.env.LIFECYCLE_HOME = home
  process.env.LIFECYCLE_NO_KEYCHAIN = '1'
  process.env.LIFECYCLE_NO_UPDATE_CHECK = '1'
  delete process.env.LIFECYCLE_WORKSPACE
})

afterEach(() => {
  rmSync(home, { recursive: true, force: true })
  for (const k of ['LIFECYCLE_HOME', 'LIFECYCLE_NO_KEYCHAIN', 'LIFECYCLE_NO_UPDATE_CHECK', 'LIFECYCLE_WORKSPACE']) delete process.env[k]
})

const cosmic = (args: string[]) => spawnSync(process.execPath, [CLI, ...args], {
  encoding: 'utf8',
  env: {
    ...process.env,
    LIFECYCLE_HOME: home,
    LIFECYCLE_NO_KEYCHAIN: '1',
    LIFECYCLE_NO_UPDATE_CHECK: '1',
    LIFECYCLE_WORKSPACE: '',
  },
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

function writeCosts() {
  writeFileSync(join(home, 'costs.json'), JSON.stringify({
    version: 1,
    currency: 'USD',
    cogs: { mode: 'percent', percent: 30 },
    shipping: { mode: 'per_order', amount: 6.5 },
    payment_fees: { percent: 2.9, per_order: 0.3 },
    ad_spend: { sources: [] },
    updated_at: '2026-12-01T00:00:00.000Z',
  }) + '\n')
}

async function seedMatchedStore() {
  expect(cosmic(['init', '--type', 'shopify']).status).toBe(0)
  writeCosts()
  await withStore(async (db) => {
    await syncShopify(db, async () => Array.from({ length: fx.shopifyOrders }, (_, i) => order(i)), async () => fx.shopifyOrders)
    await reconcile(db, T(fx.matchedOn), ws)
    expect(await storeOrderHeld(db, ['shopify'])).toBeNull()
  })
}

async function failStoreOrders() {
  await withStore(async (db) => {
    await db.query(`UPDATE meta_source_total SET value = $1 WHERE source = 'shopify' AND metric = 'orders_reported'`, [fx.shopifyOrders + 30])
    await reconcile(db, T(fx.stoppedOn), ws)
    expect((await storeOrderHeld(db, ['shopify']))?.since).toBe(fx.stoppedOn)
  })
}

function addMargin(change: string) {
  return cosmic([
    'wins', 'add', change,
    '--kind', 'fix',
    '--method', 'before_after',
    '--metric', 'margin',
    '--value', String(AFTER),
    '--unit', 'percent',
    '--source', 'Northwind fixture, period after the change, margin percent',
    '--compare-label', 'before',
    '--compare-value', String(BEFORE),
    '--compare-unit', 'percent',
    '--compare-source', 'Northwind fixture, period before the change, margin percent',
    '--window-start', WINDOW_START,
    '--window-end', WINDOW_END,
    '--example',
  ])
}

describe('win ledger test_brand end to end', { timeout: 120_000 }, () => {
  it('records a clean Northwind margin change and lists source, method, window, before, after, and status', async () => {
    expect(fx.brand).toBe('test_brand')
    expect(fx.store).toBe('Northwind')
    await seedMatchedStore()

    const added = addMargin('Northwind handling fee on the welcome flow')
    expect(added.status, added.stderr).toBe(0)
    expect(added.stdout).toContain('Added win')
    expect(added.stdout).toContain('Before and after, weaker evidence than a holdout')
    expect(added.stdout).toContain(`after, margin: ${AFTER} percent. Source: Northwind fixture, period after the change, margin percent. Status: recorded.`)
    expect(added.stdout).toContain(`before: ${BEFORE} percent. Source: Northwind fixture, period before the change, margin percent. Status: recorded.`)
    expect(added.stdout).toContain(`Window: ${WINDOW_START} to ${WINDOW_END}.`)

    const text = cosmic(['wins', 'list'])
    expect(text.status).toBe(0)
    expect(text.stdout).toContain('Northwind handling fee on the welcome flow')
    expect(text.stdout).toContain('Before and after, weaker evidence than a holdout')
    expect(text.stdout).toContain('Source: Northwind fixture, period after the change, margin percent. Status: recorded.')
    expect(text.stdout).toContain('Source: Northwind fixture, period before the change, margin percent. Status: recorded.')
    expect(text.stdout).toContain(`Window: ${WINDOW_START} to ${WINDOW_END}.`)
    expect(text.stdout).toContain(`after, margin: ${AFTER} percent`)
    expect(text.stdout).toContain(`before: ${BEFORE} percent`)
    expect(text.stdout).not.toContain('] Held.')
    expect(text.stdout).not.toMatch(/\nHeld\n/)

    const json = JSON.parse(cosmic(['--format', 'json', 'wins', 'list']).stdout) as {
      wins: { status: string; method: string; metric: string; window: { start: string; end: string }; result: { value: number; source: string }; comparison: { value: number; source: string } }[]
    }
    expect(json.wins).toHaveLength(1)
    expect(json.wins[0]).toMatchObject({
      status: 'recorded',
      method: 'before_after',
      metric: 'margin',
      window: { start: WINDOW_START, end: WINDOW_END },
      result: { value: AFTER, source: 'Northwind fixture, period after the change, margin percent' },
      comparison: { value: BEFORE, source: 'Northwind fixture, period before the change, margin percent' },
    })
  })

  it('marks a change held when store orders stop matching, with the recorded date, after recorded rows', async () => {
    await seedMatchedStore()
    expect(addMargin('Northwind welcome flow recorded margin').status).toBe(0)
    await failStoreOrders()

    const added = addMargin('Northwind welcome flow held margin')
    expect(added.status, added.stderr).toBe(0)
    expect(added.stdout).toContain('Recorded a held row')
    expect(added.stdout).toContain(`Held since ${fx.stoppedOn}:`)
    expect(added.stdout).toContain('Status: held.')

    const text = cosmic(['wins', 'list'])
    expect(text.status).toBe(0)
    expect(text.stdout).toContain('Held')
    expect(text.stdout).toContain(`Held since ${fx.stoppedOn}:`)
    expect(text.stdout.indexOf('Northwind welcome flow recorded margin')).toBeLessThan(text.stdout.indexOf('Northwind welcome flow held margin'))
    expect(text.stdout).toContain('Source: Northwind fixture, period after the change, margin percent. Status: held.')

    const json = JSON.parse(cosmic(['--format', 'json', 'wins', 'list']).stdout) as {
      wins: { change: string; status: string; held_since?: string | null; held_reason: string | null; result: { source: string } }[]
    }
    expect(json.wins.map((w) => w.status)).toEqual(['recorded', 'held'])
    expect(json.wins[1]!.held_since).toBe(fx.stoppedOn)
    expect(json.wins[1]!.held_reason).toBeTruthy()
    expect(json.wins[1]!.result.source).toMatch(/Northwind fixture/)
    expect(json.wins[0]!.held_since ?? null).toBeNull()
  })

  it('refuses a win with no valid evidence method and exits non-zero', async () => {
    await seedMatchedStore()
    const missing = cosmic([
      'wins', 'add', 'Northwind checkout fix',
      '--kind', 'fix',
      '--metric', 'margin',
      '--value', String(AFTER),
      '--unit', 'percent',
      '--source', 'Northwind fixture, period after the change, margin percent',
    ])
    expect(missing.status).not.toBe(0)
    expect(missing.stderr).toMatch(/evidence method/)

    const unknown = cosmic([
      'wins', 'add', 'Northwind checkout fix',
      '--kind', 'fix',
      '--method', 'guess',
      '--metric', 'margin',
      '--value', String(AFTER),
      '--unit', 'percent',
      '--source', 'Northwind fixture, period after the change, margin percent',
    ])
    expect(unknown.status).not.toBe(0)
    expect(unknown.stderr).toMatch(/evidence method/)
    expect(JSON.parse(cosmic(['--format', 'json', 'wins', 'list']).stdout).wins).toEqual([])
  })
})
