import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { PGlite } from '@electric-sql/pglite'
import { migrate, wrapPglite, type Db } from '../src/db.js'
import { writeConfig, readRawConfig } from '../src/config.js'
import { connectShopify, connectMeta, connectGoogleAds, connectGa4, connectKlaviyo } from '../src/commands/connect.js'
import { doctor } from '../src/commands/doctor.js'
import { sourceStatus } from '../src/sources-catalog.js'
import { runMetric } from '../src/metrics.js'
import {
  connectionKey,
  listConnections,
  duplicateConnections,
  checkedTotal,
  normalizeAccount,
} from '../src/connections.js'

// Northwind / test_brand fixtures only. No real keys, no live accounts.

const NORTHWIND = 'northwind.myshopify.com'
const TEST_BRAND = 'test-brand.myshopify.com'

let home: string
const ENV = ['LIFECYCLE_HOME', 'LIFECYCLE_NO_KEYCHAIN', 'LIFECYCLE_WORKSPACE', 'HOME', 'SHOP_SECRET', 'META_ADS_TOKEN', 'KLAVIYO_READ_KEY', 'GA4_SECRET', 'GA4_REFRESH', 'GOOGLE_ADS_SECRET', 'GOOGLE_ADS_REFRESH']
const saved: Record<string, string | undefined> = {}

beforeEach(() => {
  for (const k of ENV) saved[k] = process.env[k]
  home = mkdtempSync(join(tmpdir(), 'cosmic-dedupe-'))
  process.env.LIFECYCLE_HOME = home
  process.env.HOME = home
  process.env.LIFECYCLE_NO_KEYCHAIN = '1'
  delete process.env.LIFECYCLE_WORKSPACE
  process.env.SHOP_SECRET = 'fixture-shop-secret'
  process.env.META_ADS_TOKEN = 'fixture-meta-token'
  process.env.KLAVIYO_READ_KEY = 'fixture-klaviyo-key'
  process.env.GA4_SECRET = 'fixture-ga4-secret'
  process.env.GA4_REFRESH = 'fixture-ga4-refresh'
  process.env.GOOGLE_ADS_SECRET = 'fixture-gads-secret'
  process.env.GOOGLE_ADS_REFRESH = 'fixture-gads-refresh'
  writeFileSync(join(home, 'config.json'), JSON.stringify({ database: { kind: 'local' }, workspace: { type: 'shopify' } }, null, 2) + '\n')
})

afterEach(() => {
  vi.unstubAllGlobals()
  rmSync(home, { recursive: true, force: true })
  for (const k of ENV) if (saved[k] === undefined) delete process.env[k]
  else process.env[k] = saved[k]
})

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })

function stubShopify() {
  vi.stubGlobal('fetch', vi.fn(async (url: string) => {
    if (String(url).includes('/admin/oauth/access_token')) return json({ access_token: 'tok' })
    throw new Error(`unexpected fetch ${url}`)
  }))
}

function stubMeta(account: string) {
  const id = account.replace(/^act_/, '')
  vi.stubGlobal('fetch', vi.fn(async (url: string) => {
    const u = String(url)
    if (u.includes(`/act_${id}/insights`)) return json({ data: [] })
    if (u.includes(`/act_${id}`)) return json({ id: `act_${id}`, name: 'Northwind Ads', currency: 'USD', timezone_name: 'America/New_York' })
    throw new Error(`unexpected fetch ${url}`)
  }))
}

function stubKlaviyo(id: string, name: string) {
  vi.stubGlobal('fetch', vi.fn(async (url: string) => {
    if (String(url).includes('/accounts')) return json({ data: [{ id, attributes: { contact_information: { organization_name: name } } }] })
    throw new Error(`unexpected fetch ${url}`)
  }))
}

function stubGa4() {
  vi.stubGlobal('fetch', vi.fn(async (url: string) => {
    const u = String(url)
    if (u.includes('oauth2.googleapis.com/token')) return json({ access_token: 'tok' })
    if (u.includes(':runReport')) return json({ rows: [] })
    throw new Error(`unexpected fetch ${url}`)
  }))
}

