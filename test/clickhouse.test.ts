import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  assertClickhouseSelect, clickhouseChecks, clickhouseColumns, clickhouseQuery, clickhouseRun, clickhouseSettings, clickhouseTables, clickhouseUrl,
  freshnessOf, requireClickhouse, type ClickhouseSettings, type Fetch,
} from '../src/clickhouse.js'
import { clickhouseTools } from '../src/mcp.js'
import { CliError } from '../src/errors.js'

// A ClickHouse warehouse read in place. No ClickHouse in CI: a fake fetch answers the statements the client sends,
// in the shape of a Fivetran load. No real credential is used anywhere in this file.
const HOUR = 3600000
const NOW = Date.parse('2026-11-30T00:00:00Z')
const S: ClickhouseSettings = { url: 'https://ch.example.com:8443', user: 'reader', password: 'not-a-real-password' }
const stamp = (hoursAgo: number) => Math.floor((NOW - hoursAgo * HOUR) / 1000)

type T = { cols: [string, string][]; n: number; at?: number }
const TABLES: Record<string, T> = {
  'gsc.site_report': { cols: [['date', 'Date'], ['clicks', 'Int64'], ['_fivetran_synced', 'DateTime64(3)']], n: 9073, at: stamp(3) },
  'ga4.events_report': { cols: [['event_name', 'String'], ['_fivetran_synced', 'DateTime64(3)']], n: 22, at: stamp(83) },
  'klaviyo.person': { cols: [['id', 'String'], ['email', 'Nullable(String)'], ['custom', 'Nullable(JSON)'], ['_fivetran_synced', 'DateTime64(3)']], n: 618, at: stamp(47) },
  'ops.lookup': { cols: [['code', 'String']], n: 4 },
}

function fake(opts: { rows?: Record<string, unknown>[]; status?: number; text?: string } = {}) {
  const sent: { url: string; init: RequestInit; sql: string }[] = []
  const reply = (data: unknown[]) => new Response(JSON.stringify({ data }), { status: 200 })
  const each = (f: (db: string, table: string, t: T) => unknown[]) => Object.entries(TABLES).flatMap(([k, t]) => f(k.split('.')[0]!, k.split('.')[1]!, t))
  const fetchImpl = (async (url: string, init: RequestInit) => {
    const sql = String(init.body)
    sent.push({ url: String(url), init, sql })
    if (opts.status) return new Response(opts.text ?? '', { status: opts.status })
    if (sql.includes('FROM system.tables')) return reply(each((database, name, t) => [{ database, name, total_rows: String(t.n) }]))
    if (sql.includes(`name = '_fivetran_synced'`)) return reply(each((database, table, t) => (t.at ? [{ database, table }] : [])))
    if (sql.startsWith('SELECT database, table, name, type FROM system.columns')) return reply(each((database, table, t) => t.cols.map(([name, type]) => ({ database, table, name, type }))))
    if (sql.startsWith('SELECT name, type FROM system.columns')) {
      const m = /database = '(\w+)' AND table = '(\w+)'/.exec(sql)!
      return reply((TABLES[`${m[1]}.${m[2]}`]?.cols ?? []).map(([name, type]) => ({ name, type })))
    }
    if (sql.includes('count() AS n')) return reply([...sql.matchAll(/SELECT '(\w+)' AS d, '(\w+)' AS t/g)].map((m) => ({ d: m[1], t: m[2], n: String(TABLES[`${m[1]}.${m[2]}`]!.n), at: TABLES[`${m[1]}.${m[2]}`]!.at ?? null })))
    if (sql.startsWith('SELECT * FROM (')) return reply(opts.rows ?? [{ clicks: 12 }])
    if (sql.startsWith('SELECT 1')) return reply([{ 1: 1 }])
    throw new Error(`fake ClickHouse: unexpected SQL ${sql}`)
  }) as unknown as Fetch
  return { fetchImpl, sent, run: clickhouseRun(S, { fetch: fetchImpl }) }
}

