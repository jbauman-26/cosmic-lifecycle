import { readConfig, writeConfig } from '../config.js'
import { setSecret, getSecret, envName, keepRotated, useKeychain, type SecretName } from '../secrets.js'
import { CliError } from '../errors.js'
import { assertClickhouseReadOnly, clickhouseRun, clickhouseTables, clickhouseUrl } from '../clickhouse.js'
import { settingValue } from '../config.js'
import { Klaviyo } from '../sources/klaviyo.js'
import { assertShopifyStore, shopifyToken } from '../sources/shopify.js'
import { ga4AccessToken, fetchGa4Daily } from '../sources/ga4.js'
import { Stripe, isRestrictedKey, stripeMode } from '../sources/stripe.js'
import { MetaAds, normalizeAccountId } from '../sources/meta.js'
import { HubSpot } from '../sources/hubspot.js'
import { GoogleAds, googleAdsAccessToken, normalizeCustomerId } from '../sources/google-ads.js'
import { fetchJson } from '../http.js'
import { MerchantCenter, merchantAccessToken, normalizeMerchantId } from '../sources/google-merchant-center.js'
import { MicrosoftAds, microsoftAdsAccessToken, normalizeId as normalizeMicrosoftId } from '../sources/microsoft-ads.js'
import { LinkedinAds, linkedinAccessToken, normalizeAccountId as normalizeLinkedinId } from '../sources/linkedin-ads.js'
import { RedditAds, normalizeRedditAccountId, redditAccessToken } from '../sources/reddit-ads.js'
import { SnapchatAds, normalizeSnapAccountId, snapAccessToken } from '../sources/snapchat-ads.js'
import { TikTokAds, normalizeAdvertiserId } from '../sources/tiktok-ads.js'
import { PinterestAds, pinterestAccessToken, normalizeAdAccountId } from '../sources/pinterest-ads.js'
import { CLI_COMMAND } from '../names.js'

const fromEnv = (name?: string) => {
  const value = name ? process.env[name] : undefined
  if (!value) throw new CliError(`Environment variable ${name ?? '(none given)'} is empty.`, 'Export the key, then pass its variable name. Do not paste keys into a chat.', 'missing_secret')
  return value
}

// Saves a key that has just passed its check. Where there is no keychain (Linux, CI, the
// hosted runner, the app passing keys per call) nothing is saved and the connect still
// succeeds: the caller supplies the key in the environment each time it syncs.
export type KeyStorage = { keyStorage: 'keychain' | 'environment'; keyEnv: string[]; keyNote: string | null }

export function keepKeys(keys: [SecretName, string][]): KeyStorage {
  const envOnly: string[] = []
  for (const [name, value] of keys) {
    try {
      setSecret(name, value)
    } catch (e) {
      if (e instanceof CliError && e.code === 'no_keychain') envOnly.push(envName(name))
      else throw e
    }
  }
  if (!envOnly.length) return { keyStorage: 'keychain', keyEnv: [], keyNote: null }
  return {
    keyStorage: 'environment',
    keyEnv: envOnly,
    keyNote: `The key passed its check. There is no keychain here, so it was not saved: set ${envOnly.join(' and ')} in the environment whenever you sync.`,
  }
}

const NO_KEYS: KeyStorage = { keyStorage: 'keychain', keyEnv: [], keyNote: null }

export async function connectKlaviyo(opts: { keyEnv?: string }) {
  const key = opts.keyEnv ? fromEnv(opts.keyEnv) : getSecret('klaviyo-read-key')
  if (!key) throw new CliError('No Klaviyo key given.', CLI_COMMAND + ' connect klaviyo --key-env NAME', 'missing_secret')
  const account = await new Klaviyo(key).account()
  const kept = opts.keyEnv ? keepKeys([['klaviyo-read-key', key]]) : NO_KEYS
  writeConfig({ ...readConfig(), klaviyo: { connected: true } })
  return { connected: true, account: account.name ?? account.id, ...kept }
}