function stubGoogleAds(customer: string) {
  vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
    const u = String(url)
    if (u.includes('oauth2.googleapis.com/token')) return json({ access_token: 'tok' })
    if (u.includes('googleAds:search')) {
      const q = String(init?.body ?? '')
      if (q.includes('FROM customer')) return json({ results: [{ customer: { id: customer, descriptiveName: 'Northwind Ads', currencyCode: 'USD', timeZone: 'America/New_York', testAccount: true } }] })
      return json({ results: [] })
    }
    throw new Error(`unexpected fetch ${url}`)
  }))
}

const shopifyRows = () => {
  const raw = readRawConfig()
  const s = raw.shopify
  if (!s) return []
  return Array.isArray(s) ? s : [s]
}

describe('connection identity', () => {
  it('normalizes Shopify domains: case, trailing slash, and protocol', () => {
    expect(normalizeAccount('shopify', 'NorthWind.myshopify.com/')).toBe(NORTHWIND)
    expect(normalizeAccount('shopify', 'https://northwind.myshopify.com/')).toBe(NORTHWIND)
    expect(connectionKey('northwind', 'shopify', 'NorthWind.myshopify.com/')).toBe(connectionKey('northwind', 'shopify', NORTHWIND))
  })

  it('normalizes Meta act_ prefixes and Google Ads dashes', () => {
    expect(normalizeAccount('meta', '1234567890')).toBe(normalizeAccount('meta', 'act_1234567890'))
    expect(normalizeAccount('google-ads', '123-456-7890')).toBe(normalizeAccount('google-ads', '1234567890'))
    expect(normalizeAccount('ga4', 'properties/987654321')).toBe(normalizeAccount('ga4', '987654321'))
  })
})

describe('connect does not create a second connection for the same key', () => {
  it('reconnecting the same Shopify store keeps one connection and reports deduplicated', async () => {
    stubShopify()
    const first = await connectShopify({ store: NORTHWIND, clientId: 'cid', secretEnv: 'SHOP_SECRET' })
    expect(first.connected).toBe(true)
    expect(first.deduplicated).toBe(false)
    const second = await connectShopify({ store: NORTHWIND, clientId: 'cid', secretEnv: 'SHOP_SECRET' })
    expect(second.deduplicated).toBe(true)
    expect(second.existingId).toBeTruthy()
    expect(second.store).toBe(NORTHWIND)
    expect(shopifyRows()).toHaveLength(1)
    expect(listConnections()).toHaveLength(1)
  })

  it('treats NorthWind.myshopify.com/ as the same store as northwind.myshopify.com', async () => {
    stubShopify()
    await connectShopify({ store: NORTHWIND, clientId: 'cid', secretEnv: 'SHOP_SECRET' })
    const again = await connectShopify({ store: 'NorthWind.myshopify.com/', clientId: 'cid', secretEnv: 'SHOP_SECRET' })
    expect(again.deduplicated).toBe(true)
    expect(again.existingId).toBeTruthy()
    expect(shopifyRows()).toHaveLength(1)
    expect(shopifyRows()[0]).toMatchObject({ store: NORTHWIND })
  })

  it('does not dedupe a different Shopify store in the same workspace', async () => {
    stubShopify()
    await connectShopify({ store: NORTHWIND, clientId: 'cid', secretEnv: 'SHOP_SECRET' })
    const other = await connectShopify({ store: TEST_BRAND, clientId: 'cid-2', secretEnv: 'SHOP_SECRET' })
    expect(other.deduplicated).toBe(false)
    expect(other.store).toBe(TEST_BRAND)
  })

  it('does not dedupe the same store in a different workspace', async () => {
    stubShopify()
    process.env.LIFECYCLE_WORKSPACE = 'northwind'
    mkdirSync(join(home, 'workspaces', 'northwind'), { recursive: true })
    writeFileSync(join(home, 'workspaces', 'northwind', 'config.json'), JSON.stringify({ database: { kind: 'local' }, workspace: { type: 'shopify' } }, null, 2) + '\n')
    const a = await connectShopify({ store: NORTHWIND, clientId: 'cid', secretEnv: 'SHOP_SECRET' })
    expect(a.deduplicated).toBe(false)

    process.env.LIFECYCLE_WORKSPACE = 'test-brand'
    mkdirSync(join(home, 'workspaces', 'test-brand'), { recursive: true })
    writeFileSync(join(home, 'workspaces', 'test-brand', 'config.json'), JSON.stringify({ database: { kind: 'local' }, workspace: { type: 'shopify' } }, null, 2) + '\n')
    const b = await connectShopify({ store: NORTHWIND, clientId: 'cid', secretEnv: 'SHOP_SECRET' })
    expect(b.deduplicated).toBe(false)
    expect(b.connected).toBe(true)
  })

  it('dedupes Meta accounts that differ only by the act_ prefix', async () => {
    stubMeta('1234567890')
    const first = await connectMeta({ account: '1234567890', tokenEnv: 'META_ADS_TOKEN' })
    expect(first.deduplicated).toBe(false)
    stubMeta('act_1234567890')
    const second = await connectMeta({ account: 'act_1234567890', tokenEnv: 'META_ADS_TOKEN' })
    expect(second.deduplicated).toBe(true)
    expect(second.existingId).toBeTruthy()
  })

  it('does not dedupe a different Meta ad account', async () => {
    stubMeta('1234567890')
    await connectMeta({ account: '1234567890', tokenEnv: 'META_ADS_TOKEN' })
    stubMeta('9999999999')
    const other = await connectMeta({ account: '9999999999', tokenEnv: 'META_ADS_TOKEN' })
    expect(other.deduplicated).toBe(false)
    expect(other.account).toBe('act_9999999999')
  })

  it('dedupes Google Ads customer ids with and without dashes', async () => {
    stubGoogleAds('1234567890')
    const first = await connectGoogleAds({ customer: '123-456-7890', clientId: 'cid', secretEnv: 'GOOGLE_ADS_SECRET', refreshTokenEnv: 'GOOGLE_ADS_REFRESH' })
    expect(first.deduplicated).toBe(false)
    const second = await connectGoogleAds({ customer: '1234567890', clientId: 'cid', secretEnv: 'GOOGLE_ADS_SECRET', refreshTokenEnv: 'GOOGLE_ADS_REFRESH' })
    expect(second.deduplicated).toBe(true)
  })

  it('dedupes GA4 properties written with or without the properties/ prefix', async () => {
    stubGa4()
    const first = await connectGa4({ property: '987654321', clientId: 'cid', secretEnv: 'GA4_SECRET', refreshTokenEnv: 'GA4_REFRESH' })
    expect(first.deduplicated).toBe(false)
    const second = await connectGa4({ property: 'properties/987654321', clientId: 'cid', secretEnv: 'GA4_SECRET', refreshTokenEnv: 'GA4_REFRESH' })
    expect(second.deduplicated).toBe(true)
  })

  it('dedupes the same Klaviyo account on reconnect', async () => {
    stubKlaviyo('NWACC', 'Northwind')
    const first = await connectKlaviyo({ keyEnv: 'KLAVIYO_READ_KEY' })
    expect(first.deduplicated).toBe(false)
    const second = await connectKlaviyo({ keyEnv: 'KLAVIYO_READ_KEY' })
    expect(second.deduplicated).toBe(true)
    expect(second.existingId).toBeTruthy()
  })
})

