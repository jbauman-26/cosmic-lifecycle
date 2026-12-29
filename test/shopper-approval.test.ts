import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { spawn } from 'node:child_process'
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'

// Sprint 3 shopper slice, CLI side only. The Cloud here is a stand-in. The only store name
// allowed is test_brand. Northwind names are read from the fixtures already in this repo.
const TOKEN = 'cck_shopper_secret_token_do_not_print_0001'
const JOBS_OFF = 'Jobs on the cloud computer are turned off for now. Nothing happened on the screen.'
const SCREEN_UNTOUCHED = 'Nothing happened on the screen.'
const ORDER_SOURCE = 'not read, because payment was not reached'
const RUN_ID = 'sr_test_1'

type Store = { id: string; name: string; test_mode?: boolean; live?: boolean }
type Hit = { method: string; path: string; authorization: string | null; body: string; headerNames: string[] }
type Send = (status: number, body: unknown, headers?: Record<string, string>) => void

const testBrand = (over: Partial<Store> = {}): Store => ({ id: 'st_test_brand', name: 'test_brand', test_mode: true, ...over })

function northwindNames(): string[] {
  const read = (path: string) => JSON.parse(readFileSync(path, 'utf8')) as any
  const ads = read('test/fixtures/google-ads/customer.json')
  const merchant = read('test/fixtures/google-merchant-center/account.json')
  const microsoft = read('test/fixtures/microsoft-ads/account.json')
  const pinterest = read('test/fixtures/pinterest-ads/ad-account.json')
  const reddit = read('test/fixtures/reddit-ads/account.json')
  const snap = read('test/fixtures/snapchat-ads/account.json')
  const tiktok = read('test/fixtures/tiktok-ads/advertiser-info.json')
  const linkedin = read('test/fixtures/linkedin-ads/account.json')
  return [
    ads.results[0].customer.descriptiveName as string,
    merchant.accountName as string,
    microsoft.Account.Name as string,
    pinterest.name as string,
    reddit.data.name as string,
    snap.adaccounts[0].adaccount.name as string,
    tiktok.data.list[0].name as string,
    linkedin.name as string,
  ]
}

let home: string
let browserLog: string
let closeServer: (() => Promise<void>) | null = null

function trapBrowser(dir: string) {
  const bin = join(dir, 'bin')
  const log = join(dir, 'opened.txt')
  mkdirSync(bin)
  const script = `#!/bin/sh\necho "$1" >> ${JSON.stringify(log)}\n`
  for (const name of ['xdg-open', 'open', 'explorer']) {
    const file = join(bin, name)
    writeFileSync(file, script)
    chmodSync(file, 0o755)
  }
  return { bin, log }
}

beforeEach(() => {
  home = mkdtempSync(join(tmpdir(), 'lc-shopper-'))
  browserLog = trapBrowser(home).log
})

afterEach(async () => {
  if (closeServer) await closeServer()
  closeServer = null
  rmSync(home, { recursive: true, force: true })
})

function standIn(handle: (req: IncomingMessage, hit: Hit, send: Send) => void) {
  const hits: Hit[] = []
  const server = createServer((req, res: ServerResponse) => {
    let raw = ''
    req.on('data', (d) => (raw += d))
    req.on('end', () => {
      const hit: Hit = {
        method: req.method ?? 'GET',
        path: new URL(req.url ?? '/', 'http://x').pathname,
        authorization: typeof req.headers.authorization === 'string' ? req.headers.authorization : null,
        body: raw,
        headerNames: Object.keys(req.headers),
      }
      hits.push(hit)
      const send: Send = (status, body, headers = {}) => {
        res.writeHead(status, { 'content-type': 'application/json', ...headers })
        res.end(JSON.stringify(body))
      }
      handle(req, hit, send)
    })
  })
  return new Promise<{ url: string; hits: Hit[] }>((done) => {
    server.listen(0, '127.0.0.1', () => {
      const url = `http://127.0.0.1:${(server.address() as { port: number }).port}`
      closeServer = () =>
        new Promise((d) => {
          server.closeAllConnections()
          server.close(() => d())
        })
      done({ url, hits })
    })
  })
}