const code = async (f: () => unknown) => {
  try {
    await f()
  } catch (e) {
    return e instanceof CliError ? e.code : `not a CliError: ${e}`
  }
  return 'no error'
}

let home: string
const saved = { ...process.env }
beforeEach(() => {
  home = mkdtempSync(join(tmpdir(), 'ch-'))
  process.env.LIFECYCLE_HOME = join(home, 'lifecycle')
  process.env.LIFECYCLE_NO_KEYCHAIN = '1'
  for (const k of ['CLICKHOUSE_URL', 'CLICKHOUSE_USER', 'CLICKHOUSE_PASSWORD', 'LIFECYCLE_CLICKHOUSE_PASSWORD']) delete process.env[k]
})
afterEach(() => {
  for (const k of ['LIFECYCLE_HOME', 'LIFECYCLE_NO_KEYCHAIN']) {
    if (saved[k] === undefined) delete process.env[k]
    else process.env[k] = saved[k]
  }
})

describe('ClickHouse settings', () => {
  it('is not configured until an address, a user and a password are all there', async () => {
    expect(clickhouseSettings({})).toBeNull()
    expect(clickhouseSettings({ CLICKHOUSE_URL: S.url, CLICKHOUSE_USER: 'reader' })).toBeNull()
    expect(await code(() => requireClickhouse({}))).toBe('not_connected')
    expect(await clickhouseChecks(2, { env: {} })).toEqual([])
  })
  it('reads the three environment variables and keeps only the origin of the address', () => {
    expect(clickhouseSettings({ CLICKHOUSE_URL: 'https://ch.example.com:8443/?max_execution_time=5', CLICKHOUSE_USER: 'reader', CLICKHOUSE_PASSWORD: 'x' })).toEqual({ url: 'https://ch.example.com:8443', user: 'reader', password: 'x' })
  })
  it('refuses plain http and an address that carries a password', async () => {
    expect(await code(() => clickhouseUrl('http://ch.example.com:8123'))).toBe('bad_value')
    expect(await code(() => clickhouseUrl('https://reader:pw@ch.example.com:8443'))).toBe('bad_value')
    expect(clickhouseUrl('http://localhost:8123')).toBe('http://localhost:8123')
  })
})

describe('ClickHouse request', () => {
  it('posts the SQL as the body with basic auth, and sends no setting', async () => {
    const f = fake()
    await f.run('SELECT 1')
    const { url, init, sql } = f.sent[0]!
    expect(url).toBe('https://ch.example.com:8443')
    expect(new URL(url).search).toBe('')
    expect(init.method).toBe('POST')
    expect((init.headers as Record<string, string>).Authorization).toBe(`Basic ${Buffer.from('reader:not-a-real-password').toString('base64')}`)
    expect(sql).toBe('SELECT 1\nFORMAT JSON')
    expect(sql).not.toMatch(/settings/i)
  })
  it('says the user name or password was refused, without repeating the password', async () => {
    for (const f of [fake({ status: 401 }), fake({ status: 403 }), fake({ status: 500, text: 'Code: 516. DB::Exception: reader: Authentication failed: password is incorrect' })]) {
      const e = await f.run('SELECT 1').catch((x: unknown) => x) as CliError
      expect(e.code).toBe('key_rejected')
      expect(e.message).toBe('ClickHouse at ch.example.com:8443 refused the user name or password.')
      expect(`${e.message} ${e.next}`).not.toContain(S.password)
    }
  })
  it('names a server that does not answer, and a server-side refusal of a write', async () => {
    const down = clickhouseRun(S, { fetch: (async () => { throw new TypeError('fetch failed') }) as unknown as Fetch })
    expect(await code(() => down('SELECT 1'))).toBe('clickhouse_unreachable')
    expect(await code(() => fake({ status: 500, text: 'Code: 164. DB::Exception: reader: Cannot execute query in readonly mode. (READONLY)' }).run('SELECT 1'))).toBe('read_only')
    expect(await code(() => fake({ status: 400, text: 'Code: 62. DB::Exception: Syntax error' }).run('SELECT 1'))).toBe('query_failed')
  })
})

