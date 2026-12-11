import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

// whoami is the Cloud sign-in command, not an MCP tool. A name in the MCP row
// that registerTool does not register would send an agent at a tool that is not there.

const mcpRow = (markdown: string) => {
  const row = markdown.split('\n').find((line) => line.startsWith('| MCP for an agent |'))
  if (!row) throw new Error('docs/COMMANDS.md has no MCP row')
  return [...row.matchAll(/`([a-z][a-z0-9_]*)`/g)].map((m) => m[1]!)
}

const registered = (source: string) => [...source.matchAll(/registerTool\('([a-z][a-z0-9_]*)'/g)].map((m) => m[1]!)

describe('docs/COMMANDS.md MCP tools', () => {
  it('names only tools registerTool registers in src/mcp.ts', () => {
    const named = mcpRow(readFileSync('docs/COMMANDS.md', 'utf8'))
    const tools = new Set(registered(readFileSync('src/mcp.ts', 'utf8')))
    expect(named.length).toBeGreaterThan(0)
    expect(named.filter((name) => !tools.has(name))).toEqual([])
  })
})
