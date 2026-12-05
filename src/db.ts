import { mkdirSync } from 'node:fs'
import { PGlite } from '@electric-sql/pglite'
import pg from 'pg'
import { MIGRATIONS } from './schema.js'
import { localDbPath } from './paths.js'
import { readConfig } from './config.js'
import { getSecret } from './secrets.js'
import { CliError } from './errors.js'
import { acquireWriteLock } from './lock.js'
import { CLI_COMMAND } from './names.js'

export type Row = Record<string, unknown>
export type Tx = { query(sql: string, params?: unknown[]): Promise<Row[]> }

export interface Db extends Tx {
  transaction<T>(fn: (tx: Tx) => Promise<T>): Promise<T>
  readOnly(sql: string, params?: unknown[]): Promise<Row[]>
  close(): Promise<void>
}

export function wrapPglite(client: PGlite, onClose?: () => void): Db {
  return {
    query: async (sql, params) => (await client.query<Row>(sql, params as never[])).rows,
    transaction: async (fn) => {
      const out = await client.transaction((tx) => fn({ query: async (sql, params) => (await tx.query<Row>(sql, params as never[])).rows }))
      return out as Awaited<ReturnType<typeof fn>>
    },
    readOnly: async (sql, params) => {
      await client.exec('BEGIN READ ONLY')
      try {
        return (await client.query<Row>(sql, params as never[])).rows
      } finally {
        await client.exec('ROLLBACK')
      }
    },
    close: async () => {
      try {
        await client.close()
      } finally {
        onClose?.()
      }
    },
  }
}

// LIFECYCLE_DB_SCHEMA names the schema this store lives in, for a database that
// holds one schema per store. Unset, the connection's own schema is used: whatever
// its role or URL puts first on the search path, which is `public` on a plain database.
export function dbSchema(env: NodeJS.ProcessEnv = process.env): string | null {
  const s = env.LIFECYCLE_DB_SCHEMA?.trim()
  if (!s) return null
  if (!/^[A-Za-z_][A-Za-z0-9_]{0,62}$/.test(s) || /^pg_/i.test(s) || s.toLowerCase() === 'information_schema') {
    throw new CliError('LIFECYCLE_DB_SCHEMA is not a usable schema name.', 'Use letters, numbers and underscores, such as store_acme.', 'bad_schema')
  }
  return s
}

const quoteIdent = (s: string) => `"${s.replace(/"/g, '""')}"`

// The slice of pg this file uses, so tests can pass a recorder instead of a server.
type PgClient = { query(sql: string, params?: unknown[]): Promise<{ rows: unknown[] }>; release(): void }
export type PgPool = { query(sql: string, params?: unknown[]): Promise<{ rows: unknown[] }>; connect(): Promise<PgClient>; end(): Promise<void> }

export function wrapPg(pool: PgPool, schema: string | null = dbSchema()): Db {
  return {
    // With a named schema, every statement runs with that schema set for its own transaction.
    // SET LOCAL holds on any connection, including one handed out by a transaction pooler.
    query: async (sql, params) => {
      if (!schema) return (await pool.query(sql, params as unknown[])).rows as Row[]
      const c = await pool.connect()
      try {
        await c.query('BEGIN')
        await c.query(`SET LOCAL search_path = ${quoteIdent(schema)}`)
        const rows = (await c.query(sql, params as unknown[])).rows as Row[]
        await c.query('COMMIT')
        return rows
      } catch (e) {
        await c.query('ROLLBACK').catch(() => {})
        throw e
      } finally {
        c.release()
      }
    },
    transaction: async (fn) => {
      const c = await pool.connect()
      try {
        await c.query('BEGIN')
        if (schema) await c.query(`SET LOCAL search_path = ${quoteIdent(schema)}`)
        const out = await fn({ query: async (sql, params) => (await c.query(sql, params as unknown[])).rows as Row[] })
        await c.query('COMMIT')
        return out
      } catch (e) {
        await c.query('ROLLBACK')
        throw e
      } finally {
        c.release()
      }
    },
    readOnly: async (sql, params) => {
      const c = await pool.connect()
      try {
        await c.query('BEGIN READ ONLY')
        await c.query(`SET LOCAL statement_timeout = '15s'`)
        // Pin the search path to one schema for the query: the store's own. It used to be
        // forced to `public`, which hid every table of a store that lives in its own schema.
        // System schemas are still refused by assertReadOnlySql before the query gets here.
        const own = schema ?? String(((await c.query('SELECT current_schema() AS s')).rows[0] as { s?: string } | undefined)?.s ?? 'public')
        await c.query(`SET LOCAL search_path = ${quoteIdent(own)}`)
        return (await c.query(sql, params?.length ? params : undefined)).rows as Row[]
      } finally {
        await c.query('ROLLBACK').catch(() => {})
        c.release()
      }
    },
    close: () => pool.end(),
  }
}

