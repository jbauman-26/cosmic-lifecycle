import { describe, expect, it } from 'vitest'
import { spawnSync } from 'node:child_process'
import { mkdtempSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { ALL_NATIVE } from '../src/sources-catalog.js'
import { DEMO_BANNER } from '../src/demo.js'

// Audit 2026-11-30, section 6 items 17, 22 and 23: demo framing, catalog wording, one source count.

const cosmic = (home: string, args: string[]) => {
  const r = spawnSync(process.execPath, [join(process.cwd(), 'dist/cli.js'), ...args], {
    env: { ...process.env, LIFECYCLE_HOME: home, LIFECYCLE_NO_KEYCHAIN: '1', LIFECYCLE_NO_UPDATE_CHECK: '1', LIFECYCLE_WORKSPACE: '', LIFECYCLE_CLOUD_TOKEN: '', COSMIC_CLOUD_TOKEN: '', LIFECYCLE_CLOUD_URL: '' },
    encoding: 'utf8',
    input: '',
  })
  return { out: r.stdout, code: r.status }
}
const fresh = () => mkdtempSync(join(tmpdir(), 'cosmic-0240-'))
const BANNED = /test store|dev store|development store|test mode|test-mode|sample data|demo data|invented|recorded answers/i

describe('0.24.0 wording', { timeout: 60_000 }, () => {
  it('every demo opens with the example line and never says invented or sample data', () => {
    expect(DEMO_BANNER).toBe('EXAMPLE. These numbers show what each check does. They are not from a business.')
    for (const type of ['shopify', 'saas', 'b2b']) {
      const r = cosmic(fresh(), ['demo', '--type', type])
      expect(r.code, type).toBe(0)
      expect(r.out.split('\n')[0], type).toBe(DEMO_BANNER)
      expect(r.out, type).not.toMatch(BANNED)
    }
    expect(cosmic(fresh(), ['demo', '--help']).out).not.toMatch(BANNED)
  })

  it('catalog readiness lines use plain status wording', () => {
    for (const s of ALL_NATIVE) expect(s.tested, s.slug).not.toMatch(BANNED)
    for (const s of ALL_NATIVE) expect(s.tested, s.slug).not.toMatch(/test account/i)
    expect(ALL_NATIVE.find((s) => s.slug === 'shopify')!.tested).toContain('Connected on a real account: yes')
    expect(ALL_NATIVE.find((s) => s.slug === 'meta')!.tested).toContain('Not yet run on a live ad account')
    const r = cosmic(fresh(), ['sources', 'catalog'])
    expect(r.code).toBe(0)
    expect(r.out).not.toMatch(BANNED)
  })

  it('README, llms.txt and docs carry none of the banned phrases', () => {
    for (const f of ['README.md', 'llms.txt', 'docs/COMMANDS.md', 'docs/WORKSPACES.md', 'docs/METRICS.md', 'docs/PERSONAL-DATA.md']) {
      expect(readFileSync(f, 'utf8'), f).not.toMatch(BANNED)
    }
  })

  it('sources list shows all 14 built-in sources in a store workspace, matching the docs', () => {
    expect(ALL_NATIVE).toHaveLength(14)
    const home = fresh()
    expect(cosmic(home, ['init', '--type', 'shopify']).code).toBe(0)
    const list = JSON.parse(cosmic(home, ['--format', 'json', 'sources', 'list']).out)
    const rows = Array.isArray(list) ? list : list.sources
    expect(rows.filter((s: { slug: string }) => ALL_NATIVE.some((n) => n.slug === s.slug))).toHaveLength(14)
    expect(readFileSync('README.md', 'utf8')).toContain('14 native sources')
    expect(readFileSync('docs/COMMANDS.md', 'utf8')).toContain('fourteen natively')
  })
})
