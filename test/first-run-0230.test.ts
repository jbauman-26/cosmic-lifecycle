import { describe, expect, it } from 'vitest'
import { spawn, spawnSync } from 'node:child_process'
import { createServer } from 'node:http'
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { AGENT_PROMPT, DOC_TOPICS, DOCS } from '../src/docs.js'
import { EASY_SETUP } from '../src/sources-catalog.js'
import { WAITLIST_URL } from '../src/cloud.js'

// Audit 2026-11-30, section 6 items 1 to 4, 24 and 34: what a new user sees first. Each case runs the built CLI.

const cosmic = (home: string, args: string[], cwd = process.cwd()) => {
  const r = spawnSync(process.execPath, [join(process.cwd(), 'dist/cli.js'), ...args], {
    cwd,
    env: { ...process.env, LIFECYCLE_HOME: home, LIFECYCLE_NO_KEYCHAIN: '1', LIFECYCLE_NO_UPDATE_CHECK: '1', LIFECYCLE_WORKSPACE: '', LIFECYCLE_CLOUD_TOKEN: '', COSMIC_CLOUD_TOKEN: '', LIFECYCLE_CLOUD_URL: '' },
    encoding: 'utf8',
    input: '',
  })
  return { out: r.stdout, err: r.stderr, code: r.status }
}
const fresh = () => mkdtempSync(join(tmpdir(), 'cosmic-0230-'))
const BANNED = /test store|dev store|test mode|sample data|demo data|invented|recorded answers/i

