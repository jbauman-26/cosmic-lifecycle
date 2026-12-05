import { CliError } from './errors.js'
import { isPersonalColumn } from './personal.js'
import { sourceOfSchema } from './warehouse-names.js'
import { getSetting } from './config.js'
import { COSMIC_CLOUD_TOKEN_ENV, envName, getSecret, useKeychain } from './secrets.js'
import { CLI_COMMAND } from './names.js'

// Cosmic Cloud: the hosted copy of a store's warehouse. `cosmic login` saves the Cloud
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
export const WAITLIST_URL = 'https://cosmicai.tech/cli#waitlist'
export const CLOUD_URL_ENV = 'LIFECYCLE_CLOUD_URL'
export const CLOUD_TOKEN_ENV = envName('cloud-token')
const TIMEOUT_MS = 30_000
const LOGIN_NEXT = CLI_COMMAND + ' login'

const isLoopback = (host: string) => host === 'localhost' || host === '127.0.0.1' || host === '[::1]'

// Accepts the site address with or without /api/v1 on the end, and returns it without.
export function normalizeCloudUrl(raw: string): string {
  let u: URL
  try {
    u = new URL(raw.trim())
  } catch {
    throw new CliError('That is not a web address.', `${CLI_COMMAND} login --url ${DEFAULT_CLOUD_URL}`, 'bad_url')
  }
  if (u.username || u.password || u.search || u.hash) throw new CliError('The Cloud address must be a plain address, with no sign-in, query or fragment in it.', `${CLI_COMMAND} login --url ${DEFAULT_CLOUD_URL}`, 'bad_url')
  if (u.protocol !== 'https:' && !(u.protocol === 'http:' && isLoopback(u.hostname))) {
    throw new CliError('The Cloud address must start with https, so the workspace token is never sent in the clear.', `${CLI_COMMAND} login --url ${DEFAULT_CLOUD_URL}`, 'bad_url')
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

// Shapes from the Cloud API doc. Fields Cloud may add later are kept as they come.
export type CloudStore = { id: string; name: string; [k: string]: unknown }
export type CloudRun = { started_at?: string; finished_at?: string | null; status?: string; rows?: number; code?: string | null; source_id?: string; source?: string; [k: string]: unknown }
export type CloudConnection = { id: string; source_id: string; source_name?: string; status?: string; status_code?: string; last_success_at?: string | null; freshness?: string; next_sync_at?: string | null; recent_runs?: CloudRun[]; [k: string]: unknown }
export type CloudStoreReply = { contract_version?: string; store: CloudStore; connections: CloudConnection[] }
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
    if (!token) throw new CliError('Not logged in to Cosmic Cloud.', LOGIN_NEXT, 'not_logged_in')
    if (opts.url) {
      this.url = normalizeCloudUrl(opts.url)
    } else {
      // A stored token never falls back to the public address; one from the environment may (rule 4).
      const url = opts.token ? (cloudUrl().source === 'default' ? null : cloudUrl().url) : chosenCloudUrl()
      if (!url) throw new CliError('Not logged in to Cosmic Cloud.', LOGIN_NEXT, 'not_logged_in')
      this.url = url
    }
    // A token is plain printable text. Anything else cannot go in a header, and is not a token.
    if (!/^[\x21-\x7e]+$/.test(token)) throw new CliError('That token has spaces, line breaks or other characters a token never has.', 'Copy the token again from Cosmic Cloud under Settings, export it, then run ' + CLI_COMMAND + ' login again.', 'bad_token')
    this.token = token
    this.fetchFn = opts.fetch ?? fetch
    this.timeoutMs = opts.timeoutMs ?? TIMEOUT_MS
  }

  // Never let the token out in a message, even if the server echoes it back.
  private scrub(text: string) {
    return clean(text.split(this.token).join('[token]'))
  }

  private async call(c: Call): Promise<any> {
    const route = `${c.method} ${c.path.split('?')[0]}`
    let res: Response
    try {
      res = await this.fetchFn(`${this.url}/api/v1${c.path}`, {
        method: c.method,
        headers: { authorization: `Bearer ${this.token}`, accept: 'application/json', ...(c.body === undefined ? {} : { 'content-type': 'application/json' }) },
        ...(c.body === undefined ? {} : { body: JSON.stringify(c.body) }),
        // A redirect could carry the request to another host. Stop instead of following it.
        redirect: 'manual',
        signal: AbortSignal.timeout(c.timeoutMs ?? this.timeoutMs),
      })
    } catch (e) {
      const why = e instanceof Error && e.name === 'TimeoutError' ? 'it did not answer in time' : 'it could not be reached'
      throw new CliError(`Cosmic Cloud did not answer: ${why}.`, 'Check the network and the address in ' + CLI_COMMAND + ' cloud status, then run this again.', 'cloud_unreachable')
    }
    const text = await res.text().catch(() => '')
    let body: any = null
    try {
      body = text ? JSON.parse(text) : null
    } catch {
      body = null
    }
    if (res.ok) return body ?? {}
    if (res.status >= 300 && res.status < 400) throw new CliError('Cosmic Cloud answered with a redirect, which this CLI does not follow.', 'Check the address: ' + CLI_COMMAND + ' cloud status', 'bad_url')
    const err = body?.error && typeof body.error === 'object' ? body.error : {}
    const code = typeof err.code === 'string' ? err.code : ''
    const message = typeof err.message === 'string' ? this.scrub(err.message) : ''
    const retry = Number(res.headers.get('retry-after') ?? err.retry_after_seconds)
    const wait = Number.isFinite(retry) && retry > 0 ? `Wait ${Math.ceil(retry)} seconds, then run this again.` : 'Wait a minute, then run this again.'
    if (res.status === 401) throw new CliError('Cosmic Cloud refused the workspace token. It may have been revoked.', 'Run ' + CLI_COMMAND + ' login to sign in again.', 'unauthorized')
    // Cloud answers 404 not_found for a route it does not have. Named 404s, such as unknown_metric, pass through.
    if (res.status === 404 && (!code || code === 'not_found')) throw new CliError(`Cosmic Cloud does not have this yet (${route}).`, 'It is being built. Until then, run the command without --cloud to use the data on this machine.', 'not_built')
    if (res.status === 405) throw new CliError(`Cosmic Cloud does not take ${route} yet.`, 'It is being built. Until then, run the command without --cloud to use the data on this machine.', 'not_built')
    if (res.status === 429) throw new CliError(message || 'Cosmic Cloud is getting too many calls from this workspace token.', wait, 'rate_limited')
    if (res.status === 503 && (!code || code === 'busy')) throw new CliError(message || 'Another change to this workspace is running on Cosmic Cloud.', wait, 'busy')
    if (code) throw new CliError(message || `Cosmic Cloud refused the request (${code}).`, res.status >= 500 ? 'Run this again in a moment.' : 'Fix the request, then run this again.', code)
    throw new CliError(`Cosmic Cloud answered with status ${res.status}.`, 'Run this again in a moment, then ' + CLI_COMMAND + ' cloud status.', 'cloud_error')
  }

  fivetran(): Promise<{ setup_path: string; connections: { warehouse: { tables: number; nonempty_tables: number } | null; source: string; schema: string; setup: string; sync: string; paused: boolean | null; succeeded_at: string | null; failed_at: string | null }[] }> {
    return this.call({ method: 'GET', path: '/fivetran' })
  }
  store(): Promise<CloudStoreReply> {
    return this.call({ method: 'GET', path: '/store' })
  }
  // Who this token is: organization, store, person and role. Never the token.
  me(): Promise<{ organization?: { id: string; name: string }; store?: { id: string; name: string }; person?: { email: string | null; name: string | null }; role?: string; role_label?: string; [k: string]: unknown }> {
    return this.call({ method: 'GET', path: '/me' })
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
}

// One place that decides whether a failed Cloud call was "not built yet".
export const isNotBuilt = (e: unknown) => e instanceof CliError && e.code === 'not_built'

// Signs in: checks the token with GET /store before anything is saved.
export async function verifiedCloudWorkspace(url: string, token: string, fetchFn?: typeof fetch) {
  const client = new CloudClient({ url, token, fetch: fetchFn })
  const r = await client.store()
  if (!r?.store || typeof r.store.name !== 'string') throw new CliError('That address answered, but not like Cosmic Cloud.', 'Check the address, then run ' + CLI_COMMAND + ' login again.', 'bad_url')
  return { url: client.url, store: { id: clean(String(r.store.id ?? ''), 80), name: clean(r.store.name, 120) }, connections: Array.isArray(r.connections) ? r.connections : [] }
}

// Keep the original programmatic login summary for consumers of the Cloud client.
export async function verifyLogin(url: string, token: string, fetchFn?: typeof fetch) {
  const workspace = await verifiedCloudWorkspace(url, token, fetchFn)
  return { ...workspace, connections: workspace.connections.length }
}

// ---- Device sign-in: Cloud's existing flow (POST /api/device/start, approve at /device, POST /api/device/poll) ----

export type DeviceStart = { deviceCode: string; userCode: string; verificationUri: string; verificationUriComplete: string; expiresIn: number; interval: number }
export type DeviceApproved = { token: string; organization: string | null; store: string | null; role: string | null; email: string | null }
type DeviceOpts = { fetch?: typeof fetch; sleep?: (ms: number) => Promise<void>; now?: () => number }

// The device code collects the token, so it is treated like one: never printed, never in a URL.
async function devicePost(url: string, path: 'start' | 'poll', body: unknown, fetchFn: typeof fetch): Promise<{ status: number; body: any }> {
  let res: Response
  try {
    res = await fetchFn(`${url}/api/device/${path}`, { method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json' }, body: JSON.stringify(body), redirect: 'manual', signal: AbortSignal.timeout(TIMEOUT_MS) })
  } catch (e) {
    const why = e instanceof Error && e.name === 'TimeoutError' ? 'it did not answer in time' : 'it could not be reached'
    throw new CliError(`Cosmic Cloud did not answer: ${why}.`, 'Check the network, then run ' + CLI_COMMAND + ' login again.', 'cloud_unreachable')
  }
  let parsed: any = null
  try {
    parsed = JSON.parse(await res.text())
  } catch {
    parsed = null
  }
  if (res.status === 404 || res.status === 405) throw new CliError('This Cosmic Cloud address does not offer browser sign-in.', 'Check the address, or sign in with a token: ' + CLI_COMMAND + ' login --token-env YOUR_VAR', 'not_built')
  if (res.status >= 300 && res.status < 400) throw new CliError('Cosmic Cloud answered with a redirect, which this CLI does not follow.', 'Check the address, then run ' + CLI_COMMAND + ' login again.', 'bad_url')
  return { status: res.status, body: parsed }
}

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
  const r = await devicePost(base, 'start', { device_name: 'Cosmic CLI' }, opts.fetch ?? fetch)
  if (r.status === 429) throw new CliError('Too many sign-in attempts from this network.', 'Wait an hour, then run ' + CLI_COMMAND + ' login again.', 'rate_limited')
  const b = r.body ?? {}
  const verificationUri = webAddress(b.verification_uri, base) ?? `${base}/device`
  if (r.status !== 200 || typeof b.device_code !== 'string' || typeof b.user_code !== 'string') throw new CliError('That address answered, but not like Cosmic Cloud sign-in.', 'Check the address, then run ' + CLI_COMMAND + ' login again.', 'cloud_error')
  return { deviceCode: b.device_code, userCode: clean(b.user_code, 20), verificationUri, verificationUriComplete: webAddress(b.verification_uri_complete, base) ?? verificationUri, expiresIn: Number(b.expires_in) > 0 ? Number(b.expires_in) : 600, interval: Number(b.interval) > 0 ? Number(b.interval) : 5 }
}

// Asks until the person allows or denies it, or the code runs out. Waits the server's interval between
// asks, and 5 seconds longer each time it is told to slow down.
export async function waitForDeviceLogin(url: string, start: Pick<DeviceStart, 'deviceCode' | 'interval'> & { expiresAt: number }, opts: DeviceOpts = {}): Promise<DeviceApproved> {
  const sleep = opts.sleep ?? ((ms: number) => new Promise<void>((done) => setTimeout(done, ms)))
  const now = opts.now ?? Date.now
  const base = normalizeCloudUrl(url)
  let interval = start.interval
  const expired = () => new CliError('The sign-in code ran out before it was allowed.', 'Run ' + CLI_COMMAND + ' login again.', 'login_expired')
  for (;;) {
    if (now() >= start.expiresAt) throw expired()
    const r = await devicePost(base, 'poll', { device_code: start.deviceCode }, opts.fetch ?? fetch)
    const status = r.status === 429 ? 'slow_down' : r.body?.status
    if (status === 'approved' && typeof r.body.token === 'string' && r.body.token) {
      const b = r.body
      const name = (x: unknown) => (x && typeof x === 'object' && typeof (x as { name?: unknown }).name === 'string' ? clean((x as { name: string }).name, 120) : null)
      return { token: b.token, organization: name(b.organization), store: name(b.store), role: typeof b.role === 'string' ? clean(b.role, 40) : null, email: typeof b.email === 'string' ? clean(b.email, 200) : null }
    }
    if (status === 'denied') throw new CliError('The sign-in was denied in the browser.', 'If that was not you, nothing was shared. To sign in, run ' + CLI_COMMAND + ' login again.', 'login_denied')
    if (status === 'expired') throw expired()
    if (status === 'slow_down') interval += 5
    else if (status !== 'pending') throw new CliError(`Cosmic Cloud gave an answer this CLI does not know (status ${r.status}).`, 'Run ' + CLI_COMMAND + ' login again in a moment.', 'cloud_error')
    await sleep(interval * 1000)
  }
}
