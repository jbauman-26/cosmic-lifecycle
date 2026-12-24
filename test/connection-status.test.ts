import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { spawn } from 'node:child_process'
import { createServer, type Server } from 'node:http'
import { mkdtempSync, rmSync, writeFileSync, mkdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { PGlite } from '@electric-sql/pglite'
import { migrate, wrapPglite, type Db } from '../src/db.js'
import { AUTH_HELD_EXIT, authFromLastRun, connectionStatus, formatConnectionReport, formatSourceCheck } from '../src/connection-status.js'

const BRAND = 'test_brand'
const STORE = 'Northwind'
const KEY = 'rk_test_qa_fake'

let db: Db
let home: string
const realHome = process.env.HOME

beforeEach(async () => {
  db = wrapPglite(await PGlite.create())
  await migrate(db)
  home = mkdtempSync(join(tmpdir(), 'cosmic-resync-'))
  process.env.LIFECYCLE_HOME = home
  process.env.LIFECYCLE_NO_KEYCHAIN = '1'
})
afterEach(async () => {
  await db.close()
  rmSync(home, { recursive: true, force: true })
  process.env.HOME = realHome
  for (const k of ['LIFECYCLE_HOME', 'LIFECYCLE_NO_KEYCHAIN', 'LIFECYCLE_STRIPE_API_URL', 'LIFECYCLE_STRIPE_READ_KEY', 'STRIPE_READ_KEY']) delete process.env[k]
})

const writeHomeConfig = (data: unknown) => {
  mkdirSync(home, { recursive: true })
  writeFileSync(join(home, 'config.json'), JSON.stringify(data))
}

async function insertRun(source: string, rows: number, status: string, at: string, code: string | null = null, detail: string | null = null) {
  await db.query(
    `INSERT INTO meta_sync_run (run_id, source, started_at, finished_at, status, rows_written, detail, code) VALUES ($1,$2,$3,$3,$4,$5,$6,$7)`,
    [`${source}-${at}-${rows}`, source, at, status, rows, detail, code],
  )
}

describe('connection check status', () => {
  it('reads a refused key as expired, and a missing permission as permission', () => {
    expect(authFromLastRun('key_rejected', 'Stripe charges request failed: the key was rejected.', 'failed')).toMatchObject({ status: 'expired' })
    expect(authFromLastRun('key_rejected', 'The saved key was revoked.', 'failed')).toMatchObject({ status: 'revoked' })
    expect(authFromLastRun('scope_denied', 'Shopify refused a field or scope.', 'failed')).toMatchObject({ status: 'permission' })
    expect(authFromLastRun(null, null, 'ok')).toBeNull()
  })

  it('shows last-synced and auth before the row-count delta, including zero and a positive delta', async () => {
    process.env.LIFECYCLE_STRIPE_READ_KEY = KEY
    await insertRun('stripe', 10, 'ok', '2026-12-20T10:00:00.000Z')
    await insertRun('stripe', 10, 'ok', '2026-12-21T10:00:00.000Z')
    const same = (await connectionStatus({ database: { kind: 'local' }, stripe: { mode: 'test', subscriptions: true }, workspace: { type: 'saas', reference: 'stripe' } }, db)).find((s) => s.slug === 'stripe')!
    expect(same).toMatchObject({ lastSynced: '2026-12-21T10:00:00.000Z', rows: 10, previousRows: 10, rowDelta: 0, auth: { status: 'ok' }, held: false })
    const sameText = formatSourceCheck(same)
    expect(sameText.indexOf('last-synced')).toBeGreaterThan(-1)
    expect(sameText.indexOf('last-synced')).toBeLessThan(sameText.indexOf('auth'))
    expect(sameText.indexOf('auth')).toBeLessThan(sameText.indexOf('delta'))
    expect(sameText).toContain('delta 0 unchanged since last sync')

    await insertRun('stripe', 14, 'ok', '2026-12-22T10:00:00.000Z')
    const grown = (await connectionStatus({ database: { kind: 'local' }, stripe: { mode: 'test', subscriptions: true } }, db)).find((s) => s.slug === 'stripe')!
    expect(grown.rowDelta).toBe(4)
    expect(formatSourceCheck(grown)).toContain('delta +4 since last sync')
  })

  it('holds a configured source whose key is missing, with the reason', async () => {
    delete process.env.LIFECYCLE_STRIPE_READ_KEY
    await insertRun('stripe', 8, 'ok', '2026-12-21T10:00:00.000Z')
    const row = (await connectionStatus({ database: { kind: 'local' }, stripe: { mode: 'test', subscriptions: true } }, db)).find((s) => s.slug === 'stripe')!
    expect(row.auth).toMatchObject({ status: 'missing', reason: 'Stripe key is missing.' })
    expect(row.held).toBe(true)
    expect(formatConnectionReport([row], { held: true })).toContain('HOLD')
    expect(formatConnectionReport([row])).toContain('last-synced 2026-12-21 10:00')
    expect(STORE).toBe('Northwind')
    expect(BRAND).toBe('test_brand')
  })

  it('holds a source whose last sync recorded an expired or revoked key', async () => {
    process.env.LIFECYCLE_STRIPE_READ_KEY = KEY
    await insertRun('stripe', 8, 'ok', '2026-12-20T10:00:00.000Z')
    await insertRun('stripe', 0, 'failed', '2026-12-22T10:00:00.000Z', 'key_rejected', 'Stripe charges request failed: the key was rejected.')
    const row = (await connectionStatus({ database: { kind: 'local' }, stripe: { mode: 'test', subscriptions: true } }, db)).find((s) => s.slug === 'stripe')!
    expect(row.auth.status).toBe('expired')
    expect(row.auth.reason).toMatch(/rejected|expired|revoked/)
    expect(row.held).toBe(true)
    expect(row.lastSynced).toBe('2026-12-22T10:00:00.000Z')
  })
})

type Charge = { id: string; created: number; amount: number; amount_refunded: number; currency: string; status: string; customer: string | null }

const charge = (id: string, day: string): Charge => ({
  id, created: Math.floor(Date.parse(`${day}T12:00:00Z`) / 1000), amount: 4900, amount_refunded: 0, currency: 'usd', status: 'succeeded', customer: 'cus_test_brand',
})

async function fakeStripe(opts: { charges: Charge[]; refuse?: boolean }) {
  const server: Server = createServer((req, res) => {
    const url = new URL(req.url ?? '/', 'http://x')
    if (opts.refuse || req.headers.authorization !== `Bearer ${KEY}`) {
      res.writeHead(401, { 'content-type': 'application/json' }).end('{"error":{"message":"Invalid API Key"}}')
      return
    }
    if (url.pathname === '/v1/reporting/report_types/balance_change_from_activity.itemized.3' || url.pathname.startsWith('/v1/reporting/')) {
      res.writeHead(403, { 'content-type': 'application/json' }).end('{"error":{"message":"no report permission"}}')
      return
    }
    const lists: Record<string, { id: string }[]> = {
      '/v1/charges': [...opts.charges].reverse(),
      '/v1/subscriptions': [{ id: 'sub_test_brand', created: Math.floor(Date.parse('2026-11-01T12:00:00Z') / 1000), status: 'active', ended_at: null, currency: 'usd', items: { data: [{ quantity: 1, price: { unit_amount: 4900, recurring: { interval: 'month', interval_count: 1 } } }] } }],
    }
    const all = lists[url.pathname]
    if (!all) {
      res.writeHead(404, { 'content-type': 'application/json' }).end('{"error":{"message":"no"}}')
      return
    }
    res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ object: 'list', data: all, has_more: false }))
  })
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r))
  const port = (server.address() as { port: number }).port
  return { url: `http://127.0.0.1:${port}/v1`, close: () => new Promise<void>((r) => server.close(() => r())), setRefuse: (v: boolean) => { opts.refuse = v }, setCharges: (c: Charge[]) => { opts.charges = c } }
}