describe('legacy duplicates already on disk', () => {
  const writeLegacyDupes = () => {
    writeFileSync(join(home, 'config.json'), JSON.stringify({
      database: { kind: 'local' },
      workspace: { type: 'shopify' },
      shopify: [
        { store: NORTHWIND, clientId: 'cid-a', id: 'shop-a' },
        { store: 'NorthWind.myshopify.com/', clientId: 'cid-b', id: 'shop-b' },
      ],
    }, null, 2) + '\n')
  }

  it('lists both rows and flags the duplicate pair', () => {
    writeLegacyDupes()
    const rows = listConnections()
    expect(rows.filter((r) => r.provider === 'shopify')).toHaveLength(2)
    const dups = duplicateConnections()
    expect(dups.length).toBeGreaterThan(0)
    expect(dups[0]!.provider).toBe('shopify')
    expect(dups[0]!.ids).toEqual(expect.arrayContaining(['shop-a', 'shop-b']))
  })

  it('cosmic sources flags the duplicate and does not delete it', { timeout: 60_000 }, () => {
    writeLegacyDupes()
    const r = spawnSync(process.execPath, [join(process.cwd(), 'dist/cli.js'), '--format', 'json', 'sources'], {
      env: { ...process.env, LIFECYCLE_HOME: home, HOME: home, LIFECYCLE_NO_KEYCHAIN: '1', LIFECYCLE_NO_UPDATE_CHECK: '1', LIFECYCLE_WORKSPACE: '' },
      encoding: 'utf8',
      input: '',
    })
    expect(r.status).toBe(0)
    const out = JSON.parse(r.stdout)
    const flagged = Array.isArray(out) ? out : out.sources
    const shop = (flagged as { slug: string; duplicate?: boolean; duplicates?: unknown }[]).find((s) => s.slug === 'shopify')
    expect(shop?.duplicate || (out.duplicates && out.duplicates.length)).toBeTruthy()
    const raw = JSON.parse(readFileSync(join(home, 'config.json'), 'utf8'))
    expect(raw.shopify).toHaveLength(2)
  })

  it('cosmic doctor reports a duplicate-connection finding with the command to remove the extra one', async () => {
    writeLegacyDupes()
    const r = await doctor()
    const check = r.checks.find((c) => c.name === 'duplicate-connections' || /duplicate/i.test(c.name))
    expect(check).toBeTruthy()
    expect(check!.ok).toBe(false)
    expect(check!.detail).toMatch(/shopify/i)
    expect(check!.next).toMatch(/cosmic disconnect shopify/)
    const raw = JSON.parse(readFileSync(join(home, 'config.json'), 'utf8'))
    expect(raw.shopify).toHaveLength(2)
  })
})

