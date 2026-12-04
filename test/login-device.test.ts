import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { spawn } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, rmSync, statSync } from 'node:fs'
import { createServer, type Server } from 'node:http'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { chosenCloudUrl, cloudToken, DEFAULT_CLOUD_URL, startDeviceLogin, tokenExpiry, waitForDeviceLogin, waitWords } from '../src/cloud.js'
import { CliError } from '../src/errors.js'
import { credentialsPath, deleteSecret, getSecret, setSecret } from '../src/secrets.js'
import { setSetting } from '../src/config.js'

// Audit items 11 to 14: device sign-in against Cloud's existing flow, a 0600 token file where there is
// no keychain, COSMIC_CLOUD_TOKEN, and whoami. The Cloud here is a local server with Cloud's shapes.
const TOKEN = 'cck_0123456789ab_device-token-for-tests-only-00000000000000000'
const DEVICE = 'ccd_0123456789ab_device-code-for-tests-only-000000000000000000'

type Mock = { url: string; polls: number; answers: (string | number)[]; started: number; requests: { method: string; path: string; authorization: string | null }[]; close: () => Promise<void> }
// token: the `token` object /store and /me return (null leaves it out, as an older Cloud does).
// revoke: how DELETE /api/v1/token answers: an HTTP status, or 'hang' to accept the connection and never answer.
// start429: answer POST /api/device/start with 429, this Retry-After header and this message.
type MockOpts = { token?: Record<string, unknown> | null; revoke?: number | 'hang'; start429?: { retryAfter?: string; message?: string } }
const EXPIRES = '2027-02-28T18:00:00.000Z'
const localDay = (iso: string) => {
  const d = new Date(iso)
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}
let servers: Server[] = []
let home: string

// answers: one per poll, a status word or an HTTP status number. The last one repeats.
function mockCloud(answers: (string | number)[], opts: MockOpts = {}): Promise<Mock> {
  const m = { url: '', polls: 0, answers, started: 0, requests: [] } as unknown as Mock
  const token = opts.token === undefined ? { id: 'tok_1', expires_at: EXPIRES, days_left: 88 } : opts.token
  const withToken = (body: Record<string, unknown>) => (token ? { ...body, token } : body)
  const server = createServer((req, res) => {
    m.requests.push({ method: req.method!, path: new URL(req.url!, 'http://x').pathname, authorization: req.headers.authorization ?? null })
    let raw = ''
    req.on('data', (d) => (raw += d))
    req.on('end', () => {
      const send = (status: number, body: unknown) => {
        res.writeHead(status, { 'content-type': 'application/json' })
        res.end(JSON.stringify(body))
      }
      const path = new URL(req.url!, 'http://x').pathname
      if (req.method === 'POST' && path === '/api/device/start') {
        m.started++
        if (opts.start429) {
          res.writeHead(429, { 'content-type': 'application/json', ...(opts.start429.retryAfter ? { 'retry-after': opts.start429.retryAfter } : {}) })
          return res.end(JSON.stringify({ error: { code: 'rate_limited', message: opts.start429.message ?? 'Too many sign-in starts.', retry_after_seconds: Number(opts.start429.retryAfter) || undefined } }))
        }
        return send(200, { device_code: DEVICE, user_code: 'BCDF-GHJK', verification_uri: `${m.url}/device`, verification_uri_complete: `${m.url}/device?code=BCDF-GHJK`, expires_in: 600, interval: 3 })
      }
      if (req.method === 'POST' && path === '/api/device/poll') {
        if (JSON.parse(raw || '{}').device_code !== DEVICE) return send(200, { status: 'expired' })
        const a = m.answers[Math.min(m.polls++, m.answers.length - 1)]!
        if (typeof a === 'number') {
          // A Retry-After on a poll does not change the CLI's wait: 5 seconds more, as for slow_down.
          res.writeHead(a, { 'content-type': 'application/json', 'retry-after': '30' })
          return res.end(JSON.stringify({ error: { code: 'rate_limited', message: 'Slow down.', retry_after_seconds: 30 } }))
        }
        if (a === 'approved') return send(200, { status: 'approved', token: TOKEN, organization: { id: 'org', name: 'Example Co' }, store: { id: 'main', name: 'Main store' }, role: 'owner', email: 'owner@example.com' })
        return send(200, { status: a })
      }
      if (req.headers.authorization !== `Bearer ${TOKEN}`) return send(401, { error: { code: 'unauthorized', message: 'No.' } })
      if (req.method === 'DELETE' && path === '/api/v1/token') {
        const r = opts.revoke ?? 204
        if (r === 'hang') return
        if (r === 204) {
          res.writeHead(204)
          return res.end()
        }
        if (r === 403) return send(403, { error: { code: 'mcp_only', message: 'MCP access ends on the MCP page.' } })
        if (r === 401) return send(401, { error: { code: 'unauthorized', message: 'No.' } })
        if (r === 404) return send(404, { error: { code: 'not_found', message: 'No such route.' } })
        return send(r, { error: { code: 'server_error', message: 'Something broke.' } })
      }
      if (path === '/api/v1/store') return send(200, withToken({ store: { id: 'main', name: 'Main store' }, connections: [] }))
      if (path === '/api/v1/me') return send(200, withToken({ organization: { id: 'org', name: 'Example Co' }, store: { id: 'main', name: 'Main store' }, person: { email: 'owner@example.com', name: 'Owner' }, role: 'owner', role_label: 'Owner' }))
      send(404, { error: { code: 'not_found', message: 'No such route.' } })
    })
  })
  servers.push(server)
  return new Promise((done) =>
    server.listen(0, '127.0.0.1', () => {
      m.url = `http://127.0.0.1:${(server.address() as { port: number }).port}`
      m.close = () => new Promise((d) => server.close(() => d()))
      done(m)
    }),
  )
}

