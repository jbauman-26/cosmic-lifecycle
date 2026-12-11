import { CliError } from './errors.js'
import { isPersonalColumn } from './personal.js'
import { sourceOfSchema } from './warehouse-names.js'
import { getSetting } from './config.js'
import { COSMIC_CLOUD_TOKEN_ENV, envName, getSecret, useKeychain } from './secrets.js'

// Starstead Cloud: the hosted copy of a store's warehouse. `cosmic login` saves the Cloud
// address in config.json and the store token in the keychain. From then on `--cloud` on a
// read command asks Cloud instead of this machine's database.
//
// Three rules hold for every call here:
// 1. The token goes in the Authorization header and nowhere else. It is never printed,
//    logged or put in a URL, and any error text that repeats it is scrubbed.
// 2. The token is only sent over https, or to this machine (localhost) for tests.
// 3. A route Cloud does not have yet answers 404. That becomes code `not_built` with a
//    plain sentence, so an agent knows to wait for Cloud rather than retry.
// 4. A stored token only goes to an address the owner chose: LIFECYCLE_CLOUD_URL or the one `login`
//    saved. A token in the environment (COSMIC_CLOUD_TOKEN) with no address goes to the public
//    address, so CI and agents need one variable. Nothing else ever falls back to it.

export const DEFAULT_CLOUD_URL = 'https://cloud.cosmicai.tech'
// Cloud accounts are by invitation while it is in beta. The same list the README links.
export const WAITLIST_URL = 'https://starstead.ai/cli#waitlist'
export const CLOUD_URL_ENV = 'LIFECYCLE_CLOUD_URL'
export const CLOUD_TOKEN_ENV = envName('cloud-token')
const TIMEOUT_MS = 30_000
// Logout asks Cloud once to revoke the token, and never waits longer than this for the answer.
export const REVOKE_TIMEOUT_MS = 5_000
const LOGIN_NEXT = 'cosmic login'

const isLoopback = (host: string) => host === 'localhost' || host === '127.0.0.1' || host === '[::1]'

// Accepts the site address with or without /api/v1 on the end, and returns it without.
export function normalizeCloudUrl(raw: string): string {
  let u: URL
  try {
    u = new URL(raw.trim())
  } catch {
    throw new CliError('That is not a web address.', `cosmic login --url ${DEFAULT_CLOUD_URL}`, 'bad_url')
  }
  if (u.username || u.password || u.search || u.hash) throw new CliError('The Cloud address must be a plain address, with no sign-in, query or fragment in it.', `cosmic login --url ${DEFAULT_CLOUD_URL}`, 'bad_url')
  if (u.protocol !== 'https:' && !(u.protocol === 'http:' && isLoopback(u.hostname))) {
    throw new CliError('The Cloud address must start with https, so the workspace token is never sent in the clear.', `cosmic login --url ${DEFAULT_CLOUD_URL}`, 'bad_url')
  }
  const path = u.pathname.replace(/\/+$/, '').replace(/\/api\/v1$/, '')
  return `${u.origin}${path}`
}

export type CloudUrlSource = 'env' | 'config' | 'default'

// Priority: LIFECYCLE_CLOUD_URL, then the address login saved, then the public address.
export function cloudUrl(): { url: string; source: CloudUrlSource } {
  const fromEnv = process.env[CLOUD_URL_ENV]
  if (fromEnv) return { url: normalizeCloudUrl(fromEnv), source: 'env' }
  let saved: unknown
  try {
    saved = getSetting('cloud.url')
  } catch {
    saved = undefined
  }
  if (typeof saved === 'string' && saved) return { url: normalizeCloudUrl(saved), source: 'config' }
  return { url: DEFAULT_CLOUD_URL, source: 'default' }
}

