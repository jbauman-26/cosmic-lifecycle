import type { Config } from './config.js'
import type { Tx } from './db.js'
import { noun, readWorkspace, TYPES } from './workspace.js'
import { AGENT_PROMPT } from './docs.js'
import { CLI_COMMAND } from './names.js'

// What this CLI can connect today. Only sources with a working connector are listed:
// a source that is planned but not built is not in the catalog.
export type CatalogSource = {
  slug: 'klaviyo' | 'shopify' | 'ga4' | 'stripe' | 'meta' | 'hubspot' | 'google-ads' | 'google-merchant-center' | 'microsoft-ads' | 'linkedin-ads' | 'reddit-ads' | 'snapchat-ads' | 'tiktok-ads' | 'pinterest-ads'
  name: string
  syncs: string
  credential: string
  setupMinutes: number
  connect: string
  tested: string
}

export const CATALOG: CatalogSource[] = [
  {
    slug: 'klaviyo',
    name: 'Klaviyo',
    syncs: 'Flows, flow messages, campaigns, segments, daily flow results, Placed Order counts',
    credential: 'Private API key, Read-Only. No profiles scope.',
    setupMinutes: 2,
    connect: CLI_COMMAND + ' connect klaviyo --key-env KLAVIYO_READ_KEY',
    tested: 'Access and the flow report tested on one real send. Revenue on real conversions not yet seen.',
  },
  {
    slug: 'shopify',
    name: 'Shopify',
    syncs: 'Daily order totals, new and returning orders, monthly repeat-purchase cohorts. No customer records.',
    credential: 'Custom app with read_orders and Level 1 protected customer data (Analytics only).',
    setupMinutes: 15,
    connect: CLI_COMMAND + ' connect shopify --store NAME.myshopify.com --client-id ID --secret-env SHOPIFY_SECRET',
    tested: 'Connected on a real account: yes, a Shopify account with 150 known orders, and every check matched. Not yet run on a store taking real sales.',
  },
  {
    slug: 'ga4',
    name: 'Google Analytics 4',
    syncs: 'Daily sessions, purchases and revenue by channel',
    credential: 'OAuth client id and secret, plus a refresh token with analytics.readonly',
    setupMinutes: 15,
    connect: CLI_COMMAND + ' connect ga4 --property ID --client-id ID --secret-env NAME --refresh-token-env NAME',
    tested: 'Built and unit tested. Not yet run on live data.',
  },
  {
    slug: 'stripe',
    name: 'Stripe',
    syncs: 'Daily charges, refunds, failed payments, new and repeat paying customers, subscription starts and ends, MRR. No customer records.',
    credential: 'Restricted key with Read on Charges and Subscriptions. Nothing else.',
    setupMinutes: 3,
    connect: CLI_COMMAND + ' connect stripe --key-env STRIPE_READ_KEY',
    tested: 'Connected on a real account: yes, and every total matched the Stripe API. Refunds and several currencies are unit tested only. Not yet run on an account taking real payments.',
  },
  {
    slug: 'meta',
    name: 'Meta Ads',
    syncs: 'Daily spend, impressions, clicks, and the purchases and purchase value Meta attributes to its ads, by campaign. No audiences, people or creative.',
    credential: 'System user access token with ads_read only, plus the ad account id.',
    setupMinutes: 10,
    connect: CLI_COMMAND + ' connect meta --account ID --token-env META_ADS_TOKEN',
    tested: 'Written from the Ads Insights API docs (v27.0) and unit tested against the responses those docs describe. Not yet run on a live ad account.',
  },
  {
    slug: 'google-ads',
    name: 'Google Ads',
    syncs: 'Daily cost, impressions, clicks, and the conversions and conversion value Google attributes to its ads, by campaign and by ad group. No audiences, keywords, search terms, people or creative.',
    credential: 'OAuth client id and secret, plus a refresh token from Google sign-in with the adwords scope. Only read calls are made.',
    setupMinutes: 10,
    connect: CLI_COMMAND + ' connect google-ads --customer 123-456-7890 --client-id ID --secret-env NAME --refresh-token-env NAME',
    tested: 'Written from the Google Ads API docs (v26) and unit tested against the responses those docs describe. Not yet run on a live account.',
  },
  {
    slug: 'google-merchant-center',
    name: 'Google Merchant Center',
    syncs: 'Daily clicks and impressions on Google for your products, split into free listings and Shopping ads, with the conversions and conversion value Google reports for free listings. Plus a daily count of products by status: eligible, limited, pending and disapproved. Counts only: no product ids, titles or prices.',
    credential: 'OAuth client id and secret, plus a refresh token from Google sign-in with the content scope. Google has no read-only Merchant scope; only read calls are made.',
    setupMinutes: 10,
    connect: CLI_COMMAND + ' connect google-merchant-center --account 123456789 --client-id ID --secret-env NAME --refresh-token-env NAME',
    tested: 'Written from the Merchant API Reports v1 docs and unit tested against the responses those docs describe. Not yet run on a live account.',
  },
  {
    slug: 'microsoft-ads',
    name: 'Microsoft Advertising',
    syncs: 'Daily spend, impressions, clicks, and the conversions and revenue Microsoft attributes to its ads, by campaign. No audiences, keywords, search terms, people or creative.',
    credential: 'Microsoft Entra app client id and secret, a refresh token from Microsoft sign-in with msads.manage, and a Microsoft Advertising developer token. Only read calls are made.',
    setupMinutes: 15,
    connect: CLI_COMMAND + ' connect microsoft-ads --account ID --client-id ID --secret-env NAME --refresh-token-env NAME --developer-token-env NAME',
    tested: 'Written from the Bing Ads API v13 REST docs and unit tested against the responses those docs describe. Not yet run on a live account.',
  },
  {
    slug: 'linkedin-ads',
    name: 'LinkedIn Ads',
    syncs: 'Daily spend, impressions, clicks, and the website conversions and conversion value LinkedIn attributes to its ads, by campaign. No audiences, creatives or member data.',
    credential: 'LinkedIn developer app client id and secret, plus a refresh token from LinkedIn sign-in with r_ads and r_ads_reporting. Only read calls are made.',
    setupMinutes: 10,
    connect: CLI_COMMAND + ' connect linkedin-ads --account ID --client-id ID --secret-env NAME --refresh-token-env NAME',
    tested: 'Written from the LinkedIn Marketing API docs (version 202611) and unit tested against the responses those docs describe. Not yet run on a live ad account.',
  },
  {
    slug: 'reddit-ads',
    name: 'Reddit Ads',
    syncs: 'Daily spend, impressions, clicks, and the purchases and purchase value Reddit attributes to its ads, by campaign. No audiences, communities, keywords, people or creative.',
    credential: 'Developer app id and secret, plus a refresh token from Reddit sign-in with the adsread scope. Only read calls are made.',
    setupMinutes: 10,
    connect: CLI_COMMAND + ' connect reddit-ads --account a2_abc123 --client-id ID --secret-env NAME --refresh-token-env NAME',
    tested: 'Written from the Reddit Ads API docs (v3) and unit tested against the responses those docs describe. Not yet run on a live ad account.',
  },
  {
    slug: 'snapchat-ads',
    name: 'Snapchat Ads',
    syncs: 'Daily spend, impressions, swipe-ups, and the purchases and purchase value Snapchat attributes to its ads, by campaign. No audiences, creatives, people or pixel events.',
    credential: 'OAuth client id and secret, plus a refresh token from Snapchat sign-in with the snapchat-marketing-api scope. Only read calls are made.',
    setupMinutes: 10,
    connect: CLI_COMMAND + ' connect snapchat-ads --account AD_ACCOUNT_ID --client-id ID --secret-env NAME --refresh-token-env NAME',
    tested: 'Written from the Snapchat Marketing API docs (v1) and unit tested against the responses those docs describe. Not yet run on a live ad account.',
  },
  {
    slug: 'tiktok-ads',
    name: 'TikTok Ads',
    syncs: 'Daily spend, impressions, clicks, and the website purchases and purchase value TikTok attributes to its ads, by campaign. No audiences, creatives or people.',
    credential: 'Long-term advertiser access token from an app with the Reporting permission, plus the advertiser id and app id. Only read calls are made.',
    setupMinutes: 10,
    connect: CLI_COMMAND + ' connect tiktok-ads --account ADVERTISER_ID --app-id ID --token-env NAME',
    tested: 'Written from the TikTok API for Business docs (v1.3) and unit tested against the responses those docs describe. Not yet run on a live ad account.',
  },
  {
    slug: 'pinterest-ads',
    name: 'Pinterest Ads',
    syncs: 'Daily spend, impressions, clicks, and the checkouts and checkout value Pinterest attributes to its ads, by campaign. No audiences, pins, creatives or people.',
    credential: 'Pinterest app id and secret, plus a refresh token from Pinterest sign-in with the ads:read scope. Only read calls are made.',
    setupMinutes: 10,
    connect: CLI_COMMAND + ' connect pinterest-ads --account AD_ACCOUNT_ID --client-id ID --secret-env NAME --refresh-token-env NAME',
    tested: 'Written from the Pinterest API v5 docs (spec 5.32.0) and unit tested against the responses those docs describe. Not yet run on a live ad account.',
  },
]

