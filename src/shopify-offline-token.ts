import { chmodSync, existsSync, readFileSync, unlinkSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { appHome, configPath, ensureHome } from './paths.js'
import { fetchJson, HttpError } from './http.js'
import { SHOPIFY_VERSION, assertShopifyStore, shopifyTokenGrant, type ShopifyGrant } from './sources/shopify.js'

// Shopify offline tokens last until the app is uninstalled, or they expire and
// must be rotated. Client credentials tokens last 24 hours. This check reads
// stored expiry metadata and, when a token is present, asks Shopify whether it
// still works. The token itself is never written to the metadata file or printed.

export type DoctorStatus = 'ok' | 'warn' | 'fail' | 'held'

export type ShopifyOfflineMeta = {
  store: string
  expiresAt: string | null
  expiresIn: number | null
  refreshExpiresAt: string | null
  scope: string | null
  obtainedAt: string
}

export type ShopifyOfflineCheck = {
  name: 'shopify-offline-token'
  ok: boolean
  status: DoctorStatus
  detail: string
  next?: string
}

export const SHOPIFY_OFFLINE_TOKEN_ENV = 'LIFECYCLE_SHOPIFY_OFFLINE_TOKEN'
export const EXPIRING_SOON_DAYS = 14
const SHORT_TOKEN_MS = 2 * 86400000
const SHORT_TOKEN_SOON_MS = 2 * 3600000
const NEEDED_SCOPE = 'read_orders'
const ROTATE = 'Re-authenticate Shopify or rotate the offline token, then cosmic connect shopify --store NAME.myshopify.com --client-id ID --secret-env NAME'
const CONNECT = 'cosmic connect shopify --store NAME.myshopify.com --client-id ID --secret-env NAME'

export const offlineTokenMetaPath = () => join(appHome(), 'shopify-offline-token.json')

export function storedOfflineToken(env: NodeJS.ProcessEnv = process.env): string | undefined {
  const v = env[SHOPIFY_OFFLINE_TOKEN_ENV]
  return v && v.trim() ? v.trim() : undefined
}

export function readOfflineTokenMeta(): ShopifyOfflineMeta | null {
  const file = offlineTokenMetaPath()
  if (!existsSync(file)) return null
  try {
    const raw = JSON.parse(readFileSync(file, 'utf8')) as Record<string, unknown>
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null
    const store = typeof raw.store === 'string' ? raw.store : ''
    if (!store) return null
    return {
      store,
      expiresAt: typeof raw.expiresAt === 'string' ? raw.expiresAt : raw.expiresAt === null ? null : null,
      expiresIn: typeof raw.expiresIn === 'number' && Number.isFinite(raw.expiresIn) ? raw.expiresIn : null,
      refreshExpiresAt: typeof raw.refreshExpiresAt === 'string' ? raw.refreshExpiresAt : null,
      scope: typeof raw.scope === 'string' ? raw.scope : null,
      obtainedAt: typeof raw.obtainedAt === 'string' ? raw.obtainedAt : '',
    }
  } catch {
    return null
  }
}

export function writeOfflineTokenMeta(meta: ShopifyOfflineMeta) {
  // Tests and connect both write here. Skip when there is no workspace yet, so a
  // bare token request cannot create a home folder of its own.
  if (!process.env.LIFECYCLE_HOME && !existsSync(configPath())) return
  ensureHome()
  const file = offlineTokenMetaPath()
  const body = {
    store: meta.store,
    expiresAt: meta.expiresAt,
    expiresIn: meta.expiresIn,
    refreshExpiresAt: meta.refreshExpiresAt,
    scope: meta.scope,
    obtainedAt: meta.obtainedAt,
  }
  writeFileSync(file, JSON.stringify(body, null, 2) + '\n', { mode: 0o600 })
  chmodSync(file, 0o600)
}

export function clearOfflineTokenMeta() {
  const file = offlineTokenMetaPath()
  if (existsSync(file)) unlinkSync(file)
}

export function metaFromGrant(store: string, grant: Pick<ShopifyGrant, 'scope' | 'expiresIn' | 'refreshExpiresIn'>, now = Date.now()): ShopifyOfflineMeta {
  const expiresIn = grant.expiresIn != null && grant.expiresIn > 0 ? grant.expiresIn : null
  const refreshIn = grant.refreshExpiresIn != null && grant.refreshExpiresIn > 0 ? grant.refreshExpiresIn : null
  return {
    store,
    expiresAt: expiresIn == null ? null : new Date(now + expiresIn * 1000).toISOString(),
    expiresIn,
    refreshExpiresAt: refreshIn == null ? null : new Date(now + refreshIn * 1000).toISOString(),
    scope: grant.scope,
    obtainedAt: new Date(now).toISOString(),
  }
}

export function rememberGrant(store: string, grant: ShopifyGrant, now = Date.now()) {
  writeOfflineTokenMeta(metaFromGrant(store, grant, now))
}

const parseTime = (iso: string | null) => {
  if (!iso) return null
  const t = Date.parse(iso)
  return Number.isFinite(t) ? t : null
}

const day = (ms: number) => new Date(ms).toISOString().slice(0, 10)

function lifetimeMs(meta: ShopifyOfflineMeta): number | null {
  if (meta.expiresIn != null && meta.expiresIn > 0) return meta.expiresIn * 1000
  const obtained = parseTime(meta.obtainedAt)
  const expires = parseTime(meta.expiresAt)
  if (obtained != null && expires != null && expires > obtained) return expires - obtained
  return null
}

function soonWindowMs(meta: ShopifyOfflineMeta) {
  const life = lifetimeMs(meta)
  return life != null && life <= SHORT_TOKEN_MS ? SHORT_TOKEN_SOON_MS : EXPIRING_SOON_DAYS * 86400000
}

export type ExpiryState = 'none' | 'valid' | 'soon' | 'expired'

export function expiryState(meta: ShopifyOfflineMeta | null, now = Date.now()): { state: ExpiryState; at: number | null; refresh: boolean } {
  if (!meta) return { state: 'none', at: null, refresh: false }
  const refreshAt = parseTime(meta.refreshExpiresAt)
  if (refreshAt != null && refreshAt <= now) return { state: 'expired', at: refreshAt, refresh: true }
  const expires = parseTime(meta.expiresAt)
  if (meta.expiresAt && expires == null) return { state: 'none', at: null, refresh: false }
  if (expires == null) {
    if (refreshAt != null && refreshAt - now <= EXPIRING_SOON_DAYS * 86400000) return { state: 'soon', at: refreshAt, refresh: true }
    return { state: 'valid', at: null, refresh: false }
  }
  if (expires <= now) return { state: 'expired', at: expires, refresh: false }
  if (expires - now <= soonWindowMs(meta)) return { state: 'soon', at: expires, refresh: false }
  if (refreshAt != null && refreshAt - now <= EXPIRING_SOON_DAYS * 86400000) return { state: 'soon', at: refreshAt, refresh: true }
  return { state: 'valid', at: expires, refresh: false }
}

export function scopesOf(scope: string | null | undefined): string[] {
  return (scope ?? '')
    .split(/[,\s]+/)
    .map((s) => s.trim())
    .filter(Boolean)
}

export function hasNeededScope(scope: string | null | undefined) {
  const list = scopesOf(scope)
  return list.length === 0 ? null : list.includes(NEEDED_SCOPE)
}

export function redactSecrets(text: string, secrets: Array<string | undefined>) {
  let out = text
  for (const s of secrets) {
    if (s && s.length >= 4) out = out.split(s).join('[redacted]')
  }
  return out.replace(/shpat_[A-Za-z0-9]+/g, '[redacted]').replace(/shpss_[A-Za-z0-9]+/g, '[redacted]')
}

const check = (status: DoctorStatus, detail: string, next?: string): ShopifyOfflineCheck => ({
  name: 'shopify-offline-token',
  ok: status === 'ok' || status === 'warn',
  status,
  detail,
  ...(next ? { next } : {}),
})

type Probe = { status: number; body: any }

async function probeToken(store: string, token: string, fetcher: typeof fetch): Promise<Probe> {
  const res = await fetcher(`https://${store}/admin/api/${SHOPIFY_VERSION}/graphql.json`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-shopify-access-token': token },
    body: JSON.stringify({ query: '{ shop { name } currentAppInstallation { accessScopes { handle } } }' }),
  })
  const text = await res.text()
  let body: any = {}
  try {
    body = text ? JSON.parse(text) : {}
  } catch {
    body = { raw: text.slice(0, 200) }
  }
  return { status: res.status, body }
}

