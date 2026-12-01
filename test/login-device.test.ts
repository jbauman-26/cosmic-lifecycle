import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { spawn } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, rmSync, statSync } from 'node:fs'
import { createServer, type Server } from 'node:http'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { chosenCloudUrl, cloudToken, DEFAULT_CLOUD_URL, startDeviceLogin, waitForDeviceLogin } from '../src/cloud.js'
import { CliError } from '../src/errors.js'
import { credentialsPath, deleteSecret, getSecret, setSecret } from '../src/secrets.js'
import { setSetting } from '../src/config.js'

// Audit items 11 to 14: device sign-in against Cloud's existing flow, a 0600 token file where there is
// no keychain, COSMIC_CLOUD_TOKEN, and whoami. The Cloud here is a local server with Cloud's shapes.
const TOKEN = 'cck_0123456789ab_device-token-for-tests-only-00000000000000000'
const DEVICE = 'ccd_0123456789ab_device-code-for-tests-only-000000000000000000'

type Mock = { url: string; polls: number; answers: (string | number)[]; started: number; close: () => Promise<void> }
let servers: Server[] = []
let home: string

// answers: one per poll, a status word or an HTTP status number. The last one repeats.
function mockCloud(answers: (string | number)[]): Promise<Mock> {
  const m = { url: '', polls: 0, answers, started: 0 } as Mock
  const server = createServer((req, res) => {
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
        return send(200, { device_code: DEVICE, user_code: 'BCDF-GHJK', verification_uri: `${m.url}/device`, verification_uri_complete: `${m.url}/device?code=BCDF-GHJK`, expires_in: 600, interval: 3 })
      }
      if (req.method === 'POST' && path === '/api/device/poll') {
        if (JSON.parse(raw || '{}').device_code !== DEVICE) return send(200, { status: 'expired' })
        const a = m.answers[Math.min(m.polls++, m.answers.length - 1)]!
        if (typeof a === 'number') return send(a, { error: { code: 'rate_limited', message: 'Slow down.' } })
        if (a === 'approved') return send(200, { status: 'approved', token: TOKEN, organization: { id: 'org', name: 'Example Co' }, store: { id: 'main', name: 'Main store' }, role: 'owner', email: 'owner@example.com' })
        return send(200, { status: a })
      }
      if (req.headers.authorization !== `Bearer ${TOKEN}`) return send(401, { error: { code: 'unauthorized', message: 'No.' } })
      if (path === '/api/v1/store') return send(200, { store: { id: 'main', name: 'Main store' }, connections: [] })
      if (path === '/api/v1/me') return send(200, { organization: { id: 'org', name: 'Example Co' }, store: { id: 'main', name: 'Main store' }, person: { email: 'owner@example.com', name: 'Owner' }, role: 'owner', role_label: 'Owner' })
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
  for (const s of servers) await new Promise((d) => s.close(() => d(null)))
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
const cli = (args: string[], env: Record<string, string> = {}) =>
  new Promise<{ status: number | null; stdout: string; stderr: string; json: () => any; error: () => any }>((done) => {
    const child = spawn(process.execPath, [resolve('node_modules', 'tsx', 'dist', 'cli.mjs'), resolve('src', 'cli.ts'), '--format', 'json', ...args], {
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
    expect(done.json()).toMatchObject({ loggedIn: true, url: m.url, store: { name: 'Main store' }, email: 'owner@example.com', tokenStorage: 'file', tokenFile: join(home, 'credentials.json') })
    expect(existsSync(join(home, 'device-login.json'))).toBe(false)
    expect(readFileSync(join(home, 'credentials.json'), 'utf8')).toContain(TOKEN)

    const who = await cli(['whoami'])
    expect(who.status, who.stderr).toBe(0)
    expect(who.json()).toEqual({ signedIn: true, url: m.url, tokenSource: 'file', email: 'owner@example.com', name: 'Owner', organization: 'Example Co', store: { id: 'main', name: 'Main store' }, role: 'Owner' })

    const out = await cli(['logout'])
    expect(out.json()).toMatchObject({ loggedOut: true, tokenRemoved: true, urlRemoved: true })
    expect(existsSync(join(home, 'credentials.json'))).toBe(false)
    expect((await cli(['whoami'])).status).toBe(1)
    expect([start, done, who, out].map((r) => r.stdout + r.stderr).join('')).not.toContain(TOKEN)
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