// Built in from 0.14.0. Kept out of CATALOG and shown after it everywhere: sources catalog,
// sources list, the MCP catalog.
export const HUBSPOT: CatalogSource = {
  slug: 'hubspot',
  name: 'HubSpot',
  syncs: 'Daily deals created, won and lost with amounts, open pipeline by stage, and new contacts by original source and lifecycle stage. Counts only: no contact, company or deal record, and no name, email or phone is ever requested.',
  credential: 'Private app access token with crm.objects.deals.read and crm.objects.contacts.read. Nothing else.',
  setupMinutes: 5,
  connect: CLI_COMMAND + ' connect hubspot --token-env HUBSPOT_TOKEN',
  tested: 'Written from the HubSpot CRM API v3 docs and unit tested against the responses those docs describe. Not yet run on a real portal.',
}
export const ALL_NATIVE: CatalogSource[] = [...CATALOG, HUBSPOT]

export type SourceStatus = { slug: string; name: string; connected: boolean; lastSync: string | null; lastStatus: string | null; next: string | null }

// Connected means configured with a key present. lastSync comes from the database when it is reachable.
export async function sourceStatus(config: Config | null, hasKey: (slug: string) => boolean, db: Tx | null): Promise<SourceStatus[]> {
  const last = new Map<string, { at: string; status: string }>()
  if (db) {
    try {
      const rows = await db.query(`SELECT DISTINCT ON (source) source, status, coalesce(finished_at, started_at) AS at FROM meta_sync_run ORDER BY source, started_at DESC`)
      for (const r of rows) last.set(String(r.source), { at: new Date(String(r.at)).toISOString(), status: String(r.status) })
    } catch {
      // No sync table yet: nothing has synced.
    }
  }
  // 0.24.0: every workspace sees all built-in sources, so the count matches the docs.
  const native = ALL_NATIVE.map((s) => {
    // 0.19.0: Stripe or Shopify read from the person's own Fivetran or Airbyte tables needs no key of ours.
    const piped = (config?.pipeline?.sources as Record<string, { tool: string; schema: string }> | undefined)?.[s.slug]
    const configured = Boolean(config?.[s.slug]) || Boolean(piped)
    const connected = Boolean(piped) || (configured && hasKey(s.slug))
    const l = last.get(s.slug)
    return {
      slug: s.slug,
      name: piped ? `${s.name} (through ${piped.tool === 'fivetran' ? 'Fivetran' : 'Airbyte'} tables in ${piped.schema})` : s.name,
      connected,
      lastSync: l?.at ?? null,
      lastStatus: l?.status ?? null,
      next: !config ? CLI_COMMAND + ' init' : !connected ? s.connect : !l ? CLI_COMMAND + ' sync' : null,
    }
  })
  // Custom sources exist once a CSV has been imported, and are refreshed by importing again.
  const custom = [...last.entries()]
    .filter(([source]) => source.startsWith('custom:'))
    .map(([source, l]) => ({ slug: source, name: `${source.slice(7)} (custom CSV)`, connected: true, lastSync: l.at, lastStatus: l.status, next: null }))
  // 0.21.0: pipeline schemas read in place, checked for freshness only.
  const piped = Object.entries((config?.pipeline as { schemas?: Record<string, { tool: string; tables: string[] }> } | undefined)?.schemas ?? {})
    .map(([schema, p]) => ({ slug: `pipeline:${schema}`, name: `${schema} (${p.tool === 'fivetran' ? 'Fivetran' : 'Airbyte'} tables read in place, ${p.tables.length} tables, freshness checked only)`, connected: true, lastSync: null, lastStatus: null, next: null }))
  // 0.21.0: the sources this workspace type usually connects come first, in that order, so a SaaS workspace
  // does not open with Klaviyo and Shopify. The rest keep their catalog order.
  // 0.21.1: a store too leads with its source of truth, Shopify, then the rest in its usual order.
  const usual = TYPES[readWorkspace().type].sources
  const rank = (slug: string) => (usual.includes(slug) ? usual.indexOf(slug) : usual.length)
  const ordered = native.map((s, i) => ({ s, i })).sort((a, b) => rank(a.s.slug) - rank(b.s.slug) || a.i - b.i).map((x) => x.s)
  return [...ordered, ...piped, ...custom]
}

