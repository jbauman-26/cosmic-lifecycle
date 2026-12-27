import { describe, expect, it } from 'vitest'
import { spawn, spawnSync } from 'node:child_process'
import { existsSync, mkdtempSync, readdirSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

// Sprint 4: one page per documented command, checked against the built CLI.

const COMMANDS = ['demo', 'init', 'status', 'doctor', 'reconcile', 'metrics', 'mcp', 'docs', 'connect', 'sync', 'sources', 'workspace', 'schema', 'query'] as const
const CONNECT_SUBS = ['klaviyo', 'shopify', 'ga4', 'stripe', 'clickhouse', 'pipeline', 'meta', 'hubspot', 'google-ads', 'google-merchant-center', 'microsoft-ads', 'linkedin-ads', 'reddit-ads', 'snapchat-ads', 'tiktok-ads', 'pinterest-ads'] as const
const SOURCES_SUBS = ['catalog', 'list', 'import'] as const
const WORKSPACE_SUBS = ['show', 'list'] as const
const METRICS_SUBS = ['list', 'show', 'save', 'delete', 'run', 'candidates'] as const
const PAGES = COMMANDS.map((name) => join('docs', 'commands', `${name}.md`))
const INDEX = join('docs', 'commands', 'README.md')

const cosmic = (home: string, args: string[]) => {
  const r = spawnSync(process.execPath, [join(process.cwd(), 'dist/cli.js'), ...args], {
    env: {
      ...process.env,
      LIFECYCLE_HOME: home,
      LIFECYCLE_NO_KEYCHAIN: '1',
      LIFECYCLE_NO_UPDATE_CHECK: '1',
      LIFECYCLE_WORKSPACE: '',
      LIFECYCLE_CLOUD_TOKEN: '',
      COSMIC_CLOUD_TOKEN: '',
      LIFECYCLE_CLOUD_URL: '',
    },
    encoding: 'utf8',
    input: '',
  })
  return { out: r.stdout, err: r.stderr, code: r.status }
}
const fresh = () => mkdtempSync(join(tmpdir(), 'cosmic-cmd-docs-'))

const helpText = (args: string[]) => {
  const r = cosmic(fresh(), [...args, '--help'])
  expect(r.code, args.join(' ')).toBe(0)
  return `${r.out}\n${r.err}`
}

const flagsIn = (text: string) => [...text.matchAll(/--[a-z][a-z0-9-]*/g)].map((m) => m[0])

const BANNED_WORDS = /\b(beta|pilot|experimental|crew)\b/i
const DASHES = /[\u2013\u2014]/
const BANG = /!/
const EMOJI = /\p{Extended_Pictographic}/u
const VENDORS = /\b(openai|anthropic|grok bot|chatgpt|gemini)\b/i

describe('command docs', { timeout: 90_000 }, () => {
  it('has an index and one page per documented command, linked from the index and COMMANDS.md', () => {
    expect(existsSync(INDEX)).toBe(true)
    const index = readFileSync(INDEX, 'utf8')
    expect(readFileSync('docs/COMMANDS.md', 'utf8')).toContain('commands/README.md')
    for (const name of COMMANDS) {
      const page = join('docs', 'commands', `${name}.md`)
      expect(existsSync(page), page).toBe(true)
      expect(index, name).toContain(`${name}.md`)
    }
  })

  it('documents flags that the live CLI --help lists, and records that init --yes is unknown', () => {
    const globalHelp = helpText([])
    const sliceHelp = [
      globalHelp,
      ...COMMANDS.map((name) => helpText([name])),
      ...METRICS_SUBS.map((sub) => helpText(['metrics', sub])),
      ...CONNECT_SUBS.map((sub) => helpText(['connect', sub])),
      ...SOURCES_SUBS.map((sub) => helpText(['sources', sub])),
      ...WORKSPACE_SUBS.map((sub) => helpText(['workspace', sub])),
    ].join('\n')
    for (const name of COMMANDS) {
      const page = readFileSync(join('docs', 'commands', `${name}.md`), 'utf8')
      const commandHelp = helpText([name])
      expect(page, name).toContain(`cosmic ${name}`)
      for (const flag of new Set(flagsIn(page))) {
        if (flag === '--yes') {
          expect(helpText(['init']), `${name} ${flag}`).not.toContain('--yes')
          continue
        }
        expect(sliceHelp, `${name} documents ${flag}`).toContain(flag)
      }
      if (name === 'metrics') {
        for (const sub of METRICS_SUBS) {
          expect(page).toContain(`metrics ${sub}`)
          expect(commandHelp).toContain(sub)
        }
      }
      if (name === 'connect') {
        for (const sub of CONNECT_SUBS) {
          expect(page).toContain(`connect ${sub}`)
          expect(commandHelp).toContain(sub)
        }
      }
      if (name === 'sources') {
        for (const sub of SOURCES_SUBS) {
          expect(page).toContain(`sources ${sub}`)
          expect(commandHelp).toContain(sub)
        }
      }
      if (name === 'workspace') {
        for (const sub of WORKSPACE_SUBS) {
          expect(page).toContain(`workspace ${sub}`)
          expect(commandHelp).toContain(sub)
        }
      }
    }
    const yes = cosmic(fresh(), ['init', '--yes'])
    expect(yes.code).toBe(1)
    expect(`${yes.out}${yes.err}`).toMatch(/unknown option '--yes'/)
    expect(readFileSync('docs/commands/init.md', 'utf8')).toContain('init --yes')
  })

  it('runs the safe local commands on a temp home with the documented exit codes', () => {
    const empty = fresh()
    expect(cosmic(empty, ['demo', '--type', 'shopify']).code).toBe(0)
    expect(existsSync(join(empty, 'config.json'))).toBe(false)
    expect(cosmic(empty, ['status']).code).toBe(0)
    expect(cosmic(empty, ['doctor']).code).toBe(1)
    expect(cosmic(empty, ['reconcile']).code).toBe(1)
    expect(cosmic(empty, ['metrics', 'list']).code).toBe(0)

    const afterDemo = fresh()
    expect(cosmic(afterDemo, ['demo', '--type', 'shopify']).code).toBe(0)
    expect(cosmic(afterDemo, ['status']).out).toMatch(/Not set up/)
    expect(cosmic(afterDemo, ['doctor']).code).toBe(1)
    expect(cosmic(afterDemo, ['reconcile']).code).toBe(1)

    const ready = fresh()
    expect(cosmic(ready, ['init', '--type', 'shopify']).code).toBe(0)
    expect(existsSync(join(ready, 'config.json'))).toBe(true)
    expect(cosmic(ready, ['status']).code).toBe(0)
    expect(cosmic(ready, ['status']).out).toMatch(/Database: local/)
    expect(cosmic(ready, ['doctor']).code).toBe(1)
    expect(cosmic(ready, ['reconcile']).code).toBe(3)
    expect(cosmic(ready, ['metrics', 'list']).code).toBe(0)

    expect(readFileSync('docs/commands/doctor.md', 'utf8')).toMatch(/Fresh home \| 1/)
    expect(readFileSync('docs/commands/reconcile.md', 'utf8')).toMatch(/Fresh home \| 1/)
    expect(readFileSync('docs/commands/reconcile.md', 'utf8')).toMatch(/After `init --type shopify` \| 3/)
    expect(readFileSync('docs/commands/demo.md', 'utf8')).toMatch(/does not replace `init`/)

    expect(cosmic(empty, ['docs']).code).toBe(0)
    expect(cosmic(empty, ['docs', 'nope']).code).toBe(1)
    expect(cosmic(empty, ['sources']).code).toBe(0)
    expect(cosmic(empty, ['workspace', 'show']).code).toBe(0)
    expect(cosmic(empty, ['connect']).code).toBe(0)
    expect(cosmic(empty, ['sync']).code).toBe(1)
    expect(cosmic(empty, ['schema']).code).toBe(1)
    expect(cosmic(empty, ['query', 'SELECT 1']).code).toBe(1)
    expect(cosmic(ready, ['docs', 'quickstart']).code).toBe(0)
    expect(cosmic(ready, ['sources', 'list']).code).toBe(0)
    expect(cosmic(ready, ['workspace', 'show']).code).toBe(0)
    expect(cosmic(ready, ['schema']).code).toBe(0)
    expect(cosmic(ready, ['query', 'SELECT 1 AS n']).code).toBe(0)
    expect(cosmic(ready, ['sync']).code).toBe(1)
    expect(cosmic(ready, ['connect', 'klaviyo', '--key-env', 'QA_FAKE_KLAVIYO']).code).toBe(1)
    expect(readFileSync('docs/commands/sync.md', 'utf8')).toMatch(/Fresh home \| 1/)
    expect(readFileSync('docs/commands/schema.md', 'utf8')).toMatch(/Fresh home \| 1/)
    expect(readFileSync('docs/commands/query.md', 'utf8')).toMatch(/Fresh home \| 1/)
    expect(readFileSync('docs/commands/docs.md', 'utf8')).toMatch(/cosmic docs nope/)
  })

  it('records the live MCP handshake name from cosmic mcp', async () => {
    const home = fresh()
    const child = spawn(process.execPath, [join(process.cwd(), 'dist/cli.js'), 'mcp'], {
      env: {
        ...process.env,
        LIFECYCLE_HOME: home,
        LIFECYCLE_NO_KEYCHAIN: '1',
        LIFECYCLE_NO_UPDATE_CHECK: '1',
        LIFECYCLE_WORKSPACE: '',
      },
    })
    let out = ''
    child.stdout.on('data', (d) => { out += d })
    child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'command-docs', version: '0' } } })}\n`)
    for (let i = 0; i < 80 && !out.includes('"id":1'); i++) await new Promise((r) => setTimeout(r, 100))
    child.kill()
    const line = out.trim().split('\n').map((l) => JSON.parse(l)).find((m) => m.id === 1)
    expect(line.result.serverInfo.name).toBe('cosmic-lifecycle')
    expect(existsSync(join(home, 'config.json'))).toBe(false)
    const page = readFileSync('docs/commands/mcp.md', 'utf8')
    expect(page).toContain('cosmic-lifecycle')
    expect(page).toContain('claude mcp add cosmic -- cosmic mcp')
    expect(page).toContain('claude mcp add lifecycle -- cosmic mcp')
  }, 20_000)

  it('keeps banned copy, dashes, bangs, and emoji out of docs/commands', () => {
    const files = [INDEX, ...PAGES, ...readdirSync(join('docs', 'commands')).filter((f) => f.endsWith('.md')).map((f) => join('docs', 'commands', f))]
    for (const file of new Set(files)) {
      const text = readFileSync(file, 'utf8')
      expect(text, file).not.toMatch(DASHES)
      expect(text, file).not.toMatch(BANG)
      expect(text, file).not.toMatch(EMOJI)
      expect(text, file).not.toMatch(BANNED_WORDS)
      expect(text, file).not.toMatch(VENDORS)
    }
  })
})
