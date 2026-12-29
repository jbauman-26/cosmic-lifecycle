import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { spawnSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { writeConfig } from '../src/config.js'
import {
  EXPIRING_SOON_DAYS,
  expiryState,
  metaFromGrant,
  offlineTokenMetaPath,
  readOfflineTokenMeta,
  redactSecrets,
  shopifyOfflineTokenCheck,
  writeOfflineTokenMeta,
  type ShopifyOfflineMeta,
} from '../src/shopify-offline-token.js'
import { doctor } from '../src/commands/doctor.js'

const STORE = 'northwind.myshopify.com'
const TOKEN = 'shpat_qa_fake_offline_token_northwind'
const SECRET = 'qa_fake_shopify_client_secret_test_brand'
const NOW = Date.parse('2026-12-25T12:00:00.000Z')
const fixture = (name: string) => JSON.parse(readFileSync(join('test/fixtures/shopify-offline-token', name), 'utf8'))

const meta = (over: Partial<ShopifyOfflineMeta> = {}): ShopifyOfflineMeta => ({
  store: STORE,
  expiresAt: null,
  expiresIn: null,
  refreshExpiresAt: null,
  scope: 'read_orders,read_all_orders',
  obtainedAt: '2026-12-01T00:00:00.000Z',
  ...over,
})

let home: string
const ENV = ['LIFECYCLE_HOME', 'LIFECYCLE_NO_KEYCHAIN', 'LIFECYCLE_WORKSPACE', 'LIFECYCLE_SHOPIFY_CLIENT_SECRET', 'LIFECYCLE_SHOPIFY_OFFLINE_TOKEN', 'HOME']
const saved: Record<string, string | undefined> = {}

beforeEach(() => {
  for (const k of ENV) saved[k] = process.env[k]
  home = mkdtempSync(join(tmpdir(), 'cosmic-shopify-offline-'))
  process.env.LIFECYCLE_HOME = home
  process.env.HOME = home
  process.env.LIFECYCLE_NO_KEYCHAIN = '1'
  delete process.env.LIFECYCLE_WORKSPACE
  process.env.LIFECYCLE_SHOPIFY_CLIENT_SECRET = SECRET
  process.env.LIFECYCLE_SHOPIFY_OFFLINE_TOKEN = TOKEN
  writeConfig({ database: { kind: 'local' }, workspace: { type: 'saas', reference: 'shopify' }, shopify: { store: STORE, clientId: 'qa-fake-client' } })
})

afterEach(() => {
  rmSync(home, { recursive: true, force: true })
  for (const k of ENV) if (saved[k] === undefined) delete process.env[k]
  else process.env[k] = saved[k]
})

const stub = (opts: { grant?: unknown; tokenStatus?: number; probe?: unknown; probeStatus?: number } = {}) => {
  const calls: string[] = []
  const fetcher = (async (input: string | URL, init?: RequestInit) => {
    const url = String(input)
    calls.push(url)
    if (url.includes('/admin/oauth/access_token')) {
      const status = opts.tokenStatus ?? 200
      return new Response(JSON.stringify(opts.grant ?? fixture('grant-valid.json')), { status, headers: { 'content-type': 'application/json' } })
    }
    if (url.includes('/graphql.json')) {
      const headers = init?.headers as Record<string, string> | undefined
      const sent = headers?.['x-shopify-access-token'] ?? ''
      expect(sent === TOKEN || sent === fixture('grant-valid.json').access_token || sent.length > 0).toBe(true)
      const status = opts.probeStatus ?? 200
      return new Response(JSON.stringify(opts.probe ?? fixture('probe-ok.json')), { status, headers: { 'content-type': 'application/json' } })
    }
    throw new Error(`no network in this test: ${url}`)
  }) as typeof fetch
  return { fetcher, calls }
}

const leakFree = (value: unknown) => {
  const text = typeof value === 'string' ? value : JSON.stringify(value)
  expect(text).not.toContain(TOKEN)
  expect(text).not.toContain(SECRET)
  expect(text).not.toContain('shpat_')
}

describe('Shopify offline token metadata', () => {
  it('treats a missing expiry as a non-expiring token', () => {
    expect(expiryState(meta({ expiresAt: null }), NOW)).toMatchObject({ state: 'valid', at: null })
  })

  it('treats a future expiry more than the soon window as valid', () => {
    const expiresAt = new Date(NOW + 30 * 86400000).toISOString()
    expect(expiryState(meta({ expiresAt, expiresIn: 30 * 86400 }), NOW).state).toBe('valid')
  })

  it('marks a token inside the soon window as soon', () => {
    const expiresAt = new Date(NOW + 3 * 86400000).toISOString()
    expect(EXPIRING_SOON_DAYS).toBe(14)
    expect(expiryState(meta({ expiresAt, expiresIn: 30 * 86400 }), NOW).state).toBe('soon')
  })

  it('marks a short lived token with two hours left as soon', () => {
    const expiresAt = new Date(NOW + 90 * 60000).toISOString()
    expect(expiryState(meta({ expiresAt, expiresIn: 86399 }), NOW).state).toBe('soon')
  })

  it('marks a past expiry as expired', () => {
    const expiresAt = '2026-12-01T00:00:00.000Z'
    expect(expiryState(meta({ expiresAt, expiresIn: 86399 }), NOW)).toMatchObject({ state: 'expired' })
  })

  it('reads grant expiry and scope without keeping the token', () => {
    const grant = metaFromGrant(STORE, { scope: 'read_orders', expiresIn: 3600, refreshExpiresIn: 7776000 }, NOW)
    expect(grant.expiresAt).toBe(new Date(NOW + 3600_000).toISOString())
    expect(JSON.stringify(grant)).not.toContain(TOKEN)
  })

  it('never writes the raw token into the metadata file', () => {
    writeOfflineTokenMeta(meta({ expiresAt: '2027-01-24T00:00:00.000Z' }))
    const raw = readFileSync(offlineTokenMetaPath(), 'utf8')
    leakFree(raw)
    expect(readOfflineTokenMeta()).toMatchObject({ store: STORE, scope: 'read_orders,read_all_orders' })
  })

  it('redacts token shaped secrets from error text', () => {
    expect(redactSecrets(`failed for ${TOKEN} and ${SECRET}`, [TOKEN, SECRET])).toBe('failed for [redacted] and [redacted]')
  })
})

describe('Shopify offline token check', () => {
  it('passes a valid non-expiring stored token', async () => {
    writeOfflineTokenMeta(meta({ expiresAt: null }))
    const { fetcher } = stub({ probe: fixture('probe-ok.json') })
    const r = await shopifyOfflineTokenCheck({ store: STORE, clientId: 'qa-fake-client', clientSecret: SECRET, now: NOW, fetch: fetcher })
    expect(r).toMatchObject({ name: 'shopify-offline-token', status: 'ok', ok: true })
    expect(r!.detail).toMatch(/no end date/)
    leakFree(r)
  })

  it('passes a future-expiring stored token', async () => {
    writeOfflineTokenMeta(meta({ expiresAt: '2027-01-24T00:00:00.000Z', expiresIn: 30 * 86400 }))
    const { fetcher } = stub()
    const r = await shopifyOfflineTokenCheck({ store: STORE, clientId: 'qa-fake-client', clientSecret: SECRET, now: NOW, fetch: fetcher })
    expect(r).toMatchObject({ status: 'ok', ok: true })
    expect(r!.detail).toMatch(/valid until 2027-01-24/)
    leakFree(r)
  })

  it('fails an expired stored token with the expiry date', async () => {
    writeOfflineTokenMeta(meta({ expiresAt: '2026-12-01T00:00:00.000Z', expiresIn: 86399 }))
    const { fetcher, calls } = stub()
    const r = await shopifyOfflineTokenCheck({ store: STORE, clientId: 'qa-fake-client', clientSecret: SECRET, now: NOW, fetch: fetcher })
    expect(r).toMatchObject({ status: 'fail', ok: false })
    expect(r!.detail).toBe('The Shopify offline token expired on 2026-12-01.')
    expect(r!.next).toMatch(/rotate the offline token/)
    expect(calls).toEqual([])
    leakFree(r)
  })

  it('warns when a stored token is expiring soon', async () => {
    writeOfflineTokenMeta(meta({ expiresAt: '2026-12-28T12:00:00.000Z', expiresIn: 30 * 86400 }))
    const { fetcher } = stub()
    const r = await shopifyOfflineTokenCheck({ store: STORE, clientId: 'qa-fake-client', clientSecret: SECRET, now: NOW, fetch: fetcher })
    expect(r).toMatchObject({ status: 'warn', ok: true })
    expect(r!.detail).toMatch(/expires on 2026-12-28/)
    leakFree(r)
  })

  it('fails when the offline token and client secret are missing', async () => {
    delete process.env.LIFECYCLE_SHOPIFY_OFFLINE_TOKEN
    delete process.env.LIFECYCLE_SHOPIFY_CLIENT_SECRET
    const r = await shopifyOfflineTokenCheck({ store: STORE, clientId: 'qa-fake-client', now: NOW, fetch: stub().fetcher })
    expect(r).toMatchObject({ status: 'fail', ok: false })
    expect(r!.detail).toMatch(/missing/)
    leakFree(r)
  })

  it('fails a revoked token on 401 without printing it', async () => {
    writeOfflineTokenMeta(meta({ expiresAt: '2027-01-24T00:00:00.000Z', expiresIn: 30 * 86400 }))
    const { fetcher } = stub({ probeStatus: 401, probe: { errors: 'Invalid API key or access token' } })
    const r = await shopifyOfflineTokenCheck({ store: STORE, clientId: 'qa-fake-client', clientSecret: SECRET, now: NOW, fetch: fetcher })
    expect(r).toMatchObject({ status: 'fail', ok: false })
    expect(r!.detail).toMatch(/revoked or is no longer authorized/)
    leakFree(r)
  })

  it('fails an under-scoped token', async () => {
    writeOfflineTokenMeta(meta({ expiresAt: '2027-01-24T00:00:00.000Z', expiresIn: 30 * 86400, scope: 'read_products' }))
    const { fetcher } = stub({ probe: fixture('probe-underscoped.json') })
    const r = await shopifyOfflineTokenCheck({ store: STORE, clientId: 'qa-fake-client', clientSecret: SECRET, now: NOW, fetch: fetcher })
    expect(r).toMatchObject({ status: 'fail', ok: false })
    expect(r!.detail).toMatch(/under-scoped/)
    expect(r!.detail).toMatch(/read_orders/)
    leakFree(r)
  })

  it('holds the check when Shopify is required and not connected', async () => {
    const r = await shopifyOfflineTokenCheck({ required: true, now: NOW })
    expect(r).toMatchObject({ status: 'held', ok: false })
    leakFree(r)
  })

  it('mints a client credentials token when no stored offline token is set', async () => {
    delete process.env.LIFECYCLE_SHOPIFY_OFFLINE_TOKEN
    const { fetcher, calls } = stub({ grant: fixture('grant-non-expiring.json') })
    const r = await shopifyOfflineTokenCheck({ store: STORE, clientId: 'qa-fake-client', clientSecret: SECRET, now: NOW, fetch: fetcher })
    expect(r).toMatchObject({ status: 'ok', ok: true })
    expect(calls.some((u) => u.includes('/admin/oauth/access_token'))).toBe(true)
    leakFree(r)
    leakFree(readFileSync(offlineTokenMetaPath(), 'utf8'))
  })
})

describe('cosmic doctor Shopify offline token', () => {
  it('adds the offline token line beside the existing Shopify check', async () => {
    writeOfflineTokenMeta(meta({ expiresAt: null }))
    const real = globalThis.fetch
    globalThis.fetch = stub().fetcher
    try {
      const r = await doctor()
      const line = r.checks.find((c) => c.name === 'shopify-offline-token')
      expect(line).toMatchObject({ status: 'ok', ok: true })
      expect(r.checks.find((c) => c.name === 'shopify')).toBeTruthy()
      leakFree(r)
    } finally {
      globalThis.fetch = real
    }
  })
})

describe('cosmic doctor CLI', () => {
  const cli = (args: string[], extra: Record<string, string> = {}) =>
    spawnSync(process.execPath, ['--import', 'tsx', '--import', './test/shopify-fetch-stub.mjs', 'src/cli.ts', ...args], {
      env: {
        ...process.env,
        LIFECYCLE_HOME: home,
        HOME: home,
        LIFECYCLE_NO_KEYCHAIN: '1',
        LIFECYCLE_NO_UPDATE_CHECK: '1',
        LIFECYCLE_WORKSPACE: '',
        LIFECYCLE_SHOPIFY_CLIENT_SECRET: SECRET,
        LIFECYCLE_SHOPIFY_OFFLINE_TOKEN: TOKEN,
        COSMIC_SHOPIFY_STUB: JSON.stringify({
          grant: fixture('grant-valid.json'),
          probe: fixture('probe-ok.json'),
        }),
        ...extra,
      },
      encoding: 'utf8',
      input: '',
    })

  const setup = () => {
    const init = spawnSync(process.execPath, ['--import', 'tsx', 'src/cli.ts', 'init', '--type', 'saas', '--reference', 'shopify'], {
      env: { ...process.env, LIFECYCLE_HOME: home, HOME: home, LIFECYCLE_NO_KEYCHAIN: '1', LIFECYCLE_NO_UPDATE_CHECK: '1', LIFECYCLE_WORKSPACE: '' },
      encoding: 'utf8',
      input: '',
    })
    expect(init.status).toBe(0)
    writeFileSync(join(home, 'config.json'), JSON.stringify({
      database: { kind: 'local' },
      workspace: { type: 'saas', reference: 'shopify' },
      shopify: { store: STORE, clientId: 'qa-fake-client' },
    }, null, 2))
  }

  it('prints a valid offline token in text and JSON without leaking secrets', () => {
    setup()
    writeOfflineTokenMeta(meta({ expiresAt: '2027-01-24T00:00:00.000Z', expiresIn: 30 * 86400 }))
    const json = cli(['--format', 'json', 'doctor'])
    const text = cli(['doctor'])
    const body = JSON.parse(json.stdout)
    const line = body.checks.find((c: { name: string }) => c.name === 'shopify-offline-token')
    expect(line).toMatchObject({ status: 'ok', ok: true })
    expect(text.stdout).toMatch(/OK\s+shopify-offline-token:/)
    leakFree(json.stdout + json.stderr + text.stdout + text.stderr)
  }, 60_000)

  it('fails CLI doctor when the stored offline token is expired', () => {
    setup()
    writeOfflineTokenMeta(meta({ expiresAt: '2026-12-01T00:00:00.000Z', expiresIn: 86399 }))
    const json = cli(['--format', 'json', 'doctor'])
    expect(json.status).toBe(1)
    const line = JSON.parse(json.stdout).checks.find((c: { name: string }) => c.name === 'shopify-offline-token')
    expect(line).toMatchObject({ status: 'fail', ok: false, detail: 'The Shopify offline token expired on 2026-12-01.' })
    leakFree(json.stdout + json.stderr)
  }, 60_000)

  it('warns in CLI output when the stored offline token is expiring soon', () => {
    setup()
    writeOfflineTokenMeta(meta({ expiresAt: new Date(Date.now() + 3 * 86400000).toISOString(), expiresIn: 30 * 86400 }))
    const text = cli(['doctor'])
    const json = cli(['--format', 'json', 'doctor'])
    const line = JSON.parse(json.stdout).checks.find((c: { name: string }) => c.name === 'shopify-offline-token')
    expect(line).toMatchObject({ status: 'warn', ok: true })
    expect(text.stdout).toMatch(/WARN shopify-offline-token:/)
    leakFree(text.stdout + text.stderr + json.stdout + json.stderr)
  }, 60_000)

  it('fails CLI doctor when the offline token is missing', () => {
    setup()
    const json = cli(['--format', 'json', 'doctor'], { LIFECYCLE_SHOPIFY_OFFLINE_TOKEN: '', LIFECYCLE_SHOPIFY_CLIENT_SECRET: '' })
    expect(json.status).toBe(1)
    const line = JSON.parse(json.stdout).checks.find((c: { name: string }) => c.name === 'shopify-offline-token')
    expect(line.status === 'fail' || line.status === 'held').toBe(true)
    leakFree(json.stdout + json.stderr)
  }, 60_000)

  it('fails CLI doctor when Shopify returns 401 for the offline token', () => {
    setup()
    writeOfflineTokenMeta(meta({ expiresAt: '2027-01-24T00:00:00.000Z', expiresIn: 30 * 86400 }))
    const json = cli(['--format', 'json', 'doctor'], {
      COSMIC_SHOPIFY_STUB: JSON.stringify({ grant: fixture('grant-valid.json'), probeStatus: 401, probeBody: { errors: 'unauthorized' } }),
    })
    expect(json.status).toBe(1)
    const line = JSON.parse(json.stdout).checks.find((c: { name: string }) => c.name === 'shopify-offline-token')
    expect(line).toMatchObject({ status: 'fail', ok: false })
    expect(line.detail).toMatch(/revoked or is no longer authorized/)
    leakFree(json.stdout + json.stderr)
  }, 60_000)
})
