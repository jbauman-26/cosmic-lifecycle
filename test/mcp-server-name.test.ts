import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { DOCS } from '../src/docs.js'

// The name passed to `claude mcp add` is the server name in the client config.
// The docs quickstart, the committed dist build, and llms.txt all use lifecycle.
const ADD_NAME = /claude mcp add (\S+)/g

function namesIn(text: string): string[] {
  return [...text.matchAll(ADD_NAME)].map((match) => {
    const name = match[1]
    if (name === undefined) throw new Error('claude mcp add is missing a server name')
    return name
  })
}

describe('MCP server name', () => {
  it('README and the docs quickstart use the same server name', () => {
    const readme = namesIn(readFileSync('README.md', 'utf8'))
    const quickstart = namesIn(DOCS.quickstart)
    const llms = namesIn(readFileSync('llms.txt', 'utf8'))
    const srcDocs = namesIn(readFileSync('src/docs.ts', 'utf8'))
    const distDocs = namesIn(readFileSync('dist/docs.js', 'utf8'))

    expect(readme.length).toBeGreaterThan(0)
    expect(quickstart).toEqual(['lifecycle'])
    expect(llms).toEqual(quickstart)
    expect(new Set([...readme, ...srcDocs, ...distDocs])).toEqual(new Set(['lifecycle']))
  })
})