describe('ClickHouse SQL safety', () => {
  const refused: [string, string][] = [
    ['an insert', `INSERT INTO klaviyo.person (id) VALUES ('x')`],
    ['a drop', 'DROP TABLE klaviyo.person'],
    ['an alter', 'ALTER TABLE klaviyo.person DELETE WHERE 1'],
    ['two statements', 'SELECT 1; DROP TABLE klaviyo.person'],
    ['a write after a block comment', 'SELECT 1 /* fine */; DROP TABLE klaviyo.person'],
    ['a write after a line comment', 'SELECT 1 -- fine\n; DROP TABLE klaviyo.person'],
    ['a write behind a leading comment', '/* SELECT */ DROP TABLE klaviyo.person'],
    ['a write word inside a select', 'SELECT 1 FROM gsc.site_report WHERE 1 IN (SELECT 1) INTO OUTFILE \'x\''],
    ['a nested write word', 'WITH x AS (SELECT 1) INSERT INTO gsc.site_report SELECT * FROM x'],
    ['a setting', 'SELECT 1 SETTINGS readonly = 0'],
    ['a format', 'SELECT 1 FORMAT CSV'],
    ['a system table', 'SELECT name FROM system.users'],
    ['a quoted system table', 'SELECT name FROM "system"."users"'],
    ['a table function that leaves the warehouse', `SELECT * FROM url('https://example.com/x', CSV)`],
    ['a table function over every table', `SELECT * FROM merge('klaviyo', '.*')`],
    ['a table function that reads a table named in strings', `SELECT * FROM mergeTreeIndex('klaviyo', 'person')`],
    ['a table function variant that is not listed by name', `SELECT * FROM icebergS3('https://example.com/x')`],
    ['a dictionary read', `SELECT dictHas('people', 1)`],
    ['backticks', 'SELECT `email` FROM klaviyo.person'],
  ]
  it.each(refused)('refuses %s before anything is sent', async (_name, sql) => {
    const f = fake()
    expect(() => assertClickhouseSelect(sql)).toThrow(CliError)
    await expect(clickhouseQuery(S, f.run, sql, { cap: 10, maxDays: 2, now: NOW })).rejects.toBeInstanceOf(CliError)
    expect(f.sent).toEqual([])
  })
  it('points at ClickHouse commands, not the local store, after a refusal', () => {
    try {
      assertClickhouseSelect('DROP TABLE klaviyo.person')
      throw new Error('not refused')
    } catch (e) {
      expect((e as CliError).code).toBe('read_only')
      expect((e as CliError).next).toContain('cosmic clickhouse tables')
    }
  })
  it('allows a plain select, a CTE and a write word inside a string', () => {
    expect(() => assertClickhouseSelect('SELECT date, sum(clicks) FROM gsc.site_report GROUP BY date')).not.toThrow()
    expect(() => assertClickhouseSelect('WITH t AS (SELECT 1 AS a) SELECT a FROM t;')).not.toThrow()
    expect(() => assertClickhouseSelect(`SELECT count() FROM ga4.events_report WHERE event_name = 'drop'`)).not.toThrow()
  })
  it('refuses a personal column, a raw column and a star over them', async () => {
    for (const sql of ['SELECT email FROM klaviyo.person', 'SELECT custom FROM klaviyo.person', 'SELECT * FROM klaviyo.person']) {
      const f = fake()
      const e = await clickhouseQuery(S, f.run, sql, { cap: 10, maxDays: 2, now: NOW }).catch((x: unknown) => x) as CliError
      expect(e.code).toBe('personal_column')
      expect(e.next).toContain('cosmic clickhouse columns')
      expect(f.sent.some((x) => x.sql.startsWith('SELECT * FROM ('))).toBe(false)
    }
  })
})

