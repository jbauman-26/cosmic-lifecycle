import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { AGENT_PROMPT, DOCS } from '../src/docs.js'
import { buildMcpServer } from '../src/mcp.js'
import { CLI_ALIAS, CLI_BIN, CLI_COMMAND, CLI_STARSTEAD, MCP_HANDSHAKE_NAME, MCP_REGISTRATION_NAME } from '../src/names.js'
import { QUICKSTART_COMMAND } from '../src/sources-catalog.js'

const ADD_NAME = /claude mcp add (\S+)/g
const COMMAND_WORD = /(?<![A-Za-z0-9_])cosmic(?![A-Za-z0-9_-])/
const STARSTEAD_WORD = /(?<![A-Za-z0-9_])starstead(?![A-Za-z0-9_.])/

function namesIn(text: string): string[] {
  return [...text.matchAll(ADD_NAME)].map((match) => {
    const name = match[1]
    if (name === undefined) throw new Error('claude mcp add is missing a server name')
    return name
  })
}

function sourceFiles(dir: string): string[] {
  const out: string[] = []
  for (const name of readdirSync(dir)) {
    const path = join(dir, name)
    if (statSync(path).isDirectory()) out.push(...sourceFiles(path))
    else if (name.endsWith('.ts')) out.push(path)
  }
  return out
}

describe('command and MCP names stay on one constant', () => {
  it('README, llms.txt, and docs output use the registration name and the command', () => {
    const readme = readFileSync('README.md', 'utf8')
    const llms = readFileSync('llms.txt', 'utf8')
    const quickstart = DOCS.quickstart
    const addLine = `claude mcp add ${MCP_REGISTRATION_NAME} -- ${CLI_COMMAND} mcp`

    expect(namesIn(readme).length).toBeGreaterThan(0)
    expect(new Set(namesIn(readme))).toEqual(new Set([MCP_REGISTRATION_NAME]))
    expect(readme).toContain(addLine)
    expect(llms).toBe(quickstart ?? '')
    expect(namesIn(quickstart ?? '')).toEqual([MCP_REGISTRATION_NAME])
    expect(quickstart).toContain(addLine)
    for (const [topic, text] of Object.entries(DOCS)) {
      for (const name of namesIn(text)) expect(name, topic).toBe(MCP_REGISTRATION_NAME)
    }
    expect(QUICKSTART_COMMAND).toBe(`${CLI_COMMAND} docs quickstart`)
    expect(AGENT_PROMPT).toContain(`${CLI_COMMAND} docs quickstart`)
    expect(quickstart).toContain(`command ${CLI_COMMAND}, ${CLI_STARSTEAD} or ${CLI_ALIAS}`)
    expect(quickstart).toContain(`The command is ${CLI_COMMAND}; ${CLI_ALIAS} is`)
  })

  it('package.json bin matches the command constants', () => {
    const pkg = JSON.parse(readFileSync('package.json', 'utf8')) as { bin: Record<string, string> }
    expect(pkg.bin).toEqual({ ...CLI_BIN })
    expect(CLI_COMMAND in CLI_BIN).toBe(true)
    expect(CLI_ALIAS in CLI_BIN).toBe(true)
  })

  it('the MCP handshake name is the constant', () => {
    const mcp = buildMcpServer({} as never)
    const info = (mcp.server as unknown as { _serverInfo: { name: string } })._serverInfo
    expect(info.name).toBe(MCP_HANDSHAKE_NAME)
    const src = readFileSync('src/mcp.ts', 'utf8')
    expect(src).toContain('name: MCP_HANDSHAKE_NAME')
    expect(src).not.toMatch(/name:\s*['"]cosmic-lifecycle['"]/)
  })

  it('src strings do not hard-code the command or the mcp add name', () => {
    const offenders: string[] = []
    for (const file of sourceFiles('src')) {
      if (file.endsWith('names.ts')) continue
      const lines = readFileSync(file, 'utf8').split('\n')
      lines.forEach((line, index) => {
        const trimmed = line.trim()
        if (trimmed.startsWith('//') || trimmed.startsWith('*') || trimmed.startsWith('/*')) return
        if (COMMAND_WORD.test(line) || STARSTEAD_WORD.test(line) || line.includes('claude mcp add lifecycle') || line.includes("name: 'cosmic-lifecycle'") || line.includes('name: "cosmic-lifecycle"')) {
          offenders.push(`${file}:${index + 1}`)
        }
      })
    }
    expect(offenders).toEqual([])
  })
})
