import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { randomBytes } from 'node:crypto'
import { appHome } from './paths.js'
import { CliError } from './errors.js'

// Same sentence as DEMO_BANNER in demo.ts. Kept here so listing a win does not load the demo.
const EXAMPLE_LINE = 'EXAMPLE. These numbers show what each check does. They are not from a business.'

// Win ledger v1. Each row is a change the owner made (a flow, a campaign, or a fix)
// and the measured result, with the evidence method. The file lives in this workspace
// only, next to notes.json. Nothing here writes to a source.
//
// evidence_strength is higher for a holdout than for before and after, and list order
// follows that number, so a holdout is always shown before a before and after row.
// Before and after stays in the ledger. It is always labeled as weaker evidence.

export const HOLDOUT_LABEL = 'Holdout'
export const BEFORE_AFTER_LABEL = 'Before and after, weaker evidence than a holdout'
export const WINS_RULE = 'Holdout is stronger evidence than before and after, and it is listed first. Before and after is weaker evidence than a holdout. Every number names the source it came from. These records do not change a source.'

const NEXT_ADD = 'cosmic wins add "Welcome flow subject" --kind flow --method holdout --metric orders --value 1 --unit count --source "the table and window the count came from"'

export type WinKind = 'flow' | 'campaign' | 'fix'
export type EvidenceMethod = 'holdout' | 'before_after'
export type WinUnit = 'count' | 'percent' | 'ratio'

export type MeasuredNumber = { value: number; unit: WinUnit; source: string }
export type WinComparison = MeasuredNumber & { label: string }

// Shape stored in the Northwind fixture and accepted by ingestWin. Derived fields
// (evidence_strength, evidence_label) are filled from method and are not trusted from the file.
export type WinInput = {
  id?: string
  change?: string
  kind?: string
  method?: string | null
  metric?: string
  example?: boolean
  recorded_at?: string
  result?: { value?: number; unit?: string; source?: string }
  comparison?: { label?: string; value?: number; unit?: string; source?: string } | null
}

export type Win = {
  id: string
  change: string
  kind: WinKind
  method: EvidenceMethod
  evidence_strength: number
  evidence_label: string
  metric: string
  example: boolean
  recorded_at: string
  result: MeasuredNumber
  comparison: WinComparison | null
}

export type AddWinInput = {
  change: string
  kind?: string
  method?: string
  metric?: string
  value?: number | string
  unit?: string
  source?: string
  compareLabel?: string
  compareValue?: number | string
  compareUnit?: string
  compareSource?: string
  example?: boolean
  recordedAt?: string
  id?: string
}

const MAX_WINS = 200
const bad = (message: string, next = NEXT_ADD) => new CliError(message, next, 'bad_value')

export const winsPath = () => join(appHome(), 'wins.json')

function parseMethod(method: string | null | undefined): EvidenceMethod {
  if (method === 'holdout' || method === 'before_after') return method
  throw bad('A win needs an evidence method: holdout or before_after.')
}

function evidenceOf(method: EvidenceMethod): { evidence_strength: number; evidence_label: string } {
  switch (method) {
    case 'holdout':
      return { evidence_strength: 2, evidence_label: HOLDOUT_LABEL }
    case 'before_after':
      return { evidence_strength: 1, evidence_label: BEFORE_AFTER_LABEL }
    default: {
      const unexpected: never = method
      throw bad(`A win needs an evidence method: holdout or before_after. Got ${String(unexpected)}.`)
    }
  }
}

function parseKind(kind: string | undefined): WinKind {
  if (kind === 'flow' || kind === 'campaign' || kind === 'fix') return kind
  throw bad('A win kind is flow, campaign or fix.')
}

function parseUnit(unit: string | undefined, what: string): WinUnit {
  if (unit === 'count' || unit === 'percent' || unit === 'ratio') return unit
  throw bad(`The ${what} unit is count, percent or ratio.`)
}

function parseNumber(v: unknown, what: string, unit: WinUnit): number {
  const n = typeof v === 'number' ? v : Number(String(v ?? '').trim())
  if (!Number.isFinite(n) || n < 0 || n > 1_000_000_000_000) throw bad(`The ${what} needs a number that is zero or greater.`)
  if (unit === 'percent' && n > 100) throw bad(`The ${what} percent must be from 0 to 100.`)
  return Math.round(n * 10000) / 10000
}

function parseChange(change: string | undefined): string {
  const t = (change ?? '').replace(/\s+/g, ' ').trim()
  if (!t) throw bad('A win needs a short description of the change.')
  if (t.length > 200) throw bad('A change description is at most 200 characters.')
  return t
}

function parseMetric(metric: string | undefined): string {
  const m = (metric ?? '').trim()
  if (!/^[a-z][a-z0-9_]{2,63}$/.test(m)) throw bad(`Not a metric name: ${m || '(missing)'}.`, 'Use a short name such as orders.')
  return m
}

function requireSource(source: string | undefined): string {
  const t = (source ?? '').replace(/\s+/g, ' ').trim()
  if (!t) throw bad('Every number needs a source saying where it came from.', 'cosmic wins add "Welcome flow subject" --kind flow --method holdout --metric orders --value 1 --unit count --source "the table and window the count came from"')
  if (t.length > 300) throw bad('A source is at most 300 characters.')
  return t
}

