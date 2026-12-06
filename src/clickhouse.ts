import { CliError } from './errors.js'
import { readRawConfig } from './config.js'
import { getSecret } from './secrets.js'
import { assertReadOnlySql } from './query.js'
import { assertBalanced, assertNoPersonalColumns, tokenize, type CatalogColumn } from './sql-guard.js'
import { scrubRows } from './personal.js'
import { FRESHNESS_ONLY, freshnessTrust, markTable, type TableFreshness } from './pipeline-tables.js'
import { CLI_COMMAND } from './names.js'

// A ClickHouse warehouse a loader such as Fivetran writes to, read in place over HTTPS. Read-only.
//
// It follows the pipeline tables design (src/pipeline-tables.ts): nothing is copied, personal columns are refused
// by the shared rule list, returned text is scrubbed, and the only check is freshness (max(_fivetran_synced) per
// table). Every answer names the host and tables it came from and carries a trust line, and stale data is flagged.
//
// The SQL is sent as the POST body with basic auth. No setting is ever sent, as a URL parameter or a SETTINGS
// clause: a read-only ClickHouse user (readonly = 1) is refused any setting change. The format is part of the SQL.

export type ClickhouseSettings = { url: string; user: string; password: string }
export type Fetch = typeof fetch
export type Run = (sql: string) => Promise<Record<string, unknown>[]>

const CONNECT = CLI_COMMAND + ' connect clickhouse --url https://HOST:8443 --user NAME --password-env CLICKHOUSE_PASSWORD'
const LOADED_AT = '_fivetran_synced'
const SYSTEM_DBS = `('system', 'INFORMATION_SCHEMA', 'information_schema')`
const PLAIN = /^[A-Za-z_][A-Za-z0-9_]*$/

/** https only, except a local test server. Returns the origin, so a path or query never rides along. */
export function clickhouseUrl(value: string): string {
  let u: URL | null = null
  try {
    u = new URL(value)
  } catch {
    u = null
  }
  const local = u !== null && u.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(u.hostname)
  if (!u || (u.protocol !== 'https:' && !local) || u.username || u.password) throw new CliError('Use an https ClickHouse address with no user or password in it.', CONNECT, 'bad_value')
  return u.origin
}

function addressAndUser(env: NodeJS.ProcessEnv) {
  let saved: { url?: unknown; user?: unknown } = {}
  try {
    saved = (readRawConfig().clickhouse ?? {}) as typeof saved
  } catch {
    saved = {}
  }
  return { url: env.CLICKHOUSE_URL || (typeof saved.url === 'string' ? saved.url : ''), user: env.CLICKHOUSE_USER || (typeof saved.user === 'string' ? saved.user : '') }
}

/** Where to read, or null when ClickHouse is not configured. CLICKHOUSE_URL, CLICKHOUSE_USER and CLICKHOUSE_PASSWORD win. */
export function clickhouseSettings(env: NodeJS.ProcessEnv = process.env, secret: () => string | undefined = () => getSecret('clickhouse-password')): ClickhouseSettings | null {
  const { url, user } = addressAndUser(env)
  if (!url || !user) return null
  const password = env.CLICKHOUSE_PASSWORD || secret()
  if (!password) return null
  return { url: clickhouseUrl(url), user, password }
}

export function requireClickhouse(env: NodeJS.ProcessEnv = process.env): ClickhouseSettings {
  const s = clickhouseSettings(env)
  if (!s) throw new CliError('ClickHouse is not connected.', `${CONNECT}, or set CLICKHOUSE_URL, CLICKHOUSE_USER and CLICKHOUSE_PASSWORD`, 'not_connected')
  return s
}

export const hostOf = (s: ClickhouseSettings) => new URL(s.url).host