const cli = (args: string[], env: Record<string, string> = {}) =>
  new Promise<{ status: number | null; stdout: string; stderr: string; json: () => any }>((done) => {
    const child = spawn(process.execPath, [resolve('node_modules', 'tsx', 'dist', 'cli.mjs'), resolve('src', 'cli.ts'), ...args], {
      env: { ...process.env, LIFECYCLE_HOME: home, HOME: home, LIFECYCLE_NO_KEYCHAIN: '1', LIFECYCLE_NO_UPDATE_CHECK: '1', LIFECYCLE_WORKSPACE: '', ...env },
    })
    let stdout = ''
    let stderr = ''
    child.stdout.on('data', (d) => (stdout += d))
    child.stderr.on('data', (d) => (stderr += d))
    child.on('close', (status) => done({ status, stdout, stderr, json: () => JSON.parse(stdout) }))
  })

describe('CLI connection check and manual resync', { timeout: 60_000 }, () => {
  it('prints last-synced and auth first, then a zero or positive row-count delta, on a healthy Stripe refresh', async () => {
    const stripe = await fakeStripe({ charges: [charge('ch_1', '2026-12-01'), charge('ch_2', '2026-12-02')] })
    const env = { LIFECYCLE_STRIPE_API_URL: stripe.url, STRIPE_READ_KEY: KEY, LIFECYCLE_STRIPE_READ_KEY: KEY }
    try {
      expect((await cli(['init', '--type', 'saas'], env)).status).toBe(0)
      expect((await cli(['connect', 'stripe', '--key-env', 'STRIPE_READ_KEY'], env)).status).toBe(0)
      const first = await cli(['resync'], env)
      expect(first.status, first.stderr + first.stdout).toBe(0)
      expect(first.stdout).toMatch(/last-synced \d{4}-\d{2}-\d{2}/)
      expect(first.stdout.indexOf('last-synced')).toBeLessThan(first.stdout.indexOf('delta'))
      expect(first.stdout).toContain('auth ok')
      expect(first.stdout).toMatch(/delta (none yet|\+?\d|0 unchanged)/)

      const second = await cli(['--format', 'json', 'resync'], env)
      expect(second.status, second.stderr).toBe(0)
      const same = second.json().sources.find((s: { slug: string }) => s.slug === 'stripe')
      expect(same.auth.status).toBe('ok')
      expect(same.rowDelta).toBe(0)
      expect(same.lastSynced).toBeTruthy()

      stripe.setCharges([charge('ch_1', '2026-12-01'), charge('ch_2', '2026-12-02'), charge('ch_3', '2026-12-03')])
      const third = await cli(['resync'], env)
      expect(third.status, third.stderr + third.stdout).toBe(0)
      expect(third.stdout).toMatch(/delta \+[1-9]\d* since last sync/)
      const listed = await cli(['sources', 'check'], env)
      expect(listed.status).toBe(0)
      expect(listed.stdout.indexOf('last-synced')).toBeLessThan(listed.stdout.indexOf('rows'))
    } finally {
      await stripe.close()
    }
  })

  it('holds resync with a non-zero exit when the Stripe key is missing', async () => {
    expect((await cli(['init', '--type', 'saas'])).status).toBe(0)
    writeHomeConfig({ database: { kind: 'local' }, workspace: { type: 'saas', reference: 'stripe' }, stripe: { mode: 'test', subscriptions: true } })
    const missing = await cli(['resync'], { LIFECYCLE_STRIPE_READ_KEY: '', STRIPE_READ_KEY: '' })
    expect(missing.status).toBe(AUTH_HELD_EXIT)
    expect(missing.stdout).toContain('auth missing')
    expect(missing.stdout).toContain('Stripe key is missing.')
    expect(missing.stdout).toContain('HOLD')
    expect(missing.stdout.indexOf('last-synced')).toBeLessThan(missing.stdout.indexOf('delta'))
  })

  it('holds resync with a non-zero exit when Stripe refuses the key as expired or revoked', async () => {
    const stripe = await fakeStripe({ charges: [charge('ch_1', '2026-12-01')], refuse: true })
    const env = { LIFECYCLE_STRIPE_API_URL: stripe.url, STRIPE_READ_KEY: KEY, LIFECYCLE_STRIPE_READ_KEY: KEY }
    try {
      expect((await cli(['init', '--type', 'saas'], env)).status).toBe(0)
      writeHomeConfig({ database: { kind: 'local' }, workspace: { type: 'saas', reference: 'stripe' }, stripe: { mode: 'test', subscriptions: true } })
      const refused = await cli(['resync'], env)
      expect(refused.status).toBe(AUTH_HELD_EXIT)
      expect(refused.stdout + refused.stderr).toMatch(/expired|revoked|rejected|HOLD/)
      const check = await cli(['sources', 'check'], env)
      expect(check.status).toBe(AUTH_HELD_EXIT)
      expect(check.stdout).toMatch(/auth expired/)
      expect(check.stdout.indexOf('last-synced')).toBeLessThan(check.stdout.indexOf('delta'))
    } finally {
      await stripe.close()
    }
  })
})