function parseWhen(v: string | undefined): string {
  if (!v) return new Date().toISOString()
  const t = Date.parse(v)
  if (!Number.isFinite(t)) throw bad('recorded_at must be a date.', 'cosmic wins list')
  return new Date(t).toISOString()
}

function parseId(id: string | undefined): string {
  if (!id) return randomBytes(3).toString('hex')
  if (!/^[a-z0-9][a-z0-9-]{0,39}$/.test(id)) throw bad('A win id is 1 to 40 lowercase letters, numbers and dashes.', 'cosmic wins list')
  return id
}

export function ingestWin(raw: WinInput): Win {
  const method = parseMethod(raw.method)
  const evidence = evidenceOf(method)
  const resultUnit = parseUnit(raw.result?.unit, 'result')
  const comparison = raw.comparison
    ? {
        label: (raw.comparison.label ?? '').replace(/\s+/g, ' ').trim(),
        value: parseNumber(raw.comparison.value, 'comparison', parseUnit(raw.comparison.unit, 'comparison')),
        unit: parseUnit(raw.comparison.unit, 'comparison'),
        source: requireSource(raw.comparison.source),
      }
    : null
  if (comparison && !comparison.label) throw bad('A comparison needs a short label, such as control or before.')
  if (comparison && comparison.label.length > 40) throw bad('A comparison label is at most 40 characters.')
  return {
    id: parseId(raw.id),
    change: parseChange(raw.change),
    kind: parseKind(raw.kind),
    method,
    evidence_strength: evidence.evidence_strength,
    evidence_label: evidence.evidence_label,
    metric: parseMetric(raw.metric),
    example: raw.example === true,
    recorded_at: parseWhen(raw.recorded_at),
    result: {
      value: parseNumber(raw.result?.value, 'result', resultUnit),
      unit: resultUnit,
      source: requireSource(raw.result?.source),
    },
    comparison,
  }
}

export function sortWins(wins: Win[]): Win[] {
  return [...wins].sort((a, b) => b.evidence_strength - a.evidence_strength || (a.recorded_at < b.recorded_at ? 1 : a.recorded_at > b.recorded_at ? -1 : (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)))
}

function readStored(): Win[] {
  const p = winsPath()
  if (!existsSync(p)) return []
  let data: unknown
  try {
    data = JSON.parse(readFileSync(p, 'utf8'))
  } catch {
    throw new CliError(`wins.json is not valid JSON: ${p}`, 'Fix or delete the file, then run cosmic wins list', 'bad_value')
  }
  const rows = (data as { wins?: unknown })?.wins
  if (!Array.isArray(rows)) throw new CliError(`wins.json has no wins list: ${p}`, 'Fix or delete the file, then run cosmic wins list', 'bad_value')
  return rows.map((row) => ingestWin((row ?? {}) as WinInput))
}

function writeWins(wins: Win[]) {
  const p = winsPath()
  mkdirSync(dirname(p), { recursive: true })
  const tmp = `${p}.${process.pid}.tmp`
  writeFileSync(tmp, JSON.stringify({ wins }, null, 2) + '\n', { mode: 0o600 })
  renameSync(tmp, p)
}

export function listWins(): Win[] {
  return sortWins(readStored())
}

function comparisonFrom(input: AddWinInput): WinInput['comparison'] {
  const any = [input.compareLabel, input.compareValue, input.compareUnit, input.compareSource].some((v) => v !== undefined && v !== '')
  if (!any) return null
  return {
    label: input.compareLabel,
    value: typeof input.compareValue === 'number' ? input.compareValue : Number(input.compareValue),
    unit: input.compareUnit ?? input.unit,
    source: input.compareSource,
  }
}

export function addWin(input: AddWinInput): Win {
  const win = ingestWin({
    id: input.id,
    change: input.change,
    kind: input.kind,
    method: input.method,
    metric: input.metric,
    example: input.example,
    recorded_at: input.recordedAt,
    result: {
      value: typeof input.value === 'number' ? input.value : Number(input.value),
      unit: input.unit,
      source: input.source,
    },
    comparison: comparisonFrom(input),
  })
  const wins = readStored()
  const same = wins.find((w) => w.change.toLowerCase() === win.change.toLowerCase() && w.method === win.method && w.metric === win.metric)
  if (same) throw new CliError(`That win is already saved as ${same.id}.`, 'cosmic wins list', 'duplicate')
  if (wins.length >= MAX_WINS) throw bad(`This workspace already has ${MAX_WINS} wins.`, 'cosmic wins list')
  writeWins([...wins, win])
  return win
}

export function formatWins(wins: Win[]): string {
  return wins.map((w) => {
    const lines = [
      `[${w.id}] ${w.evidence_label}. ${w.kind}: ${w.change}`,
      `  ${w.metric}: ${w.result.value} ${w.result.unit}. Source: ${w.result.source}.`,
    ]
    if (w.comparison) lines.push(`  ${w.comparison.label}: ${w.comparison.value} ${w.comparison.unit}. Source: ${w.comparison.source}.`)
    if (w.example) lines.push(`  ${EXAMPLE_LINE}`)
    return lines.join('\n')
  }).join('\n\n')
}
