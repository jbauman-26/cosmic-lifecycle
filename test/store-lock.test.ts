import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { spawn, spawnSync } from 'node:child_process'
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { idleDb, openDb } from '../src/db.js'
import { acquireWriteLock, lockPath, readLock } from '../src/lock.js'
import { writeConfig } from '../src/config.js'
import { localDbPath } from '../src/paths.js'
import { prepareStore } from '../src/mcp.js'

// The local store is a PGlite folder. Two processes with it open at once damage
// it for good, so every open, not only every write, takes the one store lock.

let home: string
const TSX = join('node_modules', 'tsx', 'dist', 'cli.mjs')
const env = (waitMs = '300') => ({ ...process.env, LIFECYCLE_HOME: home, LIFECYCLE_NO_KEYCHAIN: '1', LIFECYCLE_NO_UPDATE_CHECK: '1', LIFECYCLE_LOCK_WAIT_MS: waitMs })
const cli = (args: string[]) => spawnSync(process.execPath, [TSX, join('src', 'cli.ts'), '--format', 'json', ...args], { encoding: 'utf8', env: env() })

beforeEach(() => {
  home = mkdtempSync(join(tmpdir(), 'lc-storelock-'))
  process.env.LIFECYCLE_HOME = home
  process.env.LIFECYCLE_NO_KEYCHAIN = '1'
})
afterEach(() => {
  rmSync(home, { recursive: true, force: true })
  for (const k of ['LIFECYCLE_HOME', 'LIFECYCLE_NO_KEYCHAIN', 'LIFECYCLE_LOCK_WAIT_MS']) delete process.env[k]
})

// A second process that opens the store and keeps it open until killed.
function holder(): Promise<() => void> {
  const script = join(home, 'hold.mts')
  writeFileSync(script, `import { openDb } from '${resolve('src/db.ts')}'\nawait openDb()\nconsole.log('open')\nsetInterval(() => {}, 1000)\n`)
  // Node runs the script itself (no tsx wrapper process), so the kill below reaches the process
  // that holds the store. A wrapper would die alone and leave the holder running with this
  // worker's stderr open, which keeps vitest from exiting.
  const child = spawn(process.execPath, ['--import', 'tsx', script], { env: env(), stdio: ['ignore', 'pipe', 'inherit'] })
  return new Promise((ok, fail) => {
    child.stdout.on('data', (d) => String(d).includes('open') && ok(() => child.kill('SIGKILL')))
    child.on('exit', (code) => fail(new Error(`holder exited ${code}`)))
  })
}

// Runs a script that opens the store in its own process. Resolves with its exit code and output.
function proc(name: string, body: string, onLine?: (line: string) => void): Promise<{ code: number | null; err: string }> {
  const script = join(home, name)
  writeFileSync(script, `import { openDb } from '${resolve('src/db.ts')}'\n${body}\n`)
  const child = spawn(process.execPath, [TSX, script], { env: env('20000'), stdio: ['ignore', 'pipe', 'pipe'] })
  let err = ''
  child.stderr.on('data', (d) => (err += d))
  child.stdout.on('data', (d) => onLine?.(String(d)))
  return new Promise((ok) => child.on('exit', (code) => ok({ code, err })))
}