describe('first run for a new user', { timeout: 60_000 }, () => {
  it('bare cosmic exits 0 and prints a 5-line Start here block before the help', () => {
    const r = cosmic(fresh(), [])
    expect(r.code).toBe(0)
    const lines = r.out.split('\n')
    expect(lines[0]).toBe('Start here:')
    expect(lines.slice(0, 5).join('\n')).toContain('cosmic docs quickstart')
    expect(lines[5]).toBe('')
    expect(r.out).toContain('Usage: cosmic')
  })

  it('quickstart opens with three steps for a person, then marks the agent playbook', () => {
    const q = DOCS.quickstart
    const split = q.indexOf('Everything below is for your AI agent.')
    expect(q.startsWith('# Starstead CLI quickstart')).toBe(true)
    expect(split).toBeGreaterThan(0)
    const human = q.slice(0, split)
    expect(human).toMatch(/1\. [\s\S]*2\. [\s\S]*3\. /)
    expect(human).toContain('cosmic sources import NAME --csv FILE')
    expect(human).toContain('lifecycle-dashboard.html')
    expect(human).toContain(AGENT_PROMPT)
    expect(q.indexOf('# Starstead CLI: agent setup playbook')).toBeGreaterThan(split)
    expect(q).not.toMatch(BANNED)
  })

  it('uses one wording of the agent prompt everywhere', () => {
    expect(EASY_SETUP).toContain(`"${AGENT_PROMPT}"`)
    expect(DOCS.quickstart).not.toContain('Set up Starstead CLI by following')
    expect(readFileSync('llms.txt', 'utf8')).toContain(AGENT_PROMPT)
  })

  it('the no-key step works right after init: a CSV of daily totals imports', () => {
    const home = fresh()
    expect(cosmic(home, ['init', '--type', 'shopify']).code).toBe(0)
    const csv = join(home, 'totals.csv')
    writeFileSync(csv, 'date,orders,revenue\n2026-11-01,3,120\n2026-11-02,5,200\n')
    const r = cosmic(home, ['sources', 'import', 'shop', '--csv', csv])
    expect(r.code).toBe(0)
    expect(r.out).toContain('Imported 2 days')
  })

  it('dashboard says the full path of the file it wrote', () => {
    const home = fresh()
    const dir = fresh()
    expect(cosmic(home, ['init', '--type', 'shopify']).code).toBe(0)
    const r = cosmic(home, ['dashboard'], dir)
    expect(r.code).toBe(0)
    expect(r.out).toMatch(/Wrote \/\S+lifecycle-dashboard\.html\. It stays on this machine\./)
  })

  it('login with no token says Cloud is by invitation and links the waitlist the README uses', async () => {
    expect(readFileSync('README.md', 'utf8')).toContain(WAITLIST_URL)
    // A local stand-in for Cloud's device start, so the test never reaches the real Cloud.
    const server = createServer((_req, res) => {
      res.writeHead(200, { 'content-type': 'application/json' })
      res.end(JSON.stringify({ device_code: 'ccd_test', user_code: 'BCDF-GHJK', verification_uri: 'http://127.0.0.1/device', verification_uri_complete: 'http://127.0.0.1/device?code=BCDF-GHJK', expires_in: 600, interval: 5 }))
    })
    await new Promise<void>((d) => server.listen(0, '127.0.0.1', () => d()))
    const url = `http://127.0.0.1:${(server.address() as { port: number }).port}`
    const child = spawn(process.execPath, [join(process.cwd(), 'dist/cli.js'), 'login', '--url', url], {
      env: { ...process.env, LIFECYCLE_HOME: fresh(), LIFECYCLE_NO_KEYCHAIN: '1', LIFECYCLE_NO_UPDATE_CHECK: '1', LIFECYCLE_CLOUD_TOKEN: '', COSMIC_CLOUD_TOKEN: '', LIFECYCLE_CLOUD_URL: '' },
      stdio: ['ignore', 'pipe', 'pipe'],
    })
    let out = ''
    child.stdout.on('data', (b) => (out += b))
    child.stderr.on('data', (b) => (out += b))
    const code = await new Promise<number | null>((d) => child.on('close', d))
    server.close()
    const r = { code, out, err: '' }
    expect(r.code).toBe(0)
    expect(r.err + r.out).toContain('by invitation')
    expect(r.err + r.out).toContain(WAITLIST_URL)
  })

  it('help marks login, logout and cloud as beta', () => {
    const r = cosmic(fresh(), ['--help'])
    expect(r.out).toMatch(/login[^\n]*\(beta\)/)
    expect(r.out).toMatch(/logout[^\n]*\(beta\)/)
    expect(r.out).toMatch(/cloud[^\n]*\(beta\)/)
  })

  it('docs with no topic lists every topic, quickstart first, and the agents page is not called Lifecycle', () => {
    const r = cosmic(fresh(), ['docs'])
    expect(r.code).toBe(0)
    expect(r.out).toMatch(/^Topics/)
    for (const t of Object.keys(DOCS)) {
      expect(DOC_TOPICS[t], t).toBeTruthy()
      expect(r.out).toContain(`  ${t}`)
    }
    expect(r.out.indexOf('quickstart')).toBeLessThan(r.out.indexOf('setup '))
    expect(DOCS.agents.startsWith('# Starstead CLI for agents')).toBe(true)
    expect(cosmic(fresh(), ['docs', 'agents']).out).toContain('# Starstead CLI for agents')
  })

  it('logout when never logged in says so instead of "Logged out"', () => {
    const r = cosmic(fresh(), ['logout'])
    expect(r.code).toBe(0)
    expect(r.out).toContain('was not logged in')
    expect(r.out).not.toContain('Logged out')
    expect(JSON.parse(cosmic(fresh(), ['--format', 'json', 'logout']).out)).toMatchObject({ wasLoggedIn: false, tokenRemoved: false })
  })

  it('a group typed alone shows its commands and exits 0; a mistyped one still fails', () => {
    const r = cosmic(fresh(), ['cloud'])
    expect(r.code).toBe(0)
    expect(r.out).toContain('Usage: cosmic cloud')
    expect(r.out).toContain('status')
    const bad = cosmic(fresh(), ['cloud', 'bogus'])
    expect(bad.code).toBe(1)
    expect(bad.err + bad.out).toContain('Unknown cloud command: bogus.')
    expect(cosmic(fresh(), ['metrics']).code).toBe(0)
  })
})