export const cloudToken = () => getSecret('cloud-token')
export const tokenFromEnv = () => Boolean(process.env[COSMIC_CLOUD_TOKEN_ENV] || process.env[CLOUD_TOKEN_ENV])
// Where a --cloud command would send the token, or null when it would go nowhere (rule 4).
export function chosenCloudUrl(): string | null {
  try {
    const u = cloudUrl()
    return u.source !== 'default' || tokenFromEnv() ? u.url : null
  } catch {
    return null
  }
}
// Logged in means a token and an address it may go to.
export const loggedIn = () => Boolean(cloudToken()) && chosenCloudUrl() !== null
export const cloudTokenSource = (): 'env' | 'keychain' | 'file' | 'missing' => {
  if (tokenFromEnv()) return 'env'
  if (!cloudToken()) return 'missing'
  return useKeychain() ? 'keychain' : 'file'
}

// Text that came from the server is shown to a person or an agent: one line, no control characters, not too long.
export const clean = (text: string, max = 300) => text.replace(/[\u0000-\u001f\u007f-\u009f]+/g, ' ').trim().slice(0, max)

// ---- Token expiry, as Cloud reports it ----
// The server decides how many days are left. The CLI never works that out from this machine's clock: it only
// shows the server's date in this machine's time zone, and warns when the server says 14 days or fewer.
export const RENEW_WITHIN_DAYS = 14
export type TokenExpiry = {
  // false when this Cloud did not say (an older Cloud), so nothing below is known.
  reported: boolean
  // The server's ISO 8601 UTC time, or null when the token has no end date.
  expiresAt: string | null
  // That moment as a date in this machine's time zone, YYYY-MM-DD.
  date: string | null
  // Whole days left, from the server. Never negative.
  daysLeft: number | null
  renewSoon: boolean
  text: string
}

