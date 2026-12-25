import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

describe('docs/WORKSPACES.md wording', () => {
  it('does not call the margin section a beta readiness plan', () => {
    const text = readFileSync('docs/WORKSPACES.md', 'utf8')
    expect(text).not.toMatch(/\bbeta\b/i)
    expect(text).toContain('cosmic-ai-desktop/docs/margin-contract.md')
  })
})