export async function connectShopify(opts: { store?: string; clientId?: string; secretEnv?: string }) {
  if (!opts.store || !opts.clientId) throw new CliError('Store and client ID are required.', CLI_COMMAND + ' connect shopify --store NAME.myshopify.com --client-id ID --secret-env NAME')
  const store = assertShopifyStore(opts.store.trim().toLowerCase())
  const secret = opts.secretEnv ? fromEnv(opts.secretEnv) : getSecret('shopify-client-secret')
  if (!secret) throw new CliError('No Shopify client secret given.', CLI_COMMAND + ' connect shopify --secret-env NAME', 'missing_secret')
  await shopifyToken(store, opts.clientId, secret)
  const kept = opts.secretEnv ? keepKeys([['shopify-client-secret', secret]]) : NO_KEYS
  writeConfig({ ...readConfig(), shopify: { store, clientId: opts.clientId } })
  return { connected: true, store, ...kept }
}

export async function connectGa4(opts: { property?: string; clientId?: string; secretEnv?: string; refreshTokenEnv?: string }) {
  if (!opts.property || !opts.clientId) throw new CliError('Property and client ID are required.', CLI_COMMAND + ' connect ga4 --property ID --client-id ID --secret-env NAME --refresh-token-env NAME')
  const secret = opts.secretEnv ? fromEnv(opts.secretEnv) : getSecret('ga4-client-secret')
  const refresh = opts.refreshTokenEnv ? fromEnv(opts.refreshTokenEnv) : getSecret('ga4-refresh-token')
  if (!secret || !refresh) throw new CliError('GA4 credentials are missing.', CLI_COMMAND + ' docs troubleshooting', 'missing_secret')
  const token = await ga4AccessToken(opts.clientId, secret, refresh)
  const today = new Date().toISOString().slice(0, 10)
  await fetchGa4Daily(opts.property, token, today, today)
  const keys: [SecretName, string][] = []
  if (opts.secretEnv) keys.push(['ga4-client-secret', secret])
  if (opts.refreshTokenEnv) keys.push(['ga4-refresh-token', refresh])
  const kept = keys.length ? keepKeys(keys) : NO_KEYS
  writeConfig({ ...readConfig(), ga4: { property: opts.property, clientId: opts.clientId } })
  return { connected: true, property: opts.property, ...kept }
}

export async function connectStripe(opts: { keyEnv?: string }) {
  const key = opts.keyEnv ? fromEnv(opts.keyEnv) : getSecret('stripe-read-key')
  if (!key) throw new CliError('No Stripe key given.', CLI_COMMAND + ' connect stripe --key-env STRIPE_READ_KEY', 'missing_secret')
  if (!/^(sk|rk)_(test|live)_/.test(key)) throw new CliError('That is not a Stripe secret or restricted key.', 'Use a restricted key that starts with rk_live_ or rk_test_.', 'stripe_key')
  const { subscriptions } = await new Stripe(key).check()
  const mode = stripeMode(key)
  const kept = opts.keyEnv ? keepKeys([['stripe-read-key', key]]) : NO_KEYS
  writeConfig({ ...readConfig(), stripe: { mode, subscriptions } })
  return {
    ...kept,
    connected: true,
    mode,
    subscriptions,
    note: isRestrictedKey(key) ? null : 'This is a full secret key, which can also write. A restricted key with Read on Charges and Subscriptions is safer.',
  }
}

export async function connectMeta(opts: { account?: string; tokenEnv?: string }) {
  if (!opts.account) throw new CliError('The ad account id is required.', CLI_COMMAND + ' connect meta --account 1234567890 --token-env META_ADS_TOKEN')
  const account = normalizeAccountId(opts.account)
  const token = opts.tokenEnv ? fromEnv(opts.tokenEnv) : getSecret('meta-ads-token')
  if (!token) throw new CliError('No Meta token given.', CLI_COMMAND + ' connect meta --account ID --token-env META_ADS_TOKEN', 'missing_secret')
  const a = await new MetaAds(token, account).check()
  const kept = opts.tokenEnv ? keepKeys([['meta-ads-token', token]]) : NO_KEYS
  writeConfig({ ...readConfig(), meta: { account: a.id, name: a.name, currency: a.currency, timezone: a.timezone } })
  return { connected: true, account: a.id, name: a.name, currency: a.currency, timezone: a.timezone, ...kept }
}

export async function connectHubspot(opts: { tokenEnv?: string }) {
  const token = opts.tokenEnv ? fromEnv(opts.tokenEnv) : getSecret('hubspot-token')
  if (!token) throw new CliError('No HubSpot token given.', CLI_COMMAND + ' connect hubspot --token-env HUBSPOT_TOKEN', 'missing_secret')
  if (/\s/.test(token)) throw new CliError('That token has spaces or line breaks in it.', 'Copy the access token from the private app again.', 'bad_token')
  const a = await new HubSpot(token).check()
  const kept = opts.tokenEnv ? keepKeys([['hubspot-token', token]]) : NO_KEYS
  writeConfig({ ...readConfig(), hubspot: { portal: a.portal, currency: a.currency } })
  return { connected: true, portal: a.portal, currency: a.currency, ...kept }
}

