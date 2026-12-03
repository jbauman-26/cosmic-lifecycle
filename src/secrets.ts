import { spawnSync } from 'node:child_process'
import { chmodSync, existsSync, readFileSync, renameSync, unlinkSync, writeFileSync } from 'node:fs'
import { dirname, join, basename } from 'node:path'
import { randomUUID } from 'node:crypto'
import { CliError } from './errors.js'

import { appHome, ensureHome, workspaceName } from './paths.js'

// One keychain service per named workspace, so two agency clients never share a key.
// The default workspace keeps the service every release before 0.14.0 used.
const service = () => {
  const ws = workspaceName()
  return ws ? `lifecycle-cli:${ws}` : 'lifecycle-cli'
}
export type SecretName = 'hubspot-token' | 'klaviyo-read-key' | 'shopify-client-secret' | 'shopify-customer-key' | 'database-url' | 'klaviyo-write-key' | 'ga4-client-secret' | 'ga4-refresh-token' | 'stripe-read-key' | 'meta-ads-token' | 'google-ads-client-secret' | 'google-ads-refresh-token' | 'google-merchant-center-client-secret' | 'google-merchant-center-refresh-token' | 'microsoft-ads-client-secret' | 'microsoft-ads-refresh-token' | 'microsoft-ads-developer-token' | 'linkedin-ads-client-secret' | 'linkedin-ads-refresh-token' | 'reddit-ads-client-secret' | 'reddit-ads-refresh-token' | 'snapchat-ads-client-secret' | 'snapchat-ads-refresh-token' | 'tiktok-ads-access-token' | 'pinterest-ads-client-secret' | 'pinterest-ads-refresh-token' | 'kie-api-key' | 'fal-key' | 'apify-token' | 'scrapecreators-key' | 'cloud-token' | 'clickhouse-password'

const ENV: Record<SecretName, string> = {
  'klaviyo-read-key': 'LIFECYCLE_KLAVIYO_READ_KEY',
  'klaviyo-write-key': 'LIFECYCLE_KLAVIYO_WRITE_KEY',
  'shopify-client-secret': 'LIFECYCLE_SHOPIFY_CLIENT_SECRET',
  // 0.15.0: the store's own random key for scrambled customer ids (src/shopify-state.ts). Never stored in the database.
  'shopify-customer-key': 'LIFECYCLE_SHOPIFY_CUSTOMER_KEY',
  'database-url': 'LIFECYCLE_DATABASE_URL',
  'ga4-client-secret': 'LIFECYCLE_GA4_CLIENT_SECRET',
  'ga4-refresh-token': 'LIFECYCLE_GA4_REFRESH_TOKEN',
  'stripe-read-key': 'LIFECYCLE_STRIPE_READ_KEY',
  'meta-ads-token': 'LIFECYCLE_META_ADS_TOKEN',
  'hubspot-token': 'LIFECYCLE_HUBSPOT_TOKEN',
  'google-ads-client-secret': 'LIFECYCLE_GOOGLE_ADS_CLIENT_SECRET',
  'google-ads-refresh-token': 'LIFECYCLE_GOOGLE_ADS_REFRESH_TOKEN',
  'google-merchant-center-client-secret': 'LIFECYCLE_GOOGLE_MERCHANT_CENTER_CLIENT_SECRET',
  'google-merchant-center-refresh-token': 'LIFECYCLE_GOOGLE_MERCHANT_CENTER_REFRESH_TOKEN',
  'microsoft-ads-client-secret': 'LIFECYCLE_MICROSOFT_ADS_CLIENT_SECRET',
  'microsoft-ads-refresh-token': 'LIFECYCLE_MICROSOFT_ADS_REFRESH_TOKEN',
  // Microsoft Advertising needs a developer token on every call, from the developer's own Microsoft Advertising account.
  'microsoft-ads-developer-token': 'LIFECYCLE_MICROSOFT_ADS_DEVELOPER_TOKEN',
  'linkedin-ads-client-secret': 'LIFECYCLE_LINKEDIN_ADS_CLIENT_SECRET',
  'linkedin-ads-refresh-token': 'LIFECYCLE_LINKEDIN_ADS_REFRESH_TOKEN',
  'reddit-ads-client-secret': 'LIFECYCLE_REDDIT_ADS_CLIENT_SECRET',
  'reddit-ads-refresh-token': 'LIFECYCLE_REDDIT_ADS_REFRESH_TOKEN',
  'snapchat-ads-client-secret': 'LIFECYCLE_SNAPCHAT_ADS_CLIENT_SECRET',
  'snapchat-ads-refresh-token': 'LIFECYCLE_SNAPCHAT_ADS_REFRESH_TOKEN',
  // TikTok's long-term advertiser token. It does not expire, so there is no refresh token or secret to keep.
  'tiktok-ads-access-token': 'LIFECYCLE_TIKTOK_ADS_ACCESS_TOKEN',
  'pinterest-ads-client-secret': 'LIFECYCLE_PINTEREST_ADS_CLIENT_SECRET',
  'pinterest-ads-refresh-token': 'LIFECYCLE_PINTEREST_ADS_REFRESH_TOKEN',
  'kie-api-key': 'LIFECYCLE_KIE_API_KEY',
  'fal-key': 'LIFECYCLE_FAL_KEY',
  'apify-token': 'LIFECYCLE_APIFY_TOKEN',
  'scrapecreators-key': 'LIFECYCLE_SCRAPECREATORS_KEY',
  // The store token `cosmic login` saves for Starstead Cloud.
  'cloud-token': 'LIFECYCLE_CLOUD_TOKEN',
  // The password of a read-only ClickHouse user. CLICKHOUSE_PASSWORD wins over both (src/clickhouse.ts).
  'clickhouse-password': 'LIFECYCLE_CLICKHOUSE_PASSWORD',
}