const ENV_KEYS = ['LIFECYCLE_HOME', 'LIFECYCLE_NO_KEYCHAIN', 'LIFECYCLE_CLOUD_URL', 'LIFECYCLE_CLOUD_TOKEN', 'COSMIC_CLOUD_TOKEN']
beforeEach(() => {
  home = mkdtempSync(join(tmpdir(), 'lc-device-'))
  process.env.LIFECYCLE_HOME = home
  process.env.LIFECYCLE_NO_KEYCHAIN = '1'
})
afterEach(async () => {
  for (const s of servers) {
    s.closeAllConnections()
    await new Promise((d) => s.close(() => d(null)))
  }
  servers = []
  rmSync(home, { recursive: true, force: true })
  for (const k of ENV_KEYS) delete process.env[k]
})

const failure = async (p: Promise<unknown>) => p.then(() => 'no error', (e) => (e instanceof CliError ? e.code : String(e)))

describe('device sign-in', () => {
  const run = async (answers: (string | number)[], expiresAt = Date.now() + 600_000) => {
    const m = await mockCloud(answers)
    const waits: number[] = []
    const start = await startDeviceLogin(m.url)
    const result = waitForDeviceLogin(m.url, { ...start, expiresAt }, { sleep: async (ms) => void waits.push(ms) })
    return { m, start, waits, result }
  }

  it('starts with the code, both addresses and the server interval, and never needs the device code shown', async () => {
    const { start, result } = await run(['approved'])
    await result
    expect(start).toMatchObject({ deviceCode: DEVICE, userCode: 'BCDF-GHJK', expiresIn: 600, interval: 3 })
    expect(start.verificationUri).toMatch(/\/device$/)
    expect(start.verificationUriComplete).toMatch(/\/device\?code=BCDF-GHJK$/)
  })

  it('opens only addresses on the Cloud address itself, whatever the reply says', async () => {
    const reply = (verification_uri: string, verification_uri_complete: string) => async () =>
      new Response(JSON.stringify({ device_code: DEVICE, user_code: 'BCDF-GHJK', verification_uri, verification_uri_complete, expires_in: 600, interval: 5 }), { status: 200, headers: { 'content-type': 'application/json' } })
    const base = 'https://cloud.cosmicai.tech'
    for (const [uri, full] of [
      ['http://evil.example/device', 'https://attacker.example/phish?c=ABCD'],
      ['http://cloud.cosmicai.tech/device', 'javascript:alert(1)'],
      ['file:///etc/passwd', 'https://cloud.cosmicai.tech.evil.example/device'],
    ]) {
      const s = await startDeviceLogin(base, { fetch: reply(uri!, full!) as typeof fetch })
      expect(s.verificationUri).toBe(`${base}/device`)
      expect(s.verificationUriComplete).toBe(`${base}/device`)
    }
    const ok = await startDeviceLogin(base, { fetch: reply(`${base}/device`, `${base}/device?code=BCDF-GHJK`) as typeof fetch })
    expect(ok.verificationUriComplete).toBe(`${base}/device?code=BCDF-GHJK`)
  })

  it('returns the token on approval', async () => {
    const { result, waits } = await run(['approved'])
    expect(await result).toEqual({ token: TOKEN, organization: 'Example Co', store: 'Main store', role: 'owner', email: 'owner@example.com' })
    expect(waits).toEqual([])
  })

  it('waits the server interval while pending, then returns the token', async () => {
    const { result, waits, m } = await run(['pending', 'pending', 'approved'])
    expect((await result).token).toBe(TOKEN)
    expect(waits).toEqual([3000, 3000])
    expect(m.polls).toBe(3)
  })

  it('adds 5 seconds on slow_down and on a 429', async () => {
    const { result, waits } = await run(['slow_down', 429, 'pending', 'approved'])
    expect((await result).token).toBe(TOKEN)
    expect(waits).toEqual([8000, 13000, 13000])
  })

  it('stops on expiry, from the server or from the clock', async () => {
    expect(await failure((await run(['pending', 'expired'])).result)).toBe('login_expired')
    const late = await run(['pending'], Date.now() - 1)
    expect(await failure(late.result)).toBe('login_expired')
    expect(late.m.polls).toBe(0)
  })

  it('stops on denial', async () => {
    expect(await failure((await run(['pending', 'denied'])).result)).toBe('login_denied')
  })

  it('refuses an address that is not https before anything is sent', async () => {
    expect(await failure(startDeviceLogin('http://cloud.example.com'))).toBe('bad_url')
  })
})