const localDate = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`

// Reads the `token` object from a /me or /store reply. Anything missing or malformed counts as not reported.
export function tokenExpiry(reply: unknown): TokenExpiry {
  const t = reply && typeof reply === 'object' ? (reply as { token?: unknown }).token : undefined
  const none: TokenExpiry = { reported: false, expiresAt: null, date: null, daysLeft: null, renewSoon: false, text: 'Expiry not reported by this Cloud' }
  if (!t || typeof t !== 'object' || Array.isArray(t)) return none
  const raw = (t as CloudTokenReply).expires_at
  const left = (t as CloudTokenReply).days_left
  const daysLeft = typeof left === 'number' && Number.isFinite(left) ? Math.max(0, Math.floor(left)) : null
  if (raw === null) return { reported: true, expiresAt: null, date: null, daysLeft: null, renewSoon: false, text: 'This token has no end date' }
  const when = typeof raw === 'string' ? new Date(raw) : null
  if (!when || Number.isNaN(when.getTime())) return none
  const date = localDate(when)
  const renewSoon = daysLeft !== null && daysLeft <= RENEW_WITHIN_DAYS
  return { reported: true, expiresAt: clean(String(raw), 40), date, daysLeft, renewSoon, text: renewSoon ? `Expires ${date}. Run cosmic login to renew it.` : `Expires ${date}` }
}

// What Cloud said when logout asked it to revoke the token. Never holds the token.
export type RevokeOutcome = 'revoked' | 'already_inactive' | 'not_supported' | 'mcp_only' | 'failed'

// Shapes from the Cloud API doc. Fields Cloud may add later are kept as they come.
export type CloudStore = { id: string; name: string; [k: string]: unknown }
export type CloudRun = { started_at?: string; finished_at?: string | null; status?: string; rows?: number; code?: string | null; source_id?: string; source?: string; [k: string]: unknown }
export type CloudConnection = { id: string; source_id: string; source_name?: string; status?: string; status_code?: string; last_success_at?: string | null; freshness?: string; next_sync_at?: string | null; recent_runs?: CloudRun[]; [k: string]: unknown }
// When the token in use ends. Cloud adds it to GET /me and GET /store; an older Cloud leaves it out.
export type CloudTokenReply = { id?: string; expires_at?: string | null; days_left?: number | null }
export type CloudStoreReply = { contract_version?: string; store: CloudStore; connections: CloudConnection[]; token?: CloudTokenReply }
// `personal` is Cloud's own flag when it sends one, or else what this CLI's rule list says about the name.
export type CloudColumn = { name: string; type: string; personal: boolean }
export type CloudTable = { name: string; columns: CloudColumn[]; rows?: number | null }
export type CloudSchema = { schemas: { name: string; tables: CloudTable[] }[] }
export type CloudQueryResult = { columns: string[]; rows: Record<string, unknown>[]; rowCount: number; truncated: boolean }
export type CloudMetric = { name: string; title?: string; description?: string; unit?: string; needs?: string[]; saved?: boolean; [k: string]: unknown }
export type CloudSyncReply = { started: string[]; already_running: string[] }
export type SkillFile = { path: string; content: string }
export type CloudSkill = { slug: string; files: SkillFile[]; updated_at?: string; [k: string]: unknown }

export type CloudOptions = { url?: string; token?: string; fetch?: typeof fetch; timeoutMs?: number }

type Call = { method: 'GET' | 'POST' | 'PUT' | 'DELETE'; path: string; body?: unknown; timeoutMs?: number }

const list = <T>(body: unknown, key: string): T[] => (Array.isArray(body) ? body : Array.isArray((body as Record<string, unknown> | null)?.[key]) ? ((body as Record<string, unknown>)[key] as T[]) : [])

export class CloudClient {
  readonly url: string
  private token: string
  private fetchFn: typeof fetch
  private timeoutMs: number

  constructor(opts: CloudOptions = {}) {
    const token = opts.token ?? cloudToken()
    if (!token) throw new CliError('Not logged in to Starstead Cloud.', LOGIN_NEXT, 'not_logged_in')
    if (opts.url) {
      this.url = normalizeCloudUrl(opts.url)
    } else {
      // A stored token never falls back to the public address; one from the environment may (rule 4).
      const url = opts.token ? (cloudUrl().source === 'default' ? null : cloudUrl().url) : chosenCloudUrl()
      if (!url) throw new CliError('Not logged in to Starstead Cloud.', LOGIN_NEXT, 'not_logged_in')
      this.url = url
    }
    // A token is plain printable text. Anything else cannot go in a header, and is not a token.
    if (!/^[\x21-\x7e]+$/.test(token)) throw new CliError('That token has spaces, line breaks or other characters a token never has.', 'Copy the token again from Starstead Cloud under Settings, export it, then run cosmic login again.', 'bad_token')
    this.token = token
    this.fetchFn = opts.fetch ?? fetch
    this.timeoutMs = opts.timeoutMs ?? TIMEOUT_MS
  }

  // Never let the token out in a message, even if the server echoes it back.
  private scrub(text: string) {
    return clean(text.split(this.token).join('[token]'))
  }

  // One request, never retried. Throws cloud_unreachable when nothing came back.
  private async send(c: Call): Promise<Response> {
    try {
      return await this.fetchFn(`${this.url}/api/v1${c.path}`, {
        method: c.method,
        headers: { authorization: `Bearer ${this.token}`, accept: 'application/json', ...(c.body === undefined ? {} : { 'content-type': 'application/json' }) },
        ...(c.body === undefined ? {} : { body: JSON.stringify(c.body) }),
        // A redirect could carry the request to another host. Stop instead of following it.
        redirect: 'manual',
        signal: AbortSignal.timeout(c.timeoutMs ?? this.timeoutMs),
      })
    } catch (e) {
      const why = e instanceof Error && e.name === 'TimeoutError' ? 'it did not answer in time' : 'it could not be reached'
      throw new CliError(`Starstead Cloud did not answer: ${why}.`, 'Check the network and the address in cosmic cloud status, then run this again.', 'cloud_unreachable')
    }
  }

  private async call(c: Call): Promise<any> {
    const route = `${c.method} ${c.path.split('?')[0]}`
    const res = await this.send(c)
    const text = await res.text().catch(() => '')
    let body: any = null
    try {
      body = text ? JSON.parse(text) : null
    } catch {
      body = null
    }
    if (res.ok) return body ?? {}
    if (res.status >= 300 && res.status < 400) throw new CliError('Starstead Cloud answered with a redirect, which this CLI does not follow.', 'Check the address: cosmic cloud status', 'bad_url')
    const err = body?.error && typeof body.error === 'object' ? body.error : {}
    const code = typeof err.code === 'string' ? err.code : ''
    const message = typeof err.message === 'string' ? this.scrub(err.message) : ''
    const retry = Number(res.headers.get('retry-after') ?? err.retry_after_seconds)
    const wait = Number.isFinite(retry) && retry > 0 ? `Wait ${Math.ceil(retry)} seconds, then run this again.` : 'Wait a minute, then run this again.'
    // Cloud answers 401 for a token that has expired or was revoked, and says nothing more, so neither does this.
    if (res.status === 401) throw new CliError('Starstead Cloud refused the sign-in token. It has expired or was revoked.', 'Run cosmic login to sign in again.', 'unauthorized')
    // Cloud answers 404 not_found for a route it does not have. Named 404s, such as unknown_metric, pass through.
    if (res.status === 404 && (!code || code === 'not_found')) throw new CliError(`Starstead Cloud does not have this yet (${route}).`, 'It is being built. Until then, run the command without --cloud to use the data on this machine.', 'not_built')
    if (res.status === 405) throw new CliError(`Starstead Cloud does not take ${route} yet.`, 'It is being built. Until then, run the command without --cloud to use the data on this machine.', 'not_built')
    if (res.status === 429) throw new CliError(message || 'Starstead Cloud is getting too many calls from this workspace token.', wait, 'rate_limited')
    if (res.status === 503 && (!code || code === 'busy')) throw new CliError(message || 'Another change to this workspace is running on Starstead Cloud.', wait, 'busy')
    if (code) throw new CliError(message || `Starstead Cloud refused the request (${code}).`, res.status >= 500 ? 'Run this again in a moment.' : 'Fix the request, then run this again.', code)
    throw new CliError(`Starstead Cloud answered with status ${res.status}.`, 'Run this again in a moment, then cosmic cloud status.', 'cloud_error')
  }

  fivetran(): Promise<{ setup_path: string; connections: { warehouse: { tables: number; nonempty_tables: number } | null; source: string; schema: string; setup: string; sync: string; paused: boolean | null; succeeded_at: string | null; failed_at: string | null }[] }> {
    return this.call({ method: 'GET', path: '/fivetran' })
  }
  store(): Promise<CloudStoreReply> {
    return this.call({ method: 'GET', path: '/store' })
  }
  // Who this token is: organization, store, person, role, and when the token ends. Never the token.
  me(): Promise<{ organization?: { id: string; name: string }; store?: { id: string; name: string }; person?: { email: string | null; name: string | null }; role?: string; role_label?: string; token?: CloudTokenReply; [k: string]: unknown }> {
    return this.call({ method: 'GET', path: '/me' })
  }

  // Asks Cloud to revoke the token this client holds: DELETE /api/v1/token, one request, never retried.
  // A retry after a timeout could not know whether the first one worked, and a second call would only get 401.
  // Never throws: logout removes the local copy whatever happens here. Only a 204 counts as revoked.
  async revokeToken(timeoutMs = REVOKE_TIMEOUT_MS): Promise<RevokeOutcome> {
    let res: Response
    try {
      res = await this.send({ method: 'DELETE', path: '/token', timeoutMs })
    } catch {
      return 'failed'
    }
    let code = ''
    try {
      const body = JSON.parse(await res.text())
      if (typeof body?.error?.code === 'string') code = body.error.code
    } catch {
      // An empty or unreadable body says nothing more than the status.
    }
    if (res.status === 204) return 'revoked'
    if (res.status === 401) return 'already_inactive'
    if (res.status === 403 && code === 'mcp_only') return 'mcp_only'
    if (res.status === 405 || (res.status === 404 && (!code || code === 'not_found'))) return 'not_supported'
    return 'failed'
  }

  async schema(): Promise<CloudSchema> {
    const r = await this.call({ method: 'GET', path: '/schema' })
    return { schemas: list<CloudSchema['schemas'][number]>(r, 'schemas').map((s) => ({ name: String(s.name), tables: (s.tables ?? []).map((t) => ({ name: String(t.name), columns: (t.columns ?? []).map((c) => ({ name: String(c.name), type: String(c.type), personal: (c as { personal?: unknown }).personal === true || isPersonalColumn({ source: sourceOfSchema(String(s.name)), table: String(t.name), column: String(c.name), type: String(c.type) }) })), rows: typeof t.rows === 'number' ? t.rows : null })) })) }
  }

  // Rows come back as objects keyed by column, whether Cloud sends objects or arrays.
  async query(sql: string): Promise<CloudQueryResult> {
    const r = await this.call({ method: 'POST', path: '/query', body: { sql } })
    const raw: unknown[] = Array.isArray(r.rows) ? r.rows : []
    const first = raw.find((x) => x !== null && x !== undefined)
    const columns: string[] = Array.isArray(r.columns) ? r.columns.map((c: unknown) => (typeof c === 'string' ? c : String((c as { name?: unknown })?.name ?? ''))) : first && !Array.isArray(first) ? Object.keys(first as object) : []
    const rows = raw.map((row) => (Array.isArray(row) ? Object.fromEntries(columns.map((c, i) => [c, row[i] ?? null])) : (row as Record<string, unknown>)))
    return { columns, rows, rowCount: rows.length, truncated: Boolean(r.truncated) }
  }

  async metrics(): Promise<CloudMetric[]> {
    return list<CloudMetric>(await this.call({ method: 'GET', path: '/metrics' }), 'metrics')
  }

  metric(name: string, days?: number): Promise<Record<string, any>> {
    return this.call({ method: 'GET', path: `/metrics/${encodeURIComponent(name)}${days === undefined ? '' : `?days=${days}`}` })
  }

  async runs(limit = 20): Promise<CloudRun[]> {
    return list<CloudRun>(await this.call({ method: 'GET', path: `/runs?limit=${limit}` }), 'runs')
  }

  // Starting a sync is never retried here: a retry could start it twice.
  async sync(connectionId?: string): Promise<CloudSyncReply> {
    const r = await this.call({ method: 'POST', path: '/sync', ...(connectionId ? { body: { connection_id: connectionId } } : {}) })
    return { started: list<string>(r.started, ''), already_running: list<string>(r.already_running, '') }
  }

  // The list names each skill and its files. Cloud leaves the file text out of it, so the list stays small.
  async skills(): Promise<CloudSkill[]> {
    return list<CloudSkill>(await this.call({ method: 'GET', path: '/skills' }), 'skills')
  }

  async skill(slug: string): Promise<CloudSkill> {
    const r = await this.call({ method: 'GET', path: `/skills/${encodeURIComponent(slug)}` })
    return (r?.skill ?? r) as CloudSkill
  }

  // Every skill with its file text, for `skills sync`. A skill the list sent whole is not asked for
  // again. One deleted between the list and the read is left out.
  async skillsWithFiles(): Promise<CloudSkill[]> {
    const out: CloudSkill[] = []
    for (const s of await this.skills()) {
      const files = Array.isArray(s?.files) ? s.files : []
      if (files.length && files.every((f) => typeof f?.content === 'string')) {
        out.push(s)
        continue
      }
      if (typeof s?.slug !== 'string' || !/^[a-z0-9][a-z0-9-]{0,62}$/.test(s.slug)) {
        out.push(s)
        continue
      }
      try {
        out.push(await this.skill(s.slug))
      } catch (e) {
        if (e instanceof CliError && e.code === 'unknown_skill') continue
        throw e
      }
    }
    return out
  }

  putSkill(slug: string, files: SkillFile[]): Promise<Record<string, unknown>> {
    return this.call({ method: 'PUT', path: `/skills/${encodeURIComponent(slug)}`, body: { files } })
  }

  deleteSkill(slug: string): Promise<Record<string, unknown>> {
    return this.call({ method: 'DELETE', path: `/skills/${encodeURIComponent(slug)}` })
  }

  async toolRuns(): Promise<Record<string, unknown>[]> {
    return list<Record<string, unknown>>(await this.call({ method: 'GET', path: '/tools/runs' }), 'runs')
  }

  postToolRun(record: Record<string, unknown>, timeoutMs = 5000): Promise<Record<string, unknown>> {
    return this.call({ method: 'POST', path: '/tools/runs', body: record, timeoutMs })
  }

  // The same scrub errors already use, for a reply the shopper commands print.
  redact(text: string) {
    return this.scrub(text)
  }

  // One proposed shopper run for the token's store. The body is mode only: a store id here
  // would aim the job at a store the token did not choose. One request, never retried.
  createShopperRun(): Promise<any> {
    return this.call({ method: 'POST', path: '/shopper-runs', body: { mode: 'test' } })
  }

  shopperRun(id: string): Promise<any> {
    return this.call({ method: 'GET', path: `/shopper-runs/${encodeURIComponent(id)}` })
  }

  cancelShopperRun(id: string): Promise<any> {
    return this.call({ method: 'POST', path: `/shopper-runs/${encodeURIComponent(id)}/cancel` })
  }
}

// One place that decides whether a failed Cloud call was "not built yet".
export const isNotBuilt = (e: unknown) => e instanceof CliError && e.code === 'not_built'

// Signs in: checks the token with GET /store before anything is saved.
export async function verifiedCloudWorkspace(url: string, token: string, fetchFn?: typeof fetch) {
  const client = new CloudClient({ url, token, fetch: fetchFn })
  const r = await client.store()
  if (!r?.store || typeof r.store.name !== 'string') throw new CliError('That address answered, but not like Starstead Cloud.', 'Check the address, then run cosmic login again.', 'bad_url')
  return { url: client.url, store: { id: clean(String(r.store.id ?? ''), 80), name: clean(r.store.name, 120) }, connections: Array.isArray(r.connections) ? r.connections : [], expiry: tokenExpiry(r) }
}

// Keep the original programmatic login summary for consumers of the Cloud client.
export async function verifyLogin(url: string, token: string, fetchFn?: typeof fetch) {
  const { expiry: _expiry, ...workspace } = await verifiedCloudWorkspace(url, token, fetchFn)
  return { ...workspace, connections: workspace.connections.length }
}

// ---- Device sign-in: Cloud's existing flow (POST /api/device/start, approve at /device, POST /api/device/poll) ----

export type DeviceStart = { deviceCode: string; userCode: string; verificationUri: string; verificationUriComplete: string; expiresIn: number; interval: number }
export type DeviceApproved = { token: string; organization: string | null; store: string | null; role: string | null; email: string | null }
type DeviceOpts = { fetch?: typeof fetch; sleep?: (ms: number) => Promise<void>; now?: () => number }

// The device code collects the token, so it is treated like one: never printed, never in a URL.
async function devicePost(url: string, path: 'start' | 'poll', body: unknown, fetchFn: typeof fetch): Promise<{ status: number; body: any; retryAfter: number | null }> {
  let res: Response
  try {
    res = await fetchFn(`${url}/api/device/${path}`, { method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json' }, body: JSON.stringify(body), redirect: 'manual', signal: AbortSignal.timeout(TIMEOUT_MS) })
  } catch (e) {
    const why = e instanceof Error && e.name === 'TimeoutError' ? 'it did not answer in time' : 'it could not be reached'
    throw new CliError(`Starstead Cloud did not answer: ${why}.`, 'Check the network, then run cosmic login again.', 'cloud_unreachable')
  }
  let parsed: any = null
  try {
    parsed = JSON.parse(await res.text())
  } catch {
    parsed = null
  }
  if (res.status === 404 || res.status === 405) throw new CliError('This Starstead Cloud address does not offer browser sign-in.', 'Check the address, or sign in with a token: cosmic login --token-env YOUR_VAR', 'not_built')
  if (res.status >= 300 && res.status < 400) throw new CliError('Starstead Cloud answered with a redirect, which this CLI does not follow.', 'Check the address, then run cosmic login again.', 'bad_url')
  // Whole seconds to wait, from Retry-After or the error body. Only a plain number of seconds is read.
  const header = res.headers.get('retry-after')
  const seconds = Number(header && /^\s*\d+\s*$/.test(header) ? header : parsed?.error?.retry_after_seconds)
  return { status: res.status, body: parsed, retryAfter: Number.isFinite(seconds) && seconds > 0 ? Math.ceil(seconds) : null }
}

// "42 seconds" or "3 minutes", for a wait the server asked for.
export const waitWords = (seconds: number) => (seconds < 120 ? `${seconds} second${seconds === 1 ? '' : 's'}` : `${Math.ceil(seconds / 60)} minutes`)
// A server sentence shown on a rate limit: one line, and no email address or sign-in code in it.
const safeSentence = (text: unknown) => (typeof text === 'string' ? clean(text, 200).replace(/\S+@\S+/g, '[email]').replace(/\bcc[a-z]_\S+/gi, '[code]') : '')

// The browser address must be on the Cloud address itself, so a reply cannot send the person somewhere else.
const webAddress = (raw: unknown, base: string) => {
  try {
    const u = new URL(String(raw))
    return u.origin === new URL(base).origin ? clean(u.href, 500) : null
  } catch {
    return null
  }
}

export async function startDeviceLogin(url: string, opts: DeviceOpts = {}): Promise<DeviceStart> {
  const base = normalizeCloudUrl(url)
  const r = await devicePost(base, 'start', { device_name: 'Starstead CLI' }, opts.fetch ?? fetch)
  if (r.status === 429) {
    // Cloud says how long to wait (Retry-After). An older Cloud does not, and its window is an hour.
    const said = safeSentence(r.body?.error?.message)
    throw new CliError(said || 'Too many sign-in attempts from this network.', r.retryAfter ? `Wait ${waitWords(r.retryAfter)}, then run cosmic login again.` : 'Wait up to an hour, then run cosmic login again.', 'rate_limited')
  }
  const b = r.body ?? {}
  const verificationUri = webAddress(b.verification_uri, base) ?? `${base}/device`
  if (r.status !== 200 || typeof b.device_code !== 'string' || typeof b.user_code !== 'string') throw new CliError('That address answered, but not like Starstead Cloud sign-in.', 'Check the address, then run cosmic login again.', 'cloud_error')
  return { deviceCode: b.device_code, userCode: clean(b.user_code, 20), verificationUri, verificationUriComplete: webAddress(b.verification_uri_complete, base) ?? verificationUri, expiresIn: Number(b.expires_in) > 0 ? Number(b.expires_in) : 600, interval: Number(b.interval) > 0 ? Number(b.interval) : 5 }
}

// Asks until the person allows or denies it, or the code runs out. Waits the server's interval between
// asks, and 5 seconds longer each time it is told to slow down.
export async function waitForDeviceLogin(url: string, start: Pick<DeviceStart, 'deviceCode' | 'interval'> & { expiresAt: number }, opts: DeviceOpts = {}): Promise<DeviceApproved> {
  const sleep = opts.sleep ?? ((ms: number) => new Promise<void>((done) => setTimeout(done, ms)))
  const now = opts.now ?? Date.now
  const base = normalizeCloudUrl(url)
  let interval = start.interval
  const expired = () => new CliError('The sign-in code ran out before it was allowed.', 'Run cosmic login again.', 'login_expired')
  for (;;) {
    if (now() >= start.expiresAt) throw expired()
    const r = await devicePost(base, 'poll', { device_code: start.deviceCode }, opts.fetch ?? fetch)
    // A 429 is the same as slow_down: one poll, then one longer wait. Never a tight loop.
    const status = r.status === 429 ? 'slow_down' : r.body?.status
    if (status === 'approved' && typeof r.body.token === 'string' && r.body.token) {
      const b = r.body
      const name = (x: unknown) => (x && typeof x === 'object' && typeof (x as { name?: unknown }).name === 'string' ? clean((x as { name: string }).name, 120) : null)
      return { token: b.token, organization: name(b.organization), store: name(b.store), role: typeof b.role === 'string' ? clean(b.role, 40) : null, email: typeof b.email === 'string' ? clean(b.email, 200) : null }
    }
    if (status === 'denied') throw new CliError('The sign-in was denied in the browser.', 'If that was not you, nothing was shared. To sign in, run cosmic login again.', 'login_denied')
    if (status === 'expired') throw expired()
    if (status === 'slow_down') interval += 5
    else if (status !== 'pending') throw new CliError(`Starstead Cloud gave an answer this CLI does not know (status ${r.status}).`, 'Run cosmic login again in a moment.', 'cloud_error')
    await sleep(interval * 1000)
  }
}
