import type { Config } from './config.js'
import type { Tx } from './db.js'
import { getSecret } from './secrets.js'
import { ALL_NATIVE, sourceStatus, type SourceStatus } from './sources-catalog.js'
import { NATIVE_SECRETS, type NativeSource } from './native.js'
import { SECRET_FOR } from './checklist.js'

// Exit 3 matches verdict and reconcile: the command finished, and a source is held.
export const AUTH_HELD_EXIT = 3

export type AuthState = 'ok' | 'missing' | 'expired' | 'revoked' | 'permission' | 'not_connected'

export type SourceCheck = SourceStatus & {
  lastSynced: string | null
  auth: { status: AuthState; reason: string | null }
  rows: number | null
  previousRows: number | null
  rowDelta: number | null
  held: boolean
}

type RunRow = { source: string; status: string; code: string | null; detail: string | null; rows: number; at: string }

const AUTH_HOLD: AuthState[] = ['missing', 'expired', 'revoked', 'permission']

export const authHeld = (status: AuthState) => AUTH_HOLD.includes(status)

const SKIP_SECRETS = new Set(['shopify-customer-key', 'klaviyo-write-key'])

export function requiredSecrets(slug: string): string[] {
  const names = NATIVE_SECRETS[slug as NativeSource]
  if (!names) return SECRET_FOR[slug] ? [SECRET_FOR[slug]!] : []
  return names.filter((n) => !SKIP_SECRETS.has(n))
}

export function hasRequiredKeys(slug: string): boolean {
  const names = requiredSecrets(slug)
  if (!names.length) return Boolean(SECRET_FOR[slug] && getSecret(SECRET_FOR[slug]!))
  return names.every((n) => Boolean(getSecret(n as Parameters<typeof getSecret>[0])))
}

function configured(config: Config | null, slug: string): boolean {
  if (!config) return false
  if (config[slug as keyof Config]) return true
  const piped = (config.pipeline?.sources as Record<string, unknown> | undefined)?.[slug]
  return Boolean(piped)
}

function piped(config: Config | null, slug: string): boolean {
  return Boolean((config?.pipeline?.sources as Record<string, unknown> | undefined)?.[slug])
}

export function authFromLastRun(code: string | null, detail: string | null, status: string | null): { status: AuthState; reason: string | null } | null {
  const text = `${code ?? ''} ${detail ?? ''}`.toLowerCase()
  if (code === 'key_rejected' || /\b401\b/.test(text) || /key was rejected|refused the saved key/.test(text)) {
    if (/revok/.test(text)) return { status: 'revoked', reason: detail?.trim() || 'The saved key was revoked.' }
    return { status: 'expired', reason: detail?.trim() || 'The saved key was refused. It has expired or was revoked.' }
  }
  if (code === 'scope_denied' || (code ?? '').endsWith('_permission') || /\b403\b/.test(text) || /permission|scope/.test(text)) {
    return { status: 'permission', reason: detail?.trim() || 'The saved key lacks a read permission this source needs.' }
  }
  if (status === 'failed' && /expir/.test(text)) {
    return { status: 'expired', reason: detail?.trim() || 'The saved key has expired.' }
  }
  return null
}

function clock(iso: string | null): string {
  return iso ? iso.slice(0, 16).replace('T', ' ') : 'never'
}

function deltaText(delta: number | null): string {
  if (delta === null) return 'none yet'
  if (delta === 0) return '0 unchanged'
  return delta > 0 ? `+${delta}` : String(delta)
}

// Last-synced and auth come first so a stale pull or a dead key is visible before the row count.
export function formatSourceCheck(s: SourceCheck): string {
  const auth = s.auth.reason ? `${s.auth.status}. ${s.auth.reason}` : s.auth.status
  const rows = s.rows === null ? 'none' : String(s.rows)
  const state = s.held ? 'held         ' : s.connected ? 'connected    ' : 'not connected'
  return [
    `${state} ${s.name}`,
    `  last-synced ${clock(s.lastSynced)}  auth ${auth}`,
    `  rows ${rows}  delta ${deltaText(s.rowDelta)} since last sync`,
    ...(s.next ? [`  Next: ${s.next}`] : []),
  ].join('\n')
}