describe('checked numbers do not double-count duplicate connection rows', () => {
  it('two rows for the same key yield the same total as one row', () => {
    const one = [{ id: 'shop-a', workspace: 'default', provider: 'shopify', account: NORTHWIND, amount: 120 }]
    const two = [
      { id: 'shop-a', workspace: 'default', provider: 'shopify', account: NORTHWIND, amount: 120 },
      { id: 'shop-b', workspace: 'default', provider: 'shopify', account: 'NorthWind.myshopify.com/', amount: 120 },
    ]
    expect(checkedTotal(two)).toBe(checkedTotal(one))
    expect(checkedTotal(two)).toBe(120)
  })

  it('a workspace metric stays the same when a duplicate Shopify row is on disk', async () => {
    const db: Db = wrapPglite(await PGlite.create())
    await migrate(db)
    await db.query(`INSERT INTO fact_orders_daily (date, orders, gross_revenue, net_revenue, discounts, new_orders, returning_orders, guest_orders, source_synced_at) VALUES ('2026-12-01', 3, 120, 120, 0, 1, 2, 0, NOW())`)
    writeConfig({ database: { kind: 'local' }, shopify: { store: NORTHWIND, clientId: 'cid' } })
    const one = await runMetric(db, 'shopify_net_revenue', 90, Date.parse('2026-12-15T00:00:00Z'))
    writeFileSync(join(home, 'config.json'), JSON.stringify({
      database: { kind: 'local' },
      workspace: { type: 'shopify' },
      shopify: [
        { store: NORTHWIND, clientId: 'cid-a', id: 'shop-a' },
        { store: 'NorthWind.myshopify.com/', clientId: 'cid-b', id: 'shop-b' },
      ],
    }, null, 2) + '\n')
    const two = await runMetric(db, 'shopify_net_revenue', 90, Date.parse('2026-12-15T00:00:00Z'))
    expect(two.value).toBe(one.value)
    expect(two.value).toBe(120)
    await db.close()
  })
})

describe('CLI connect JSON and text', () => {
  it('exposes deduplicated in JSON and a plain Already connected line', async () => {
    stubShopify()
    await connectShopify({ store: NORTHWIND, clientId: 'cid', secretEnv: 'SHOP_SECRET' })
    const again = await connectShopify({ store: NORTHWIND, clientId: 'cid', secretEnv: 'SHOP_SECRET' })
    expect(again).toMatchObject({ deduplicated: true, existingId: expect.any(String) })
    const { alreadyConnectedLine } = await import('../src/connections.js')
    expect(alreadyConnectedLine({ provider: 'shopify', account: NORTHWIND, workspace: 'northwind' })).toBe(
      'Already connected: Shopify northwind.myshopify.com (workspace northwind). Kept the existing connection.',
    )
  })
})

describe('sourceStatus still lists Shopify after one connect', () => {
  it('does not invent a second Shopify row', async () => {
    stubShopify()
    await connectShopify({ store: NORTHWIND, clientId: 'cid', secretEnv: 'SHOP_SECRET' })
    const { readConfig } = await import('../src/config.js')
    const rows = await sourceStatus(readConfig(), () => true, null)
    expect(rows.filter((s) => s.slug === 'shopify')).toHaveLength(1)
  })
})