describe('one process at a time opens the local store', () => {
  it('keeps rows one process committed when a second process opens the store before the first closes', async () => {
    expect(cli(['init', '--type', 'saas']).status).toBe(0)
    let second: Promise<{ code: number | null; err: string }> | undefined
    // A commits 101 rows and keeps the store open for a while. B opens it in that window.
    const first = await proc(
      'a.mts',
      `const db = await openDb()
await db.query('CREATE TABLE loss_probe (n int)')
await db.query('INSERT INTO loss_probe SELECT generate_series(1, 101)')
console.log('committed')
await new Promise((r) => setTimeout(r, 2500))
await db.close()`,
      (line) => {
        if (line.includes('committed'))
          second = proc('b.mts', `const db = await openDb()\nawait db.query('CREATE TABLE other_probe (n int)')\nawait db.query('INSERT INTO other_probe VALUES (1)')\nawait db.close()`)
      },
    )
    expect(first.code, first.err).toBe(0)
    // B waited for A and then ran; had it given up instead, it must say busy, never open beside A.
    const b = await second!
    if (b.code !== 0) expect(b.err).toMatch(/busy|has this store open/)
    const db = await openDb()
    try {
      expect((await db.query('SELECT count(*)::int AS n FROM loss_probe'))[0]).toMatchObject({ n: 101 })
      if (b.code === 0) expect((await db.query('SELECT count(*)::int AS n FROM other_probe'))[0]).toMatchObject({ n: 1 })
    } finally {
      await db.close()
    }
  }, 90_000)

  it('a read waits for the process holding the store, then fails with busy instead of opening beside it', async () => {
    expect(cli(['init', '--type', 'saas']).status).toBe(0)
    const stop = await holder()
    try {
      const read = cli(['metrics', 'run', 'stripe_mrr'])
      expect(read.status).toBe(1)
      expect(JSON.parse(read.stderr.trim().split('\n').pop()!)).toMatchObject({ code: 'busy' })
    } finally {
      stop()
    }
    // The killed holder's lock is stale, so the next command clears it and runs.
    expect(cli(['metrics', 'list']).status).toBe(0)
  }, 60_000)

  it('the MCP and dashboard store opens only while working and lets go when idle', async () => {
    expect(cli(['init', '--type', 'saas']).status).toBe(0)
    const db = idleDb(50)
    expect((await db.query('SELECT 41 + 1 AS n'))[0]).toMatchObject({ n: 42 })
    expect(readLock()?.pid).toBe(process.pid)
    await new Promise((r) => setTimeout(r, 400))
    expect(existsSync(lockPath())).toBe(false)
    // Another process can open it now, and this one opens again on the next call.
    expect(cli(['metrics', 'list']).status).toBe(0)
    expect((await db.query('SELECT 1 AS n'))[0]).toMatchObject({ n: 1 })
    await db.close()
    expect(existsSync(lockPath())).toBe(false)
  }, 60_000)

  it('the MCP server still starts while another command holds the store, and leaves its lock alone', async () => {
    expect(await prepareStore()).toBe(false) // nothing set up yet
    expect(cli(['init', '--type', 'saas']).status).toBe(0)
    expect(await prepareStore()).toBe(true)
    expect(existsSync(lockPath())).toBe(false)
    // This test's parent process plays a sync that is still running.
    writeFileSync(lockPath(), JSON.stringify({ pid: process.ppid, command: 'sync', startedAt: new Date().toISOString() }))
    process.env.LIFECYCLE_LOCK_WAIT_MS = '100'
    expect(await prepareStore()).toBe(true)
    expect(readLock()?.pid).toBe(process.ppid)
    rmSync(lockPath())
  }, 60_000)

  it('names a damaged store, says how to recover, and frees the lock', async () => {
    expect(cli(['init', '--type', 'saas']).status).toBe(0)
    writeFileSync(join(localDbPath(), 'PG_VERSION'), 'not a version')
    const err = await openDb().catch((e) => e)
    expect(err).toMatchObject({ code: 'store_damaged' })
    expect(err.next).toMatch(/pgdata/)
    expect(err.next).toMatch(/cosmic init/)
    expect(existsSync(lockPath())).toBe(false)
    const doctor = cli(['doctor'])
    expect(doctor.stdout + doctor.stderr).toMatch(/store_damaged|will not open/)
  }, 60_000)
  it('holding one store still takes the lock of another store this process opens', async () => {
    writeConfig({ database: { kind: 'local' } })
    const a = lockPath()
    const releaseA = await acquireWriteLock('rollup')
    const other = mkdtempSync(join(tmpdir(), 'lc-storelock-b-'))
    process.env.LIFECYCLE_HOME = other
    try {
      writeConfig({ database: { kind: 'local' } })
      const releaseB = await acquireWriteLock('rollup')
      expect(readLock()?.pid).toBe(process.pid) // store B has its own lock file
      releaseB()
      releaseB() // a second release is a no-op
      expect(existsSync(lockPath())).toBe(false)
    } finally {
      process.env.LIFECYCLE_HOME = home
      rmSync(other, { recursive: true, force: true })
    }
    expect(existsSync(a)).toBe(true) // store A is still held
    releaseA()
    expect(existsSync(a)).toBe(false)
  })
})