describe('where the token is kept', () => {
  it('writes a 0600 file in a 0700 folder when there is no keychain, and removes it on delete', () => {
    setSecret('cloud-token', TOKEN)
    expect(credentialsPath()).toBe(join(home, 'credentials.json'))
    expect(statSync(credentialsPath()).mode & 0o777).toBe(0o600)
    expect(statSync(home).mode & 0o777).toBe(0o700)
    expect(getSecret('cloud-token')).toBe(TOKEN)
    expect(deleteSecret('cloud-token').removed).toBe(true)
    expect(existsSync(credentialsPath())).toBe(false)
    expect(getSecret('cloud-token')).toBeUndefined()
  })

  it('keeps other keys out of the file: they still need the environment', () => {
    expect(() => setSecret('klaviyo-read-key', 'pk_x')).toThrow(/No keychain here/)
    expect(existsSync(credentialsPath())).toBe(false)
  })

  it('lets COSMIC_CLOUD_TOKEN win over LIFECYCLE_CLOUD_TOKEN and the saved token', () => {
    setSecret('cloud-token', 'cck_saved')
    expect(cloudToken()).toBe('cck_saved')
    process.env.LIFECYCLE_CLOUD_TOKEN = 'cck_lifecycle'
    expect(cloudToken()).toBe('cck_lifecycle')
    process.env.COSMIC_CLOUD_TOKEN = 'cck_cosmic'
    expect(cloudToken()).toBe('cck_cosmic')
  })

  it('sends an env token alone to the public address, but never a saved token with no address', () => {
    setSecret('cloud-token', 'cck_saved')
    expect(chosenCloudUrl()).toBeNull()
    process.env.COSMIC_CLOUD_TOKEN = 'cck_cosmic'
    expect(chosenCloudUrl()).toBe(DEFAULT_CLOUD_URL)
    setSetting('cloud.url', 'https://saved.example.com')
    expect(chosenCloudUrl()).toBe('https://saved.example.com')
  })
})