/** One statement over HTTPS, answered as rows. The password goes in the Authorization header only. */
export function clickhouseRun(s: ClickhouseSettings, opts: { fetch?: Fetch; timeoutMs?: number } = {}): Run {
  const doFetch = opts.fetch ?? fetch
  const timeoutMs = opts.timeoutMs ?? 65_000
  const host = hostOf(s)
  return async (sql) => {
    let res: Response
    let text: string
    try {
      res = await doFetch(s.url, {
        method: 'POST',
        headers: { Authorization: `Basic ${Buffer.from(`${s.user}:${s.password}`).toString('base64')}`, 'Content-Type': 'text/plain; charset=utf-8' },
        body: `${sql}\nFORMAT JSON`,
        signal: AbortSignal.timeout(timeoutMs),
      })
      text = await res.text()
    } catch (e) {
      const name = (e as { name?: string })?.name
      const why = name === 'TimeoutError' || name === 'AbortError' ? `no answer in ${Math.round(timeoutMs / 1000)} seconds` : e instanceof Error && e.message ? e.message : 'no answer'
      throw new CliError(`Could not reach ClickHouse at ${host}: ${why}.`, 'Check the address and that the service is running, then ' + CLI_COMMAND + ' doctor.', 'clickhouse_unreachable')
    }
    if (res.status === 401 || res.status === 403 || /Code: 516\b|AUTHENTICATION_FAILED/.test(text)) {
      throw new CliError(`ClickHouse at ${host} refused the user name or password.`, CONNECT, 'key_rejected')
    }
    if (!res.ok) {
      // ClickHouse answers with "Code: N. DB::Exception: message". The first line is enough, and it holds no key.
      const first = (text.split('\n')[0] ?? '').replace(/\s+/g, ' ').trim().slice(0, 300)
      if (/Code: 164\b|READONLY/.test(text)) throw new CliError(`ClickHouse refused a write: this user is read-only. ${first}`, 'Only SELECT queries can run here.', 'read_only')
      if (/Code: 497\b|ACCESS_DENIED/.test(text)) throw new CliError(`This ClickHouse user may not read that. ${first}`, CLI_COMMAND + ' clickhouse tables lists what it can read.', 'not_connected')
      if (/Code: 159\b|TIMEOUT_EXCEEDED/.test(text)) throw new CliError(`The query ran past the server's time limit. ${first}`, 'Narrow the query: fewer rows, or a date filter.', 'query_failed')
      throw new CliError(`Query failed: ${first || `status ${res.status}`}`, CLI_COMMAND + ' clickhouse tables lists the tables you can use.', 'query_failed')
    }
    try {
      return ((JSON.parse(text) as { data?: Record<string, unknown>[] }).data ?? [])
    } catch {
      throw new CliError(`ClickHouse at ${host} sent an answer that could not be read: ${text.slice(0, 200).replace(/\s+/g, ' ')}`, 'Run the command again, then ' + CLI_COMMAND + ' doctor.', 'query_failed')
    }
  }
}

export type ClickhouseTable = TableFreshness & { database: string; rows: number | null }

const hours = (ms: number) => Math.round((ms / 3600000) * 10) / 10

/** Freshness of one table from the loader's own stamp, in epoch seconds. 0 or null means no row was ever stamped. */
export function freshnessOf(at: unknown, maxHours: number, now = Date.now()): Pick<TableFreshness, 'lastLoaded' | 'ageHours' | 'status'> {
  const seconds = at === null || at === undefined || at === '' ? NaN : Number(at)
  if (!Number.isFinite(seconds) || seconds <= 0) return { lastLoaded: null, ageHours: null, status: 'unknown' }
  const age = (now - seconds * 1000) / 3600000
  return { lastLoaded: new Date(seconds * 1000).toISOString(), ageHours: hours(now - seconds * 1000), status: age > maxHours ? 'stale' : 'fresh' }
}

type Named = { database: string; table: string }