const GOOGLE_ADS_NEXT = CLI_COMMAND + ' connect google-ads --customer 123-456-7890 --client-id ID --secret-env NAME --refresh-token-env NAME'

// Read only: the refresh token is for the adwords scope, but this CLI only ever calls GoogleAdsService.Search.
export async function connectGoogleAds(opts: { customer?: string; loginCustomer?: string; clientId?: string; secretEnv?: string; refreshTokenEnv?: string }) {
  if (!opts.customer || !opts.clientId) throw new CliError('The customer id and OAuth client id are required.', GOOGLE_ADS_NEXT)
  const customer = normalizeCustomerId(opts.customer)
  const loginCustomer = opts.loginCustomer ? normalizeCustomerId(opts.loginCustomer) : undefined
  const secret = opts.secretEnv ? fromEnv(opts.secretEnv) : getSecret('google-ads-client-secret')
  const refresh = opts.refreshTokenEnv ? fromEnv(opts.refreshTokenEnv) : getSecret('google-ads-refresh-token')
  if (!secret || !refresh) throw new CliError('Google Ads credentials are missing.', GOOGLE_ADS_NEXT, 'missing_secret')
  const token = await googleAdsAccessToken(opts.clientId, secret, refresh)
  const a = await new GoogleAds(token, customer, loginCustomer).check()
  const keys: [SecretName, string][] = []
  if (opts.secretEnv) keys.push(['google-ads-client-secret', secret])
  if (opts.refreshTokenEnv) keys.push(['google-ads-refresh-token', refresh])
  const kept = keys.length ? keepKeys(keys) : NO_KEYS
  writeConfig({ ...readConfig(), 'google-ads': { customer, ...(loginCustomer ? { loginCustomer } : {}), clientId: opts.clientId, name: a.name, currency: a.currency, timezone: a.timezone, testAccount: a.testAccount } })
  return { connected: true, customer, loginCustomer: loginCustomer ?? null, name: a.name, currency: a.currency, timezone: a.timezone, testAccount: a.testAccount, ...kept }
}

const MERCHANT_NEXT = CLI_COMMAND + ' connect google-merchant-center --account 123456789 --client-id ID --secret-env NAME --refresh-token-env NAME'

// Read only: Google has no read-only Merchant scope, so the refresh token is for the content scope, but this CLI
// only ever calls accounts.reports.search and accounts.get.
export async function connectMerchantCenter(opts: { account?: string; clientId?: string; secretEnv?: string; refreshTokenEnv?: string }, fetcher = fetchJson) {
  if (!opts.account || !opts.clientId) throw new CliError('The Merchant Center account id and OAuth client id are required.', MERCHANT_NEXT)
  const account = normalizeMerchantId(opts.account)
  const secret = opts.secretEnv ? fromEnv(opts.secretEnv) : getSecret('google-merchant-center-client-secret')
  const refresh = opts.refreshTokenEnv ? fromEnv(opts.refreshTokenEnv) : getSecret('google-merchant-center-refresh-token')
  if (!secret || !refresh) throw new CliError('Merchant Center credentials are missing.', MERCHANT_NEXT, 'missing_secret')
  const token = await merchantAccessToken(opts.clientId, secret, refresh, fetcher)
  const a = await new MerchantCenter(token, account, fetcher).check()
  const keys: [SecretName, string][] = []
  if (opts.secretEnv) keys.push(['google-merchant-center-client-secret', secret])
  if (opts.refreshTokenEnv) keys.push(['google-merchant-center-refresh-token', refresh])
  const kept = keys.length ? keepKeys(keys) : NO_KEYS
  writeConfig({ ...readConfig(), 'google-merchant-center': { account, clientId: opts.clientId, name: a.name } })
  return { connected: true, account, name: a.name, ...kept }
}

type AdsConnectOpts = { account?: string; clientId?: string; secretEnv?: string; refreshTokenEnv?: string }

const MICROSOFT_NEXT = CLI_COMMAND + ' connect microsoft-ads --account ID --client-id ID --secret-env NAME --refresh-token-env NAME --developer-token-env NAME'