export function formatConnectionReport(rows: SourceCheck[], opts: { held?: boolean } = {}): string {
  const lines = rows.map(formatSourceCheck)
  if (opts.held || rows.some((s) => s.held)) {
    lines.push('', 'HOLD one or more sources. Refresh is held until the key or permission is restored.')
  }
  return lines.join('\n')
}

async function recentRuns(db: Tx | null): Promise<Map<string, RunRow[]>> {
  const by = new Map<string, RunRow[]>()
  if (!db) return by
  try {
    const rows = await db.query(
      `SELECT source, status, code, detail, rows_written, coalesce(finished_at, started_at) AS at
       FROM meta_sync_run
       WHERE status <> 'running'
       ORDER BY source, started_at DESC`,
    )
    for (const r of rows) {
      const source = String(r.source)
      const list = by.get(source) ?? []
      if (list.length >= 2) continue
      list.push({
        source,
        status: String(r.status),
        code: r.code ? String(r.code) : null,
        detail: r.detail ? String(r.detail) : null,
        rows: Number(r.rows_written ?? 0),
        at: new Date(String(r.at)).toISOString(),
      })
      by.set(source, list)
    }
  } catch {
    // No sync table yet.
  }
  return by
}

function checkFor(base: SourceStatus, config: Config | null, runs: RunRow[]): SourceCheck {
  const last = runs[0]
  const prev = runs[1]
  const lastSynced = last?.at ?? base.lastSync
  const rows = last ? last.rows : null
  const previousRows = prev ? prev.rows : null
  const rowDelta = last && prev ? last.rows - prev.rows : null
  const isPiped = piped(config, base.slug)
  const isConfigured = configured(config, base.slug) || base.slug.startsWith('custom:') || base.slug.startsWith('pipeline:')
  let auth: { status: AuthState; reason: string | null }
  if (!isConfigured && !base.connected) {
    auth = { status: 'not_connected', reason: null }
  } else if (!isPiped && !base.slug.startsWith('custom:') && !base.slug.startsWith('pipeline:') && !hasRequiredKeys(base.slug)) {
    const name = ALL_NATIVE.find((s) => s.slug === base.slug)?.name ?? base.name
    auth = { status: 'missing', reason: `${name} key is missing.` }
  } else {
    auth = authFromLastRun(last?.code ?? null, last?.detail ?? null, last?.status ?? null) ?? { status: 'ok', reason: null }
  }
  const held = authHeld(auth.status)
  const next = held
    ? (auth.status === 'missing' ? (ALL_NATIVE.find((s) => s.slug === base.slug)?.connect ?? 'cosmic sources list') : 'cosmic doctor')
    : base.next
  return {
    ...base,
    lastSync: lastSynced,
    lastStatus: last?.status ?? base.lastStatus,
    lastSynced,
    auth,
    rows,
    previousRows,
    rowDelta,
    held,
    next,
  }
}

export async function connectionStatus(config: Config | null, db: Tx | null): Promise<SourceCheck[]> {
  const base = await sourceStatus(config, (slug) => hasRequiredKeys(slug), db)
  const runs = await recentRuns(db)
  return base.map((s) => checkFor(s, config, runs.get(s.slug) ?? []))
}

export function heldSources(rows: SourceCheck[], only?: string[] | null): SourceCheck[] {
  return rows.filter((s) => s.held && (!only?.length || only.includes(s.slug)))
}

export function missingAuthSources(rows: SourceCheck[], only?: string[] | null): SourceCheck[] {
  return rows.filter((s) => s.auth.status === 'missing' && (!only?.length || only.includes(s.slug)))
}
