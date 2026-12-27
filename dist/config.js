import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { z } from 'zod';
import { configPath, ensureHome } from './paths.js';
import { CliError } from './errors.js';
const Config = z
    .object({
    database: z.object({ kind: z.enum(['local', 'postgres']) }),
    shopify: z.object({ store: z.string(), clientId: z.string(), id: z.string().optional() }).optional(),
    klaviyo: z.object({ connected: z.literal(true), account: z.string().optional(), id: z.string().optional() }).optional(),
    ga4: z.object({ property: z.string(), clientId: z.string(), id: z.string().optional() }).optional(),
    stripe: z.object({ mode: z.enum(['test', 'live']), subscriptions: z.boolean(), account: z.string().optional(), id: z.string().optional() }).optional(),
    meta: z.object({ account: z.string(), name: z.string(), currency: z.string(), timezone: z.string(), id: z.string().optional() }).optional(),
    'google-ads': z.object({ customer: z.string(), loginCustomer: z.string().optional(), clientId: z.string(), name: z.string(), currency: z.string(), timezone: z.string(), testAccount: z.boolean(), id: z.string().optional() }).optional(),
    'reddit-ads': z.object({ account: z.string(), clientId: z.string(), name: z.string(), currency: z.string(), timezone: z.string(), id: z.string().optional() }).optional(),
    'snapchat-ads': z.object({ account: z.string(), clientId: z.string(), name: z.string(), currency: z.string(), timezone: z.string(), organizationId: z.string().optional(), id: z.string().optional() }).optional(),
    // clientId is the TikTok app id. The access token is in the keychain, never here.
    'tiktok-ads': z.object({ account: z.string(), clientId: z.string(), name: z.string(), currency: z.string(), timezone: z.string(), id: z.string().optional() }).optional(),
    'pinterest-ads': z.object({ account: z.string(), clientId: z.string(), name: z.string(), currency: z.string(), timezone: z.string(), id: z.string().optional() }).optional(),
    hubspot: z.object({ portal: z.string(), currency: z.string(), id: z.string().optional() }).optional(),
    'google-merchant-center': z.object({ account: z.string(), clientId: z.string(), name: z.string(), id: z.string().optional() }).optional(),
    // customer is the manager account (CustomerId header) the user reaches the ad account through.
    'microsoft-ads': z.object({ account: z.string(), customer: z.string(), clientId: z.string(), name: z.string(), currency: z.string(), timezone: z.string(), id: z.string().optional() }).optional(),
    // LinkedIn reports by UTC day, so timezone is always UTC.
    'linkedin-ads': z.object({ account: z.string(), clientId: z.string(), name: z.string(), currency: z.string(), timezone: z.string(), test: z.boolean(), id: z.string().optional() }).optional(),
    // What kind of business this is, and which source the trust gate checks against. Missing means shopify.
    workspace: z.object({ type: z.string(), reference: z.string() }).partial().optional(),
    registry: z.object({ uri: z.string() }).partial().optional(),
    deploy: z.object({ repo: z.string() }).partial().optional(),
    update: z.object({ check: z.boolean() }).partial().optional(),
    // Where Starstead Cloud lives. The store token is in the keychain, never here.
    cloud: z.object({ url: z.string() }).partial().optional(),
    // 0.19.0: Stripe or Shopify read from tables a person's own Fivetran or Airbyte loads. The database URL
    // stays in the environment variable named here, never in this file.
    pipeline: z.object({
        sources: z.record(z.string(), z.object({ tool: z.enum(['fivetran', 'airbyte']), schema: z.string(), urlEnv: z.string(), connectedAt: z.string() })).default({}),
        // 0.21.0: any other schema a loader writes, read in place and checked for freshness only.
        schemas: z.record(z.string(), z.object({ tool: z.enum(['fivetran', 'airbyte']), urlEnv: z.string(), connectedAt: z.string(), tables: z.array(z.string()) })).default({}),
    }).optional(),
    // A ClickHouse warehouse read in place over HTTPS. The password is in the keychain or the environment, never here.
    clickhouse: z.object({ url: z.string(), user: z.string(), connectedAt: z.string(), id: z.string().optional() }).optional(),
    // Warehouse sources: settings only. Their keys live in the keychain or the environment.
    warehouse: z
        .object({
        sources: z.record(z.string(), z.object({
            params: z.record(z.string(), z.string()).default({}),
            personalData: z.enum(['strip', 'keep']).default('strip'),
            connectedAt: z.string(),
        })).default({}),
        // What happens to free text (ticket subjects, message bodies, review text) when a source loads.
        free_text: z.enum(['keep', 'drop']).optional().catch(undefined),
    })
        .optional(),
})
    // Keep keys this version does not know, so an older CLI never deletes a newer one's settings.
    .passthrough();