// The real CLI in its own process, with no terminal, as an agent runs it.
const cli = (args: string[], env: Record<string, string> = {}, json = true) =>
  new Promise<{ status: number | null; stdout: string; stderr: string; json: () => any; error: () => any }>((done) => {
    const child = spawn(process.execPath, [resolve('node_modules', 'tsx', 'dist', 'cli.mjs'), resolve('src', 'cli.ts'), ...(json ? ['--format', 'json'] : []), ...args], {
      env: { ...process.env, LIFECYCLE_HOME: home, HOME: home, LIFECYCLE_NO_KEYCHAIN: '1', LIFECYCLE_NO_UPDATE_CHECK: '1', ...env },
      stdio: ['ignore', 'pipe', 'pipe'],
    })
    let stdout = ''
    let stderr = ''
    child.stdout.on('data', (d) => (stdout += d))
    child.stderr.on('data', (d) => (stderr += d))
    child.on('close', (status) => done({ status, stdout, stderr, json: () => JSON.parse(stdout), error: () => JSON.parse(stderr.trim().split('\n').pop()!) }))
  })

describe('cosmic login and whoami, through the real CLI', () => {
  it('prints the address, code and next step as JSON, finishes with --complete, and whoami never shows the token', async () => {
    const m = await mockCloud(['approved'])
    const signedOut = await cli(['whoami'])
    expect(signedOut.status).toBe(1)
    expect(signedOut.error()).toMatchObject({ code: 'not_logged_in' })

    const start = await cli(['login', '--url', m.url])
    expect(start.status, start.stderr).toBe(0)
    expect(start.json()).toMatchObject({ loggedIn: false, waiting: true, userCode: 'BCDF-GHJK', verificationUri: `${m.url}/device`, next: 'cosmic login --complete' })
    expect(start.stdout).not.toContain(DEVICE)
    expect(statSync(join(home, 'device-login.json')).mode & 0o777).toBe(0o600)

    const done = await cli(['login', '--complete'])
    expect(done.status, done.stderr).toBe(0)
    expect(done.json()).toMatchObject({ loggedIn: true, url: m.url, store: { name: 'Main store' }, email: 'owner@example.com', tokenStorage: 'file', tokenFile: join(home, 'credentials.json'), expiry: { reported: true, expiresAt: EXPIRES, date: localDay(EXPIRES), daysLeft: 88, renewSoon: false } })
    expect(existsSync(join(home, 'device-login.json'))).toBe(false)
    expect(readFileSync(join(home, 'credentials.json'), 'utf8')).toContain(TOKEN)

    const who = await cli(['whoami'])
    expect(who.status, who.stderr).toBe(0)
    expect(who.json()).toEqual({ signedIn: true, url: m.url, tokenSource: 'file', email: 'owner@example.com', name: 'Owner', organization: 'Example Co', store: { id: 'main', name: 'Main store' }, role: 'Owner', expiry: { reported: true, expiresAt: EXPIRES, date: localDay(EXPIRES), daysLeft: 88, renewSoon: false, text: `Expires ${localDay(EXPIRES)}` } })

    const out = await cli(['logout'])
    expect(out.status, out.stderr).toBe(0)
    expect(out.json()).toEqual({ loggedOut: true, wasLoggedIn: true, tokenRemoved: true, urlRemoved: true, revoked: true, alreadyInactive: false, revokeNote: 'The token was revoked, so it cannot be used anywhere.', tokenEnvStillSet: false, note: null })
    expect(m.requests.filter((r) => r.method === 'DELETE')).toEqual([{ method: 'DELETE', path: '/api/v1/token', authorization: `Bearer ${TOKEN}` }])
    expect(existsSync(join(home, 'credentials.json'))).toBe(false)
    const after = await cli(['whoami'])
    expect(after.status).toBe(1)
    expect(after.error()).toMatchObject({ code: 'not_logged_in' })
    expect([start, done, who, out, after].map((r) => r.stdout + r.stderr).join('')).not.toContain(TOKEN)
    expect([start, done, who, out, after].map((r) => r.stdout + r.stderr).join('')).not.toContain(DEVICE)
  }, 60_000)

  it('keeps --token-env working for automated runs', async () => {
    const m = await mockCloud(['pending'])
    const r = await cli(['login', '--url', m.url, '--token-env', 'MY_TOKEN'], { MY_TOKEN: TOKEN })
    expect(r.status, r.stderr).toBe(0)
    expect(r.json()).toMatchObject({ loggedIn: true, url: m.url, tokenStorage: 'file' })
    expect(m.started).toBe(0)
  }, 30_000)

  it('says no sign-in is waiting when --complete runs first', async () => {
    expect((await cli(['login', '--complete'])).error()).toMatchObject({ code: 'not_started' })
  }, 30_000)
})