// Read only: the msads.manage scope is the only one Microsoft offers, but this CLI only ever calls GetAccount and
// the reporting service. The developer token belongs to whoever registered the app; it is not the advertiser's.
// --customer is the manager account the user reaches the ad account through. Without it, the account's own
// parent customer is used, which is right unless the account is reached through an agency.
export async function connectMicrosoftAds(opts: { account?: string; customer?: string; clientId?: string; secretEnv?: string; refreshTokenEnv?: string; developerTokenEnv?: string }, fetcher = fetchJson) {
  if (!opts.account || !opts.clientId) throw new CliError('The account id and OAuth client id are required.', MICROSOFT_NEXT)
  const account = normalizeMicrosoftId(opts.account, 'account')
  const customer = opts.customer ? normalizeMicrosoftId(opts.customer, 'customer') : null
  const secret = opts.secretEnv ? fromEnv(opts.secretEnv) : getSecret('microsoft-ads-client-secret')
  const refresh = opts.refreshTokenEnv ? fromEnv(opts.refreshTokenEnv) : getSecret('microsoft-ads-refresh-token')
  const developer = opts.developerTokenEnv ? fromEnv(opts.developerTokenEnv) : getSecret('microsoft-ads-developer-token')
  if (!secret || !refresh || !developer) throw new CliError('Microsoft Advertising credentials are missing.', MICROSOFT_NEXT, 'missing_secret')
  const t = await microsoftAdsAccessToken(opts.clientId, secret, refresh, fetcher)
  const a = await new MicrosoftAds(t.accessToken, developer, account, customer, fetcher).check()
  const keys: [SecretName, string][] = []
  if (opts.secretEnv) keys.push(['microsoft-ads-client-secret', secret])
  // Microsoft may send a newer refresh token with the access token. Keep that one when this command saves keys.
  if (opts.refreshTokenEnv) keys.push(['microsoft-ads-refresh-token', t.refreshToken ?? refresh])
  if (opts.developerTokenEnv) keys.push(['microsoft-ads-developer-token', developer])
  const kept = keys.length ? keepKeys(keys) : NO_KEYS
  // Without a keychain the newer refresh token would be lost here, so it goes to LIFECYCLE_ROTATED_FILE when set.
  if (!useKeychain()) keepRotated('microsoft-ads-refresh-token', t.refreshToken, refresh)
  writeConfig({ ...readConfig(), 'microsoft-ads': { account, customer: a.customer, clientId: opts.clientId, name: a.name, currency: a.currency, timezone: a.timezone } })
  return { connected: true, account, customer: a.customer, name: a.name, currency: a.currency, timezone: a.timezone, ...kept }
}

const LINKEDIN_NEXT = CLI_COMMAND + ' connect linkedin-ads --account ID --client-id ID --secret-env NAME --refresh-token-env NAME'

// Read only: the refresh token needs r_ads and r_ads_reporting, and this CLI only ever reads the account, its
// campaign names and adAnalytics.
export async function connectLinkedinAds(opts: { account?: string; clientId?: string; secretEnv?: string; refreshTokenEnv?: string }, fetcher = fetchJson) {
  if (!opts.account || !opts.clientId) throw new CliError('The ad account id and OAuth client id are required.', LINKEDIN_NEXT)
  const account = normalizeLinkedinId(opts.account)
  const secret = opts.secretEnv ? fromEnv(opts.secretEnv) : getSecret('linkedin-ads-client-secret')
  const refresh = opts.refreshTokenEnv ? fromEnv(opts.refreshTokenEnv) : getSecret('linkedin-ads-refresh-token')
  if (!secret || !refresh) throw new CliError('LinkedIn Ads credentials are missing.', LINKEDIN_NEXT, 'missing_secret')
  const token = await linkedinAccessToken(opts.clientId, secret, refresh, fetcher)
  const a = await new LinkedinAds(token, account, fetcher).check()
  const keys: [SecretName, string][] = []
  if (opts.secretEnv) keys.push(['linkedin-ads-client-secret', secret])
  if (opts.refreshTokenEnv) keys.push(['linkedin-ads-refresh-token', refresh])
  const kept = keys.length ? keepKeys(keys) : NO_KEYS
  writeConfig({ ...readConfig(), 'linkedin-ads': { account, clientId: opts.clientId, name: a.name, currency: a.currency, timezone: 'UTC', test: a.test } })
  return { connected: true, account, name: a.name, currency: a.currency, timezone: 'UTC', test: a.test, ...kept }
}

