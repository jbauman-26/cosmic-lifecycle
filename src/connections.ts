import { readConfig, readRawConfig, writeConfig, writeRawConfig } from './config.js'
import { workspaceName } from './paths.js'
import { NATIVE } from './native.js'
import { assertShopifyStore } from './sources/shopify.js'
import { normalizeAccountId as normalizeMetaAccountId } from './sources/meta.js'
import { normalizeCustomerId } from './sources/google-ads.js'
import { normalizeMerchantId } from './sources/google-merchant-center.js'
import { normalizeId as normalizeMicrosoftId } from './sources/microsoft-ads.js'
import { normalizeAccountId as normalizeLinkedinId } from './sources/linkedin-ads.js'
import { normalizeRedditAccountId } from './sources/reddit-ads.js'
import { normalizeSnapAccountId } from './sources/snapchat-ads.js'
import { normalizeAdvertiserId } from './sources/tiktok-ads.js'
import { normalizeAdAccountId } from './sources/pinterest-ads.js'
import { clickhouseUrl } from './clickhouse.js'

// One connection is identified by workspace + provider + the provider's own account id.
// Names below are the ones this CLI actually connects.

export type ConnectionRow = {
  id: string
  workspace: string
  provider: string
  account: string
  key: string
  amount?: number
}

export type DuplicateGroup = {
  key: string
  workspace: string
  provider: string
  account: string
  ids: string[]
  extraIds: string[]
  remove: string
}

export type ConnectDedupe = { deduplicated: boolean; existingId: string | null }

const PROVIDER_NAME: Record<string, string> = {
  shopify: 'Shopify',
  klaviyo: 'Klaviyo',
  ga4: 'GA4',
  stripe: 'Stripe',
  meta: 'Meta',
  hubspot: 'HubSpot',
  'google-ads': 'Google Ads',
  'google-merchant-center': 'Google Merchant Center',
  'microsoft-ads': 'Microsoft Advertising',
  'linkedin-ads': 'LinkedIn Ads',
  'reddit-ads': 'Reddit Ads',
  'snapchat-ads': 'Snapchat Ads',
  'tiktok-ads': 'TikTok Ads',
  'pinterest-ads': 'Pinterest Ads',
  clickhouse: 'ClickHouse',
  pipeline: 'pipeline',
}

export const currentWorkspace = () => workspaceName() ?? 'default'