const posts = (hits: Hit[]) => hits.filter((h) => h.method === 'POST' && h.path === '/api/v1/shopper-runs')

const cli = (args: string[], env: Record<string, string> = {}, json = true) =>
  new Promise<{ status: number | null; stdout: string; stderr: string; json: () => any; error: () => any }>((done) => {
    const child = spawn(process.execPath, [resolve('node_modules', 'tsx', 'dist', 'cli.mjs'), resolve('src', 'cli.ts'), ...(json ? ['--format', 'json'] : []), ...args], {
      env: {
        ...process.env,
        LIFECYCLE_HOME: home,
        HOME: home,
        LIFECYCLE_NO_KEYCHAIN: '1',
        LIFECYCLE_NO_UPDATE_CHECK: '1',
        LIFECYCLE_CLOUD_TOKEN: '',
        COSMIC_CLOUD_TOKEN: '',
        LIFECYCLE_CLOUD_URL: '',
        SSH_CONNECTION: '',
        SSH_TTY: '',
        DISPLAY: ':99',
        WAYLAND_DISPLAY: '',
        PATH: `${join(home, 'bin')}:${process.env.PATH ?? ''}`,
        ...env,
      },
      stdio: ['ignore', 'pipe', 'pipe'],
    })
    let stdout = ''
    let stderr = ''
    child.stdout.on('data', (d) => (stdout += d))
    child.stderr.on('data', (d) => (stderr += d))
    child.on('close', (status) => done({ status, stdout, stderr, json: () => JSON.parse(stdout), error: () => JSON.parse(stderr.trim().split('\n').pop()!) }))
  })

const signed = (url: string) => ({ COSMIC_CLOUD_TOKEN: TOKEN, LIFECYCLE_CLOUD_URL: url })

function storeThen(store: Store, handle: (hit: Hit, send: Send) => void) {
  return standIn((_req, hit, send) => {
    if (hit.authorization !== `Bearer ${TOKEN}`) return send(401, { error: { code: 'unauthorized', message: 'No.' } })
    if (hit.method === 'GET' && hit.path === '/api/v1/store') return send(200, { store, connections: [] })
    if (hit.method === 'GET' && hit.path === '/api/v1/me') return send(200, { store, person: { email: null, name: null }, role: 'owner', role_label: 'Owner' })
    return handle(hit, send)
  })
}