export async function migrate(db: Tx) {
  for (const m of MIGRATIONS) await db.query(m)
}

export async function openDb(): Promise<Db> {
  const config = readConfig()
  if (config.database.kind === 'local') {
    // A PGlite folder opened by two processes at once is damaged for good, and a
    // reader is no safer than a writer: each runs its own Postgres on the files.
    // So every open takes the store lock, waiting a short while for the holder.
    const release = await acquireWriteLock(`open: ${process.argv.slice(2, 4).join(' ') || CLI_COMMAND}`)
    try {
      mkdirSync(localDbPath(), { recursive: true, mode: 0o700 })
      const client = new PGlite(localDbPath())
      await client.waitReady
      return wrapPglite(client, release)
    } catch (e) {
      release()
      if (e instanceof CliError) throw e
      throw new CliError(
        `The local database will not open: ${e instanceof Error ? e.message : String(e)}`,
        `It may have been damaged, for example by two programs opening it at once. Move ${localDbPath()} aside and keep it, then run ${CLI_COMMAND} init and ${CLI_COMMAND} sync to rebuild from your sources.`,
        'store_damaged',
      )
    }
  }
  const url = getSecret('database-url')
  if (!url) throw new CliError('No database URL saved.', 'Set LIFECYCLE_DATABASE_URL, or run ' + CLI_COMMAND + ' init for the local database.', 'no_database')
  const schema = dbSchema()
  // With LIFECYCLE_DB_SCHEMA set, reads and writes both land in that schema.
  return wrapPg(new pg.Pool({ connectionString: url, max: 2 }) as unknown as PgPool, schema)
}

// For long-running readers (the MCP server, the dashboard): opens the store for a
// burst of calls and closes it after idleMs without one, so other processes, and
// other agents' MCP servers, get their turn instead of finding it held for hours.
export function idleDb(idleMs = 300): Db {
  let open: Promise<Db> | null = null
  let closing: Promise<void> = Promise.resolve()
  let active = 0
  let timer: NodeJS.Timeout | undefined
  const shut = () => {
    const o = open
    open = null
    // A close that fails must not block the next open or go unhandled.
    closing = o ? o.then((d) => d.close()).catch(() => {}) : closing
    return closing
  }
  const use = async <T>(fn: (db: Db) => Promise<T>): Promise<T> => {
    clearTimeout(timer)
    active += 1
    try {
      // Never open while the last instance is still closing: that would be two at once.
      if (!open) {
        await closing
        open ??= openDb().catch((e) => {
          open = null
          throw e
        })
      }
      return await fn(await open)
    } finally {
      active -= 1
      if (active === 0) {
        timer = setTimeout(() => void shut(), idleMs)
        timer.unref()
      }
    }
  }
  return {
    query: (sql, params) => use((d) => d.query(sql, params)),
    transaction: (fn) => use((d) => d.transaction(fn)),
    readOnly: (sql, params) => use((d) => d.readOnly(sql, params)),
    close: async () => {
      clearTimeout(timer)
      await shut()
    },
  }
}
