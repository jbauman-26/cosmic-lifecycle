import { CloudClient, type CloudStore } from './cloud.js'
import { CliError } from './errors.js'
import { trustLineFrom } from './reconcile.js'

// Draft slice of the shopper hand-off. The approval card is a Cloud page. This file only
// talks to the proposed routes and prints what the card has to say.
//
// Left UNCONFIRMED, and not decided here: how the CLI learns the hosted plan, how long a
// proposed card stays proposed, where a test_brand fixture file lives, and how long a
// recording is kept. The command refuses every store except the token's store when that
// store's name is test_brand and test_mode is true.

export const TEST_STORE_NAME = 'test_brand'
// The sentence JOBS_OFF already uses in Cosmic Cloud. Copied here so this repo does not import that one.
export const JOBS_OFF = 'Jobs on the cloud computer are turned off for now. Nothing happened on the screen.'
export const SCREEN_UNTOUCHED = 'Nothing happened on the screen.'
export const ORDER_NOT_READ = 'not read, because payment was not reached'
export const SHOPPER_STEPS = ['open the store', 'look at products', 'add one to the cart', 'go into checkout', 'stop before payment'] as const
export const SHOPPER_ACTIONS = ['Approve', 'Cancel'] as const

const CHECK_STATUS = ['pass', 'warn', 'fail', 'skipped', 'unchecked'] as const
export type ShopperCheckStatus = (typeof CHECK_STATUS)[number]
export type ShopperCheck = { name: string; value: string | number | boolean | null; source: string; status: ShopperCheckStatus }

const RUN_ID = /^[A-Za-z0-9_-]{1,80}$/
const MARK: Record<ShopperCheckStatus, string> = { pass: 'PASS', warn: 'WARN', fail: 'FAIL', skipped: 'SKIP', unchecked: 'UNCHECKED' }

export function assertShopperId(id: string, token: string | undefined) {
  // A run id is a short label. The workspace token is not one, and it must not be placed in the path.
  if (!RUN_ID.test(id) || (token !== undefined && token.length > 0 && id.includes(token))) {
    throw new CliError('That is not a shopper run id.', 'cosmic shopper status ID', 'bad_value')
  }
}

// test_mode is the field this slice reads. The store route does not document one yet.
// A live store, or test mode off, or any name other than test_brand, is refused before a run is created.
// A store id that is a display name (it contains a space) is not test_brand either.
export function refuseUnlessTestStore(store: CloudStore) {
  const nameOk = store.name === TEST_STORE_NAME
  const testMode = store.test_mode === true && store.live !== true
  const displayId = typeof store.id === 'string' && store.id !== TEST_STORE_NAME && /\s/.test(store.id)
  if (!nameOk || !testMode || displayId) {
    throw new CliError("This shopper run is only for the test_brand test store. This token's store is not that test store.", 'cosmic reconcile', 'not_test_store')
  }
}

export type ApprovalCard = {
  id: string
  status: 'proposed'
  approvalUrl: string
  waiting: true
  store: { name: typeof TEST_STORE_NAME; testStore: true }
  steps: string[]
  actions: string[]
  message: string
}

export function approvalCard(id: string, approvalUrl: string): ApprovalCard {
  return {
    id,
    status: 'proposed',
    approvalUrl,
    waiting: true,
    store: { name: TEST_STORE_NAME, testStore: true },
    steps: [...SHOPPER_STEPS],
    actions: [...SHOPPER_ACTIONS],
    message: 'The run waits for Approve or Cancel on the card.',
  }
}

export function approvalText(card: ApprovalCard) {
  return [
    `Run ${card.id} waits for Approve or Cancel on the card.`,
    `Store: ${card.store.name}. This is a test store. It will not place a real order.`,
    `Steps: ${card.steps.join(', ')}.`,
    `Actions: ${card.actions.join(', ')}.`,
    `Approval: ${card.approvalUrl}`,
  ].join('\n')
}

function isJobsOff(body: unknown) {
  if (!body || typeof body !== 'object') return false
  const message = (body as { message?: unknown }).message
  return message === JOBS_OFF
}

function isCheckStatus(status: unknown): status is ShopperCheckStatus {
  return typeof status === 'string' && (CHECK_STATUS as readonly string[]).includes(status)
}

function plainValue(value: unknown): string | number | boolean | null {
  if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') return value
  return null
}

function recordingAddress(raw: unknown): string | null {
  if (typeof raw !== 'string' || raw.startsWith('data:') || raw.length > 2000) return null
  try {
    const url = new URL(raw)
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return null
    return raw
  } catch {
    return null
  }
}

// Drop image bytes and scrub the workspace token before anything is printed.
function withoutSecrets(body: unknown, redact: (text: string) => string): unknown {
  if (typeof body === 'string') return redact(body)
  if (Array.isArray(body)) return body.map((item) => withoutSecrets(item, redact))
  if (!body || typeof body !== 'object') return body
  const out: Record<string, unknown> = {}
  for (const [key, value] of Object.entries(body)) {
    if (key === 'frame' || key === 'frames' || key === 'image' || key === 'bytes') continue
    out[key] = withoutSecrets(value, redact)
  }
  return out
}