// Queue 141: when the token ends. The server's date and days_left are what the CLI shows; it never counts days itself.
describe('token expiry', () => {
  const signIn = (url: string) => {
    setSecret('cloud-token', TOKEN)
    setSetting('cloud.url', url)
  }

  it('reads the server reply, and never works out days from this machine', () => {
    expect(tokenExpiry({ token: { id: 't', expires_at: EXPIRES, days_left: 30 } })).toEqual({ reported: true, expiresAt: EXPIRES, date: localDay(EXPIRES), daysLeft: 30, renewSoon: false, text: `Expires ${localDay(EXPIRES)}` })
    expect(tokenExpiry({ token: { id: 't', expires_at: EXPIRES, days_left: 14 } })).toMatchObject({ renewSoon: true, text: `Expires ${localDay(EXPIRES)}. Run cosmic login to renew it.` })
    // The date is far away, but the server says 5 days: the server wins.
    expect(tokenExpiry({ token: { id: 't', expires_at: '2099-01-01T00:00:00Z', days_left: 5 } })).toMatchObject({ renewSoon: true })
    expect(tokenExpiry({ token: { id: 't', expires_at: EXPIRES, days_left: -3 } })).toMatchObject({ daysLeft: 0, renewSoon: true })
    expect(tokenExpiry({ token: { id: 't', expires_at: EXPIRES, days_left: null } })).toMatchObject({ daysLeft: null, renewSoon: false })
    expect(tokenExpiry({ token: { id: 't', expires_at: null, days_left: null } })).toMatchObject({ reported: true, expiresAt: null, text: 'This token has no end date' })
    for (const reply of [{}, null, { token: 'x' }, { token: { expires_at: 'not a date' } }]) expect(tokenExpiry(reply)).toMatchObject({ reported: false, text: 'Expiry not reported by this Cloud' })
  })

  it('prints the same date in whoami and cloud status, as text and JSON', async () => {
    const m = await mockCloud(['pending'])
    signIn(m.url)
    const day = localDay(EXPIRES)
    const who = await cli(['whoami'])
    const status = await cli(['cloud', 'status'])
    expect(who.json().expiry).toMatchObject({ date: day, daysLeft: 88, renewSoon: false })
    expect(status.json().expiry).toMatchObject({ date: day, daysLeft: 88, renewSoon: false })
    const whoText = await cli(['whoami'], {}, false)
    const statusText = await cli(['cloud', 'status'], {}, false)
    for (const r of [whoText, statusText]) {
      expect(r.status, r.stderr).toBe(0)
      expect(r.stdout).toContain(`Token: Expires ${day}\n`)
      expect(r.stdout).not.toContain('renew')
      expect(r.stdout).not.toContain(TOKEN)
    }
  }, 60_000)

  it('warns with 5 days left and not with 30', async () => {
    const soon = await mockCloud(['pending'], { token: { id: 't', expires_at: EXPIRES, days_left: 5 } })
    signIn(soon.url)
    for (const args of [['whoami'], ['cloud', 'status']]) {
      const r = await cli(args, {}, false)
      expect(r.stdout, args.join(' ')).toContain(`Expires ${localDay(EXPIRES)}. Run cosmic login to renew it.`)
      expect((await cli(args)).json().expiry).toMatchObject({ daysLeft: 5, renewSoon: true })
    }
    const later = await mockCloud(['pending'], { token: { id: 't', expires_at: EXPIRES, days_left: 30 } })
    setSetting('cloud.url', later.url)
    for (const args of [['whoami'], ['cloud', 'status']]) {
      const r = await cli(args, {}, false)
      expect(r.stdout, args.join(' ')).toContain(`Expires ${localDay(EXPIRES)}`)
      expect(r.stdout, args.join(' ')).not.toContain('renew')
    }
  }, 60_000)

  it('says the token expired or was revoked on a 401, exits 1 and never prints the token', async () => {
    const m = await mockCloud(['pending'])
    setSetting('cloud.url', m.url)
    const wrong = 'cck_0123456789ab_this-one-was-revoked-000000000000000000000000'
    setSecret('cloud-token', wrong)
    const who = await cli(['whoami'])
    expect(who.status).toBe(1)
    expect(who.error()).toMatchObject({ code: 'unauthorized', error: 'Starstead Cloud refused the sign-in token. It has expired or was revoked.', next: 'Run cosmic login to sign in again.' })
    const status = await cli(['cloud', 'status'])
    expect(status.status).toBe(1)
    expect(status.json()).toMatchObject({ reachable: false, code: 'unauthorized', error: 'Starstead Cloud refused the sign-in token. It has expired or was revoked.' })
    const text = await cli(['cloud', 'status'], {}, false)
    expect(text.stdout).toContain('It has expired or was revoked.')
    expect(text.stdout).toContain('cosmic login')
    expect([who, status, text].map((r) => r.stdout + r.stderr).join('')).not.toContain(wrong)
  }, 60_000)

  it('still works with an older Cloud that does not report the expiry', async () => {
    const m = await mockCloud(['pending'], { token: null })
    signIn(m.url)
    const who = await cli(['whoami'])
    expect(who.status, who.stderr).toBe(0)
    expect(who.json()).toMatchObject({ signedIn: true, expiry: { reported: false, expiresAt: null, date: null, daysLeft: null, renewSoon: false } })
    const text = await cli(['cloud', 'status'], {}, false)
    expect(text.status, text.stderr).toBe(0)
    expect(text.stdout).toContain('Token: Expiry not reported by this Cloud')
  }, 60_000)
})

