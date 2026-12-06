import { randomUUID } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { z } from 'zod'
import { appHome, ensureHome } from './paths.js'
import { CliError } from './errors.js'
import { fetchJson } from './http.js'
import { Klaviyo } from './sources/klaviyo.js'
import { fetchOrderCount, shopifyToken } from './sources/shopify.js'
import { getSecret } from './secrets.js'
import { readConfig } from './config.js'
import { CLI_COMMAND } from './names.js'

// Tools: named, read-only API calls an agent can run with the user's own keys.
// Every call goes straight from your machine to Klaviyo or Shopify on your key,
// so there is no markup and no middleman.
// No built-in tool reads profiles or customers, so their output cannot contain personal data.
// Open provider refs (kie:, fal:, apify:, scrapecreators:) live in open-tools.ts and make no such promise.

export type ToolContext = {
  klaviyo: () => Klaviyo
  shopify: () => Promise<{ store: string; token: string }>
}

type ToolDef<S extends z.ZodTypeAny> = {
  id: string
  provider: 'klaviyo' | 'shopify'
  description: string
  input: S
  run: (input: z.infer<S>, ctx: ToolContext) => Promise<unknown>
}

const none = z.object({}).strict()
const define = <S extends z.ZodTypeAny>(t: ToolDef<S>) => t

export const TOOLS = [
  define({ id: 'klaviyo.account', provider: 'klaviyo', description: 'The Klaviyo account the key belongs to: name, id, timezone and currency.', input: none, run: (_i, c) => c.klaviyo().account() }),
  define({ id: 'klaviyo.flows', provider: 'klaviyo', description: 'Every flow with its status, trigger type and dates.', input: none, run: (_i, c) => c.klaviyo().flows() }),
  define({ id: 'klaviyo.campaigns', provider: 'klaviyo', description: 'Email campaigns with status and send time.', input: none, run: (_i, c) => c.klaviyo().campaigns() }),
  define({ id: 'klaviyo.segments', provider: 'klaviyo', description: 'Segments with their active state. Members are never read.', input: none, run: (_i, c) => c.klaviyo().segments() }),
  define({ id: 'klaviyo.placed_order_metric', provider: 'klaviyo', description: 'The id of the metric Klaviyo uses for Placed Order.', input: none, run: async (_i, c) => ({ metricId: await c.klaviyo().placedOrderMetricId() }) }),
  define({
    id: 'klaviyo.placed_orders_daily',
    provider: 'klaviyo',
    description: 'Daily Placed Order count and value between two dates.',
    input: z.object({ start: z.string().regex(/^\d{4}-\d{2}-\d{2}$/), end: z.string().regex(/^\d{4}-\d{2}-\d{2}$/) }).strict(),
    run: async (i, c) => {
      const k = c.klaviyo()
      const metricId = await k.placedOrderMetricId()
      if (!metricId) throw new CliError('This Klaviyo account has no Placed Order metric.', 'Set LIFECYCLE_KLAVIYO_ORDER_METRIC to your order metric id.', 'no_metric')
      return k.placedOrdersDaily(metricId, i.start, i.end)
    },
  }),
  define({ id: 'shopify.order_count', provider: 'shopify', description: "Shopify's own count of orders on the store.", input: none, run: async (_i, c) => { const s = await c.shopify(); return { orders: await fetchOrderCount(s.store, s.token) } } }),
  define({
    id: 'shopify.shop',
    provider: 'shopify',
    description: 'Store name, currency, plan and timezone.',
    input: none,
    run: async (_i, c) => {
      const s = await c.shopify()
      const body = await fetchJson(`https://${s.store}/admin/api/2026-10/graphql.json`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'X-Shopify-Access-Token': s.token },
        body: JSON.stringify({ query: '{ shop { name currencyCode ianaTimezone plan { displayName } } }' }),
      }, 'Shopify shop details')
      return body?.data?.shop ?? null
    },
  }),
] as const

export type ToolId = (typeof TOOLS)[number]['id']

export function toolCatalog() {
  return TOOLS.map((t) => ({ id: t.id, provider: t.provider, description: t.description, input: Object.keys((t.input as z.ZodObject<any>).shape ?? {}) }))
}

const runsDir = () => join(appHome(), 'runs')

// `running`, `provider`, `remote` and `cost` are only set for open provider refs, which finish later and bill your own account.
// `request` is the full request as it was sent: provider, model, input and, for ScrapeCreators, the method.
// It never holds a key. A result can be tied back to it later.
export type ToolRequest = { provider: string; model: string; input: unknown; method?: string }
export type ToolRun = { id: string; tool: string; input: unknown; status: 'running' | 'succeeded' | 'failed' | 'aborted'; startedAt: string; finishedAt: string; request?: ToolRequest; output?: unknown; error?: string; provider?: string; remote?: Record<string, string>; cost?: { amount: number; unit: string } }

