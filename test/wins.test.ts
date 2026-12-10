import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { spawnSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { PGlite } from '@electric-sql/pglite'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js'
import { migrate, wrapPglite, type Db } from '../src/db.js'
import { DEMO_BANNER } from '../src/demo.js'
import { buildMcpServer } from '../src/mcp.js'
import {
  BEFORE_AFTER_LABEL,
  HOLDOUT_LABEL,
  WINS_RULE,
  addWin,
  formatWins,
  ingestWin,
  listWins,
  sortWins,
  winsPath,
  type WinInput,
} from '../src/wins.js'

// Northwind fixture only. Counts in that file are not from a business.

const FIXTURE = 'test/fixtures/northwind/wins.json'
const TSX = join('node_modules', 'tsx', 'dist', 'cli.mjs')
const BANNED = /[—–!]|\b(beta|pilot|experimental|crew)\b|\b(openai|anthropic|claude|gemini|copilot)\b/i

let home: string
let db: Db

beforeEach(async () => {
  home = mkdtempSync(join(tmpdir(), 'lc-wins-'))
  process.env.LIFECYCLE_HOME = home
  process.env.LIFECYCLE_NO_KEYCHAIN = '1'
  process.env.LIFECYCLE_NO_UPDATE_CHECK = '1'
  delete process.env.LIFECYCLE_WORKSPACE
  db = wrapPglite(await PGlite.create())
  await migrate(db)
})

afterEach(async () => {
  await db.close()
  rmSync(home, { recursive: true, force: true })
  for (const k of ['LIFECYCLE_HOME', 'LIFECYCLE_NO_KEYCHAIN', 'LIFECYCLE_NO_UPDATE_CHECK', 'LIFECYCLE_WORKSPACE']) delete process.env[k]
})

const fixture = () => JSON.parse(readFileSync(FIXTURE, 'utf8')) as { note: string; wins: WinInput[] }

const listedFixture = () => sortWins(fixture().wins.map((w) => ingestWin(w)))

describe('win ledger v1', { timeout: 60_000 }, () => {
  it('loads the Northwind fixture with method labels, the weaker before and after label, and holdout first', () => {
    const raw = fixture()
    expect(raw.note).toMatch(/not from a business/i)
    expect(raw.wins.map((w) => w.method)).toEqual(['before_after', 'holdout', 'before_after'])
    const listed = listedFixture()
    expect(listed.map((w) => w.method)).toEqual(['holdout', 'before_after', 'before_after'])
    expect(listed.map((w) => w.id)).toEqual(['nw-holdout', 'nw-before-after', 'nw-held-margin'])
    expect(listed.map((w) => w.status)).toEqual(['recorded', 'recorded', 'held'])
    expect(listed[0]!.evidence_label).toBe(HOLDOUT_LABEL)
    expect(listed[0]!.evidence_label).toBe('Holdout')
    expect(listed[1]!.evidence_label).toBe(BEFORE_AFTER_LABEL)
    expect(listed[1]!.evidence_label).toBe('Before and after, weaker evidence than a holdout')
    expect(listed[0]!.evidence_strength).toBeGreaterThan(listed[1]!.evidence_strength)
    expect(listed[0]!.recorded_at < listed[1]!.recorded_at).toBe(true)
    for (const w of listed) {
      expect(w.result.source).toMatch(/Northwind fixture/)
      expect(w.comparison?.source).toMatch(/Northwind fixture/)
      expect(w.example).toBe(true)
    }
    const text = formatWins(listed)
    expect(text.indexOf(HOLDOUT_LABEL)).toBeLessThan(text.indexOf(BEFORE_AFTER_LABEL))
    expect(text).toContain('Source: Northwind fixture, holdout group, order count.')
    expect(text).toContain('Source: Northwind fixture, period before the change, order count.')
    expect(text).toContain('Source: Northwind fixture, period after the change, order count.')
    expect(text).toContain(DEMO_BANNER)
    expect(text).not.toMatch(BANNED)
  })

  it('refuses a win with no evidence method and does not write it', () => {
    const raw = fixture()
    const broken = { ...raw.wins[0]! }
    delete broken.method
    expect(() => ingestWin(broken)).toThrow(/evidence method/)
    expect(() => addWin({
      change: 'Northwind checkout fix',
      kind: 'fix',
      metric: 'orders',
      value: 4,
      unit: 'count',
      source: 'Northwind fixture, order count',
    })).toThrow(/evidence method/)
    expect(listWins()).toEqual([])
    expect(() => addWin({
      change: 'Northwind checkout fix',
      kind: 'fix',
      method: 'guess',
      metric: 'orders',
      value: 4,
      unit: 'count',
      source: 'Northwind fixture, order count',
    })).toThrow(/evidence method/)
  })

  it('refuses a number with no source', () => {
    const raw = fixture()
    const noSource = { ...raw.wins[1]!, result: { ...raw.wins[1]!.result, source: '  ' } }
    expect(() => ingestWin(noSource)).toThrow(/source/i)
  })

  it('writes wins in this workspace and lists holdout first', () => {
    const later = addWin({
      change: 'Northwind browse campaign send time',
      kind: 'campaign',
      method: 'before_after',
      metric: 'orders',
      value: 18,
      unit: 'count',
      source: 'Northwind fixture, period after the change, order count',
      compareLabel: 'before',
      compareValue: 12,
      compareUnit: 'count',
      compareSource: 'Northwind fixture, period before the change, order count',
      example: true,
    })
    const earlier = addWin({
      change: 'Northwind welcome flow subject line',
      kind: 'flow',
      method: 'holdout',
      metric: 'orders',
      value: 40,
      unit: 'count',
      source: 'Northwind fixture, holdout group, order count',
      compareLabel: 'control',
      compareValue: 28,
      compareUnit: 'count',
      compareSource: 'Northwind fixture, control group, order count',
      example: true,
      recordedAt: '2026-02-01T00:00:00.000Z',
    })
    expect(later.evidence_label).toBe(BEFORE_AFTER_LABEL)
    expect(earlier.evidence_label).toBe(HOLDOUT_LABEL)
    expect(winsPath().startsWith(home)).toBe(true)
    const listed = listWins()
    expect(listed.map((w) => w.method)).toEqual(['holdout', 'before_after'])
    expect(listed[0]!.id).toBe(earlier.id)
    process.env.LIFECYCLE_WORKSPACE = 'northwind'
    expect(listWins()).toEqual([])
    delete process.env.LIFECYCLE_WORKSPACE
    expect(listWins().map((w) => w.id)).toEqual([earlier.id, later.id])
  })

  it('lists wins from the CLI with the weaker label and holdout first, and refuses a missing method', () => {
    const env = {
      ...process.env,
      LIFECYCLE_HOME: home,
      LIFECYCLE_NO_KEYCHAIN: '1',
      LIFECYCLE_NO_UPDATE_CHECK: '1',
      LIFECYCLE_WORKSPACE: '',
    }
    const cosmic = (args: string[]) => spawnSync(process.execPath, [TSX, join('src', 'cli.ts'), ...args], { encoding: 'utf8', env })
    const refused = cosmic(['wins', 'add', 'Northwind checkout fix', '--kind', 'fix', '--metric', 'orders', '--value', '4', '--unit', 'count', '--source', 'Northwind fixture, order count'])
    expect(refused.status).toBe(1)
    expect(refused.stderr).toMatch(/evidence method/)
    expect(cosmic(['--format', 'json', 'wins', 'list']).stdout).toMatch(/"wins": \[\]/)

    expect(cosmic(['wins', 'add', 'Northwind browse campaign send time', '--kind', 'campaign', '--method', 'before_after', '--metric', 'orders', '--value', '18', '--unit', 'count', '--source', 'Northwind fixture, period after the change, order count', '--compare-label', 'before', '--compare-value', '12', '--compare-unit', 'count', '--compare-source', 'Northwind fixture, period before the change, order count', '--example']).status).toBe(0)
    expect(cosmic(['wins', 'add', 'Northwind welcome flow subject line', '--kind', 'flow', '--method', 'holdout', '--metric', 'orders', '--value', '40', '--unit', 'count', '--source', 'Northwind fixture, holdout group, order count', '--compare-label', 'control', '--compare-value', '28', '--compare-unit', 'count', '--compare-source', 'Northwind fixture, control group, order count', '--example']).status).toBe(0)

    const text = cosmic(['wins', 'list'])
    expect(text.status).toBe(0)
    expect(text.stdout.indexOf(HOLDOUT_LABEL)).toBeLessThan(text.stdout.indexOf(BEFORE_AFTER_LABEL))
    expect(text.stdout).toContain('Source: Northwind fixture, holdout group, order count.')
    expect(text.stdout).toContain(DEMO_BANNER)
    const json = JSON.parse(cosmic(['--format', 'json', 'wins', 'list']).stdout) as { rule: string; wins: { method: string; evidence_label: string; evidence_strength: number; result: { source: string } }[] }
    expect(json.rule).toBe(WINS_RULE)
    expect(json.wins.map((w) => w.method)).toEqual(['holdout', 'before_after'])
    expect(json.wins[1]!.evidence_label).toBe(BEFORE_AFTER_LABEL)
    expect(json.wins[0]!.evidence_strength).toBeGreaterThan(json.wins[1]!.evidence_strength)
    expect(json.wins[0]!.result.source).toMatch(/Northwind fixture/)
    expect(cosmic(['wins']).status).toBe(0)
    const bad = cosmic(['wins', 'bogus'])
    expect(bad.status).toBe(1)
    expect(bad.stderr).toMatch(/Unknown wins command/)
  })

  it('exposes a read-only MCP list with holdout first and the weaker label', async () => {
    addWin({
      change: 'Northwind browse campaign send time',
      kind: 'campaign',
      method: 'before_after',
      metric: 'orders',
      value: 18,
      unit: 'count',
      source: 'Northwind fixture, period after the change, order count',
      example: true,
    })
    addWin({
      change: 'Northwind welcome flow subject line',
      kind: 'flow',
      method: 'holdout',
      metric: 'orders',
      value: 40,
      unit: 'count',
      source: 'Northwind fixture, holdout group, order count',
      example: true,
    })
    const [c, s] = InMemoryTransport.createLinkedPair()
    await buildMcpServer(db).connect(s)
    const client = new Client({ name: 'test', version: '0' })
    await client.connect(c)
    const tools = await client.listTools()
    const tool = tools.tools.find((t) => t.name === 'list_wins')
    expect(tool?.annotations).toMatchObject({ readOnlyHint: true })
    const list = JSON.parse(((await client.callTool({ name: 'list_wins', arguments: {} })) as { content: { text: string }[] }).content[0]!.text) as { wins: { method: string; evidence_label: string; result: { source: string } }[] }
    expect(list.wins.map((w) => w.method)).toEqual(['holdout', 'before_after'])
    expect(list.wins[1]!.evidence_label).toBe(BEFORE_AFTER_LABEL)
    expect(list.wins[0]!.result.source).toMatch(/Northwind fixture/)
  })

  it('records a held margin with its reason, window, and before and after, and does not list it as a win', () => {
    const listed = listedFixture()
    const held = listed.find((w) => w.id === 'nw-held-margin')
    expect(held).toMatchObject({
      status: 'held',
      held_reason: 'handling fee reads 0.00 on orders that normally carry one',
      method: 'before_after',
      evidence_label: BEFORE_AFTER_LABEL,
      metric: 'margin',
      example: true,
      window: { start: '2026-01-01', end: '2026-01-14' },
      result: { value: 11, unit: 'percent', source: 'Northwind fixture, period after the change, margin percent' },
      comparison: { label: 'before', value: 14, unit: 'percent', source: 'Northwind fixture, period before the change, margin percent' },
    })
    const text = formatWins(listed)
    expect(text).toContain('Held')
    expect(text).toContain('handling fee reads 0.00 on orders that normally carry one')
    expect(text).toContain('Window: 2026-01-01 to 2026-01-14.')
    expect(text).toContain('Source: Northwind fixture, period after the change, margin percent.')
    expect(text).toContain('Source: Northwind fixture, period before the change, margin percent.')
    expect(text.indexOf('[nw-holdout]')).toBeLessThan(text.indexOf('[nw-held-margin]'))
    expect(text.indexOf('[nw-before-after]')).toBeLessThan(text.indexOf('[nw-held-margin]'))
    expect(text).not.toMatch(BANNED)

    const recorded = addWin({
      change: 'Northwind browse campaign send time',
      kind: 'campaign',
      method: 'before_after',
      metric: 'orders',
      value: 18,
      unit: 'count',
      source: 'Northwind fixture, period after the change, order count',
      compareLabel: 'before',
      compareValue: 12,
      compareUnit: 'count',
      compareSource: 'Northwind fixture, period before the change, order count',
      windowStart: '2026-02-01',
      windowEnd: '2026-02-14',
      example: true,
    })
    const heldHoldout = addWin({
      change: 'Northwind welcome flow subject line held',
      kind: 'flow',
      method: 'holdout',
      metric: 'margin',
      value: 9,
      unit: 'percent',
      source: 'Northwind fixture, holdout group, margin percent',
      compareLabel: 'control',
      compareValue: 12,
      compareUnit: 'percent',
      compareSource: 'Northwind fixture, control group, margin percent',
      held: true,
      heldReason: 'VAT input missing',
      windowStart: '2026-03-01',
      windowEnd: '2026-03-14',
      example: true,
      recordedAt: '2026-01-01T00:00:00.000Z',
    })
    expect(recorded.status).toBe('recorded')
    expect(recorded.held_reason).toBeNull()
    expect(recorded.window).toEqual({ start: '2026-02-01', end: '2026-02-14' })
    expect(heldHoldout.status).toBe('held')
    expect(heldHoldout.held_reason).toBe('VAT input missing')
    const order = listWins().map((w) => w.id)
    expect(order.indexOf(recorded.id)).toBeLessThan(order.indexOf(heldHoldout.id))
    const listedText = formatWins(listWins())
    expect(listedText).toContain('Held')
    expect(listedText).toContain('VAT input missing')
    expect(listedText).toContain('Window: 2026-03-01 to 2026-03-14.')
  })

  it('refuses a held row with no reason and a recorded row that carries a held reason', () => {
    expect(() => addWin({
      change: 'Northwind handling fee on the welcome flow',
      kind: 'fix',
      method: 'before_after',
      metric: 'margin',
      value: 11,
      unit: 'percent',
      source: 'Northwind fixture, period after the change, margin percent',
      held: true,
      example: true,
    })).toThrow(/reason/)
    expect(() => addWin({
      change: 'Northwind handling fee on the welcome flow',
      kind: 'fix',
      method: 'before_after',
      metric: 'margin',
      value: 11,
      unit: 'percent',
      source: 'Northwind fixture, period after the change, margin percent',
      heldReason: 'VAT input missing',
      example: true,
    })).toThrow(/recorded/)
    expect(listWins()).toEqual([])
    const raw = fixture().wins.find((w) => w.id === 'nw-held-margin')!
    expect(() => ingestWin({ ...raw, held_reason: '   ' })).toThrow(/reason/)
    expect(() => ingestWin({ ...raw, status: 'recorded', held_reason: 'VAT input missing' })).toThrow(/recorded/)
    expect(() => ingestWin({ ...fixture().wins[1]!, window: { start: '2026-02-31', end: '2026-03-01' } })).toThrow(/date/)
    expect(() => ingestWin({ ...fixture().wins[1]!, window: { start: '2026-03-14', end: '2026-03-01' } })).toThrow(/end/)
  })

  it('lists a held margin from the CLI and MCP with status, reason and window after recorded wins', async () => {
    const env = {
      ...process.env,
      LIFECYCLE_HOME: home,
      LIFECYCLE_NO_KEYCHAIN: '1',
      LIFECYCLE_NO_UPDATE_CHECK: '1',
      LIFECYCLE_WORKSPACE: '',
    }
    const cosmic = (args: string[]) => spawnSync(process.execPath, [TSX, join('src', 'cli.ts'), ...args], { encoding: 'utf8', env })
    const heldFlags = ['wins', 'add', 'Northwind handling fee on the welcome flow', '--kind', 'fix', '--method', 'before_after', '--metric', 'margin', '--value', '11', '--unit', 'percent', '--source', 'Northwind fixture, period after the change, margin percent', '--compare-label', 'before', '--compare-value', '14', '--compare-unit', 'percent', '--compare-source', 'Northwind fixture, period before the change, margin percent', '--window-start', '2026-01-01', '--window-end', '2026-01-14', '--held', '--example']
    const noReason = cosmic(heldFlags)
    expect(noReason.status).toBe(1)
    expect(noReason.stderr).toMatch(/reason/)
    const withReasonOnRecorded = cosmic(['wins', 'add', 'Northwind handling fee on the welcome flow', '--kind', 'fix', '--method', 'before_after', '--metric', 'margin', '--value', '11', '--unit', 'percent', '--source', 'Northwind fixture, period after the change, margin percent', '--held-reason', 'VAT input missing', '--example'])
    expect(withReasonOnRecorded.status).toBe(1)
    expect(withReasonOnRecorded.stderr).toMatch(/recorded/)

    expect(cosmic(['wins', 'add', 'Northwind browse campaign send time', '--kind', 'campaign', '--method', 'before_after', '--metric', 'orders', '--value', '18', '--unit', 'count', '--source', 'Northwind fixture, period after the change, order count', '--compare-label', 'before', '--compare-value', '12', '--compare-unit', 'count', '--compare-source', 'Northwind fixture, period before the change, order count', '--window-start', '2026-02-01', '--window-end', '2026-02-14', '--example']).status).toBe(0)
    expect(cosmic([...heldFlags, '--held-reason', 'handling fee reads 0.00 on orders that normally carry one']).status).toBe(0)

    const text = cosmic(['wins', 'list'])
    expect(text.status).toBe(0)
    expect(text.stdout).toContain('Held')
    expect(text.stdout).toContain('handling fee reads 0.00 on orders that normally carry one')
    expect(text.stdout).toContain('Window: 2026-01-01 to 2026-01-14.')
    expect(text.stdout.indexOf('Northwind browse campaign send time')).toBeLessThan(text.stdout.indexOf('Northwind handling fee on the welcome flow'))
    const json = JSON.parse(cosmic(['--format', 'json', 'wins', 'list']).stdout) as { wins: { status: string; held_reason: string | null; window: { start: string; end: string } | null; method: string }[] }
    expect(json.wins.map((w) => w.status)).toEqual(['recorded', 'held'])
    expect(json.wins[1]!.held_reason).toBe('handling fee reads 0.00 on orders that normally carry one')
    expect(json.wins[1]!.window).toEqual({ start: '2026-01-01', end: '2026-01-14' })
    expect(json.wins[0]!.held_reason).toBeNull()
    expect(json.wins[0]!.window).toEqual({ start: '2026-02-01', end: '2026-02-14' })

    const [c, s] = InMemoryTransport.createLinkedPair()
    await buildMcpServer(db).connect(s)
    const client = new Client({ name: 'test', version: '0' })
    await client.connect(c)
    const list = JSON.parse(((await client.callTool({ name: 'list_wins', arguments: {} })) as { content: { text: string }[] }).content[0]!.text) as { wins: { status: string; held_reason: string | null; window: { start: string; end: string } | null }[] }
    expect(list.wins.map((w) => w.status)).toEqual(['recorded', 'held'])
    expect(list.wins[1]!.held_reason).toMatch(/handling fee reads 0.00/)
    expect(list.wins[1]!.window).toEqual({ start: '2026-01-01', end: '2026-01-14' })
  })

  it('keeps the design doc and new copy free of banned wording', () => {
    const doc = readFileSync('docs/design/win-ledger-v1.md', 'utf8')
    expect(doc).toContain('cosmic wins list')
    expect(doc).toContain('cosmic wins add')
    expect(doc).toContain(BEFORE_AFTER_LABEL)
    expect(doc).toMatch(/holdout/)
    expect(doc).toMatch(/before_after/)
    expect(doc).toMatch(/out of scope/i)
    expect(doc).toMatch(/UNCONFIRMED/)
    expect(doc).toMatch(/evidence_strength/)
    expect(doc).toMatch(/held_reason/)
    expect(doc).toMatch(/Held rows are listed after recorded rows/)
    expect(doc).toContain('The skeleton records the held state and the reason it is given. It does not compute that check.')
    expect(doc).toMatch(/UNCONFIRMED: whether the CLI reads fee, shipping, handling and VAT/)
    for (const f of ['docs/design/win-ledger-v1.md', FIXTURE]) {
      expect(readFileSync(f, 'utf8'), f).not.toMatch(BANNED)
    }
  })
})
