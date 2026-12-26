import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { PGlite } from '@electric-sql/pglite'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js'
import { migrate, wrapPglite, type Db } from '../src/db.js'
import { buildMcpServer } from '../src/mcp.js'
import { writeConfig } from '../src/config.js'

let home: string
let db: Db
const ENV = ['LIFECYCLE_HOME', 'LIFECYCLE_NO_KEYCHAIN', 'LIFECYCLE_WORKSPACE', 'HOME']
const saved: Record<string, string | undefined> = {}

beforeEach(async () => {
  for (const k of ENV) saved[k] = process.env[k]
  home = mkdtempSync(join(tmpdir(), 'cosmic-mcp-lock-'))
  process.env.LIFECYCLE_HOME = home
  process.env.HOME = home
  process.env.LIFECYCLE_NO_KEYCHAIN = '1'
  delete process.env.LIFECYCLE_WORKSPACE
  writeConfig({ database: { kind: 'local' } })
  db = wrapPglite(await PGlite.create())
  await migrate(db)
})
afterEach(async () => {
  await db.close()
  rmSync(home, { recursive: true, force: true })
  for (const k of ENV) if (saved[k] === undefined) delete process.env[k]
  else process.env[k] = saved[k]
})

const mcp = async (lockedWorkspace?: string) => {
  const [c, s] = InMemoryTransport.createLinkedPair()
  const server = buildMcpServer(db, undefined, lockedWorkspace ? { lockedWorkspace } : undefined)
  await server.connect(s)
  const client = new Client({ name: 'test', version: '0' })
  await client.connect(c)
  const call = async (name: string, args: Record<string, unknown> = {}) => {
    const r = (await client.callTool({ name, arguments: args })) as { content: { text: string }[]; isError?: boolean }
    return { isError: Boolean(r.isError), body: r.isError ? r.content[0]!.text : JSON.parse(r.content[0]!.text) }
  }
  return { client, call, server }
}

describe('workspace-locked MCP session', () => {
  it('keeps the unlocked workspace tool as before, plus the workspace name', async () => {
    const { client, call } = await mcp()
    try {
      const w = await call('workspace')
      expect(w.isError).toBe(false)
      expect(w.body).toMatchObject({ type: 'shopify', reference: 'shopify', workspace: 'default' })
      expect(w.body.locked).toBeUndefined()
    } finally {
      await client.close()
    }
  })

  it('exposes the locked workspace and refuses stores that mix clients', async () => {
    process.env.LIFECYCLE_WORKSPACE = 'acme-co'
    const { client, call, server } = await mcp('acme-co')
    try {
      const listed = await client.getInstructions()
      expect(listed).toContain('locked to workspace acme-co')
      expect(listed).toContain('ad_platform_purchases')

      const w = await call('workspace')
      expect(w.body).toMatchObject({ workspace: 'acme-co', locked: true })
      expect(String(w.body.lock)).toMatch(/locked to workspace acme-co/)

      const all = await call('metric', { name: 'shopify_orders', stores: 'all', currency: 'USD' })
      expect(all.isError).toBe(true)
      expect(String(all.body)).toMatch(/locked to workspace acme-co/)
      expect(String(all.body)).toMatch(/every store|mixing/)

      const other = await call('metric', { name: 'shopify_orders', stores: ['acme-co', 'other-co'], currency: 'USD' })
      expect(other.isError).toBe(true)
      expect(String(other.body)).toMatch(/other-co/)

      const named = await call('metric', { name: 'shopify_orders', stores: ['other-co'], currency: 'USD' })
      expect(named.isError).toBe(true)

      const own = await call('metric', { name: 'shopify_orders', days: 30 })
      expect(own.isError).toBe(false)
      expect(own.body).toMatchObject({ metric: 'shopify_orders', workspace: 'acme-co', locked: true })

      const same = await call('metric', { name: 'shopify_orders', stores: ['acme-co'], currency: 'USD' })
      expect(same.isError).toBe(false)
      expect(same.body).toMatchObject({ workspace: 'acme-co', locked: true })
    } finally {
      await client.close()
      await server.close()
    }
  })

  it('stamps workspace on query, reconcile, revenue_per_flow and audit_flows', async () => {
    const { client, call } = await mcp('default')
    try {
      expect((await call('query', { sql: 'SELECT 1 AS one' })).body).toMatchObject({ workspace: 'default', locked: true })
      const rec = await call('reconcile')
      expect(rec.body).toMatchObject({ workspace: 'default', locked: true, campaign_gate: { name: 'ad_platform_purchases' } })
      expect((await call('revenue_per_flow')).body).toMatchObject({ workspace: 'default', locked: true })
      expect((await call('audit_flows')).body).toMatchObject({ workspace: 'default', locked: true })
    } finally {
      await client.close()
    }
  })

  it('still lets an unlocked session ask for every store', async () => {
    const { client, call } = await mcp()
    try {
      const all = await call('metric', { name: 'shopify_orders', stores: 'all', currency: 'USD' })
      expect(all.isError).toBe(false)
      expect(all.body.workspace).toBe('default')
      expect(all.body.locked).toBeUndefined()
    } finally {
      await client.close()
    }
  })
})