// ClickHouse spells its raw types differently from Postgres (Nullable(JSON), Array(String), Map(...)), so they are
// marked here: a raw column can hold anything, a personal detail included.
const RAW_TYPE = /\b(JSON|Object|Array|Map|Tuple|Nested|Variant|Dynamic)\b/i
const mark = (database: string, table: string, cols: { name: string; type: string }[]) => markTable(database, table, cols).map((c) => ({ ...c, personal: c.personal || RAW_TYPE.test(c.type) }))

/** Row count and last load for the named tables, a few hundred per statement. */
async function measure(run: Run, tables: (Named & { stamped: boolean })[], maxHours: number, now: number): Promise<Map<string, { rows: number | null } & ReturnType<typeof freshnessOf>>> {
  const out = new Map<string, { rows: number | null } & ReturnType<typeof freshnessOf>>()
  // Names come from the server's own catalog. Any that is not a plain name is never spliced into SQL.
  const safe = tables.filter((t) => PLAIN.test(t.database) && PLAIN.test(t.table))
  for (let i = 0; i < safe.length; i += 200) {
    const chunk = safe.slice(i, i + 200)
    const sql = chunk.map((t) => `SELECT '${t.database}' AS d, '${t.table}' AS t, count() AS n, ${t.stamped ? `toNullable(toUnixTimestamp(max("${LOADED_AT}")))` : 'CAST(NULL AS Nullable(UInt32))'} AS at FROM "${t.database}"."${t.table}"`).join('\nUNION ALL\n')
    let rows: Record<string, unknown>[] = []
    try {
      rows = await run(sql)
    } catch (e) {
      // A wrong password or a dead host fails the whole command. One unreadable table only leaves its group unmeasured.
      if (e instanceof CliError && (e.code === 'key_rejected' || e.code === 'clickhouse_unreachable')) throw e
    }
    for (const r of rows) out.set(`${r.d}\0${r.t}`, { rows: Number.isFinite(Number(r.n)) ? Number(r.n) : null, ...freshnessOf(r.at, maxHours, now) })
  }
  return out
}

const sourceOf = (s: ClickhouseSettings, tables: Named[]) => ({ kind: 'clickhouse' as const, host: hostOf(s), tables: tables.map((t) => `${t.database}.${t.table}`) })

/** Every table this user can read, with its row count and how long ago the loader last wrote to it. */
export async function clickhouseTables(s: ClickhouseSettings, run: Run, opts: { database?: string; maxDays: number; now?: number }) {
  const now = opts.now ?? Date.now()
  if (opts.database !== undefined && !PLAIN.test(opts.database)) throw new CliError(`Not a database name: ${opts.database}.`, CLI_COMMAND + ' clickhouse tables lists the databases', 'bad_value')
  const where = `database NOT IN ${SYSTEM_DBS}${opts.database ? ` AND database = '${opts.database}'` : ''}`
  const listed = await run(`SELECT database, name, total_rows FROM system.tables WHERE ${where} ORDER BY database, name`)
  const stamped = new Set((await run(`SELECT database, table FROM system.columns WHERE ${where} AND name = '${LOADED_AT}'`)).map((r) => `${r.database}\0${r.table}`))
  const names = listed.map((r) => ({ database: String(r.database), table: String(r.name), stamped: stamped.has(`${r.database}\0${r.name}`), total: r.total_rows }))
  const measured = await measure(run, names, opts.maxDays * 24, now)
  const tables: ClickhouseTable[] = names.map((t) => {
    const m = measured.get(`${t.database}\0${t.table}`)
    const total = t.total === null || t.total === undefined || !Number.isFinite(Number(t.total)) ? null : Number(t.total)
    return { database: t.database, table: t.table, rows: m?.rows ?? total, lastLoaded: m?.lastLoaded ?? null, ageHours: m?.ageHours ?? null, status: m?.status ?? 'unknown' }
  })
  const stale = tables.filter((t) => t.status === 'stale')
  const unknown = tables.filter((t) => t.status === 'unknown')
  const name = (t: ClickhouseTable) => `${t.database}.${t.table}`
  const line = [
    `${tables.length} table${tables.length === 1 ? '' : 's'} on ${hostOf(s)}: ${tables.length - stale.length - unknown.length} fresh, ${stale.length} stale, ${unknown.length} with no load time.`,
    stale.length ? `STALE, past the ${opts.maxDays}-day limit, so these may be behind: ${stale.slice(0, 8).map((t) => `${name(t)} (${t.ageHours} hours)`).join(', ')}${stale.length > 8 ? `, and ${stale.length - 8} more (each is marked in tables)` : ''}.` : '',
    FRESHNESS_ONLY,
  ].filter(Boolean).join(' ')
  return {
    source: { kind: 'clickhouse' as const, host: hostOf(s), databases: [...new Set(tables.map((t) => t.database))] },
    checkedAt: new Date(now).toISOString(),
    freshnessLimitHours: opts.maxDays * 24,
    tables,
    trust: { status: stale.length ? ('stale' as const) : ('freshness_only' as const), line },
  }
}

