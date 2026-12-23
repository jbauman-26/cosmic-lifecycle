import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { randomBytes } from 'node:crypto'
import { readCosts } from './costs.js'
import type { Tx } from './db.js'
import { CliError } from './errors.js'
import { computeMargin } from './margin.js'
import { ALL_METRICS, MARGIN_METRICS } from './metrics.js'
import { appHome } from './paths.js'
import { storeOrderHeld } from './reconcile.js'

// Same sentence as DEMO_BANNER in demo.ts. Kept here so listing a win does not load the demo.
const EXAMPLE_LINE = 'EXAMPLE. These numbers show what each check does. They are not from a business.'

// Win ledger v1. Each row is a change the owner made (a flow, a campaign, or a fix)
// and the measured result, with the evidence method. The file lives in this workspace
// only, next to notes.json. Nothing here writes to a source.
//
// evidence_strength is higher for a holdout than for before and after. Recorded rows
// are listed first, holdout before before and after. Held rows come after every
// recorded row, with their reason, and are not wins. Before and after stays weaker evidence.

export const HOLDOUT_LABEL = 'Holdout'
export const BEFORE_AFTER_LABEL = 'Before and after, weaker evidence than a holdout'
export const WINS_RULE = 'Holdout is stronger evidence than before and after, and it is listed first. Before and after is weaker evidence than a holdout. Every number names the source it came from. These records do not change a source. A held row is not a win. Held rows are listed after recorded rows, with the reason.'

const NEXT_ADD = 'cosmic wins add "Welcome flow subject" --kind flow --method holdout --metric orders --value 1 --unit count --source "the table and window the count came from"'

export type WinKind = 'flow' | 'campaign' | 'fix'
export type EvidenceMethod = 'holdout' | 'before_after'
export type WinUnit = 'count' | 'percent' | 'ratio'
export type WinStatus = 'recorded' | 'held'
export type WinWindow = { start: string; end: string }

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
  status?: string
  held_reason?: string | null
  held_since?: string | null
  window?: { start?: string; end?: string } | null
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
  status: WinStatus
  held_reason: string | null
  // Set only when this held row's metric reads a source that is currently failing the store-order check.
  // A date is the day that check first stopped matching. Null means the check is held and recorded no date.
  held_since?: string | null
  window: WinWindow | null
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
  held?: boolean
  heldReason?: string
  // Copied from the daily check record. Undefined means this add is not a store-order hold.
  // Null means the source is held and that record has no date.
  heldSince?: string | null
  windowStart?: string
  windowEnd?: string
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

function parseStatus(status: string | undefined, reason: string | null | undefined): { status: WinStatus; held_reason: string | null } {
  const text = (reason ?? '').replace(/\s+/g, ' ').trim()
  const named = status ?? 'recorded'
  if (named === 'recorded') {
    if (text) throw bad('A recorded row must not carry a held reason.')
    return { status: 'recorded', held_reason: null }
  }
  if (named === 'held') {
    if (!text) throw bad('A held row needs a reason.')
    if (text.length > 300) throw bad('A held reason is at most 300 characters.')
    return { status: 'held', held_reason: text }
  }
  throw bad('A row status is recorded or held.')
}

function parseDay(value: string, what: string): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value.trim())
  if (!match) throw bad(`${what} must be a date YYYY-MM-DD.`)
  const year = Number(match[1])
  const month = Number(match[2])
  const day = Number(match[3])
  const utc = new Date(Date.UTC(year, month - 1, day))
  if (utc.getUTCFullYear() !== year || utc.getUTCMonth() !== month - 1 || utc.getUTCDate() !== day) throw bad(`${what} is not a real date.`)
  return `${match[1]}-${match[2]}-${match[3]}`
}

function parseHeldSince(status: WinStatus, raw: WinInput): string | null | undefined {
  if (!Object.prototype.hasOwnProperty.call(raw, 'held_since') || raw.held_since === undefined) return undefined
  if (raw.held_since === null || String(raw.held_since).trim() === '') return status === 'held' ? null : undefined
  if (status !== 'held') throw bad('A recorded row must not carry a held since date.')
  return parseDay(String(raw.held_since), 'Held since')
}

// Short name `margin` is the ledger word for contribution margin percent. It is not a verified metric id.
const MARGIN_ALIAS = 'margin'

function metricNeeds(metric: string | undefined): readonly string[] | undefined {
  if (!metric) return undefined
  if (metric === MARGIN_ALIAS) return ['shopify']
  return ALL_METRICS.find((m) => m.name === metric)?.needs
}