describe('cosmic shopper, first slice', () => {
  it('case 1 not signed in exits not_logged_in and sends no Authorization', async () => {
    const cloud = await standIn((_req, _hit, send) => send(500, { error: { code: 'cloud_error', message: 'should not be called' } }))
    const out = await cli(['shopper', 'run'], { LIFECYCLE_CLOUD_URL: cloud.url })
    expect(out.status).toBe(1)
    expect(out.error()).toMatchObject({ code: 'not_logged_in', next: 'cosmic login' })
    expect(cloud.hits.filter((h) => h.authorization)).toEqual([])
    expect(cloud.hits).toEqual([])
    expect(out.stdout + out.stderr).not.toContain(TOKEN)
  }, 30_000)

  it('case 2 route missing is not_built after one POST and no retry', async () => {
    const cloud = await storeThen(testBrand(), (hit, send) => {
      if (hit.method === 'POST' && hit.path === '/api/v1/shopper-runs') return send(404, { error: { code: 'not_found', message: 'No such route.' } })
      return send(404, { error: { code: 'not_found', message: 'No such route.' } })
    })
    const out = await cli(['shopper', 'run'], signed(cloud.url))
    expect(out.status).toBe(1)
    expect(out.error().code).toBe('not_built')
    expect(posts(cloud.hits)).toHaveLength(1)
    expect(JSON.parse(posts(cloud.hits)[0]!.body)).toEqual({ mode: 'test' })
  }, 30_000)

  it('case 3 a store other than test_brand is refused and a command-line store id is not sent', async () => {
    const names = northwindNames()
    expect(names).toContain('Northwind Goods')
    for (const name of names) {
      const cloud = await storeThen(testBrand({ id: name, name, test_mode: true }), (hit, send) => {
        if (hit.method === 'POST') return send(201, { id: RUN_ID, status: 'proposed', approval_url: 'http://127.0.0.1/should-not' })
        return send(404, { error: { code: 'not_found', message: 'No such route.' } })
      })
      const out = await cli(['shopper', 'run'], signed(cloud.url))
      expect(out.status, name).toBe(1)
      expect(out.error().code, name).toBe('not_test_store')
      expect(out.error().next, name).toBe('cosmic reconcile')
      expect(posts(cloud.hits), name).toEqual([])
      expect(out.stdout + out.stderr).not.toContain(TOKEN)
      await closeServer!()
      closeServer = null
    }
    const cloud = await storeThen(testBrand(), () => undefined)
    const flagged = await cli(['shopper', 'run', '--store', 'Northwind Goods'], signed(cloud.url))
    expect(flagged.status).not.toBe(0)
    expect(posts(cloud.hits)).toEqual([])
    const approve = await cli(['shopper', 'run', '--approve'], signed(cloud.url))
    expect(approve.status).not.toBe(0)
    expect(posts(cloud.hits)).toEqual([])
    expect(approve.stdout + approve.stderr).not.toContain(TOKEN)
  }, 60_000)

  it('case 3 a store that is not a test store is refused', async () => {
    for (const store of [testBrand({ test_mode: false }), testBrand({ live: true }), testBrand({ test_mode: undefined })]) {
      const cloud = await storeThen(store, (hit, send) => {
        if (hit.method === 'POST') return send(201, { id: RUN_ID, status: 'proposed', approval_url: 'http://127.0.0.1/should-not' })
        return send(404, { error: { code: 'not_found', message: 'No such route.' } })
      })
      const out = await cli(['shopper', 'run'], signed(cloud.url))
      expect(out.status).toBe(1)
      expect(out.error().code).toBe('not_test_store')
      expect(out.error().next).toBe('cosmic reconcile')
      expect(posts(cloud.hits)).toEqual([])
      await closeServer!()
      closeServer = null
    }
  }, 30_000)

  it('case 28 a Northwind display name used as the store id is refused', async () => {
    const name = northwindNames()[0]!
    const cloud = await storeThen(testBrand({ id: name, name: 'test_brand', test_mode: true }), (hit, send) => {
      if (hit.method === 'POST') return send(201, { id: RUN_ID, status: 'proposed', approval_url: 'http://127.0.0.1/should-not' })
      return send(404, { error: { code: 'not_found', message: 'No such route.' } })
    })
    const out = await cli(['shopper', 'run'], signed(cloud.url))
    expect(out.status).toBe(1)
    expect(out.error()).toMatchObject({ code: 'not_test_store', next: 'cosmic reconcile' })
    expect(posts(cloud.hits)).toEqual([])
    expect(existsSync(browserLog)).toBe(false)
  }, 30_000)

  it('case 5 jobs switch off prints the JOBS_OFF sentence and does not open a screen', async () => {
    const cloud = await storeThen(testBrand(), (hit, send) => {
      if (hit.method === 'POST' && hit.path === '/api/v1/shopper-runs') return send(200, { ok: false, message: JOBS_OFF })
      return send(404, { error: { code: 'not_found', message: 'No such route.' } })
    })
    const out = await cli(['shopper', 'run'], signed(cloud.url), false)
    expect(out.status).toBe(1)
    expect(out.stdout + out.stderr).toContain(JOBS_OFF)
    expect(out.stdout + out.stderr).not.toMatch(/recording/i)
    expect(posts(cloud.hits)).toHaveLength(1)
    expect(cloud.hits.some((h) => /screen|recording|computer/.test(h.path))).toBe(false)
    expect(existsSync(browserLog)).toBe(false)
  }, 30_000)

  it('case 7 a declined run says nothing happened on the screen and exits 3', async () => {
    const cloud = await storeThen(testBrand(), (hit, send) => {
      if (hit.method === 'GET' && hit.path === `/api/v1/shopper-runs/${RUN_ID}`) {
        return send(200, { id: RUN_ID, status: 'declined', checks: [], recording_url: null })
      }
      return send(404, { error: { code: 'not_found', message: 'No such route.' } })
    })
    const out = await cli(['shopper', 'status', RUN_ID], signed(cloud.url))
    expect(out.status).toBe(3)
    expect(out.json().status).toBe('declined')
    expect(out.json().message).toBe(SCREEN_UNTOUCHED)
    expect(out.stdout).toContain(SCREEN_UNTOUCHED)
    expect(out.json().trust.line).not.toMatch(/Numbers passed/)
    expect(out.json().trust.status).not.toBe('passed')
  }, 30_000)

  it('case 8 cancel while proposed exits 3 and a second cancel is a no-op', async () => {
    let decisions = 0
    let status = 'proposed'
    const cloud = await storeThen(testBrand(), (hit, send) => {
      if (hit.method === 'POST' && hit.path === `/api/v1/shopper-runs/${RUN_ID}/cancel`) {
        if (status === 'proposed') {
          status = 'declined'
          decisions += 1
        }
        return send(200, { id: RUN_ID, status: 'declined' })
      }
      return send(404, { error: { code: 'not_found', message: 'No such route.' } })
    })
    const first = await cli(['shopper', 'cancel', RUN_ID], signed(cloud.url), false)
    const second = await cli(['shopper', 'cancel', RUN_ID], signed(cloud.url), false)
    expect(first.status).toBe(3)
    expect(second.status).toBe(3)
    expect(first.stdout).toContain(SCREEN_UNTOUCHED)
    expect(second.stdout).toContain(SCREEN_UNTOUCHED)
    expect(first.stderr).not.toMatch(/Error|TypeError/)
    expect(second.stderr).not.toMatch(/Error|TypeError/)
    expect(decisions).toBe(1)
    expect(status).toBe('declined')
  }, 30_000)

  it('case 23 json and no-browser print the approval address and do not open a browser', async () => {
    const cloud = await storeThen(testBrand(), (hit, send) => {
      if (hit.method === 'POST' && hit.path === '/api/v1/shopper-runs') {
        return send(200, { id: RUN_ID, status: 'proposed', approval_url: `${cloud.url}/shopper/approve/${RUN_ID}` })
      }
      return send(404, { error: { code: 'not_found', message: 'No such route.' } })
    })
    const asJson = await cli(['shopper', 'run'], signed(cloud.url), true)
    expect(asJson.status).toBe(0)
    expect(asJson.json().id).toBe(RUN_ID)
    expect(asJson.json().approvalUrl).toBe(`${cloud.url}/shopper/approve/${RUN_ID}`)
    expect(asJson.json().actions).toEqual(['Approve', 'Cancel'])
    expect(asJson.json().store).toEqual({ name: 'test_brand', testStore: true })
    expect(asJson.json().steps.at(-1)).toBe('stop before payment')
    expect(asJson.stdout).toContain('Approve')
    expect(asJson.stdout).toContain('Cancel')
    expect(JSON.parse(posts(cloud.hits)[0]!.body)).toEqual({ mode: 'test' })
    expect(posts(cloud.hits)[0]!.body).not.toContain('store')
    expect(posts(cloud.hits)[0]!.headerNames.some((h) => h.toLowerCase().includes('store'))).toBe(false)

    const quiet = await cli(['shopper', 'run', '--no-browser'], signed(cloud.url), false)
    expect(quiet.status).toBe(0)
    expect(quiet.stdout).toContain(`${cloud.url}/shopper/approve/${RUN_ID}`)
    expect(quiet.stdout).toContain('test_brand')
    expect(quiet.stdout).toContain('stop before payment')
    expect(quiet.stdout).toContain('Approve')
    expect(quiet.stdout).toContain('Cancel')
    expect(quiet.stdout.toLowerCase()).toContain('test store')

    const plain = await cli(['shopper', 'run'], signed(cloud.url), false)
    expect(plain.status).toBe(0)
    expect(plain.stdout).toContain(`${cloud.url}/shopper/approve/${RUN_ID}`)
    expect(existsSync(browserLog)).toBe(false)
    expect(posts(cloud.hits)).toHaveLength(3)
  }, 30_000)

  it('case 27 a 429 does not create a second task', async () => {
    const cloud = await storeThen(testBrand(), (hit, send) => {
      if (hit.method === 'POST' && hit.path === '/api/v1/shopper-runs') {
        return send(429, { error: { code: 'rate_limited', message: 'Too many calls.', retry_after_seconds: 30 } }, { 'retry-after': '30' })
      }
      return send(404, { error: { code: 'not_found', message: 'No such route.' } })
    })
    const out = await cli(['shopper', 'run'], signed(cloud.url))
    expect(out.status).toBe(1)
    expect(out.error().code).toBe('rate_limited')
    expect(posts(cloud.hits)).toHaveLength(1)
    expect(out.stdout + out.stderr).not.toContain(TOKEN)
  }, 30_000)

  it('case 27 a 401 exits unauthorized and does not send the token again', async () => {
    const cloud = await storeThen(testBrand(), (hit, send) => {
      if (hit.method === 'POST' && hit.path === '/api/v1/shopper-runs') {
        return send(401, { error: { code: 'unauthorized', message: `refused ${TOKEN}` } })
      }
      return send(404, { error: { code: 'not_found', message: 'No such route.' } })
    })
    const out = await cli(['shopper', 'run'], signed(cloud.url))
    expect(out.status).toBe(1)
    expect(out.error().code).toBe('unauthorized')
    expect(out.error().next).toContain('cosmic login')
    expect(posts(cloud.hits)).toHaveLength(1)
    expect(cloud.hits.filter((h) => h.authorization === `Bearer ${TOKEN}`).length).toBe(2)
    expect(out.stdout + out.stderr).not.toContain(TOKEN)
  }, 30_000)

  it('case 24 a cancelled run is not a pass', async () => {
    const cloud = await storeThen(testBrand(), (hit, send) => {
      if (hit.method === 'GET' && hit.path === `/api/v1/shopper-runs/${RUN_ID}`) {
        return send(200, { id: RUN_ID, status: 'declined', payment_reached: false, checks: [] })
      }
      return send(404, { error: { code: 'not_found', message: 'No such route.' } })
    })
    const out = await cli(['shopper', 'status', RUN_ID], signed(cloud.url))
    expect(out.status).toBe(3)
    expect(out.json().trust.line).not.toMatch(/Numbers passed/)
    expect(out.json().trust.status).not.toBe('passed')
    const order = out.json().checks.find((c: { name: string }) => c.name === 'order_id')
    expect(order).toMatchObject({ value: null, source: ORDER_SOURCE, status: 'skipped' })
  }, 30_000)

  it('case 24 every check skipped or unchecked is not a pass', async () => {
    const skipped = await storeThen(testBrand(), (hit, send) => {
      if (hit.method === 'GET' && hit.path === `/api/v1/shopper-runs/${RUN_ID}`) {
        return send(200, {
          id: RUN_ID,
          status: 'done',
          payment_reached: false,
          recording_url: `${skipped.url}/computer/recording?task=ctask_skip`,
          checks: [
            { name: 'stopped_before_payment', value: null, source: 'not read', status: 'skipped' },
            { name: 'pages_seen', value: null, source: 'not read', status: 'skipped' },
          ],
        })
      }
      return send(404, { error: { code: 'not_found', message: 'No such route.' } })
    })
    const skipOut = await cli(['shopper', 'status', RUN_ID], signed(skipped.url))
    expect(skipOut.status).toBe(3)
    expect(skipOut.json().trust.line).not.toMatch(/Numbers passed/)
    expect(skipOut.json().trust.status).toBe('unchecked')
    await closeServer!()
    closeServer = null

    const unchecked = await storeThen(testBrand(), (hit, send) => {
      if (hit.method === 'GET' && hit.path === `/api/v1/shopper-runs/${RUN_ID}`) {
        return send(200, {
          id: RUN_ID,
          status: 'done',
          payment_reached: false,
          recording_url: `${unchecked.url}/computer/recording?task=ctask_none`,
          checks: [{ name: 'stopped_before_payment', value: null, source: 'not read', status: 'unchecked' }],
        })
      }
      return send(404, { error: { code: 'not_found', message: 'No such route.' } })
    })
    const none = await cli(['shopper', 'status', RUN_ID], signed(unchecked.url))
    expect(none.status).toBe(3)
    expect(none.json().trust.line).not.toMatch(/Numbers passed/)
    expect(none.json().checks.some((c: { status: string }) => c.status === 'unchecked')).toBe(true)
  }, 30_000)

  it('case 25 a number with no source or no status is not a result', async () => {
    const missingSource = await storeThen(testBrand(), (hit, send) => {
      if (hit.method === 'GET' && hit.path === `/api/v1/shopper-runs/${RUN_ID}`) {
        return send(200, {
          id: RUN_ID,
          status: 'done',
          payment_reached: false,
          checks: [{ name: 'stopped_before_payment', value: true, source: null, status: 'pass' }],
        })
      }
      return send(404, { error: { code: 'not_found', message: 'No such route.' } })
    })
    const noSource = await cli(['shopper', 'status', RUN_ID], signed(missingSource.url))
    expect(noSource.status).toBe(1)
    expect(noSource.error().code).toBe('not_a_result')
    expect(noSource.error().error).toMatch(/no source/)
    expect(noSource.stdout).not.toMatch(/Numbers passed/)
    await closeServer!()
    closeServer = null

    const missingStatus = await storeThen(testBrand(), (hit, send) => {
      if (hit.method === 'GET' && hit.path === `/api/v1/shopper-runs/${RUN_ID}`) {
        return send(200, {
          id: RUN_ID,
          status: 'done',
          payment_reached: false,
          recording_url: `${missingStatus.url}/computer/recording?task=ctask_bad`,
          checks: [{ name: 'stopped_before_payment', value: true, source: 'step 2, checkout, 2026-12-11T00:00:00.000Z', status: null }],
        })
      }
      return send(404, { error: { code: 'not_found', message: 'No such route.' } })
    })
    const noStatus = await cli(['shopper', 'status', RUN_ID], signed(missingStatus.url))
    expect(noStatus.status).toBe(1)
    expect(noStatus.error().code).toBe('not_a_result')
    expect(noStatus.error().error).toMatch(/no status/)
    expect(noStatus.stdout + noStatus.stderr).not.toMatch(/Numbers passed/)
  }, 30_000)

  it('case 22 shopper stdout and stderr do not print the workspace token', async () => {
    const cloud = await storeThen(testBrand(), (hit, send) => {
      if (hit.method === 'POST' && hit.path === '/api/v1/shopper-runs') {
        return send(200, { id: RUN_ID, status: 'proposed', approval_url: `${cloud.url}/shopper/approve/${RUN_ID}?echo=${TOKEN}` })
      }
      if (hit.method === 'GET' && hit.path === `/api/v1/shopper-runs/${RUN_ID}`) {
        return send(200, {
          id: RUN_ID,
          status: 'done',
          payment_reached: false,
          recording_url: `${cloud.url}/computer/recording?task=ctask_test&echo=${TOKEN}`,
          frame: TOKEN,
          checks: [{ name: 'stopped_before_payment', value: true, source: `step 4, checkout, echoed ${TOKEN}`, status: 'pass' }],
        })
      }
      return send(404, { error: { code: 'not_found', message: 'No such route.' } })
    })
    const who = await cli(['whoami'], signed(cloud.url))
    expect(who.status, who.stdout + who.stderr).toBe(0)
    expect(who.stdout + who.stderr).not.toContain(TOKEN)

    const run = await cli(['shopper', 'run', '--no-browser'], signed(cloud.url))
    expect(run.status).toBe(0)
    expect(run.stdout).toContain('/shopper/approve/')
    expect(run.stdout + run.stderr).not.toContain(TOKEN)
    expect(run.stdout).toContain('[token]')

    const status = await cli(['shopper', 'status', RUN_ID], signed(cloud.url))
    expect(status.status).toBe(0)
    expect(status.stdout).toContain('stopped_before_payment')
    expect(status.stdout).toContain('recording')
    expect(status.stdout + status.stderr).not.toContain(TOKEN)
    expect(status.stdout).not.toContain('"frame"')
    const pasted = await cli(['shopper', 'status', TOKEN], signed(cloud.url))
    expect(pasted.stdout + pasted.stderr).not.toContain(TOKEN)
    expect(cloud.hits.some((h) => h.path.includes(TOKEN))).toBe(false)
  }, 30_000)

  it('a failed check exits 1 and the trust line says not to trust the numbers', async () => {
    const cloud = await storeThen(testBrand(), (hit, send) => {
      if (hit.method === 'GET' && hit.path === `/api/v1/shopper-runs/${RUN_ID}`) {
        return send(200, {
          id: RUN_ID,
          status: 'done',
          payment_reached: true,
          recording_url: 'http://127.0.0.1/computer/recording?task=ctask_fail',
          checks: [{ name: 'stopped_before_payment', value: false, source: 'step 4, payment, 2026-12-11T00:00:00.000Z', status: 'fail' }],
        })
      }
      return send(404, { error: { code: 'not_found', message: 'No such route.' } })
    })
    const out = await cli(['shopper', 'status', RUN_ID], signed(cloud.url))
    expect(out.status).toBe(1)
    expect(out.json().trust.status).toBe('failed')
    expect(out.json().trust.line).toContain('DO NOT TRUST THESE NUMBERS YET')
    expect(out.json().trust.line).toContain('stopped_before_payment')
    expect(out.json().checks.find((c: { name: string }) => c.name === 'order_id')).toBeUndefined()
  }, 30_000)

  it('status prints each number with name, value, source and status, and does not invent an order id', async () => {
    const cloud = await storeThen(testBrand(), (hit, send) => {
      if (hit.method === 'GET' && hit.path === `/api/v1/shopper-runs/${RUN_ID}`) {
        return send(200, {
          id: RUN_ID,
          status: 'done',
          payment_reached: false,
          recording_url: `${cloud.url}/computer/recording?task=ctask_test`,
          frame: 'AAAAJPEG',
          checks: [{ name: 'stopped_before_payment', value: true, source: 'step 4, checkout, 2026-12-11T00:00:00.000Z', status: 'pass' }],
        })
      }
      return send(404, { error: { code: 'not_found', message: 'No such route.' } })
    })
    const out = await cli(['shopper', 'status', RUN_ID], signed(cloud.url))
    expect(out.status).toBe(0)
    const stop = out.json().checks.find((c: { name: string }) => c.name === 'stopped_before_payment')
    expect(stop).toEqual({ name: 'stopped_before_payment', value: true, source: 'step 4, checkout, 2026-12-11T00:00:00.000Z', status: 'pass' })
    const order = out.json().checks.find((c: { name: string }) => c.name === 'order_id')
    expect(order).toEqual({ name: 'order_id', value: null, source: ORDER_SOURCE, status: 'skipped' })
    expect(out.json().recordingUrl).toBe(`${cloud.url}/computer/recording?task=ctask_test`)
    expect(out.json().trust.line).toMatch(/Numbers passed reconciliation/)
    expect(out.stdout).not.toContain('AAAAJPEG')
    for (const check of out.json().checks) {
      expect(check.name).toEqual(expect.any(String))
      expect(check).toHaveProperty('value')
      expect(typeof check.source).toBe('string')
      expect(check.source.length).toBeGreaterThan(0)
      expect(['pass', 'warn', 'fail', 'skipped', 'unchecked']).toContain(check.status)
    }
  }, 30_000)
})