export function normalizeAccount(provider: string, raw: string): string {
  const value = String(raw ?? '').trim()
  switch (provider) {
    case 'shopify': {
      let store = value.toLowerCase().replace(/^https?:\/\//, '').replace(/\/+$/, '')
      if (store.includes('/')) store = store.split('/')[0]!
      return store
    }
    case 'meta': {
      const digits = value.replace(/^act_/i, '')
      return /^\d+$/.test(digits) ? `act_${digits}` : value.toLowerCase()
    }
    case 'google-ads':
      return value.replace(/-/g, '')
    case 'ga4':
      return value.replace(/^properties\//i, '')
    case 'google-merchant-center':
      return value.replace(/^accounts\//i, '')
    case 'linkedin-ads':
      return value.replace(/^urn:li:sponsoredAccount:/i, '')
    case 'snapchat-ads':
    case 'klaviyo':
    case 'hubspot':
    case 'stripe':
    case 'microsoft-ads':
    case 'reddit-ads':
    case 'tiktok-ads':
    case 'pinterest-ads':
      return value.toLowerCase()
    case 'clickhouse':
      return value.replace(/\/+$/, '').toLowerCase()
    default:
      return value.toLowerCase().replace(/\/+$/, '')
  }
}

// Strict normalize used on connect, after the provider's own check has accepted the id.
export function canonicalAccount(provider: string, raw: string): string {
  switch (provider) {
    case 'shopify':
      return assertShopifyStore(raw)
    case 'meta':
      return normalizeMetaAccountId(raw)
    case 'google-ads':
      return normalizeCustomerId(raw)
    case 'google-merchant-center':
      return normalizeMerchantId(raw)
    case 'microsoft-ads':
      return normalizeMicrosoftId(raw, 'account')
    case 'linkedin-ads':
      return normalizeLinkedinId(raw)
    case 'reddit-ads':
      return normalizeRedditAccountId(raw)
    case 'snapchat-ads':
      return normalizeSnapAccountId(raw)
    case 'tiktok-ads':
      return normalizeAdvertiserId(raw)
    case 'pinterest-ads':
      return normalizeAdAccountId(raw)
    case 'ga4':
      return normalizeAccount('ga4', raw)
    case 'clickhouse':
      try {
        return clickhouseUrl(raw)
      } catch {
        return normalizeAccount('clickhouse', raw)
      }
    default:
      return normalizeAccount(provider, raw)
  }
}

export function connectionKey(workspace: string, provider: string, account: string): string {
  return `${workspace}\0${provider}\0${normalizeAccount(provider, account)}`
}

export function connectionId(provider: string, account: string, given?: string): string {
  return given?.trim() || `${provider}:${normalizeAccount(provider, account)}`
}

const asRows = (value: unknown): Record<string, unknown>[] => {
  if (!value) return []
  if (Array.isArray(value)) return value.filter((v) => v && typeof v === 'object') as Record<string, unknown>[]
  if (typeof value === 'object') return [value as Record<string, unknown>]
  return []
}

function accountOf(provider: string, row: Record<string, unknown>): string {
  switch (provider) {
    case 'shopify':
      return String(row.store ?? '')
    case 'ga4':
      return String(row.property ?? '')
    case 'google-ads':
      return String(row.customer ?? '')
    case 'klaviyo':
      return String(row.account ?? 'klaviyo')
    case 'stripe':
      return String(row.account ?? row.mode ?? 'stripe')
    case 'hubspot':
      return String(row.portal ?? 'hubspot')
    case 'clickhouse':
      return `${row.url ?? ''} ${row.user ?? ''}`.trim()
    default:
      return String(row.account ?? row.customer ?? row.store ?? row.property ?? provider)
  }
}

function warehouseAccount(slug: string, params: Record<string, string> | undefined): string {
  const p = params ?? {}
  const named = p.shop ?? p.store ?? p.subdomain ?? p.account ?? p.property ?? p.customer ?? p.shop_domain
  if (named) return `${slug}:${named}`
  const keys = Object.keys(p).sort()
  return keys.length ? `${slug}:${keys.map((k) => `${k}=${p[k]}`).join(',')}` : slug
}

export function listConnections(raw: Record<string, unknown> = readRawConfig(), workspace = currentWorkspace()): ConnectionRow[] {
  const rows: ConnectionRow[] = []
  const push = (provider: string, account: string, id?: string, amount?: number) => {
    if (!account) return
    const normalized = normalizeAccount(provider, account)
    rows.push({
      id: connectionId(provider, normalized, id),
      workspace,
      provider,
      account: normalized,
      key: connectionKey(workspace, provider, normalized),
      ...(amount !== undefined ? { amount } : {}),
    })
  }

  for (const provider of [...NATIVE, 'clickhouse'] as string[]) {
    for (const row of asRows(raw[provider])) {
      push(provider, accountOf(provider, row), typeof row.id === 'string' ? row.id : undefined, typeof row.amount === 'number' ? row.amount : undefined)
    }
  }

  const warehouse = raw.warehouse as { sources?: Record<string, { params?: Record<string, string>; id?: string }> } | undefined
  for (const [slug, s] of Object.entries(warehouse?.sources ?? {})) {
    push(slug, warehouseAccount(slug, s.params), s.id)
  }

  const pipeline = raw.pipeline as { sources?: Record<string, { schema?: string; tool?: string; id?: string }>; schemas?: Record<string, { tool?: string }> } | undefined
  for (const [source, s] of Object.entries(pipeline?.sources ?? {})) {
    push(`pipeline:${source}`, `${s.tool ?? ''}:${s.schema ?? source}`, s.id)
  }
  for (const [schema, s] of Object.entries(pipeline?.schemas ?? {})) {
    push('pipeline', `${s.tool ?? ''}:${schema}`)
  }

  if (Array.isArray(raw.connections)) {
    for (const row of asRows(raw.connections)) {
      const provider = String(row.provider ?? '')
      const account = String(row.account ?? '')
      if (provider && account) push(provider, account, typeof row.id === 'string' ? row.id : undefined, typeof row.amount === 'number' ? row.amount : undefined)
    }
  }

  return rows
}

export function uniqueConnections(rows: ConnectionRow[] = listConnections()): ConnectionRow[] {
  const seen = new Set<string>()
  const out: ConnectionRow[] = []
  for (const row of rows) {
    if (seen.has(row.key)) continue
    seen.add(row.key)
    out.push(row)
  }
  return out
}

export function duplicateConnections(rows: ConnectionRow[] = listConnections()): DuplicateGroup[] {
  const groups = new Map<string, ConnectionRow[]>()
  for (const row of rows) groups.set(row.key, [...(groups.get(row.key) ?? []), row])
  const out: DuplicateGroup[] = []
  for (const [, list] of groups) {
    if (list.length < 2) continue
    const first = list[0]!
    const native = (NATIVE as readonly string[]).includes(first.provider)
    out.push({
      key: first.key,
      workspace: first.workspace,
      provider: first.provider,
      account: first.account,
      ids: list.map((r) => r.id),
      extraIds: list.slice(1).map((r) => r.id),
      remove: native || first.provider === 'clickhouse' ? `cosmic disconnect ${first.provider}` : first.provider.startsWith('pipeline') ? `cosmic disconnect ${first.provider}` : `cosmic warehouse disconnect ${first.provider}`,
    })
  }
  return out
}

export function findExisting(provider: string, account: string, workspace = currentWorkspace()): ConnectionRow | undefined {
  const key = connectionKey(workspace, provider, account)
  const rows = listConnections(readRawConfig(), workspace).filter((r) => r.provider === provider)
  const exact = rows.find((r) => r.key === key)
  if (exact) return exact
  // A Klaviyo row saved before the account id was stored still counts as this workspace's Klaviyo connection.
  if (provider === 'klaviyo') return rows.find((r) => r.account === 'klaviyo')
  return undefined
}

// Writes one provider section. Same-key reconnect refreshes the kept row and leaves any extra
// duplicate rows on disk. A different account replaces the section, as connect always has.
export function saveProviderSection(provider: string, account: string, section: Record<string, unknown>) {
  const raw = readRawConfig()
  const existing = findExisting(provider, account)
  const id = (typeof section.id === 'string' && section.id) || existing?.id || connectionId(provider, account)
  const stored = raw[provider]
  const storedId = stored && typeof stored === 'object' && !Array.isArray(stored) && typeof (stored as { id?: unknown }).id === 'string'
  // Keep the saved shape the rest of the CLI already reads. Write an id only when
  // the row already had one, so a reconnect does not invent a new field.
  const next = typeof section.id === 'string' || storedId ? { ...section, id } : { ...section }
  if (Array.isArray(raw[provider])) {
    if (existing) {
      refreshLegacyRow(provider, account, next)
      return id
    }
    raw[provider] = next
    writeRawConfig(raw)
    return id
  }
  writeConfig({ ...readConfig(), [provider]: next } as never)
  return id
}

export function dedupeResult(provider: string, account: string): ConnectDedupe {
  const existing = findExisting(provider, account)
  return existing ? { deduplicated: true, existingId: existing.id } : { deduplicated: false, existingId: null }
}

export function alreadyConnectedLine(i: { provider: string; account: string; workspace?: string }): string {
  const name = PROVIDER_NAME[i.provider] ?? i.provider
  const workspace = i.workspace ?? currentWorkspace()
  return `Already connected: ${name} ${normalizeAccount(i.provider, i.account)} (workspace ${workspace}). Kept the existing connection.`
}

export function checkedTotal(rows: { workspace?: string; provider: string; account: string; amount?: number }[]): number {
  const mapped: ConnectionRow[] = rows.map((r, i) => {
    const workspace = r.workspace ?? currentWorkspace()
    const account = normalizeAccount(r.provider, r.account)
    return { id: `row-${i}`, workspace, provider: r.provider, account, key: connectionKey(workspace, r.provider, account), amount: r.amount ?? 0 }
  })
  return uniqueConnections(mapped).reduce((n, r) => n + (r.amount ?? 0), 0)
}

export function refreshLegacyRow(provider: string, account: string, patch: Record<string, unknown>): boolean {
  const raw = readRawConfig()
  const value = raw[provider]
  if (!Array.isArray(value)) return false
  const key = connectionKey(currentWorkspace(), provider, account)
  let touched = false
  raw[provider] = value.map((row: Record<string, unknown>) => {
    if (!row || typeof row !== 'object') return row
    if (connectionKey(currentWorkspace(), provider, accountOf(provider, row)) !== key) return row
    touched = true
    return { ...row, ...patch, id: typeof row.id === 'string' ? row.id : connectionId(provider, account) }
  })
  if (touched) writeRawConfig(raw)
  return touched
}

export function duplicateFinding(): { name: string; ok: boolean; detail: string; next?: string } | null {
  let raw: Record<string, unknown> = {}
  try {
    raw = readRawConfig()
  } catch {
    return null
  }
  const dups = duplicateConnections(listConnections(raw))
  if (!dups.length) return null
  const detail = dups.map((d) => `${PROVIDER_NAME[d.provider] ?? d.provider} ${d.account} is connected ${d.ids.length} times (${d.ids.join(', ')})`).join('. ')
  return {
    name: 'duplicate-connections',
    ok: false,
    detail: `${detail}. Extra rows can double-count a checked number. Nothing was deleted.`,
    next: dups[0]!.remove,
  }
}
