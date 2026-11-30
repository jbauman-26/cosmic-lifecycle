import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { spawnSync } from 'node:child_process'
import { chmodSync, existsSync, mkdirSync, mkdtempSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs'
import { request } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { PGlite } from '@electric-sql/pglite'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js'
import { migrate, wrapPglite, type Db } from '../src/db.js'
import { ensureHome } from '../src/paths.js'
import { saveRun } from '../src/tools.js'
import { filesDir, readFile, saveArtifact } from '../src/files.js'
import { assertClickhouseReadOnly } from '../src/clickhouse.js'
import { runRunner } from '../src/warehouse.js'
import { serve } from '../src/serve.js'
import { runQuery } from '../src/query.js'
import { assertBalanced, tokenize } from '../src/sql-guard.js'
import { buildMcpServer } from '../src/mcp.js'
import { ensureRegistry } from '../src/registry.js'

// Audit 2026-11-30, section 6 items 25, 28 to 33: safety and robustness.

let home: string
let db: Db
const ENV = ['LIFECYCLE_HOME', 'LIFECYCLE_NO_KEYCHAIN', 'LIFECYCLE_WORKSPACE', 'LIFECYCLE_UV_PATH']
const saved: Record<string, string | undefined> = {}
beforeEach(async () => {
  for (const k of ENV) saved[k] = process.env[k]
  home = mkdtempSync(join(tmpdir(), 'cosmic-b2-'))
  process.env.LIFECYCLE_HOME = home
  process.env.LIFECYCLE_NO_KEYCHAIN = '1'
  delete process.env.LIFECYCLE_WORKSPACE
  db = wrapPglite(await PGlite.create())
  await migrate(db)
})
afterEach(async () => {
  await db.close()
  rmSync(home, { recursive: true, force: true })
  for (const k of ENV) if (saved[k] === undefined) delete process.env[k]
  else process.env[k] = saved[k]
})

const mode = (p: string) => statSync(p).mode & 0o777

describe('25. the home folder is private whichever command runs first', () => {
  it('tightens a loose home to 0700, and runs and files are 0600', () => {
    chmodSync(home, 0o755)
    expect(ensureHome()).toBe(home)
    expect(mode(home)).toBe(0o700)
    chmodSync(home, 0o755)
    saveRun({ id: 'r1', tool: 't', input: {}, status: 'succeeded', startedAt: '', finishedAt: '' })
    expect(mode(home)).toBe(0o700)
    expect(mode(join(home, 'runs', 'r1.json'))).toBe(0o600)
    const rel = saveArtifact('report.html', 'x')
    expect(mode(join(filesDir(), rel))).toBe(0o600)
  })

  it('a named workspace and its parent are both 0700', () => {
    chmodSync(home, 0o755)
    process.env.LIFECYCLE_WORKSPACE = 'acme'
    const ws = ensureHome()
    expect(mode(ws)).toBe(0o700)
    expect(mode(home)).toBe(0o700)
  })
})

describe('28. ClickHouse connects only with a read-only user', () => {
  it('refuses readonly 0 and accepts 1 or 2', async () => {
    await expect(assertClickhouseReadOnly(async () => [{ r: '0' }])).rejects.toMatchObject({ code: 'not_read_only' })
    await expect(assertClickhouseReadOnly(async () => [])).rejects.toMatchObject({ code: 'not_read_only' })
    await expect(assertClickhouseReadOnly(async () => [{ r: '1' }])).resolves.toBeUndefined()
    await expect(assertClickhouseReadOnly(async () => [{ r: 2 }])).resolves.toBeUndefined()
  })
})

describe('29. exec asks a script or agent to confirm', { timeout: 60_000 }, () => {
  const cosmic = (args: string[]) => spawnSync(process.execPath, [join(process.cwd(), 'dist/cli.js'), ...args], {
    env: { ...process.env, LIFECYCLE_HOME: home, LIFECYCLE_NO_KEYCHAIN: '1', LIFECYCLE_NO_UPDATE_CHECK: '1', LIFECYCLE_WORKSPACE: '' },
    encoding: 'utf8',
    input: '',
  })
  it('refuses without --yes when no person is at the keyboard, and runs with it', () => {
    const no = cosmic(['exec', '--', process.execPath, '-e', 'console.log("ran")'])
    expect(no.status).not.toBe(0)
    expect(no.stdout + no.stderr).toContain('--yes')
    expect(no.stdout).not.toContain('ran')
    const yes = cosmic(['exec', '--yes', '--', process.execPath, '-e', 'console.log("ran")'])
    expect(yes.status).toBe(0)
    expect(yes.stdout).toContain('ran')
  })
  it('leaves a --yes after the command to the command, and still asks', () => {
    const show = ['-e', 'console.log(JSON.stringify(process.argv.slice(1)))']
    const no = cosmic(['exec', process.execPath, ...show, 'a', '--yes'])
    expect(no.status).not.toBe(0)
    expect(no.stdout + no.stderr).toContain('no person is at the keyboard')
    const yes = cosmic(['exec', '--yes', process.execPath, ...show, 'a', '--yes'])
    expect(yes.status).toBe(0)
    expect(yes.stdout).toContain('["a","--yes"]')
  })
})

describe('30 and 31. the Python runner', () => {
  const fakeUv = (body: string) => {
    const p = join(home, 'uv')
    writeFileSync(p, `#!/bin/sh\nif [ "$1" = "--version" ]; then echo "uv 0.0.0-test"; exit 0; fi\ncat > /dev/null\n${body}\n`)
    chmodSync(p, 0o755)
    process.env.LIFECYCLE_UV_PATH = p
  }
  it('turns dlt telemetry off', async () => {
    fakeUv(`printf '{"ok": true, "telemetry": "%s"}\\n' "$RUNTIME__DLTHUB_TELEMETRY"`)
    expect(await runRunner({ action: 'schema' }, {})).toMatchObject({ ok: true, telemetry: 'false' })
  })
  it('removes passed secrets from a crash message', async () => {
    fakeUv(`echo "Traceback: GET https://api.example.com/?key=$LIFECYCLE_SRC_SECRET_TOKEN failed" >&2\nexit 1`)
    const err = await runRunner({ action: 'schema' }, { LIFECYCLE_SRC_SECRET_TOKEN: 'sk-live-not-real-9f8e' }).catch((e) => e)
    expect(err).toMatchObject({ code: 'runner_failed' })
    expect(err.message).toContain('[removed]')
    expect(err.message).not.toContain('sk-live-not-real-9f8e')
  })
})

describe('32. serve refuses a foreign Host', () => {
  const get = (url: string, host: string) => new Promise<number>((resolve, reject) => {
    const u = new URL(url)
    request({ host: u.hostname, port: u.port, path: '/api/status', headers: { host } }, (res) => {
      res.resume()
      resolve(res.statusCode ?? 0)
    }).on('error', reject).end()
  })
  it('answers 127.0.0.1 and localhost, refuses a rebound name', async () => {
    const s = await serve(db, 0)
    try {
      const port = new URL(s.url).port
      expect(await get(s.url, `127.0.0.1:${port}`)).toBe(200)
      expect(await get(s.url, `localhost:${port}`)).toBe(200)
      expect(await get(s.url, `evil.example:${port}`)).toBe(403)
    } finally {
      await s.close()
    }
  })
})

describe('33. small query, MCP and file fixes', () => {
  it('a query cannot close the row-cap wrapper', async () => {
    await expect(runQuery(db, 'select 1) as q union all select 2 --')).rejects.toMatchObject({ code: 'bad_sql' })
    expect(() => assertBalanced(tokenize('select * from shop.orders limit 1) union all select 1 from (select 1'))).toThrow(/parentheses/)
    expect(() => assertBalanced(tokenize("select ')' as a, (1 + 2) as b"))).not.toThrow()
    expect((await runQuery(db, 'select (1 + 2) as n')).rows).toEqual([{ n: 3 }])
  })

  it('query and reconcile say they write but destroy nothing', async () => {
    const [c, s] = InMemoryTransport.createLinkedPair()
    await buildMcpServer(db).connect(s)
    const client = new Client({ name: 'test', version: '0' })
    await client.connect(c)
    const { tools } = await client.listTools()
    for (const name of ['query', 'reconcile']) {
      expect(tools.find((t) => t.name === name)?.annotations).toMatchObject({ readOnlyHint: false, destructiveHint: false })
    }
  })

  it('a link inside the files folder cannot read outside it', () => {
    const outside = join(home, 'secret.txt')
    writeFileSync(outside, 'secret')
    mkdirSync(filesDir(), { recursive: true })
    symlinkSync(outside, join(filesDir(), 'link.txt'))
    expect(() => readFile('link.txt')).toThrow(/outside the files folder/)
  })

  it('a registry address cannot pass a git option', () => {
    const marker = join(home, 'ran')
    const r = ensureRegistry({ uri: `git+--upload-pack=touch ${marker}` })
    expect(existsSync(marker)).toBe(false)
    expect(r.source).toBe('bundled')
  })
})