/** Refuses a user the server would let write. readonly 1 or 2 means the server itself blocks writes. */
export async function assertClickhouseReadOnly(run: Run) {
  const r = Number((await run(`SELECT getSetting('readonly') AS r`))[0]?.r ?? 0)
  if (!(r > 0)) throw new CliError('This ClickHouse user can change data. Starstead connects only with a read-only user.', "Create a user with SELECT only and readonly = 1, for example: CREATE USER cosmic_reader IDENTIFIED BY '...' SETTINGS readonly = 1; GRANT SELECT ON yourdb.* TO cosmic_reader", 'not_read_only')
}

/** The columns of one table, with the ones the personal data rules mark left out, as cosmic schema does. */
export async function clickhouseColumns(s: ClickhouseSettings, run: Run, name: string) {
  const [database, table, ...rest] = name.split('.')
  if (!database || !table || rest.length || !PLAIN.test(database) || !PLAIN.test(table)) throw new CliError(`Write the table as DATABASE.TABLE, not ${name}.`, CLI_COMMAND + ' clickhouse tables lists them', 'bad_value')
  const cols = await run(`SELECT name, type FROM system.columns WHERE database = '${database}' AND table = '${table}' ORDER BY position`)
  if (!cols.length) throw new CliError(`No table ${name} that this ClickHouse user can read.`, CLI_COMMAND + ' clickhouse tables lists them', 'bad_value')
  const marked = mark(database, table, cols.map((c) => ({ name: String(c.name), type: String(c.type) })))
  return {
    source: sourceOf(s, [{ database, table }]),
    columns: marked.filter((c) => !c.personal).map((c) => ({ name: c.name, type: c.type })),
    personalColumnsHidden: marked.filter((c) => c.personal).length,
  }
}

// Table functions that read somewhere other than a connected table, and words that change how a statement runs.
const TABLE_FUNCTIONS = new Set(['url', 'urlcluster', 'remote', 'remotesecure', 'cluster', 'clusterallreplicas', 'file', 'filecluster', 's3', 's3cluster', 'gcs', 'azureblobstorage', 'hdfs', 'mysql', 'postgresql', 'mongodb', 'redis', 'sqlite', 'odbc', 'jdbc', 'executable', 'merge', 'view', 'dictionary', 'input', 'deltalake', 'iceberg', 'hudi', 'loop', 'hive', 'oss', 'cosn', 'paimon', 'ytsaurus', 'arrowflight', 'prometheusquery'])
// Whole families, so a new variant (icebergS3, s3Cluster, mergeTreeIndex, dictHas) is refused without being listed.
const OUTSIDE = /^(dict|joinget|remote|cluster|s3|gcs|azureblobstorage|hdfs|iceberg|deltalake|hudi|mergetree)/
const WRITE_WORDS = new Set(['insert', 'alter', 'drop', 'truncate', 'create', 'delete', 'update', 'grant', 'revoke', 'attach', 'detach', 'optimize', 'kill', 'rename', 'exchange', 'outfile'])