export function readRawConfig() {
    if (!existsSync(configPath()))
        return {};
    try {
        return JSON.parse(readFileSync(configPath(), 'utf8'));
    }
    catch {
        throw new CliError(`${configPath()} is not valid JSON.`, 'Fix or delete it, then cosmic init', 'bad_config');
    }
}
function writeRaw(data) {
    ensureHome();
    // Config holds no secrets, but it does name the store.
    writeFileSync(configPath(), JSON.stringify(data, null, 2) + '\n', { mode: 0o600 });
}
export function writeRawConfig(data) {
    writeRaw(data);
}
// Native sections that older files may store as an array of rows. The rest of the CLI
// still reads one object per provider; extra rows stay on disk until disconnect.
const LEGACY_ARRAY_SECTIONS = ['shopify', 'klaviyo', 'ga4', 'stripe', 'meta', 'hubspot', 'google-ads', 'google-merchant-center', 'microsoft-ads', 'linkedin-ads', 'reddit-ads', 'snapchat-ads', 'tiktok-ads', 'pinterest-ads', 'clickhouse'];
function coerceLegacySections(raw) {
    const next = { ...raw };
    for (const key of LEGACY_ARRAY_SECTIONS) {
        const value = next[key];
        if (Array.isArray(value) && value.length && value[0] && typeof value[0] === 'object')
            next[key] = value[0];
    }
    return next;
}
export function readConfig() {
    const raw = coerceLegacySections(readRawConfig());
    const parsed = Config.safeParse(raw);
    if (!parsed.success)
        throw new CliError('Not set up yet.', 'cosmic init', 'not_initialized');
    return parsed.data;
}
export function writeConfig(config) {
    const raw = readRawConfig();
    const next = { ...raw, ...config };
    // A write of the coerced object must not drop extra duplicate rows already on disk.
    for (const key of LEGACY_ARRAY_SECTIONS) {
        if (Array.isArray(raw[key]))
            next[key] = raw[key];
    }
    writeRaw(next);
}
// Settings a person may change with `cosmic config`. Sources and the database
// are set by init and connect, which validate them first. A setting with a default
// reads as that default until someone sets it, so an unset key changes nothing.
const numberIn = (key, min, max, opts) => (v) => {
    const n = Number(v);
    if (v.trim() === '' || !Number.isFinite(n) || n < min || n > max || (opts.whole && !Number.isInteger(n))) {
        throw new CliError(`Use ${opts.whole ? 'a whole number' : 'a number'} from ${min} to ${max}.`, `cosmic config set ${key} ${opts.example}`, 'bad_value');
    }
    return n;
};
export const SETTINGS = {
    'registry.uri': { description: 'Kit registry: a local folder or a git URL', parse: (v) => v },
    'deploy.repo': { description: 'GitHub repo that runs the daily sync, OWNER/NAME', parse: (v) => {
            if (!/^[\w.-]+\/[\w.-]+$/.test(v))
                throw new CliError('Use OWNER/NAME.', 'cosmic config set deploy.repo you/lifecycle-sync', 'bad_value');
            return v;
        } },
    'update.check': { description: 'Check GitHub for a newer release (true or false)', parse: (v) => {
            if (v !== 'true' && v !== 'false')
                throw new CliError('Use true or false.', 'cosmic config set update.check false', 'bad_value');
            return v === 'true';
        } },
    'cloud.url': { description: 'Starstead Cloud address. cosmic login sets it', parse: (v) => {
            let u = null;
            try {
                u = new URL(v);
            }
            catch {
                u = null;
            }
            const local = u !== null && u.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(u.hostname);
            if (!u || (u.protocol !== 'https:' && !local))
                throw new CliError('Use an https address.', 'cosmic config set cloud.url https://cloud.cosmicai.tech', 'bad_value');
            return v.replace(/\/+$/, '');
        } },
    'reconcile.tolerance.klaviyo_orders': { description: 'Percent Klaviyo Placed Order may differ from Shopify orders before the check fails', default: 3, parse: numberIn('reconcile.tolerance.klaviyo_orders', 0, 100, { example: '3' }) },
    'reconcile.tolerance.ga4_purchases': { description: 'Percent GA4 purchases may differ from Shopify orders before the check fails', default: 15, parse: numberIn('reconcile.tolerance.ga4_purchases', 0, 100, { example: '15' }) },
    'reconcile.attributed_share_flag': { description: 'Warn when Klaviyo credits flows with more than this percent of Shopify net revenue', default: 60, parse: numberIn('reconcile.attributed_share_flag', 0, 100, { example: '60' }) },
    'reconcile.min_difference': { description: 'Orders two sources may differ by before a count check fails, whatever the percent, so a small store does not fail on one late order', default: 3, parse: numberIn('reconcile.min_difference', 0, 1000, { whole: true, example: '3' }) },
    'reconcile.freshness_days': { description: 'Days since a source last synced before the freshness check fails', default: 2, parse: numberIn('reconcile.freshness_days', 0.5, 365, { example: '2' }) },
    'warehouse.free_text': { description: 'Free text from warehouse sources, such as ticket subjects and review text: keep (with emails and phone numbers replaced) or drop', default: 'keep', parse: (v) => {
            if (v !== 'keep' && v !== 'drop')
                throw new CliError('Use keep or drop.', 'cosmic config set warehouse.free_text drop', 'bad_value');
            return v;
        } },
    'query.row_cap': { description: 'Most rows cosmic query returns', default: 1000, parse: numberIn('query.row_cap', 1, 100000, { whole: true, example: '1000' }) },
    'metrics.default_days': { description: 'Window in days for metrics, reports and sync pulls when none is given', default: 90, parse: numberIn('metrics.default_days', 1, 730, { whole: true, example: '90' }) },
    'shopify.bulk_min_orders': { description: 'Stores with at least this many orders sync Shopify through one bulk export instead of paging. 0 always uses the export', default: 25000, parse: numberIn('shopify.bulk_min_orders', 0, 1000000000, { whole: true, example: '25000' }) },
    'shopify.export_wait_seconds': { description: 'Seconds a sync waits for a Shopify bulk export to finish before leaving it for the next sync', default: 120, parse: numberIn('shopify.export_wait_seconds', 0, 3600, { whole: true, example: '120' }) },
    'shopify.full_check_days': { description: 'Days between full Shopify pulls once daily syncs fetch only changed orders. The full pull checks and corrects them', default: 7, parse: numberIn('shopify.full_check_days', 1, 90, { whole: true, example: '7' }) },
    'shopify.overlap_days': { description: 'Days before the last sync an incremental Shopify sync looks again, for late edits and refunds', default: 3, parse: numberIn('shopify.overlap_days', 1, 30, { whole: true, example: '3' }) },
};
// Settings added in 0.14.0 for workspaces that are not Shopify stores. They can be set in any
// workspace, and `config list` shows them in every workspace but a store, whose list reads as in 0.13.
export const WORKSPACE_SETTINGS = {
    'workspace.currency': { description: 'This store\'s currency for a roll-up across stores, such as EUR. Read from Shopify by cosmic costs sync when not set', parse: (v) => {
            const c = v.trim().toUpperCase();
            if (!/^[A-Z]{3}$/.test(c))
                throw new CliError('Use a three letter currency code, such as EUR.', 'cosmic config set workspace.currency EUR', 'bad_value');
            return c;
        } },
    'rollup.currency': { description: 'Reporting currency for metrics run --all-stores, such as USD', parse: (v) => {
            const c = v.trim().toUpperCase();
            if (!/^[A-Z]{3}$/.test(c))
                throw new CliError('Use a three letter currency code, such as USD.', 'cosmic config set rollup.currency USD', 'bad_value');
            return c;
        } },
    'workspace.reference': { description: 'Source of truth the trust gate checks against: shopify, stripe, hubspot, ga4 or none. Default: the one for the workspace type', parse: (v) => {
            const r = v.trim().toLowerCase();
            if (!['shopify', 'stripe', 'hubspot', 'ga4', 'none'].includes(r))
                throw new CliError('Use shopify, stripe, hubspot, ga4 or none.', 'cosmic config set workspace.reference stripe', 'bad_value');
            return r;
        } },
    'reconcile.ad_claim_flag': { description: 'Warn when an ad platform claims more purchases than this percent of what the reference source recorded. Not used by Shopify workspaces', default: 100, parse: numberIn('reconcile.ad_claim_flag', 1, 1000, { example: '100' }) },
};
const ALL_SETTINGS = { ...SETTINGS, ...WORKSPACE_SETTINGS };
function assertKey(key) {
    if (!(key in ALL_SETTINGS))
        throw new CliError(`Unknown setting ${key}.`, `Settings: ${Object.keys(ALL_SETTINGS).join(', ')}`, 'unknown_setting');
}
const pathOf = (key) => key.split('.');
// The value written in the config file, or undefined when it was never set.
export function getSetting(key) {
    assertKey(key);
    let node = readRawConfig();
    for (const part of pathOf(key))
        node = node?.[part];
    return node;
}
export const defaultOf = (key) => ALL_SETTINGS[key].default;
// What the CLI uses: the set value, else the default. A value someone typed into
// the file by hand that is out of range falls back to the default too.
export function settingValue(key) {
    const d = defaultOf(key);
    if (typeof d !== 'number')
        throw new Error(`${key} has no number default`);
    let raw;
    try {
        raw = getSetting(key);
    }
    catch {
        return d;
    }
    if (raw === undefined || raw === null)
        return d;
    try {
        return ALL_SETTINGS[key].parse(String(raw));
    }
    catch {
        return d;
    }
}
export function setSetting(key, value) {
    assertKey(key);
    const parsed = ALL_SETTINGS[key].parse(value);
    const raw = readRawConfig();
    const parts = pathOf(key);
    let node = raw;
    for (const part of parts.slice(0, -1)) {
        if (typeof node[part] !== 'object' || node[part] === null)
            node[part] = {};
        node = node[part];
    }
    node[parts.at(-1)] = parsed;
    writeRaw(raw);
    return parsed;
}
export function unsetSetting(key) {
    assertKey(key);
    const raw = readRawConfig();
    const parts = pathOf(key);
    const chain = [raw];
    for (const part of parts.slice(0, -1)) {
        const next = chain.at(-1)?.[part];
        if (typeof next !== 'object' || next === null)
            return;
        chain.push(next);
    }
    delete chain.at(-1)[parts.at(-1)];
    // Drop parents left empty, so the file reads the same as before the setting existed.
    for (let i = chain.length - 1; i > 0; i--) {
        if (Object.keys(chain[i]).length)
            break;
        delete chain[i - 1][parts[i - 1]];
    }
    writeRaw(raw);
}
export function listSettings() {
    const store = String(readRawConfigSafe()?.workspace?.type ?? 'shopify') === 'shopify';
    const keys = Object.keys(store ? SETTINGS : ALL_SETTINGS);
    return keys.map((key) => ({ key, value: getSetting(key) ?? null, default: defaultOf(key) ?? null, description: ALL_SETTINGS[key].description }));
}
const readRawConfigSafe = () => {
    try {
        return readRawConfig();
    }
    catch {
        return {};
    }
};
// Removes a whole top-level section, such as a native source a person disconnected.
// 0.19.0: forget a pipeline source (Stripe or Shopify read from a person's own Fivetran or Airbyte tables).
export function removePipelineSource(name) {
    const raw = readRawConfig();
    const sources = raw.pipeline?.sources;
    if (!sources || !(name in sources))
        return false;
    delete sources[name];
    writeRaw(raw);
    return true;
}
// 0.21.0: forget a pipeline schema read in place.
export function removePipelineSchema(name) {
    const raw = readRawConfig();
    const schemas = raw.pipeline?.schemas;
    if (!schemas || !(name in schemas))
        return false;
    delete schemas[name];
    writeRaw(raw);
    return true;
}
export function removeConfigSection(name) {
    const raw = readRawConfig();
    if (!(name in raw))
        return false;
    delete raw[name];
    writeRaw(raw);
    return true;
}