// 0.21.0: the easy path, for every connect hint. The agent runs the setup and asks for keys as environment variables.
export const EASY_SETUP = `Easiest: in Claude Code, Cursor or Codex, paste "${AGENT_PROMPT}" Your agent connects each source and never asks you to paste a key into the chat.`

// Any tool not in the catalog can still be brought in as daily totals.
export const CUSTOM_SOURCE_NOTE = 'Any other source: export daily totals to CSV, then ' + CLI_COMMAND + ' sources import NAME --csv FILE. Columns that look like personal data are refused.'

// The setup playbook ships inside the CLI, so it always matches the installed version.
export const QUICKSTART_COMMAND = CLI_COMMAND + ' docs quickstart'

// The text a person pastes into Claude Code, Cursor or Codex to have their agent run a kit.
export function kitPrompt(kit: { name: string; title: string; needs: string[] }) {
  return [
    `Run the Starstead Lifecycle "${kit.title}" kit for my ${noun()}.`,
    `If \`${CLI_COMMAND}\` is not set up yet, follow the output of \`${QUICKSTART_COMMAND}\` first, connecting ${kit.needs.join(' and ')}. The CLI ships inside the Starstead AI app and Starstead Cloud.`,
    `Then run \`${CLI_COMMAND} kits add ${kit.name}\` and follow lifecycle-kits/${kit.name}/AGENT.md in order, including the Verify checklist.`,
    'Never ask me to paste a key into this chat. Use environment variables.',
  ].join(' ')
}