const REDDIT_ADS_NEXT = CLI_COMMAND + ' connect reddit-ads --account a2_abc123 --client-id ID --secret-env NAME --refresh-token-env NAME'

// Read only: the refresh token carries the adsread scope, and this CLI only reads the account, campaign names and reports.
export async function connectRedditAds(opts: AdsConnectOpts) {
  if (!opts.account || !opts.clientId) throw new CliError('The ad account id and app id are required.', REDDIT_ADS_NEXT)
  const account = normalizeRedditAccountId(opts.account)
  const secret = opts.secretEnv ? fromEnv(opts.secretEnv) : getSecret('reddit-ads-client-secret')
  const refresh = opts.refreshTokenEnv ? fromEnv(opts.refreshTokenEnv) : getSecret('reddit-ads-refresh-token')
  if (!secret || !refresh) throw new CliError('Reddit Ads credentials are missing.', REDDIT_ADS_NEXT, 'missing_secret')
  const a = await new RedditAds(await redditAccessToken(opts.clientId, secret, refresh), account).check()
  const keys: [SecretName, string][] = []
  if (opts.secretEnv) keys.push(['reddit-ads-client-secret', secret])
  if (opts.refreshTokenEnv) keys.push(['reddit-ads-refresh-token', refresh])
  const kept = keys.length ? keepKeys(keys) : NO_KEYS
  writeConfig({ ...readConfig(), 'reddit-ads': { account, clientId: opts.clientId, name: a.name, currency: a.currency, timezone: a.timezone } })
  return { connected: true, account, name: a.name, currency: a.currency, timezone: a.timezone, ...kept }
}

const SNAPCHAT_ADS_NEXT = CLI_COMMAND + ' connect snapchat-ads --account AD_ACCOUNT_ID --client-id ID --secret-env NAME --refresh-token-env NAME'

// Read only: Snap's snapchat-marketing-api scope also allows writes, but this CLI only reads the account, campaign names and stats.
export async function connectSnapchatAds(opts: AdsConnectOpts) {
  if (!opts.account || !opts.clientId) throw new CliError('The ad account id and OAuth client id are required.', SNAPCHAT_ADS_NEXT)
  const account = normalizeSnapAccountId(opts.account)
  const secret = opts.secretEnv ? fromEnv(opts.secretEnv) : getSecret('snapchat-ads-client-secret')
  const refresh = opts.refreshTokenEnv ? fromEnv(opts.refreshTokenEnv) : getSecret('snapchat-ads-refresh-token')
  if (!secret || !refresh) throw new CliError('Snapchat Ads credentials are missing.', SNAPCHAT_ADS_NEXT, 'missing_secret')
  const a = await new SnapchatAds(await snapAccessToken(opts.clientId, secret, refresh), account).check()
  const keys: [SecretName, string][] = []
  if (opts.secretEnv) keys.push(['snapchat-ads-client-secret', secret])
  if (opts.refreshTokenEnv) keys.push(['snapchat-ads-refresh-token', refresh])
  const kept = keys.length ? keepKeys(keys) : NO_KEYS
  writeConfig({ ...readConfig(), 'snapchat-ads': { account, clientId: opts.clientId, name: a.name, currency: a.currency, timezone: a.timezone, ...(a.organizationId ? { organizationId: a.organizationId } : {}) } })
  return { connected: true, account, name: a.name, currency: a.currency, timezone: a.timezone, organizationId: a.organizationId || null, ...kept }
}

const TIKTOK_ADS_NEXT = CLI_COMMAND + ' connect tiktok-ads --account ADVERTISER_ID --app-id ID --token-env NAME'