function isMarginMetric(metric: string | undefined): boolean {
  if (!metric) return false
  if (metric === MARGIN_ALIAS) return true
  return MARGIN_METRICS.some((m) => m.name === metric)
}

function clipReason(reason: string): string {
  const text = reason.replace(/\s+/g, ' ').trim()
  return text.length > 300 ? text.slice(0, 300) : text
}

// Missing or zeroed cost inputs make a margin unread. The reason names the input. No date is invented.
function marginCostHold(): string | null {
  const costs = readCosts()
  if (!costs) return 'No costs are set for this store'
  if (costs.cogs.mode === 'percent' && costs.cogs.percent === 0) return 'Cost of goods reads 0.00'
  if (costs.shipping.mode === 'none') return 'Shipping input missing'
  if (costs.shipping.mode === 'per_order' && costs.shipping.amount === 0) return 'Shipping reads 0.00'
  if (costs.shipping.mode === 'percent' && costs.shipping.percent === 0) return 'Shipping reads 0.00'
  if (!costs.payment_fees.percent && !costs.payment_fees.per_order) return 'Payment fees read 0.00'
  return null
}

export type WinCheck = {
  held: boolean
  reason: string | null
  // Undefined: this hold is not a store-order hold, so the row must not carry held_since.
  // Null: the source is held and the daily check recorded no date.
  heldSince: string | null | undefined
}

// Read the workspace check for this metric. A held store-order source wins over a cost hold,
// because that is the check that records held_since. Never invent a date.
export async function evaluateWinCheck(db: Tx, metric: string | undefined): Promise<WinCheck> {
  const needs = metricNeeds(metric)
  if (needs) {
    const held = await storeOrderHeld(db, needs)
    if (held) return { held: true, reason: clipReason(held.reason) || 'source stopped matching store orders', heldSince: held.since }
  }
  if (isMarginMetric(metric)) {
    const costReason = marginCostHold()
    if (costReason) return { held: true, reason: costReason, heldSince: undefined }
  }
  return { held: false, reason: null, heldSince: undefined }
}

// The date the daily check stored when this metric's source stopped matching store orders.
// Undefined: that source is not currently held, so a new row must not copy an old date.
// Null: the source is held and the record has no date. Never invent one, and never treat that as recorded.
export async function heldSinceForMetric(db: Tx, metric: string | undefined): Promise<string | null | undefined> {
  const needs = metricNeeds(metric)
  if (!needs) return undefined
  const held = await storeOrderHeld(db, needs)
  if (!held) return undefined
  return held.since
}

function dayShift(day: string, delta: number): string {
  return new Date(Date.parse(`${day}T00:00:00Z`) + delta * 86400000).toISOString().slice(0, 10)
}

function inclusiveDays(start: string, end: string): number {
  return Math.round((Date.parse(`${end}T00:00:00Z`) - Date.parse(`${start}T00:00:00Z`)) / 86400000) + 1
}

async function marginPercentInWindow(db: Tx, start: string, end: string): Promise<number | null> {
  const computed = await computeMargin(db, start, inclusiveDays(start, end))
  if (computed.status !== 'ok') return null
  const rows = computed.rows.filter((row) => row.day >= start && row.day <= end)
  const revenue = rows.reduce((sum, row) => sum + row.revenue, 0)
  const cm3 = rows.reduce((sum, row) => sum + row.cm3, 0)
  if (!(revenue > 0)) return null
  return Math.round((cm3 / revenue) * 1000000) / 10000
}

function valueMissing(v: number | string | undefined): boolean {
  return v === undefined || v === ''
}

// When the workspace has local store data and the caller left a margin number out, fill it
// from contribution margin percent over the named window. Explicit CLI inputs stay as given.
export async function fillWinFromWorkspace(db: Tx, input: AddWinInput): Promise<AddWinInput> {
  if (!isMarginMetric(input.metric)) return input
  const start = (input.windowStart ?? '').trim()
  const end = (input.windowEnd ?? '').trim()
  if (!start || !end) return input
  const next = { ...input }
  if (valueMissing(next.value)) {
    const after = await marginPercentInWindow(db, start, end)
    if (after !== null) {
      next.value = after
      next.unit = next.unit ?? 'percent'
      next.source = next.source || `contribution margin percent from this workspace, ${start} to ${end}`
    }
  }
  if (input.method === 'before_after' && valueMissing(next.compareValue)) {
    const length = inclusiveDays(start, end)
    const beforeEnd = dayShift(start, -1)
    const beforeStart = dayShift(beforeEnd, -(length - 1))
    const before = await marginPercentInWindow(db, beforeStart, beforeEnd)
    if (before !== null) {
      next.compareLabel = next.compareLabel || 'before'
      next.compareValue = before
      next.compareUnit = next.compareUnit ?? next.unit ?? 'percent'
      next.compareSource = next.compareSource || `contribution margin percent from this workspace, ${beforeStart} to ${beforeEnd}`
    }
  }
  return next
}

