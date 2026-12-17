import { spawnSync } from 'node:child_process'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { writeConfig } from '../src/config.js'
import { duckSchema } from '../src/warehouse.js'

// A local store with no warehouse file has nothing to read. Asking for uv
// here fails a fresh setup that has not loaded a warehouse source.

const saved = { ...process.env }

const freshHome = () => {
  const home = mkdtempSync(join(tmpdir(), 'cosmic-wh-empty-'))
  process.env.LIFECYCLE_HOME = home
  process.env.LIFECYCLE_NO_KEYCHAIN = '1'
  process.env.LIFECYCLE_NO_UPDATE_CHECK = '1'
  process.env.LIFECYCLE_WORKSPACE = ''
  delete process.env.LIFECYCLE_UV_PATH
  process.env.PATH = '/usr/bin:/bin'
  return home
}

const cliEnv = (home: string): NodeJS.ProcessEnv => ({
  ...process.env,
  LIFECYCLE_HOME: home,
  LIFECYCLE_NO_KEYCHAIN: '1',
  LIFECYCLE_NO_UPDATE_CHECK: '1',
  LIFECYCLE_WORKSPACE: '',
  PATH: '/usr/bin:/bin',
})

afterEach(() => {
  for (const key of Object.keys(process.env)) {
    if (!(key in saved)) delete process.env[key]
  }
  for (const [key, value] of Object.entries(saved)) {
    if (value === undefined) delete process.env[key]
    else process.env[key] = value
  }
})

describe('warehouse schema with nothing loaded', () => {
  it('lists no columns and does not ask for uv', async () => {
    const home = freshHome()
    writeConfig({ database: { kind: 'local' } })
    await expect(duckSchema()).resolves.toEqual([])

    const r = spawnSync(process.execPath, [resolve('node_modules/tsx/dist/cli.mjs'), resolve('src/cli.ts'), 'warehouse', 'schema'], {
      env: cliEnv(home),
      encoding: 'utf8',
    })
    expect(r.status, `${r.stdout}\n${r.stderr}`).toBe(0)
    expect(r.stdout).toContain('Nothing loaded yet. Run cosmic warehouse sync')
    expect(`${r.stdout}${r.stderr}`).not.toMatch(/uv/)
  })
})