// Queue 142: logout revokes the token on Cloud, then removes the local copy whatever Cloud answered.
describe('cosmic logout revokes the token', () => {
  const signIn = (url: string) => {
    setSecret('cloud-token', TOKEN)
    setSetting('cloud.url', url)
  }
  const deletes = (m: Mock) => m.requests.filter((r) => r.method === 'DELETE')
  const settingsNote = 'Revoke it in Settings, Mac app access'

  it('treats a 401 as already not valid, not as a failure', async () => {
    const m = await mockCloud(['pending'], { revoke: 401 })
    signIn(m.url)
    const out = await cli(['logout'])
    expect(out.status, out.stderr).toBe(0)
    expect(out.json()).toMatchObject({ loggedOut: true, revoked: false, alreadyInactive: true, revokeNote: 'That token was already not valid.', tokenRemoved: true, urlRemoved: true })
    expect(deletes(m)).toHaveLength(1)
  }, 30_000)

  it('removes the local token and address against an older Cloud (404) and says to revoke it in Settings', async () => {
    const m = await mockCloud(['pending'], { revoke: 404 })
    signIn(m.url)
    const out = await cli(['logout'])
    expect(out.status, out.stderr).toBe(0)
    expect(out.json()).toMatchObject({ loggedOut: true, wasLoggedIn: true, tokenRemoved: true, urlRemoved: true, revoked: false, alreadyInactive: false, tokenEnvStillSet: false })
    expect(out.json().revokeNote).toBe('This Cloud does not support revoking a token yet, so the old token may still work. Revoke it in Settings, Mac app access.')
    expect(existsSync(credentialsPath())).toBe(false)
    expect(deletes(m)).toHaveLength(1)
    const text = await cli(['logout'], {}, false)
    expect(text.stdout).toBe('This machine was not logged in to Starstead Cloud. Nothing to remove.\n')
  }, 30_000)

  it('says an MCP token cannot be revoked here, and still removes it', async () => {
    const m = await mockCloud(['pending'], { revoke: 403 })
    signIn(m.url)
    const out = await cli(['logout'])
    expect(out.status, out.stderr).toBe(0)
    expect(out.json()).toMatchObject({ revoked: false, tokenRemoved: true })
    expect(out.json().revokeNote).toMatch(/MCP token.*MCP page/)
  }, 30_000)

  it('removes the local copy within 5 seconds on a 500 or when Cloud never answers, with exactly one request', async () => {
    for (const revoke of [500, 'hang'] as const) {
      const m = await mockCloud(['pending'], { revoke })
      signIn(m.url)
      const began = Date.now()
      const out = await cli(['logout'])
      const took = Date.now() - began
      expect(out.status, out.stderr).toBe(0)
      expect(out.json()).toMatchObject({ loggedOut: true, revoked: false, alreadyInactive: false, tokenRemoved: true, urlRemoved: true })
      expect(out.json().revokeNote).toBe(`The token could not be revoked just now, so it may still work. ${settingsNote}.`)
      expect(existsSync(credentialsPath())).toBe(false)
      expect(deletes(m), String(revoke)).toHaveLength(1)
      expect(m.requests, String(revoke)).toHaveLength(1)
      // 5 seconds for the answer, and a margin for starting the CLI in its own process.
      expect(took, String(revoke)).toBeLessThan(5_000 + 6_000)
      if (revoke === 'hang') expect(took).toBeGreaterThanOrEqual(4_900)
      expect(out.stdout + out.stderr).not.toContain(TOKEN)
    }
  }, 60_000)

  it('revokes a token that is only in COSMIC_CLOUD_TOKEN and says to unset the variable', async () => {
    const m = await mockCloud(['pending'])
    const env = { COSMIC_CLOUD_TOKEN: TOKEN, LIFECYCLE_CLOUD_URL: m.url }
    const out = await cli(['logout'], env)
    expect(out.status, out.stderr).toBe(0)
    expect(out.json()).toEqual({ loggedOut: true, wasLoggedIn: false, tokenRemoved: false, urlRemoved: false, revoked: true, alreadyInactive: false, revokeNote: 'The token was revoked, so it cannot be used anywhere.', tokenEnvStillSet: true, note: 'COSMIC_CLOUD_TOKEN still holds that token. It is now revoked, so unset the variable: unset COSMIC_CLOUD_TOKEN' })
    expect(deletes(m)).toEqual([{ method: 'DELETE', path: '/api/v1/token', authorization: `Bearer ${TOKEN}` }])
    expect(existsSync(credentialsPath())).toBe(false)
    const text = await cli(['logout'], { ...env }, false)
    expect(text.stdout).toContain('unset COSMIC_CLOUD_TOKEN')
    expect(out.stdout + out.stderr + text.stdout + text.stderr).not.toContain(TOKEN)
  }, 30_000)

  it('revokes the environment token and says a different saved token was removed but not revoked', async () => {
    const m = await mockCloud(['pending'])
    setSecret('cloud-token', 'cck_0123456789ab_an-older-saved-token-0000000000000000000000000')
    setSetting('cloud.url', m.url)
    const out = await cli(['logout'], { COSMIC_CLOUD_TOKEN: TOKEN })
    expect(out.status, out.stderr).toBe(0)
    expect(out.json()).toMatchObject({ loggedOut: true, revoked: true, tokenRemoved: true, urlRemoved: true, tokenEnvStillSet: true })
    expect(out.json().note).toContain('A different token was also saved on this machine. It was removed here but not revoked')
    expect(deletes(m)).toHaveLength(1)
    expect(out.stdout).not.toContain('older-saved-token')
  }, 30_000)

  it('sends nothing for a saved token with no saved address, never the public address, and still removes it', async () => {
    const m = await mockCloud(['pending'])
    setSecret('cloud-token', TOKEN)
    const out = await cli(['logout'])
    expect(out.status, out.stderr).toBe(0)
    expect(out.json()).toMatchObject({ revoked: false, tokenRemoved: true, urlRemoved: false, loggedOut: true })
    expect(out.json().revokeNote).toBe(`The token could not be revoked because no Cloud address was saved, so it may still work. ${settingsNote}.`)
    expect(m.requests).toHaveLength(0)
    expect(existsSync(credentialsPath())).toBe(false)
  }, 30_000)

  it('makes no request on a machine that was never signed in, and keeps the old message', async () => {
    const m = await mockCloud(['pending'])
    const out = await cli(['logout'])
    expect(out.json()).toEqual({ loggedOut: true, wasLoggedIn: false, tokenRemoved: false, urlRemoved: false, revoked: false, alreadyInactive: false, revokeNote: null, tokenEnvStillSet: false, note: null })
    const text = await cli(['logout'], {}, false)
    expect(text.stdout).toBe('This machine was not logged in to Starstead Cloud. Nothing to remove.\n')
    expect(m.requests).toHaveLength(0)
  }, 30_000)
})