function parseWindow(raw: { start?: string; end?: string } | null | undefined): WinWindow | null {
  if (raw == null) return null
  const start = (raw.start ?? '').trim()
  const end = (raw.end ?? '').trim()
  if (!start && !end) return null
  if (!start || !end) throw bad('A window needs a start date and an end date.')
  const window = { start: parseDay(start, 'Window start'), end: parseDay(end, 'Window end') }
  if (window.end < window.start) throw bad('A window end must be on or after its start.')
  return window
}

function statusRank(status: WinStatus): number {
  switch (status) {
    case 'recorded':
      return 0
    case 'held':
      return 1
    default: {
      const unexpected: never = status
      throw bad(`A row status is recorded or held. Got ${String(unexpected)}.`)
    }
  }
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
  const rowStatus = parseStatus(raw.status, raw.held_reason)
  const held_since = parseHeldSince(rowStatus.status, raw)
  return {
    id: parseId(raw.id),
    change: parseChange(raw.change),
    kind: parseKind(raw.kind),
    method,
    evidence_strength: evidence.evidence_strength,
    evidence_label: evidence.evidence_label,
    metric: parseMetric(raw.metric),
    status: rowStatus.status,
    held_reason: rowStatus.held_reason,
    ...(held_since !== undefined ? { held_since } : {}),
    window: parseWindow(raw.window),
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
  return [...wins].sort((a, b) => statusRank(a.status) - statusRank(b.status) || b.evidence_strength - a.evidence_strength || (a.recorded_at < b.recorded_at ? 1 : a.recorded_at > b.recorded_at ? -1 : (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)))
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
    status: input.held ? 'held' : 'recorded',
    held_reason: input.heldReason,
    ...(input.held && input.heldSince !== undefined ? { held_since: input.heldSince } : {}),
    window: input.windowStart || input.windowEnd ? { start: input.windowStart, end: input.windowEnd } : null,
  })
  const wins = readStored()
  const same = wins.find((w) => w.change.toLowerCase() === win.change.toLowerCase() && w.method === win.method && w.metric === win.metric)
  if (same) throw new CliError(`That win is already saved as ${same.id}.`, 'cosmic wins list', 'duplicate')
  if (wins.length >= MAX_WINS) throw bad(`This workspace already has ${MAX_WINS} wins.`, 'cosmic wins list')
  writeWins([...wins, win])
  return win
}

function statusWord(status: WinStatus): string {
  switch (status) {
    case 'recorded':
      return 'recorded'
    case 'held':
      return 'held'
    default: {
      const unexpected: never = status
      throw bad(`A row status is recorded or held. Got ${String(unexpected)}.`)
    }
  }
}

function formatOne(w: Win): string {
  const status = statusWord(w.status)
  const lines = [
    w.status === 'held'
      ? `[${w.id}] Held. ${w.evidence_label}. ${w.kind}: ${w.change}`
      : `[${w.id}] ${w.evidence_label}. ${w.kind}: ${w.change}`,
    w.method === 'before_after'
      ? `  after, ${w.metric}: ${w.result.value} ${w.result.unit}. Source: ${w.result.source}. Status: ${status}.`
      : `  ${w.metric}: ${w.result.value} ${w.result.unit}. Source: ${w.result.source}. Status: ${status}.`,
  ]
  if (w.comparison) lines.push(`  ${w.comparison.label}: ${w.comparison.value} ${w.comparison.unit}. Source: ${w.comparison.source}. Status: ${status}.`)
  if (w.window) lines.push(`  Window: ${w.window.start} to ${w.window.end}.`)
  if (w.status === 'held' && w.held_reason) {
    if (w.held_since) lines.push(`  Held since ${w.held_since}: ${w.held_reason}.`)
    else if (w.held_since === null) lines.push(`  Held since date unknown: ${w.held_reason}.`)
    else lines.push(`  Reason: ${w.held_reason}.`)
  }
  if (w.example) lines.push(`  ${EXAMPLE_LINE}`)
  return lines.join('\n')
}

export function formatWins(wins: Win[]): string {
  const recorded = wins.filter((w) => w.status === 'recorded')
  const held = wins.filter((w) => w.status === 'held')
  const parts: string[] = []
  if (recorded.length) parts.push(recorded.map(formatOne).join('\n\n'))
  if (held.length) parts.push(['Held', held.map(formatOne).join('\n\n')].join('\n\n'))
  return parts.join('\n\n')
}