// Keys belong in the keychain, not in tool input. If one is passed anyway, under a field named like
// a key, it is sent to the provider as given but saved as [removed].
// The test is the last word of the field name, so api_key, apiKey and client-secret match, and max_tokens or monkey do not.
const SECRET_WORDS = new Set(['key', 'token', 'secret', 'password', 'passwd', 'authorization', 'auth', 'credential', 'credentials'])
const secretField = (name: string) => SECRET_WORDS.has(name.replace(/([a-z0-9])([A-Z])/g, '$1_$2').toLowerCase().split(/[^a-z0-9]+/).filter(Boolean).pop() ?? '')
export function redactSecrets(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(redactSecrets)
  if (value === null || typeof value !== 'object') return value
  return Object.fromEntries(Object.entries(value as Record<string, unknown>).map(([k, v]) => [k, secretField(k) && typeof v === 'string' ? '[removed]' : redactSecrets(v)]))
}

export const toolRequest = (provider: string, model: string, input: unknown, method?: string): ToolRequest => ({ provider, model, input: redactSecrets(input), ...(method ? { method } : {}) })

export function saveRun(run: ToolRun) {
  ensureHome()
  mkdirSync(runsDir(), { recursive: true, mode: 0o700 })
  writeFileSync(join(runsDir(), `${run.id}.json`), JSON.stringify(run, null, 2), { mode: 0o600 })
  return run
}

export async function runTool(id: string, rawInput: unknown, ctx: ToolContext, now = () => new Date()): Promise<ToolRun> {
  const tool = TOOLS.find((t) => t.id === id)
  if (!tool) throw new CliError(`No tool named ${id}.`, CLI_COMMAND + ' tools catalog', 'unknown_tool')
  const parsed = (tool.input as z.ZodTypeAny).safeParse(rawInput ?? {})
  if (!parsed.success) throw new CliError(`Bad input for ${id}: ${parsed.error.issues.map((x) => `${x.path.join('.') || 'input'} ${x.message}`).join('; ')}`, `${CLI_COMMAND} tools catalog`, 'bad_input')
  const run: ToolRun = { id: randomUUID().slice(0, 8), tool: id, input: parsed.data, status: 'succeeded', startedAt: now().toISOString(), finishedAt: '', request: toolRequest(tool.provider, id, parsed.data) }
  try {
    run.output = await (tool.run as (i: unknown, c: ToolContext) => Promise<unknown>)(parsed.data, ctx)
  } catch (e) {
    run.status = 'failed'
    run.error = e instanceof Error ? e.message : String(e)
  }
  run.finishedAt = now().toISOString()
  return saveRun(run)
}

export function getRun(id: string): ToolRun {
  const p = join(runsDir(), `${id.replace(/[^\w-]/g, '')}.json`)
  if (!existsSync(p)) throw new CliError(`No run ${id}.`, CLI_COMMAND + ' tools runs', 'unknown_run')
  return JSON.parse(readFileSync(p, 'utf8'))
}

export function listRuns(limit = 20) {
  if (!existsSync(runsDir())) return []
  return readdirSync(runsDir())
    .filter((f) => f.endsWith('.json'))
    .map((f) => JSON.parse(readFileSync(join(runsDir(), f), 'utf8')) as ToolRun)
    .sort((a, b) => b.startedAt.localeCompare(a.startedAt))
    .slice(0, limit)
    .map(({ id, tool, status, startedAt }) => ({ id, tool, status, startedAt }))
}

// What Starstead Cloud keeps about a run: when it ran, what was asked, how it ended and what it cost.
// The output and the error text stay on this machine, because a scraper's output can hold personal data.
// Anything in the input that looks like an email address is removed before it leaves.
const EMAIL = /[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(\.[A-Za-z0-9-]+)+/g
function withoutEmails(value: unknown): unknown {
  if (typeof value === 'string') return value.replace(EMAIL, '[email removed]')
  if (Array.isArray(value)) return value.map(withoutEmails)
  if (value === null || typeof value !== 'object') return value
  return Object.fromEntries(Object.entries(value as Record<string, unknown>).map(([k, v]) => [k, withoutEmails(v)]))
}

export function cloudRunRecord(run: ToolRun) {
  const request = run.request ?? toolRequest(run.provider ?? run.tool.split(/[.:]/)[0] ?? '', run.tool, run.input)
  return {
    id: run.id,
    tool: run.tool,
    status: run.status,
    started_at: run.startedAt,
    finished_at: run.finishedAt || null,
    request: withoutEmails(request) as ToolRequest,
    cost: run.cost ?? null,
  }
}

// Keys come from the keychain or LIFECYCLE_* variables, the same way sync reads them.
export function defaultToolContext(): ToolContext {
  return {
    klaviyo: () => {
      const key = getSecret('klaviyo-read-key')
      if (!key) throw new CliError('Klaviyo is not connected.', CLI_COMMAND + ' connect klaviyo --key-env NAME', 'missing_secret')
      return new Klaviyo(key)
    },
    shopify: async () => {
      const config = readConfig()
      const secret = getSecret('shopify-client-secret')
      if (!config.shopify || !secret) throw new CliError('Shopify is not connected.', CLI_COMMAND + ' connect shopify --store NAME.myshopify.com --client-id ID --secret-env NAME', 'missing_secret')
      return { store: config.shopify.store, token: await shopifyToken(config.shopify.store, config.shopify.clientId, secret) }
    },
  }
}