export const useKeychain = () => process.platform === 'darwin' && !process.env.LIFECYCLE_NO_KEYCHAIN

// `security -i` reads the command from stdin, so the secret never appears in
// the process list the way a -w argument would.
export function setSecret(name: SecretName, value: string) {
  if (!useKeychain() && FILE_OK.has(name)) {
    ensureHome()
    saveJson(credentialsPath(), name, value)
    return
  }
  if (!useKeychain()) {
    throw new CliError(`No keychain here. Set ${ENV[name]} in the environment instead.`, `export ${ENV[name]}=...`, 'no_keychain')
  }
  if (/["\\\n]/.test(value)) throw new CliError('That value has characters a key should not contain.', 'Check the value and try again.')
  const res = spawnSync('security', ['-i'], {
    input: `add-generic-password -U -s ${service()} -a ${name} -w "${value}"\n`,
    encoding: 'utf8',
  })
  if (res.status !== 0) throw new CliError('Could not save to the macOS keychain.', 'Unlock your keychain and run the command again.')
}

// Some sources hand back a new sign-in on every refresh (Pinterest always, Microsoft sometimes), and the
// one just used may stop working. With a keychain, the new value replaces the saved one there, unless the
// old one came from the environment: whoever set that variable owns it. Without a keychain (Starstead Cloud
// runs the CLI with keys in the environment only), set LIFECYCLE_ROTATED_FILE to a path and every new value
// is merged into that file as JSON, { "<secret-name>": "<new value>" }, so the host can store it before the
// next run. The file is written with mode 0600 through a temporary file and a rename. A value is never
// printed. Returns true when the new value was kept.
export function keepRotated(name: SecretName, value: string | null | undefined, previous: string, save: (name: SecretName, value: string) => void = setSecret): boolean {
  if (!value || value === previous) return false
  const file = process.env.LIFECYCLE_ROTATED_FILE
  if (file && !useKeychain()) return writeRotated(file, name, value)
  if (fromEnv(name)) return false
  try {
    save(name, value)
    return true
  } catch {
    return false
  }
}

function writeRotated(file: string, name: SecretName, value: string): boolean {
  try {
    saveJson(file, name, value)
    return true
  } catch {
    process.stderr.write(`Could not write the new ${name} to LIFECYCLE_ROTATED_FILE. Sign in again before the next sync.\n`)
    return false
  }
}

export function readJson(file: string): Record<string, string> {
  if (!existsSync(file)) return {}
  try {
    const old = JSON.parse(readFileSync(file, 'utf8')) as unknown
    if (old && typeof old === 'object' && !Array.isArray(old)) return old as Record<string, string>
  } catch {
    // An unreadable file is replaced. The new value matters more than what could not be read.
  }
  return {}
}

// Merges one value into a JSON file (null removes it), mode 0600, through a temporary file and a rename.
// The file is removed when nothing is left in it. Throws when it cannot be written.
export function saveJson(file: string, name: string, value: string | null) {
  const kept = readJson(file)
  if (value === null) delete kept[name]
  else kept[name] = value
  if (!Object.keys(kept).length) {
    if (existsSync(file)) unlinkSync(file)
    return
  }
  const tmp = join(dirname(file), `.${basename(file)}.${randomUUID()}.tmp`)
  try {
    writeFileSync(tmp, JSON.stringify(kept, null, 2) + '\n', { mode: 0o600, flag: 'wx' })
    chmodSync(tmp, 0o600)
    renameSync(tmp, file)
  } catch (e) {
    try {
      unlinkSync(tmp)
    } catch {
      // Nothing was left behind.
    }
    throw e
  }
}

// With no keychain (Linux, Windows, a container), the Starstead Cloud token is kept in this file instead,
// in the workspace folder (0700), readable only by this user. Other keys still go in the environment.
const FILE_OK = new Set<SecretName>(['cloud-token'])
export const credentialsPath = () => join(appHome(), 'credentials.json')
const fromFile = (name: SecretName) => (FILE_OK.has(name) && !useKeychain() ? readJson(credentialsPath())[name] || undefined : undefined)
// COSMIC_CLOUD_TOKEN is the name the docs use; LIFECYCLE_CLOUD_TOKEN still works. Either wins over a stored token.
export const COSMIC_CLOUD_TOKEN_ENV = 'COSMIC_CLOUD_TOKEN'
const fromEnv = (name: SecretName) => (name === 'cloud-token' ? process.env[COSMIC_CLOUD_TOKEN_ENV] || process.env[ENV[name]] : process.env[ENV[name]]) || undefined

export const SECRET_NAMES = Object.keys(ENV) as SecretName[]
export const envName = (name: SecretName) => ENV[name]

export function deleteSecret(name: SecretName) {
  if (!useKeychain() && FILE_OK.has(name)) {
    const had = Boolean(fromFile(name))
    if (had) saveJson(credentialsPath(), name, null)
    return { name, removed: had, note: had ? `Removed from ${credentialsPath()}.` : 'It was not saved on this machine.' }
  }
  if (!useKeychain()) return { name, removed: false, note: `No keychain here. Unset ${ENV[name]} in your environment.` }
  const res = spawnSync('security', ['delete-generic-password', '-s', service(), '-a', name], { encoding: 'utf8' })
  return { name, removed: res.status === 0, note: res.status === 0 ? 'Removed from the keychain.' : 'It was not in the keychain.' }
}

// Where each secret comes from. Never returns a value.
export function secretStatus() {
  return SECRET_NAMES.map((name) => {
    const env = Boolean(fromEnv(name))
    const inKeychain = !env && useKeychain() && spawnSync('security', ['find-generic-password', '-s', service(), '-a', name], { encoding: 'utf8' }).status === 0
    const inFile = !env && !inKeychain && Boolean(fromFile(name))
    return { name, env: ENV[name], source: env ? ('env' as const) : inKeychain ? ('keychain' as const) : inFile ? ('file' as const) : ('missing' as const) }
  })
}

export function getSecret(name: SecretName): string | undefined {
  const env = fromEnv(name)
  if (env) return env
  if (!useKeychain()) return fromFile(name)
  const res = spawnSync('security', ['find-generic-password', '-s', service(), '-a', name, '-w'], { encoding: 'utf8' })
  return res.status === 0 ? res.stdout.trim() : undefined
}

// The copy saved on this machine (keychain or credentials file), ignoring the environment. Logout uses it to
// tell whether the saved token is a different one from the token in the environment.
export function getSavedSecret(name: SecretName): string | undefined {
  if (!useKeychain()) return fromFile(name)
  const res = spawnSync('security', ['find-generic-password', '-s', service(), '-a', name, '-w'], { encoding: 'utf8' })
  return res.status === 0 ? res.stdout.trim() : undefined
}

// Warehouse sources keep one keychain entry per credential field, named
// src:<slug>:<field>. The environment variable LIFECYCLE_SRC_<SLUG>_<FIELD>
// wins, so CI and other machines work without a keychain.
export const sourceSecretEnv = (slug: string, field: string) =>
  `LIFECYCLE_SRC_${slug}_${field}`.toUpperCase().replace(/[^A-Z0-9_]/g, '_')

export function setSourceSecret(slug: string, field: string, value: string) {
  if (!useKeychain()) {
    const env = sourceSecretEnv(slug, field)
    throw new CliError(`No keychain here. Set ${env} in the environment instead.`, `export ${env}=...`, 'no_keychain')
  }
  if (/["\\\n]/.test(value)) throw new CliError('That value has characters a key should not contain.', 'Check the value and try again.')
  const res = spawnSync('security', ['-i'], {
    input: `add-generic-password -U -s ${service()} -a src:${slug}:${field} -w "${value}"\n`,
    encoding: 'utf8',
  })
  if (res.status !== 0) throw new CliError('Could not save to the macOS keychain.', 'Unlock your keychain and run the command again.')
}

export function getSourceSecret(slug: string, field: string): string | undefined {
  const fromEnv = process.env[sourceSecretEnv(slug, field)]
  if (fromEnv) return fromEnv
  if (!useKeychain()) return undefined
  const res = spawnSync('security', ['find-generic-password', '-s', service(), '-a', `src:${slug}:${field}`, '-w'], { encoding: 'utf8' })
  return res.status === 0 ? res.stdout.trim() : undefined
}

export function deleteSourceSecret(slug: string, field: string) {
  if (!useKeychain()) return false
  return spawnSync('security', ['delete-generic-password', '-s', service(), '-a', `src:${slug}:${field}`], { encoding: 'utf8' }).status === 0
}