const NEXT = CLI_COMMAND + ' clickhouse tables lists the tables, and ' + CLI_COMMAND + ' clickhouse columns DATABASE.TABLE the columns you can read.'
/** The shared guards point at the local store's commands. Same refusal, with the ClickHouse command to run next. */
function here<T>(check: () => T): T {
  try {
    return check()
  } catch (e) {
    if (e instanceof CliError && e.next.startsWith(CLI_COMMAND + ' schema')) throw new CliError(e.message, NEXT, e.code)
    throw e
  }
}

/**
 * The client-side check on a ClickHouse query: one SELECT, no write word, no setting, no format, no reach outside
 * connected tables. Returns the statement and its tokens. The server's read-only user is what actually stops a write.
 */
// shortcut: this reads the SQL text, not the server's plan, so a view that renames a personal column is not seen.
// Add an EXPLAIN-based table check, as pipeline queries on Postgres have, if views are ever loaded here.
export function assertClickhouseSelect(sql: string) {
  const body = here(() => assertReadOnlySql(sql))
  const refuse = (why: string, code = 'blocked_object'): never => {
    throw new CliError(`Refused: ${why}`, 'Run one plain SELECT on the tables ' + CLI_COMMAND + ' clickhouse tables lists. Put a name that is also a keyword in double quotes.', code)
  }
  if (body.includes('`')) refuse('the query uses backticks. Write names plain or in double quotes.')
  const tokens = tokenize(body)
  tokens.forEach((t, i) => {
    if (t.kind !== 'ident') return
    const next = tokens[i + 1]
    if (t.value === 'system' && next?.kind === 'op' && next.value === '.') refuse('the query reads a system table.')
    if (t.quoted) return
    const call = next?.kind === 'op' && next.value === '('
    if (WRITE_WORDS.has(t.value)) refuse(`the query holds the word ${t.value.toUpperCase()}. Only SELECT queries are allowed.`, 'read_only')
    if (t.value === 'settings') refuse('the query sets a ClickHouse setting. A read-only user is refused any setting.')
    if (t.value === 'format' && !call) refuse('the query names an output format. Starstead sets the format itself.')
    if (call &&(TABLE_FUNCTIONS.has(t.value) || OUTSIDE.test(t.value))) refuse(`the query calls ${t.value}(), which reads outside the connected tables.`)
  })
  return { body, tokens }
}