// Read only: the token is TikTok's long-term advertiser token, and this CLI only ever calls
// advertiser/info and report/integrated/get, both GET. The app id is kept to say which app the
// advertiser authorized; the app secret is never needed, because the token does not expire.
export async function connectTiktokAds(opts: { account?: string; appId?: string; tokenEnv?: string }, fetcher = fetchJson) {
  if (!opts.account || !opts.appId) throw new CliError('The advertiser id and TikTok app id are required.', TIKTOK_ADS_NEXT)
  const account = normalizeAdvertiserId(opts.account)
  const token = opts.tokenEnv ? fromEnv(opts.tokenEnv) : getSecret('tiktok-ads-access-token')
  if (!token) throw new CliError('No TikTok Ads access token given.', TIKTOK_ADS_NEXT, 'missing_secret')
  if (/\s/.test(token)) throw new CliError('That token has spaces or line breaks in it.', 'Copy the access token again.', 'bad_token')
  const a = await new TikTokAds(token, account, fetcher).check()
  const kept = opts.tokenEnv ? keepKeys([['tiktok-ads-access-token', token]]) : NO_KEYS
  writeConfig({ ...readConfig(), 'tiktok-ads': { account, clientId: opts.appId, name: a.name, currency: a.currency, timezone: a.timezone } })
  return { connected: true, account, appId: opts.appId, name: a.name, currency: a.currency, timezone: a.timezone, ...kept }
}

const PINTEREST_ADS_NEXT = CLI_COMMAND + ' connect pinterest-ads --account AD_ACCOUNT_ID --client-id ID --secret-env NAME --refresh-token-env NAME'

// Read only: the refresh token is for the ads:read scope, and this CLI only ever reads the ad account,
// its campaigns and campaign analytics.
export async function connectPinterestAds(opts: { account?: string; clientId?: string; secretEnv?: string; refreshTokenEnv?: string }, fetcher = fetchJson) {
  if (!opts.account || !opts.clientId) throw new CliError('The ad account id and Pinterest app id are required.', PINTEREST_ADS_NEXT)
  const account = normalizeAdAccountId(opts.account)
  const secret = opts.secretEnv ? fromEnv(opts.secretEnv) : getSecret('pinterest-ads-client-secret')
  const refresh = opts.refreshTokenEnv ? fromEnv(opts.refreshTokenEnv) : getSecret('pinterest-ads-refresh-token')
  if (!secret || !refresh) throw new CliError('Pinterest Ads credentials are missing.', PINTEREST_ADS_NEXT, 'missing_secret')
  const token = await pinterestAccessToken(opts.clientId, secret, refresh, fetcher)
  const a = await new PinterestAds(token.accessToken, account, fetcher).check()
  const newest = token.refreshToken ?? refresh
  const keys: [SecretName, string][] = []
  if (opts.secretEnv) keys.push(['pinterest-ads-client-secret', secret])
  if (opts.refreshTokenEnv) keys.push(['pinterest-ads-refresh-token', newest])
  const kept = keys.length ? keepKeys(keys) : NO_KEYS
  // Pinterest hands back a new refresh token on every refresh, good for 60 days. See keepRotated.
  if (!opts.refreshTokenEnv || !useKeychain()) keepRotated('pinterest-ads-refresh-token', token.refreshToken, refresh)
  writeConfig({ ...readConfig(), 'pinterest-ads': { account, clientId: opts.clientId, name: a.name, currency: a.currency, timezone: a.timezone } })
  return { connected: true, account, name: a.name, currency: a.currency, timezone: a.timezone, refreshTokenRotated: newest !== refresh, ...kept }
}

// A ClickHouse warehouse a loader writes to, read in place. The address and user go in config; the password is
// kept like any other key. The check reads the table list, so a wrong password or an unreadable service fails here.
export async function connectClickhouse(opts: { url?: string; user?: string; passwordEnv?: string }) {
  const next = CLI_COMMAND + ' connect clickhouse --url https://HOST:8443 --user NAME --password-env CLICKHOUSE_PASSWORD'
  if (!opts.url || !opts.user) throw new CliError('The ClickHouse address and user are required.', next)
  const password = opts.passwordEnv ? fromEnv(opts.passwordEnv) : getSecret('clickhouse-password')
  if (!password) throw new CliError('No ClickHouse password given.', next, 'missing_secret')
  const settings = { url: clickhouseUrl(opts.url), user: opts.user, password }
  const run = clickhouseRun(settings)
  const r = await clickhouseTables(settings, run, { maxDays: settingValue('reconcile.freshness_days') })
  await assertClickhouseReadOnly(run)
  const kept = opts.passwordEnv ? keepKeys([['clickhouse-password', password]]) : NO_KEYS
  writeConfig({ ...readConfig(), clickhouse: { url: settings.url, user: settings.user, connectedAt: new Date().toISOString() } })
  return { connected: true, host: r.source.host, user: settings.user, databases: r.source.databases, tables: r.tables.length, trust: r.trust, ...kept }
}