export type ShopperView = {
  id: string
  status: string
  message?: string
  recordingUrl: string | null
  checks: ShopperCheck[]
  trust: { status: 'unchecked' | 'failed' | 'passed' | 'unreferenced'; line: string }
}

function trustFor(status: string, checks: ShopperCheck[]) {
  if (status === 'declined' || status === 'expired') {
    return trustLineFrom(checks.map((check) => ({ check_name: check.name, status: 'skipped' })))
  }
  const rows = checks.map((check) => ({ check_name: check.name, status: check.status === 'unchecked' ? 'skipped' : check.status }))
  const trust = trustLineFrom(rows)
  // An unchecked number is not a pass, even when another number passed.
  if (checks.some((check) => check.status === 'unchecked') && trust.status === 'passed') {
    return trustLineFrom(checks.map((check) => ({ check_name: check.name, status: 'skipped' })))
  }
  return trust
}

export function presentShopper(body: unknown, redact: (text: string) => string): ShopperView {
  const clean = withoutSecrets(body, redact) as {
    id?: unknown
    status?: unknown
    recording_url?: unknown
    payment_reached?: unknown
    checks?: unknown
  }
  const id = typeof clean.id === 'string' ? clean.id : ''
  const status = typeof clean.status === 'string' ? clean.status : ''
  const checks: ShopperCheck[] = []
  const raw = Array.isArray(clean.checks) ? clean.checks : []
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue
    const row = item as { name?: unknown; value?: unknown; source?: unknown; status?: unknown }
    if (typeof row.name !== 'string' || !row.name || row.name === 'frame') continue
    const source = typeof row.source === 'string' && row.source.trim() ? row.source : null
    const checkStatus = isCheckStatus(row.status) ? row.status : null
    if (!source || !checkStatus) {
      const why = !source ? 'no source' : 'no status'
      throw new CliError(`${row.name} has ${why}, so it is not a result.`, 'cosmic reconcile', 'not_a_result')
    }
    checks.push({ name: row.name, value: plainValue(row.value), source, status: checkStatus })
  }
  if (!checks.some((check) => check.name === 'stopped_before_payment')) {
    checks.unshift({ name: 'stopped_before_payment', value: null, source: 'not read', status: 'unchecked' })
  }
  const stop = checks.find((check) => check.name === 'stopped_before_payment')
  const paymentReached = clean.payment_reached === true || stop?.status === 'fail'
  if (!paymentReached) {
    const order: ShopperCheck = { name: 'order_id', value: null, source: ORDER_NOT_READ, status: 'skipped' }
    const at = checks.findIndex((check) => check.name === 'order_id')
    if (at >= 0) checks[at] = order
    else checks.push(order)
  }
  const trust = trustFor(status, checks)
  const recordingUrl = recordingAddress(clean.recording_url)
  const message = status === 'declined' ? SCREEN_UNTOUCHED : undefined
  return { id, status, ...(message ? { message } : {}), recordingUrl, checks, trust }
}

export function statusText(view: ShopperView) {
  const lines = [
    view.message ?? null,
    ...view.checks.map((check) => `${MARK[check.status]} ${check.name}: ${check.value === null ? 'null' : String(check.value)}\n  source: ${check.source}`),
    view.recordingUrl ? `Recording: ${view.recordingUrl}` : null,
    view.trust.line,
  ]
  return lines.filter((line) => line !== null).join('\n')
}

// 0 when the run finished and the checks passed. 1 when a check failed. 3 when nothing was checked.
export function shopperExit(status: string, trustStatus: ShopperView['trust']['status']): 0 | 1 | 3 {
  if (trustStatus === 'failed') return 1
  if (trustStatus !== 'passed') return 3
  if (status !== 'done' && status !== 'finished') return 3
  return 0
}

export async function proposeShopper(client: CloudClient) {
  const reply = await client.store()
  refuseUnlessTestStore(reply.store)
  const body = await client.createShopperRun()
  if (isJobsOff(body)) throw new CliError(JOBS_OFF, 'cosmic reconcile')
  const id = typeof body?.id === 'string' ? client.redact(body.id) : ''
  const raw = typeof body?.approval_url === 'string' ? body.approval_url : ''
  const approvalUrl = raw ? client.redact(raw) : ''
  if (!id || !approvalUrl) throw new CliError('Starstead Cloud did not open a shopper run.', 'cosmic reconcile', 'cloud_error')
  return { id, approvalUrl, openable: approvalUrl === raw }
}

export async function loadShopper(client: CloudClient, id: string) {
  const reply = await client.store()
  refuseUnlessTestStore(reply.store)
  return presentShopper(await client.shopperRun(id), (text) => client.redact(text))
}

export async function stopShopper(client: CloudClient, id: string) {
  const reply = await client.store()
  refuseUnlessTestStore(reply.store)
  const body = await client.cancelShopperRun(id)
  const status = typeof body?.status === 'string' ? body.status : ''
  if (status !== 'declined') throw new CliError('Starstead Cloud did not cancel that shopper run.', 'cosmic shopper status ' + id, 'cloud_error')
  return { id, status: 'declined' as const, message: SCREEN_UNTOUCHED }
}