// Queue 143: Cloud's rate limits on device sign-in. The CLI waits as told and never loops.
describe('sign-in rate limits', () => {
  it('uses the server Retry-After on a 429 from device start, through the real CLI, with no code or token shown', async () => {
    const m = await mockCloud(['pending'], { start429: { retryAfter: '42', message: 'Too many sign-in starts from this address for owner@example.com. Wait, then try again.' } })
    const r = await cli(['login', '--url', m.url])
    expect(r.status).toBe(1)
    expect(r.error()).toMatchObject({ code: 'rate_limited', next: 'Wait 42 seconds, then run cosmic login again.' })
    expect(r.error().error).not.toContain('owner@example.com')
    expect(r.stdout + r.stderr).not.toContain(DEVICE)
    expect(r.stdout + r.stderr).not.toContain(TOKEN)
    expect(r.stdout + r.stderr).not.toContain('@example.com')
    expect(m.started).toBe(1)
    expect(existsSync(join(home, 'device-login.json'))).toBe(false)
  }, 30_000)

  it('falls back to a plain wait when an older Cloud gives no Retry-After', async () => {
    const m = await mockCloud(['pending'], { start429: { message: '' } })
    const e = await startDeviceLogin(m.url).catch((x) => x as CliError)
    expect(e).toMatchObject({ code: 'rate_limited', message: 'Too many sign-in attempts from this network.', next: 'Wait up to an hour, then run cosmic login again.' })
    expect(m.started).toBe(1)
  })

  it('says long waits in minutes', () => {
    expect(waitWords(1)).toBe('1 second')
    expect(waitWords(42)).toBe('42 seconds')
    expect(waitWords(3600)).toBe('60 minutes')
  })

  it('makes one poll per wait on a 429 and ignores its Retry-After, adding 5 seconds', async () => {
    const m = await mockCloud([429, 429, 'approved'])
    const waits: number[] = []
    const start = await startDeviceLogin(m.url)
    const r = await waitForDeviceLogin(m.url, { ...start, expiresAt: Date.now() + 600_000 }, { sleep: async (ms) => void waits.push(ms) })
    expect(r.token).toBe(TOKEN)
    expect(waits).toEqual([8000, 13000])
    expect(m.polls).toBe(waits.length + 1)
  })
})