describe('ClickHouse freshness', () => {
  it('counts hours from the loader stamp and flags anything past the limit', () => {
    expect(freshnessOf(stamp(47), 48, NOW)).toEqual({ lastLoaded: new Date(NOW - 47 * HOUR).toISOString(), ageHours: 47, status: 'fresh' })
    expect(freshnessOf(stamp(48.5), 48, NOW)).toMatchObject({ ageHours: 48.5, status: 'stale' })
    expect(freshnessOf(String(stamp(83)), 48, NOW)).toMatchObject({ ageHours: 83, status: 'stale' })
  })
  it('says unknown, not fresh, when no row was ever stamped', () => {
    for (const at of [null, undefined, '', 0, '0', 'nonsense']) expect(freshnessOf(at, 48, NOW)).toEqual({ lastLoaded: null, ageHours: null, status: 'unknown' })
  })
  it('lists every table with its rows and age, and flags the stale one', async () => {
    const f = fake()
    const r = await clickhouseTables(S, f.run, { maxDays: 2, now: NOW })
    expect(r.source).toEqual({ kind: 'clickhouse', host: 'ch.example.com:8443', databases: ['gsc', 'ga4', 'klaviyo', 'ops'] })
    expect(r.freshnessLimitHours).toBe(48)
    expect(r.tables).toEqual([
      { database: 'gsc', table: 'site_report', rows: 9073, lastLoaded: new Date(NOW - 3 * HOUR).toISOString(), ageHours: 3, status: 'fresh' },
      { database: 'ga4', table: 'events_report', rows: 22, lastLoaded: new Date(NOW - 83 * HOUR).toISOString(), ageHours: 83, status: 'stale' },
      { database: 'klaviyo', table: 'person', rows: 618, lastLoaded: new Date(NOW - 47 * HOUR).toISOString(), ageHours: 47, status: 'fresh' },
      { database: 'ops', table: 'lookup', rows: 4, lastLoaded: null, ageHours: null, status: 'unknown' },
    ])
    expect(r.trust.status).toBe('stale')
    expect(r.trust.line).toContain('4 tables on ch.example.com:8443: 2 fresh, 1 stale, 1 with no load time.')
    expect(r.trust.line).toContain('STALE, past the 2-day limit, so these may be behind: ga4.events_report (83 hours).')
    expect(r.trust.line).toContain('Freshness only')
    for (const x of f.sent) expect(x.sql).not.toMatch(/\bsettings\b/i)
  })
  it('refuses a database name that is not a plain name', async () => {
    expect(await code(() => clickhouseTables(S, fake().run, { database: `x' OR 1=1 --`, maxDays: 2 }))).toBe('bad_value')
  })
})