function scopeFromProbe(body: any): string | null {
  const handles = body?.data?.currentAppInstallation?.accessScopes
  if (!Array.isArray(handles)) return null
  return handles.map((s: { handle?: string }) => s.handle).filter(Boolean).join(',')
}

function denied(body: any) {
  const text = JSON.stringify(body ?? {})
  return /ACCESS_DENIED|access denied|required access/i.test(text)
}

export async function shopifyOfflineTokenCheck(opts: {
  store?: string
  clientId?: string
  clientSecret?: string
  required?: boolean
  now?: number
  fetch?: typeof fetch
  env?: NodeJS.ProcessEnv
} = {}): Promise<ShopifyOfflineCheck | null> {
  const env = opts.env ?? process.env
  const now = opts.now ?? Date.now()
  const fetcher = opts.fetch ?? fetch
  const storeRaw = opts.store
  const secret = opts.clientSecret
  const offline = storedOfflineToken(env)
  const meta = readOfflineTokenMeta()
  const secrets = [offline, secret]

  if (!storeRaw) {
    if (!opts.required) return null
    return check('held', 'Shopify is not connected, so the offline token was not checked.', CONNECT)
  }

  let store: string
  try {
    store = assertShopifyStore(storeRaw)
  } catch (e) {
    return check('fail', e instanceof Error ? e.message : 'The Shopify store address is not valid.', CONNECT)
  }

  if (meta && meta.store && meta.store !== store) {
    return check('fail', `Stored offline token metadata is for ${meta.store}, not ${store}.`, ROTATE)
  }

  if (!offline && !secret) {
    return check('fail', 'The Shopify offline token is missing.', `Set ${SHOPIFY_OFFLINE_TOKEN_ENV} or the Shopify client secret, then ${CONNECT}`)
  }

  const expiry = expiryState(meta && meta.store === store ? meta : null, now)
  // A stored offline token is checked against its saved expiry. Client credentials
  // can mint a new token, so an old grant's expiry is not a hard fail on its own.
  if (offline && expiry.state === 'expired') {
    const when = expiry.at != null ? day(expiry.at) : 'an earlier date'
    const why = expiry.refresh
      ? `The Shopify offline token refresh ended on ${when}.`
      : `The Shopify offline token expired on ${when}.`
    return check('fail', why, ROTATE)
  }

  let token = offline
  let scope = meta?.scope ?? null
  let liveMeta = meta && meta.store === store ? meta : null

  try {
    if (!token) {
      if (!opts.clientId || !secret) {
        return check('fail', 'The Shopify offline token is missing.', CONNECT)
      }
      const grant = await shopifyTokenGrant(store, opts.clientId, secret, { fetch: fetcher })
      token = grant.accessToken
      scope = grant.scope ?? scope
      liveMeta = metaFromGrant(store, grant, now)
      rememberGrant(store, grant, now)
    }

    const probed = await probeToken(store, token, fetcher)
    if (probed.status === 401) {
      return check('fail', 'Shopify refused the offline token. It was revoked or is no longer authorized.', ROTATE)
    }
    if (probed.status === 403 || denied(probed.body)) {
      return check('fail', 'The Shopify offline token is under-scoped. It needs the read_orders scope.', 'In the Shopify admin open Settings, then Apps and sales channels, then Develop apps, then your app, then Configuration, and add the read_orders scope. Install the app again, then cosmic connect shopify.')
    }
    if (probed.status < 200 || probed.status >= 300) {
      return check('fail', `Shopify answered the offline token check with status ${probed.status}.`, ROTATE)
    }

    const probedScope = scopeFromProbe(probed.body)
    if (probedScope) scope = probedScope
    const needed = hasNeededScope(scope)
    if (needed === false) {
      return check('fail', 'The Shopify offline token is under-scoped. It needs the read_orders scope.', 'In the Shopify admin open Settings, then Apps and sales channels, then Develop apps, then your app, then Configuration, and add the read_orders scope. Install the app again, then cosmic connect shopify.')
    }

    const after = expiryState(liveMeta, now)
    if (after.state === 'expired') {
      const when = after.at != null ? day(after.at) : 'an earlier date'
      return check('fail', `The Shopify offline token expired on ${when}.`, ROTATE)
    }
    if ((offline && expiry.state === 'soon') || after.state === 'soon') {
      const at = (offline && expiry.state === 'soon' ? expiry.at : after.at) ?? expiry.at
      const when = at != null ? day(at) : 'soon'
      return check('warn', `The Shopify offline token expires on ${when}. Rotate it before then.`, ROTATE)
    }
    if (!liveMeta || liveMeta.expiresAt == null) {
      return check('ok', `The Shopify offline token for ${store} is valid and has no end date.`)
    }
    return check('ok', `The Shopify offline token for ${store} is valid until ${day(Date.parse(liveMeta.expiresAt))}.`)
  } catch (e) {
    if (e instanceof HttpError && e.status === 401) {
      return check('fail', 'Shopify refused the offline token. It was revoked or is no longer authorized.', ROTATE)
    }
    const message = redactSecrets(e instanceof Error ? e.message : String(e), secrets)
    return check('fail', message || 'The Shopify offline token check failed.', ROTATE)
  }
}

// Used by the live probe path when fetchJson is preferred. Kept so tests can
// stub the same helper the rest of Shopify uses.
export async function shopifyAccessScopes(store: string, token: string) {
  const body = await fetchJson(
    `https://${assertShopifyStore(store)}/admin/api/${SHOPIFY_VERSION}/graphql.json`,
    {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-shopify-access-token': token },
      body: JSON.stringify({ query: '{ currentAppInstallation { accessScopes { handle } } }' }),
    },
    'Shopify offline token check',
  )
  return scopeFromProbe(body)
}