/** One read-only SELECT. The answer names its host and tables, and carries the freshness of each table it reads. */
export async function clickhouseQuery(s: ClickhouseSettings, run: Run, sql: string, opts: { cap: number; maxDays: number; now?: number }) {
  const { body, tokens } = assertClickhouseSelect(sql)
  assertBalanced(tokens)
  const now = opts.now ?? Date.now()
  // The server caps a result at 100,000 rows for this kind of user, and one extra row is read to detect a cut.
  const cap = Math.max(1, Math.min(opts.cap, 99_999))
  const cols = await run(`SELECT database, table, name, type FROM system.columns WHERE database NOT IN ${SYSTEM_DBS}`)
  const byTable = new Map<string, { database: string; table: string; cols: { name: string; type: string }[] }>()
  for (const c of cols) {
    const key = `${c.database}\0${c.table}`
    const t = byTable.get(key) ?? { database: String(c.database), table: String(c.table), cols: [] }
    t.cols.push({ name: String(c.name), type: String(c.type) })
    byTable.set(key, t)
  }
  const catalog: CatalogColumn[] = [...byTable.values()].flatMap((t) => mark(t.database, t.table, t.cols).map((c) => ({ schema: t.database, table: t.table, column: c.name, type: c.type, personal: c.personal })))
  here(() => assertNoPersonalColumns(body, catalog))
  // The tables the query names as database.table. A bare table name is not matched, so write the database too.
  const read = [...byTable.values()].filter((t) => tokens.some((tok, i) => tok.kind === 'ident' && tok.value === t.table.toLowerCase() && tokens[i - 1]?.kind === 'op' && tokens[i - 1]!.value === '.' && tokens[i - 2]?.kind === 'ident' && tokens[i - 2]!.value === t.database.toLowerCase()))
  // A newline before the closing parenthesis, so a query that ends in a -- comment still parses.
  const rows = await run(`SELECT * FROM (\n${body}\n) LIMIT ${cap + 1}`)
  const truncated = rows.length > cap
  const clean = scrubRows(truncated ? rows.slice(0, cap) : rows)
  const measured = await measure(run, read.map((t) => ({ database: t.database, table: t.table, stamped: t.cols.some((c) => c.name === LOADED_AT) })), opts.maxDays * 24, now)
  const fresh = read.map((t) => {
    const m = measured.get(`${t.database}\0${t.table}`)
    return { schema: t.database, table: t.table, lastLoaded: m?.lastLoaded ?? null, ageHours: m?.ageHours ?? null, status: m?.status ?? ('unknown' as const) }
  })
  const lines = [...new Set(fresh.map((f) => f.schema))].map((db) => freshnessTrust(db, fresh.filter((f) => f.schema === db), opts.maxDays))
  const line = lines.length
    ? `${lines.map((l) => l.line.replace(` ${FRESHNESS_ONLY}`, '')).join(' ')} ${FRESHNESS_ONLY}`
    : `No connected table was named as database.table, so there is no load time to report. ${FRESHNESS_ONLY}`
  return {
    source: sourceOf(s, read),
    rows: clean.rows, rowCount: Math.min(rows.length, cap), truncated,
    ...(clean.redacted ? { redacted: clean.redacted } : {}),
    trust: { status: lines.some((l) => l.status === 'stale') ? ('stale' as const) : ('freshness_only' as const), line, tables: fresh },
  }
}

/** Two doctor lines: can ClickHouse be reached, and is anything in it stale. Empty when ClickHouse is not configured. */
export async function clickhouseChecks(maxDays: number, opts: { env?: NodeJS.ProcessEnv; fetch?: Fetch; now?: number } = {}): Promise<{ name: string; ok: boolean; detail: string; next?: string }[]> {
  let s: ClickhouseSettings | null
  try {
    s = clickhouseSettings(opts.env)
  } catch (e) {
    return [{ name: 'clickhouse', ok: false, detail: e instanceof Error ? e.message : String(e), next: CONNECT }]
  }
  if (!s) {
    const { url, user } = addressAndUser(opts.env ?? process.env)
    return url && user ? [{ name: 'clickhouse', ok: false, detail: 'Connected, but the password is missing.', next: `${CONNECT}, or set CLICKHOUSE_PASSWORD` }] : []
  }
  try {
    const r = await clickhouseTables(s, clickhouseRun(s, { fetch: opts.fetch, timeoutMs: 30_000 }), { maxDays, now: opts.now })
    const stale = r.tables.filter((t) => t.status === 'stale')
    return [
      { name: 'clickhouse', ok: true, detail: `${s.user} reads ${r.tables.length} table${r.tables.length === 1 ? '' : 's'} in ${r.source.databases.length} database${r.source.databases.length === 1 ? '' : 's'} on ${r.source.host}` },
      stale.length
        ? { name: 'clickhouse-freshness', ok: false, detail: `${stale.length} of ${r.tables.length} tables last loaded more than ${maxDays} days ago: ${stale.slice(0, 8).map((t) => `${t.database}.${t.table}`).join(', ')}${stale.length > 8 ? `, and ${stale.length - 8} more` : ''}`, next: CLI_COMMAND + ' clickhouse tables, then check the loader for those tables' }
        : { name: 'clickhouse-freshness', ok: true, detail: `No table is past the ${maxDays}-day limit` },
    ]
  } catch (e) {
    return [{ name: 'clickhouse', ok: false, detail: e instanceof Error ? e.message : String(e), next: e instanceof CliError ? e.next : CONNECT }]
  }
}