describe('ClickHouse query', () => {
  it('names its host and tables and carries their freshness', async () => {
    const r = await clickhouseQuery(S, fake().run, 'SELECT sum(clicks) AS clicks FROM gsc.site_report', { cap: 10, maxDays: 2, now: NOW })
    expect(r.source).toEqual({ kind: 'clickhouse', host: 'ch.example.com:8443', tables: ['gsc.site_report'] })
    expect(r.rows).toEqual([{ clicks: 12 }])
    expect(r.trust.status).toBe('freshness_only')
    expect(r.trust.tables).toEqual([{ schema: 'gsc', table: 'site_report', lastLoaded: new Date(NOW - 3 * HOUR).toISOString(), ageHours: 3, status: 'fresh' }])
  })
  it('flags a stale table in the answer instead of hiding it', async () => {
    const r = await clickhouseQuery(S, fake().run, 'SELECT count() AS n FROM ga4.events_report', { cap: 10, maxDays: 2, now: NOW })
    expect(r.trust.status).toBe('stale')
    expect(r.trust.line).toMatch(/^STALE: ga4\.events_report/)
  })
  it('caps the rows, says so, and asks the server for one row more than the cap', async () => {
    const f = fake({ rows: [{ a: 1 }, { a: 2 }, { a: 3 }] })
    const r = await clickhouseQuery(S, f.run, 'SELECT clicks AS a FROM gsc.site_report', { cap: 2, maxDays: 2, now: NOW })
    expect(r).toMatchObject({ rows: [{ a: 1 }, { a: 2 }], rowCount: 2, truncated: true })
    expect(f.sent.find((x) => x.sql.startsWith('SELECT * FROM ('))!.sql).toContain(') LIMIT 3\nFORMAT JSON')
    const whole = await clickhouseQuery(S, fake({ rows: [{ a: 1 }, { a: 2 }] }).run, 'SELECT clicks AS a FROM gsc.site_report', { cap: 2, maxDays: 2, now: NOW })
    expect(whole).toMatchObject({ rowCount: 2, truncated: false })
  })
  it('replaces an email address in returned text', async () => {
    const r = await clickhouseQuery(S, fake({ rows: [{ event_name: 'write to person1@example.com' }] }).run, 'SELECT event_name FROM ga4.events_report', { cap: 10, maxDays: 2, now: NOW })
    expect(JSON.stringify(r.rows)).not.toContain('person1@example.com')
    expect(r.redacted).toBe(1)
  })
  it('lists the columns of one table with the personal ones left out', async () => {
    const r = await clickhouseColumns(S, fake().run, 'klaviyo.person')
    expect(r).toEqual({ source: { kind: 'clickhouse', host: 'ch.example.com:8443', tables: ['klaviyo.person'] }, columns: [{ name: 'id', type: 'String' }, { name: '_fivetran_synced', type: 'DateTime64(3)' }], personalColumnsHidden: 2 })
    expect(await code(() => clickhouseColumns(S, fake().run, 'klaviyo'))).toBe('bad_value')
    expect(await code(() => clickhouseColumns(S, fake().run, 'klaviyo.nope'))).toBe('bad_value')
  })
})

describe('ClickHouse in doctor and MCP', () => {
  const env = { CLICKHOUSE_URL: S.url, CLICKHOUSE_USER: S.user, CLICKHOUSE_PASSWORD: S.password }
  it('doctor reports reach and freshness when configured', async () => {
    const checks = await clickhouseChecks(2, { env, fetch: fake().fetchImpl, now: NOW })
    expect(checks.map((c) => [c.name, c.ok])).toEqual([['clickhouse', true], ['clickhouse-freshness', false]])
    expect(checks[0]!.detail).toBe('reader reads 4 tables in 4 databases on ch.example.com:8443')
    expect(checks[1]!.detail).toContain('ga4.events_report')
  })
  it('doctor says the password is missing when only the address and user are set', async () => {
    expect(await clickhouseChecks(2, { env: { CLICKHOUSE_URL: S.url, CLICKHOUSE_USER: S.user } })).toMatchObject([{ name: 'clickhouse', ok: false, detail: 'Connected, but the password is missing.' }])
  })
  it('doctor reports a refused password as one failed line', async () => {
    const checks = await clickhouseChecks(2, { env, fetch: fake({ status: 401 }).fetchImpl })
    expect(checks).toHaveLength(1)
    expect(checks[0]).toMatchObject({ name: 'clickhouse', ok: false })
    expect(JSON.stringify(checks)).not.toContain(S.password)
  })
  it('the MCP handlers answer like the commands, and say when ClickHouse is not connected', async () => {
    const tools = clickhouseTools(fake().fetchImpl, () => S)
    expect((await tools.tables('gsc')).source.host).toBe('ch.example.com:8443')
    expect((await tools.columns('gsc.site_report')).columns.map((c) => c.name)).toEqual(['date', 'clicks', '_fivetran_synced'])
    expect((await tools.query('SELECT sum(clicks) AS clicks FROM gsc.site_report')).source.tables).toEqual(['gsc.site_report'])
    expect(await code(() => tools.query('DROP TABLE gsc.site_report'))).toBe('read_only')
    expect(await code(() => clickhouseTools(fake().fetchImpl, () => null).tables())).toBe('not_connected')
  })
})
