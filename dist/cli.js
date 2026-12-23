#!/usr/bin/env node
import { Command } from 'commander';
import { emit, emitError } from './output.js';
import { init } from './commands/init.js';
import { connectClickhouse, connectGa4, connectGoogleAds, connectHubspot, connectKlaviyo, connectLinkedinAds, connectMerchantCenter, connectMeta, connectMicrosoftAds, connectPinterestAds, connectRedditAds, connectShopify, connectSnapchatAds, connectStripe, connectTiktokAds } from './commands/connect.js';
import { doctor } from './commands/doctor.js';
import { idleDb, openDb, migrate } from './db.js';
import { readConfig, settingValue, writeConfig, removePipelineSchema, removeConfigSection } from './config.js';
import { getSecret, getSourceSecret, keepRotated } from './secrets.js';
import { CliError } from './errors.js';
import { changedSinceQuery, fetchOrderCount, fetchOrders, shopifyToken } from './sources/shopify.js';
import { keyer, newCustomerKey, plan as shopifyPlan, readSyncState } from './shopify-state.js';
import { fetchGa4Daily, ga4AccessToken } from './sources/ga4.js';
import { reconcile } from './reconcile.js';
import { verdictFor, verdictExit, formatVerdict, parsePeriod } from './verdict.js';
import { checkSchemaSettings, discoverTables, pipelineConn, pipelineSchemaInfo, queryNamedPipeline, tableFreshness, freshnessTrust } from './pipeline-tables.js';
import { syncStripeReport } from './stripe-report.js';
import { Klaviyo } from './sources/klaviyo.js';
import { Stripe } from './sources/stripe.js';
import { MetaAds } from './sources/meta.js';
import { GoogleAds, googleAdsAccessToken } from './sources/google-ads.js';
import { MerchantCenter, merchantAccessToken } from './sources/google-merchant-center.js';
import { MicrosoftAds, microsoftAdsAccessToken } from './sources/microsoft-ads.js';
import { LinkedinAds, linkedinAccessToken } from './sources/linkedin-ads.js';
import { RedditAds, redditAccessToken } from './sources/reddit-ads.js';
import { SnapchatAds, snapAccessToken } from './sources/snapchat-ads.js';
import { TikTokAds } from './sources/tiktok-ads.js';
import { PinterestAds, pinterestAccessToken } from './sources/pinterest-ads.js';
import { HubSpot } from './sources/hubspot.js';
import { exportProgress, syncGa4, syncGoogleAds, syncHubspot, syncKlaviyo, syncLinkedinAds, syncMerchantCenter, syncMeta, syncMicrosoftAds, syncPinterestAds, syncRedditAds, syncShopify, syncShopifyBulk, syncShopifyChanges, syncSnapchatAds, syncStripe, syncTiktokAds } from './sync.js';
import { shopifyGql } from './sources/shopify-bulk.js';
import { runQuery, rowCap } from './query.js';
import { PUBLIC_TABLES } from './schema.js';
import { VERSION } from './version.js';
import { AGENT_PROMPT, DOC_TOPICS, DOCS } from './docs.js';
import { addKit, ensureRegistry, listKits, searchKits, showKit, validateRegistry } from './registry.js';
import { accountSkillFiles, assertSlug, readSkillDir, skillsStatus, syncSkills, uninstallSkills } from './skills.js';
import { feedbackUrl, openUrl } from './feedback.js';
import { assertPack, deleteMetric, describeMetric, formatValue, listAllMetrics, runMetric, saveMetric, UNITS } from './metrics.js';
import { ALL_NATIVE, CUSTOM_SOURCE_NOTE, EASY_SETUP, kitPrompt, sourceStatus } from './sources-catalog.js';
import { startMcp } from './mcp.js';
import { DEMO_BANNER, DEMO_TYPES, demoFor, runDemo, runTypeDemo } from './demo.js';
import { deploy, deployLogs, deployPlan, deployRun, deployRunById, deployStatus, followRun, warehouseSecrets, writeProject } from './deploy.js';
import { defaultOf, getSetting, listSettings, setSetting, unsetSetting } from './config.js';
import { COSMIC_CLOUD_TOKEN_ENV, credentialsPath, deleteSecret, getSavedSecret, readJson, saveJson, secretStatus, setSecret, useKeychain, SECRET_NAMES } from './secrets.js';
import { buildDashboard, dashboardHtml } from './dashboard.js';
import { SECRET_FOR, checklistLines, loadChecklist } from './checklist.js';
import { checkForUpdate, UPDATE_HINT } from './update.js';
import { tryWriteLock, withWriteLock } from './lock.js';
import { trustLine, reconcileExit } from './reconcile.js';
import { defaultDays, metricCandidates } from './metrics.js';
import { recordCustomQuery } from './query.js';
import { basename, join, resolve } from 'node:path';
import { addNote, notesFor, NOTES_RULE, readNotes, removeNote } from './notes.js';
import { addWin, evaluateWinCheck, fillWinFromWorkspace, formatWins, listWins, WINS_RULE } from './wins.js';
import { checkSettings, lastLoaded, loadCharges, loadOrders, pipelineQuery } from './pipeline.js';
import { syncFromPipeline } from './pipeline-sync.js';
import { spawnSync } from 'node:child_process';
import { saveArtifact, filesDir, listFiles, readFile, getFile, putFile, pullCloud } from './files.js';
import { customTables, importCsv } from './custom-sources.js';
import { cloudRunRecord, defaultToolContext, getRun, listRuns, runTool, toolCatalog } from './tools.js';
import { abortRun, costLine, defaultOpenContext, openProviders, parseRef, refreshRun, startOpenTool, waitForRun } from './open-tools.js';
import { serve, ROUTES } from './serve.js';
import { neonPlan, provisionNeon } from './provision.js';
import { envName, SECRET_NAMES as ALL_SECRETS } from './secrets.js';
import { auditFlows, auditHtml, revenueHtml, revenuePerFlow, writeHtml } from './reports.js';
import { applyPlan, buildPlan, readPlan, suggestLapsedDays, writePlan } from './segments.js';
import { addCustomSource, connectSource, connectedSources, datasetFor, disconnectSource, duckQuery, duckSchema, findSource, markColumns, scrubWarehouse, searchCatalog, syncSources } from './warehouse.js';
import { classifyColumn } from './personal.js';
import { READINESS_LEGEND } from './warehouse-catalog.js';
import { randomUUID } from 'node:crypto';
import { NATIVE, chooseSources, disconnectNative, isNative, parseOnly } from './native.js';
import { cloudNextSteps } from './cloud-start.js';
import { CLOUD_TOKEN_ENV, CLOUD_URL_ENV, WAITLIST_URL, CloudClient, chosenCloudUrl, clean, cloudToken, cloudTokenSource, cloudUrl, isNotBuilt, loggedIn, normalizeCloudUrl, startDeviceLogin, tokenExpiry, verifiedCloudWorkspace, waitForDeviceLogin } from './cloud.js';
import { assertReadOnlySql } from './query.js';
import { clickhouseColumns, clickhouseQuery, clickhouseRun, clickhouseTables, requireClickhouse } from './clickhouse.js';
import { readCosts, setCost, setProductCosts, writeCosts, costsPath, COST_KEYS } from './costs.js';
import { readFileSync } from 'node:fs';
import { fetchCostOrders } from './sources/shopify-costs.js';
import { rollupMetric } from './rollup.js';
import { assertReference, assertType, isWorkspaceType, readWorkspace, REFERENCE_NAME, TYPES, WORKSPACE_TYPES } from './workspace.js';
import { pickType } from './commands/init.js';
import { configPath, ensureHome, workspaceName, workspacesDir } from './paths.js';
import { existsSync, readdirSync, unlinkSync } from 'node:fs';
// 0.18.0: `cosmic` is the short name; `lifecycle` and `cosmic-lifecycle` keep working. Help shows the name you typed.
// 0.21.0: help says cosmic, unless the person typed lifecycle.
const program = new Command(/(^|[\\/])lifecycle$/.test(process.argv[1] ?? '') ? 'lifecycle' : /(^|[\\/])starstead$/.test(process.argv[1] ?? '') ? 'starstead' : 'cosmic')
    .description('Starstead CLI: your marketing data, ready for your AI agent. Connects your ads, analytics, payments, email and CRM tools to a database you own, checks the numbers against your source of truth, and puts a trust line on every one. Works with Claude Code, Cursor and Codex over MCP. For founders, marketers, creators, agencies and stores. Free, no account. Read-only. Nothing sends.')
    .version(VERSION)
    .option('--format <format>', 'text or json', 'text')
    .option('--workspace <name>', 'use a named workspace, such as one per agency client. Same as LIFECYCLE_WORKSPACE')
    // Set before any command runs, so every path, setting and keychain entry is the workspace's own.
    .hook('preAction', (cmd) => {
    const ws = cmd.opts().workspace;
    if (ws !== undefined)
        process.env.LIFECYCLE_WORKSPACE = String(ws);
    try {
        workspaceName();
    }
    catch (e) {
        emitError(cmd.opts().format === 'json' ? 'json' : 'text', e);
        process.exit(1);
    }
});
// 0.21.0: only sources that can be connected today. A warehouse source still marked planned (PostHog, say) is not suggested.
const connectable = (slugs) => slugs.filter((slug) => {
    if (ALL_NATIVE.some((s) => s.slug === slug))
        return true;
    try {
        return findSource(slug).readiness !== 'planned';
    }
    catch {
        return false;
    }
});
// The connect command for a workspace type's first source that can be connected today, its source of truth first.
const firstConnect = (type) => {
    const slug = connectable(TYPES[type].sources)[0];
    return (slug && ALL_NATIVE.find((s) => s.slug === slug)?.connect) ?? (slug ? `cosmic warehouse show ${slug}` : 'cosmic sources catalog');
};
// 0.21.2: the demo ends with the step that carries it into setup: set up this type of workspace on a fresh
// install, or see your own month in one that is already set up.
const demoNext = (kind) => existsSync(configPath())
    ? ['Next, on your own numbers: cosmic verdict']
    : ['Now run it on your own numbers:', `  cosmic init --type ${kind}`, EASY_SETUP];
const format = () => (program.opts().format === 'json' ? 'json' : 'text');
const run = (fn) => async (...a) => {
    try {
        await fn(...a);
    }
    catch (e) {
        emitError(format(), e);
    }
};
// Write commands take the store's lock first, so two of them never write one local database at once.
// A second one waits a few seconds, then fails with code `busy`.
const write = (name, fn) => run((...a) => withWriteLock(name, () => fn(...a)));
// Open the store for a read when it exists. Listing metrics works before init, with built-ins only.
const openIfSetUp = async () => {
    try {
        readConfig();
    }
    catch {
        return null;
    }
    return openDb().catch(() => null);
};
const keyNote = (r) => (r.keyNote ? `\n${r.keyNote}` : '');
// A read command brings an older store up to date only when no writer holds it. A writer that is
// running has already done so, and a read must never write beside it.
const migrateIfFree = async (db, name) => {
    const lock = tryWriteLock(name);
    if (!lock)
        return;
    try {
        await migrate(db);
    }
    finally {
        lock();
    }
};
const CLOUD_FLAG = 'ask Starstead Cloud instead of this machine. Needs cosmic login';
const clock = (iso) => (iso ? iso.slice(0, 16).replace('T', ' ') : 'never');
// Starstead Cloud: sign in in the browser (or with a token for CI), then --cloud on a read command asks Cloud.
// Saves the token (keychain, or a 0600 file where there is none) and the address, after Cloud accepts it.
async function finishLogin(url, token, who = null) {
    const v = await verifiedCloudWorkspace(url, token);
    setSecret('cloud-token', token);
    setSetting('cloud.url', v.url);
    const tokenStorage = useKeychain() ? 'keychain' : 'file';
    const note = tokenStorage === 'file' ? `There is no keychain here, so the token is saved in ${credentialsPath()}, readable only by you.` : 'The token is in the keychain.';
    // The expiry comes from the same store reply that checked the token, so no extra call is made.
    emit(format(), { loggedIn: true, url: v.url, store: v.store, email: who?.email ?? null, role: who?.role ?? null, connections: v.connections.length, tokenStorage, tokenFile: tokenStorage === 'file' ? credentialsPath() : null, tokenEnv: null, expiry: v.expiry, note }, () => [`Logged in to Starstead Cloud${who?.email ? ` as ${who.email}` : ''}. Store: ${v.store.name}`, `Address: ${v.url}`, v.expiry.reported ? `Token: ${v.expiry.text}` : null, note, '', ...cloudNextSteps(v.url, v.store.id, v.connections)].filter((x) => x !== null).join('\n'));
}
// A browser can open here: a desktop session, not an SSH login.
const canOpenBrowser = () => !process.env.SSH_CONNECTION && !process.env.SSH_TTY && (process.platform === 'darwin' || process.platform === 'win32' || Boolean(process.env.DISPLAY || process.env.WAYLAND_DISPLAY));
const deviceFile = () => join(ensureHome(), 'device-login.json');
program.command('login').description('(beta) Sign this machine in to Starstead Cloud in your browser. Cloud accounts are by invitation for now. The token is never printed')
    .option('--url <cloud url>', `Starstead Cloud address. Default: ${CLOUD_URL_ENV}, then the saved address, then the public one`)
    .option('--token-env <VAR>', 'for CI and scripts: environment variable holding a token from Starstead Cloud, Settings, Mac app access')
    .option('--no-browser', 'show the address and code without opening a browser')
    .option('--complete', 'finish a sign-in started with --format json or with no terminal')
    .action(run(async (opts) => {
    const url = opts.url ? normalizeCloudUrl(opts.url) : cloudUrl().url;
    if (opts.tokenEnv) {
        const token = process.env[opts.tokenEnv];
        if (!token)
            throw new CliError(`${opts.tokenEnv} is empty.`, `export ${opts.tokenEnv}=..., then run cosmic login again. Never paste the token into a chat.`, 'missing_secret');
        return finishLogin(url, token);
    }
    if (opts.complete) {
        const p = readJson(deviceFile());
        if (!p.deviceCode || !p.url)
            throw new CliError('No sign-in is waiting on this machine.', 'cosmic login', 'not_started');
        let who;
        try {
            who = await waitForDeviceLogin(p.url, { deviceCode: p.deviceCode, interval: Number(p.interval) || 5, expiresAt: Number(p.expiresAt) || 0 });
        }
        catch (e) {
            if (e instanceof CliError && (e.code === 'login_denied' || e.code === 'login_expired'))
                unlinkSync(deviceFile());
            throw e;
        }
        unlinkSync(deviceFile());
        return finishLogin(p.url, who.token, who);
    }
    const d = await startDeviceLogin(url);
    const expiresAt = Date.now() + d.expiresIn * 1000;
    const minutes = Math.round(d.expiresIn / 60);
    // No person at a terminal (an agent, a script): say where to approve and stop. --complete collects the token.
    if (format() === 'json' || !process.stdin.isTTY) {
        saveJson(deviceFile(), 'url', url);
        saveJson(deviceFile(), 'deviceCode', d.deviceCode);
        saveJson(deviceFile(), 'interval', String(d.interval));
        saveJson(deviceFile(), 'expiresAt', String(expiresAt));
        const next = 'cosmic login --complete';
        emit(format(), { loggedIn: false, waiting: true, verificationUri: d.verificationUri, verificationUriComplete: d.verificationUriComplete, userCode: d.userCode, expiresIn: d.expiresIn, next, nextStep: `Open ${d.verificationUri} in a browser, check the code ${d.userCode} matches, and allow it within ${minutes} minutes. Then run: ${next}`, waitlist: WAITLIST_URL }, () => [`Open this address in a browser: ${d.verificationUri}`, `Check the code matches: ${d.userCode}`, `Allow it within ${minutes} minutes, then run: ${next}`, `No account yet? Starstead Cloud is by invitation for now: ${WAITLIST_URL}`].join('\n'));
        return;
    }
    const opened = opts.browser !== false && canOpenBrowser() && openUrl(d.verificationUriComplete);
    console.log([`${opened ? 'Your browser should open. If it does not, open' : 'Open'} this address: ${d.verificationUri}`, `Check the code matches: ${d.userCode}`, 'Only allow it if you started this sign-in yourself.', `No account yet? Starstead Cloud is by invitation for now: ${WAITLIST_URL}`, `Waiting for you to allow it (up to ${minutes} minutes)...`].join('\n'));
    const who = await waitForDeviceLogin(url, { deviceCode: d.deviceCode, interval: d.interval, expiresAt });
    await finishLogin(url, who.token, who);
}));
// What logout says about the revoke, one sentence per outcome. Only a 204 from Cloud is reported as revoked.
const REVOKE_NOTE = (outcome, fromEnv) => {
    switch (outcome) {
        case 'revoked':
            return 'The token was revoked, so it cannot be used anywhere.';
        case 'already_inactive':
            return 'That token was already not valid.';
        case 'not_supported':
            return 'This Cloud does not support revoking a token yet, so the old token may still work. Revoke it in Settings, Mac app access.';
        case 'mcp_only':
            return 'That is an MCP token, which logout cannot revoke, so it may still work. End it on the MCP page in Starstead Cloud.';
        case 'no_address':
            return 'The token could not be revoked because no Cloud address was saved, so it may still work. Revoke it in Settings, Mac app access.';
        case 'failed':
            // A saved token is gone after this command, so running logout again could not revoke it.
            return `The token could not be revoked just now, so it may still work. Revoke it in Settings, Mac app access${fromEnv ? ', or run cosmic logout again' : ''}.`;
    }
};
program.command('logout').description('(beta) Sign this machine out of Starstead Cloud: revoke the token on Cloud, then forget it and the address here').action(run(async () => {
    // 1. The token a --cloud command would use, and the address it may go to. A saved token with no saved
    //    address never goes to the public address.
    const token = cloudToken();
    const envVar = process.env[COSMIC_CLOUD_TOKEN_ENV] ? COSMIC_CLOUD_TOKEN_ENV : process.env[CLOUD_TOKEN_ENV] ? CLOUD_TOKEN_ENV : null;
    const address = token ? chosenCloudUrl() : null;
    const saved = envVar ? getSavedSecret('cloud-token') : undefined;
    // 2. Ask Cloud to revoke it: one DELETE /api/v1/token, 5 seconds at most, never retried.
    let outcome = null;
    if (token && !address)
        outcome = 'no_address';
    else if (token && address) {
        try {
            outcome = await new CloudClient({ url: address, token }).revokeToken();
        }
        catch {
            // A token or address the client refuses was never sent anywhere.
            outcome = 'failed';
        }
    }
    // 3. Remove the saved token and the saved address, whatever Cloud answered. This never depends on the network.
    const removed = deleteSecret('cloud-token').removed;
    let urlRemoved = false;
    if (getSetting('cloud.url') !== undefined) {
        unsetSetting('cloud.url');
        urlRemoved = true;
    }
    // 4. Say what happened. Exit 0 in every case: the local copy is gone.
    const revoked = outcome === 'revoked';
    const alreadyInactive = outcome === 'already_inactive';
    const revokeNote = outcome ? REVOKE_NOTE(outcome, Boolean(envVar)) : null;
    const envNote = !envVar ? null : revoked ? `${envVar} still holds that token. It is now revoked, so unset the variable: unset ${envVar}` : alreadyInactive ? `${envVar} still holds that token, which is not valid. Unset the variable: unset ${envVar}` : `${envVar} is still set in this environment, so --cloud commands still use it until you unset it.`;
    // The environment token was the one revoked. A different saved one is removed here, but not revoked.
    const otherSaved = saved && saved !== token ? 'A different token was also saved on this machine. It was removed here but not revoked: revoke it in Settings, Mac app access.' : null;
    const note = [envNote, otherSaved].filter(Boolean).join(' ') || null;
    // FU-10: say so plainly when there was nothing to forget, instead of "Logged out".
    const wasLoggedIn = removed || urlRemoved;
    // Logged out means no usable token remains, so a revoked environment token counts.
    const loggedOut = !envVar || revoked || alreadyInactive;
    const head = !token && !wasLoggedIn ? 'This machine was not logged in to Starstead Cloud. Nothing to remove.' : loggedOut ? 'Logged out of Starstead Cloud.' : wasLoggedIn ? 'The saved token and address were removed.' : 'Nothing was saved on this machine.';
    emit(format(), { loggedOut, wasLoggedIn, tokenRemoved: removed, urlRemoved, revoked, alreadyInactive, revokeNote, tokenEnvStillSet: Boolean(envVar), note }, () => [[head, revokeNote].filter(Boolean).join(' '), note].filter(Boolean).join('\n'));
}));
program.command('whoami').description('(beta) Who this machine is signed in to Starstead Cloud as, and at which address. Never shows the token').action(run(async () => {
    if (!loggedIn())
        throw new CliError('Not signed in to Starstead Cloud.', 'cosmic login', 'not_logged_in');
    const client = new CloudClient();
    let me;
    try {
        me = await client.me();
    }
    catch (e) {
        if (!isNotBuilt(e))
            throw e;
        const s = await client.store();
        me = { store: s.store, token: s.token };
    }
    const str = (x, max = 120) => (typeof x === 'string' && x ? clean(x, max) : null);
    const r = { signedIn: true, url: client.url, tokenSource: cloudTokenSource(), email: str(me.person?.email, 200), name: str(me.person?.name), organization: str(me.organization?.name), store: me.store ? { id: str(me.store.id, 80), name: str(me.store.name) } : null, role: str(me.role_label ?? me.role, 40), expiry: tokenExpiry(me) };
    emit(format(), r, () => [`Signed in to Starstead Cloud${r.email ? ` as ${r.email}` : ''}${r.role ? ` (${r.role})` : ''}.`, r.store?.name ? `Store: ${r.store.name}${r.organization && r.organization !== r.store.name ? `, ${r.organization}` : ''}` : null, `Address: ${r.url}`, `Token: ${r.expiry.text}`].filter(Boolean).join('\n'));
}));
const cloud = program.command('cloud').description('(beta) Starstead Cloud: the hosted copy of this workspace. By invitation for now');
cloud.command('fivetran').description('Show Fivetran sync history and the setup page for this Cloud store').action(run(async () => {
    const client = new CloudClient();
    const result = await client.fivetran();
    emit(format(), result, () => [
        ...result.connections.map(c => clean(`${c.source} → ${c.schema} | setup ${c.setup}, sync ${c.sync}, paused ${c.paused ?? 'unknown'} | last success ${c.succeeded_at ?? 'unknown'}, last failure ${c.failed_at ?? 'unknown'} | ClickHouse: ${c.warehouse ? c.warehouse.tables + ' tables, ' + c.warehouse.nonempty_tables + ' known nonempty' : 'unverified'}`)),
        ...(result.connections.length ? [] : ['No Fivetran sources are registered for this store.']),
        'Manage connections: ' + client.url + clean(result.setup_path),
    ].join('\n'));
}));
cloud.command('status').description('Whether this machine is logged in to Starstead Cloud, which workspace, and what is connected there').action(run(async () => {
    const { url, source: urlSource } = cloudUrl();
    const tokenSource = cloudTokenSource();
    // A token with no address the owner chose is not logged in: it would not be sent anywhere.
    if (!loggedIn()) {
        const note = tokenSource === 'missing' ? null : `A token is saved, but no Cloud address is saved, so it is not used. Run cosmic login again, or set ${CLOUD_URL_ENV}.`;
        emit(format(), { loggedIn: false, url, urlSource, tokenSource, note }, () => [`Not logged in to Starstead Cloud.`, note, `Next: cosmic login`].filter(Boolean).join('\n'));
        return;
    }
    try {
        const r = await new CloudClient().store();
        const connections = (r.connections ?? []).map((c) => ({ source: c.source_id, name: clean(String(c.source_name ?? c.source_id), 80), status: c.status ?? null, statusCode: c.status_code ?? null, lastSuccessAt: c.last_success_at ?? null, freshness: c.freshness ?? null, nextSyncAt: c.next_sync_at ?? null }));
        const expiry = tokenExpiry(r);
        emit(format(), { loggedIn: true, reachable: true, url, urlSource, tokenSource, store: { id: r.store.id, name: clean(String(r.store.name), 120) }, contractVersion: r.contract_version ?? null, expiry, connections }, () => [
            `Logged in to Starstead Cloud. Store: ${clean(String(r.store.name), 120)}`,
            `Address: ${url} (${urlSource === 'env' ? CLOUD_URL_ENV : urlSource === 'config' ? 'saved by login' : 'the default'}). Token: from the ${tokenSource === 'env' ? 'environment' : tokenSource === 'file' ? 'credentials file' : 'keychain'}.`,
            `Token: ${expiry.text}`,
            ...connections.map((c) => `${String(c.status ?? 'unknown').padEnd(10)} ${c.name}, last good sync ${clock(c.lastSuccessAt)}${c.statusCode ? ` (${c.statusCode})` : ''}`),
            '', ...cloudNextSteps(url, r.store.id, r.connections ?? []),
        ].join('\n'));
    }
    catch (e) {
        if (!(e instanceof CliError))
            throw e;
        emit(format(), { loggedIn: true, reachable: false, url, urlSource, tokenSource, error: e.message, code: e.code, next: e.next }, () => `A token is saved, but Starstead Cloud could not be read: ${e.message}\nNext: ${e.next}`);
        process.exitCode = 1;
    }
}));
program.command('init').description('Set up the database and say what kind of business this workspace is')
    .option('--database-url-env <name>', 'use your own Postgres instead of the local database')
    .option('--type <type>', `workspace type: ${WORKSPACE_TYPES.join(', ')}. Asked when not given in a terminal; shopify otherwise, and for every install made before 0.14.0`)
    .option('--reference <source>', 'source of truth the trust gate checks against: shopify, stripe, hubspot, ga4 or none. Default: the one for the type')
    .action(write('init', async (opts) => {
    let type = opts.type ? assertType(opts.type) : undefined;
    const isNew = !existsSync(configPath());
    // Only a brand new workspace in a terminal is asked. An existing install stays as it is.
    if (!type && format() === 'text' && process.stdin.isTTY && process.stdout.isTTY && isNew)
        type = await pickType();
    const r = await init({ ...opts, type, reference: opts.reference ? assertReference(opts.reference) : undefined });
    const t = TYPES[r.type];
    // 0.21.1: the next step is the workspace's own source of truth, whatever the type.
    const next = firstConnect(r.type);
    const others = WORKSPACE_TYPES.filter((x) => x !== 'shopify' && x !== 'saas');
    // The local database needs no mention; your own Postgres does.
    const db = r.database === 'local' ? '' : ` Database: ${r.database}.`;
    emit(format(), r, () => [
        // A new workspace set up with no type and no terminal to ask is a store. Say so, and how to change it.
        ...(isNew && !type
            ? [`Ready. This workspace is set up as a Shopify store, the default.${db}`, `Not a store? Run cosmic init --type saas (or ${others.join(', ')}).`]
            : [`Ready. Workspace: ${t.title}.${db}`]),
        r.reference === 'none' ? `Source of truth: not set. ${t.referenceWhy}` : `Source of truth: ${REFERENCE_NAME[r.reference]}. ${t.referenceWhy}`,
        EASY_SETUP,
        `Or by hand: ${next}`,
    ].join('\n'));
}));
const workspaceCmd = program.command('workspace').description('What kind of business this workspace is, its source of truth, and named workspaces');
workspaceCmd.command('show').description('Type, source of truth, metric pack and the sources this type usually connects').action(run(async () => {
    const w = readWorkspace();
    const t = TYPES[w.type];
    const out = { name: workspaceName() ?? 'default', type: w.type, title: t.title, reference: w.reference, referenceSet: w.referenceSet, referenceWhy: t.referenceWhy, sources: connectable(t.sources), pack: w.type };
    emit(format(), out, () => [`Workspace: ${out.name} (${t.title})`, `Source of truth: ${w.reference === 'none' ? 'not set' : REFERENCE_NAME[w.reference]}${w.referenceSet ? ' (set by hand)' : ''}. ${t.referenceWhy}`, `Usual sources: ${connectable(t.sources).join(', ')}`, `Metrics: cosmic metrics list --pack ${w.type}`].join('\n'));
}));
workspaceCmd.command('list').description('Named workspaces on this machine, such as one per agency client').action(run(async () => {
    const dir = workspacesDir();
    const names = existsSync(dir) ? readdirSync(dir, { withFileTypes: true }).filter((e) => e.isDirectory()).map((e) => e.name).sort() : [];
    const list = names.map((name) => {
        const prev = process.env.LIFECYCLE_WORKSPACE;
        process.env.LIFECYCLE_WORKSPACE = name;
        try {
            const w = readWorkspace();
            return { name, type: w.type, reference: w.reference };
        }
        finally {
            if (prev === undefined)
                delete process.env.LIFECYCLE_WORKSPACE;
            else
                process.env.LIFECYCLE_WORKSPACE = prev;
        }
    });
    emit(format(), { current: workspaceName() ?? 'default', workspaces: list }, () => (list.length ? list.map((w) => `${w.name}  ${w.type}, checked against ${REFERENCE_NAME[w.reference]}`).join('\n') : 'No named workspaces. Make one with: cosmic --workspace NAME init --type agency'));
}));
const connect = program.command('connect').description('Connect a data source');
connect.command('klaviyo').option('--key-env <name>', 'environment variable holding a read-only private key').action(write('connect klaviyo', async (opts) => {
    const r = await connectKlaviyo(opts);
    emit(format(), r, () => `Connected to Klaviyo: ${r.account}${keyNote(r)}`);
}));
connect.command('shopify').option('--shop <domain>', 'the shop domain, NAME.myshopify.com').option('--store <domain>', 'same as --shop, kept so older scripts work').option('--client-id <id>').option('--secret-env <name>', 'environment variable holding the client secret').action(write('connect shopify', async (opts) => {
    const r = await connectShopify({ ...opts, store: opts.shop ?? opts.store });
    emit(format(), r, () => `Connected to ${r.store}${keyNote(r)}`);
}));
connect.command('ga4').option('--property <id>').option('--client-id <id>').option('--secret-env <name>').option('--refresh-token-env <name>').action(write('connect ga4', async (opts) => {
    const r = await connectGa4(opts);
    emit(format(), r, () => `Connected to GA4 property ${r.property}${keyNote(r)}`);
}));
connect.command('stripe').description('Read-only: charges, refunds, subscriptions. Totals only.').option('--key-env <name>', 'environment variable holding a restricted key').action(write('connect stripe', async (opts) => {
    const r = await connectStripe(opts);
    emit(format(), r, () => [`Connected to Stripe (${r.mode} mode)${r.subscriptions ? '' : '. This key cannot read subscriptions, so MRR is off.'}`, r.note, r.keyNote].filter(Boolean).join('\n'));
}));
connect.command('clickhouse').description('Read-only: a ClickHouse warehouse your loader (such as Fivetran) writes to, read in place over HTTPS. Use a user that can only SELECT')
    .option('--url <url>', 'the HTTPS address, such as https://HOST:8443')
    .option('--user <name>', 'a read-only ClickHouse user')
    .option('--password-env <name>', 'environment variable holding that user\'s password')
    .action(write('connect clickhouse', async (opts) => {
    const r = await connectClickhouse(opts);
    emit(format(), r, () => [`Connected to ClickHouse at ${r.host} as ${r.user}: ${r.tables} tables in ${r.databases.join(', ') || 'no database'}.`, r.trust.line, 'Next: cosmic clickhouse tables', r.keyNote].filter(Boolean).join('\n'));
}));
// 0.19.0: bring your own pipeline. Stripe or Shopify tables a Fivetran or Airbyte load keeps in the person's own Postgres.
// 0.21.0: without --source, any schema the loader writes, read in place and checked for freshness only.
connect.command('pipeline').description('Read tables your own Fivetran or Airbyte loads into your Postgres. With --source stripe or shopify: totals with full checks. Without it: any connector, read in place, freshness checked')
    .requiredOption('--tool <tool>', 'fivetran or airbyte')
    .option('--source <source>', 'stripe or shopify, for full checks and metrics. Leave it out for any other connector')
    .requiredOption('--schema <name>', 'the schema the loader writes to, such as hubspot, stripe or shopify')
    .requiredOption('--url-env <name>', 'environment variable holding the Postgres URL the loader writes to. Read only; never saved')
    .action(write('connect pipeline', async (opts) => {
    if (!opts.source) {
        checkSchemaSettings(opts.tool, opts.schema, opts.urlEnv);
        const tool = opts.tool;
        const config = readConfig();
        if (Object.values(config.pipeline?.sources ?? {}).some((x) => x.schema === opts.schema))
            throw new CliError(`The ${opts.schema} schema is already connected with full checks.`, `cosmic disconnect ${Object.entries(config.pipeline.sources).find(([, x]) => x.schema === opts.schema)[0]} first, to read it in place instead`, 'already_connected');
        const conn = pipelineConn(opts.urlEnv);
        let tables, fresh;
        try {
            tables = await discoverTables(conn.query, tool, opts.schema);
            // Inside the same 30-second read-only limit as queries.
            fresh = await tableFreshness((q, p) => conn.readOnly(q, p), tool, opts.schema, tables.map((t) => t.table), settingValue('reconcile.freshness_days'));
        }
        finally {
            await conn.close().catch(() => undefined);
        }
        const settings = { tool, urlEnv: opts.urlEnv, connectedAt: new Date().toISOString(), tables: tables.map((t) => t.table) };
        writeConfig({ ...config, pipeline: { sources: config.pipeline?.sources ?? {}, schemas: { ...(config.pipeline?.schemas ?? {}), [opts.schema]: settings } } });
        const leftOut = tables.reduce((n, t) => n + t.columns.filter((c) => c.personal).length, 0);
        const trust = freshnessTrust(opts.schema, fresh, settingValue('reconcile.freshness_days'));
        const r = { schema: opts.schema, ...settings, personalColumnsLeftOut: leftOut, freshness: trust };
        emit(format(), r, () => [
            `Connected ${tables.length} ${tool === 'fivetran' ? 'Fivetran' : 'Airbyte'} table${tables.length === 1 ? '' : 's'} in ${opts.schema}, read in place: ${tables.map((t) => t.table).join(', ')}.`,
            leftOut ? `${leftOut} personal column${leftOut === 1 ? ' is' : 's are'} left out and refused in queries.` : '',
            trust.line,
            `The database URL stays in ${opts.urlEnv}; set it wherever cosmic runs.`,
            `Next: cosmic schema ${opts.schema}, then cosmic query "SELECT ... FROM ${opts.schema}.${tables[0].table}"`,
        ].filter(Boolean).join('\n'));
        return;
    }
    checkSettings(opts.tool, opts.source, opts.schema, opts.urlEnv);
    const source = opts.source, tool = opts.tool;
    const config = readConfig();
    if (config[source])
        throw new CliError(`${source === 'stripe' ? 'Stripe' : 'Shopify'} is already connected directly. One source, one path.`, `cosmic disconnect ${source}, then connect the pipeline`, 'already_connected');
    const conn = pipelineQuery(opts.urlEnv);
    let rows = 0, loaded = null, refunds = true;
    try {
        if (source === 'stripe')
            rows = (await loadCharges(conn.query, tool, opts.schema)).length;
        else {
            const o = await loadOrders(conn.query, tool, opts.schema);
            rows = o.orders.length;
            refunds = o.refundsSubtracted;
        }
        loaded = await lastLoaded(conn.query, tool, source, opts.schema);
    }
    finally {
        await conn.close().catch(() => undefined);
    }
    const settings = { tool, schema: opts.schema, urlEnv: opts.urlEnv, connectedAt: new Date().toISOString() };
    writeConfig({ ...config, pipeline: { sources: { ...(config.pipeline?.sources ?? {}), [source]: settings }, schemas: config.pipeline?.schemas ?? {} } });
    const r = { source, ...settings, rows, lastLoaded: loaded, refundsSubtracted: source === 'shopify' ? refunds : undefined };
    emit(format(), r, () => [
        `Connected ${source === 'stripe' ? 'Stripe' : 'Shopify'} through ${tool === 'fivetran' ? 'Fivetran' : 'Airbyte'} tables in ${opts.schema}: ${rows} ${source === 'stripe' ? 'charges' : 'orders'} found${loaded ? `, last loaded ${loaded.slice(0, 16).replace('T', ' ')} UTC` : ''}.`,
        source === 'shopify' && !refunds ? 'This loader keeps the order total at the time of the order, so refunds are not subtracted.' : '',
        `The database URL stays in ${opts.urlEnv}; set it wherever cosmic sync runs.`,
        'Next: cosmic sync',
    ].filter(Boolean).join('\n'));
}));
connect.command('meta').description('Read-only: daily spend and results by campaign. No audiences, people or creative.').option('--account <id>', 'ad account id from Ads Manager').option('--token-env <name>', 'environment variable holding a system user token with ads_read').action(write('connect meta', async (opts) => {
    const r = await connectMeta(opts);
    emit(format(), r, () => `Connected to Meta ad account ${r.name || r.account} (${r.currency}, ${r.timezone}).${keyNote(r)}\nNext: cosmic sync`);
}));
connect.command('hubspot').description('Read-only: daily deals, pipeline and new contacts as counts. No contact, company or deal record').option('--token-env <name>', 'environment variable holding a private app token with crm.objects.deals.read and crm.objects.contacts.read').action(write('connect hubspot', async (opts) => {
    const r = await connectHubspot(opts);
    emit(format(), r, () => `Connected to HubSpot${r.portal ? ` portal ${r.portal}` : ''} (deals without a currency count as ${r.currency}).${keyNote(r)}\nNext: cosmic sync`);
}));
connect.command('google-ads').description('Read-only: daily cost and results by campaign and ad group. No audiences, keywords, people or creative.')
    .option('--customer <id>', 'Google Ads customer id, such as 123-456-7890')
    .option('--login-customer <id>', 'manager account id, when access to the account comes through a manager')
    .option('--client-id <id>', 'OAuth client id from the Google Cloud project')
    .option('--secret-env <name>', 'environment variable holding the OAuth client secret')
    .option('--refresh-token-env <name>', 'environment variable holding a refresh token with the adwords scope')
    .action(write('connect google-ads', async (opts) => {
    const r = await connectGoogleAds(opts);
    emit(format(), r, () => `Connected to Google Ads account ${r.name || r.customer} (${r.currency}, ${r.timezone})${r.testAccount ? ', a test account' : ''}.${keyNote(r)}\nNext: cosmic sync`);
}));
connect.command('google-merchant-center').description('Read-only: daily clicks and impressions for free listings and Shopping ads, and product counts by status. No product ids, titles or prices.')
    .option('--account <id>', 'Merchant Center account id, the number at the top of Merchant Center')
    .option('--client-id <id>', 'OAuth client id from the Google Cloud project')
    .option('--secret-env <name>', 'environment variable holding the OAuth client secret')
    .option('--refresh-token-env <name>', 'environment variable holding a refresh token with the content scope')
    .action(write('connect google-merchant-center', async (opts) => {
    const r = await connectMerchantCenter(opts);
    emit(format(), r, () => `Connected to Merchant Center account ${r.name || r.account}.${keyNote(r)}\nNext: cosmic sync`);
}));
connect.command('microsoft-ads').description('Read-only: daily spend and results by campaign from Microsoft Advertising. No audiences, keywords, people or creative.')
    .option('--account <id>', 'account id, the aid= number in the Microsoft Advertising address bar (not the account number)')
    .option('--customer <id>', 'customer id (cid=) of the manager account you reach the ad account through. Defaults to the account\'s own customer')
    .option('--client-id <id>', 'application (client) id of the Microsoft Entra app')
    .option('--secret-env <name>', 'environment variable holding the app\'s client secret')
    .option('--refresh-token-env <name>', 'environment variable holding a refresh token with the msads.manage scope')
    .option('--developer-token-env <name>', 'environment variable holding the Microsoft Advertising developer token')
    .action(write('connect microsoft-ads', async (opts) => {
    const r = await connectMicrosoftAds(opts);
    emit(format(), r, () => `Connected to Microsoft Advertising account ${r.name || r.account} (${r.currency}, ${r.timezone}).${keyNote(r)}\nNext: cosmic sync`);
}));
connect.command('linkedin-ads').description('Read-only: daily spend and results by campaign from LinkedIn Campaign Manager. No audiences, creatives or member data.')
    .option('--account <id>', 'ad account id, the number after accounts/ in the Campaign Manager address bar')
    .option('--client-id <id>', 'client id of the LinkedIn developer app')
    .option('--secret-env <name>', 'environment variable holding the app\'s client secret')
    .option('--refresh-token-env <name>', 'environment variable holding a refresh token with r_ads and r_ads_reporting')
    .action(write('connect linkedin-ads', async (opts) => {
    const r = await connectLinkedinAds(opts);
    emit(format(), r, () => `Connected to LinkedIn ad account ${r.name || r.account} (${r.currency}, days in UTC)${r.test ? ', a test account that LinkedIn reports no numbers for' : ''}.${keyNote(r)}\nNext: cosmic sync`);
}));
connect.command('reddit-ads').description('Read-only: daily spend and results by campaign. No audiences, communities, keywords, people or creative.')
    .option('--account <id>', 'Reddit ad account id, such as a2_abc123, from Accounts in Ads Manager')
    .option('--client-id <id>', 'app id of the developer application in Reddit Ads')
    .option('--secret-env <name>', 'environment variable holding the app secret')
    .option('--refresh-token-env <name>', 'environment variable holding a refresh token with the adsread scope')
    .action(write('connect reddit-ads', async (opts) => {
    const r = await connectRedditAds(opts);
    emit(format(), r, () => `Connected to Reddit ad account ${r.name || r.account} (${r.currency}, ${r.timezone}).${keyNote(r)}\nNext: cosmic sync`);
}));
connect.command('snapchat-ads').description('Read-only: daily spend and results by campaign. No audiences, creatives, people or pixel events.')
    .option('--account <id>', 'Snapchat ad account id from Ads Manager')
    .option('--client-id <id>', 'OAuth client id from Snap Business Manager')
    .option('--secret-env <name>', 'environment variable holding the OAuth client secret')
    .option('--refresh-token-env <name>', 'environment variable holding a refresh token with the snapchat-marketing-api scope')
    .action(write('connect snapchat-ads', async (opts) => {
    const r = await connectSnapchatAds(opts);
    emit(format(), r, () => `Connected to Snapchat ad account ${r.name || r.account} (${r.currency}, ${r.timezone}).${keyNote(r)}\nNext: cosmic sync`);
}));
connect.command('tiktok-ads').description('Read-only: daily spend and results by campaign. No audiences, creatives or people.')
    .option('--account <id>', 'TikTok advertiser id, the number under the account name in TikTok Ads Manager')
    .option('--app-id <id>', 'TikTok app id from the TikTok API for Business developer portal')
    .option('--token-env <name>', 'environment variable holding the long-term advertiser access token')
    .action(write('connect tiktok-ads', async (opts) => {
    const r = await connectTiktokAds(opts);
    emit(format(), r, () => `Connected to TikTok ad account ${r.name || r.account} (${r.currency}, ${r.timezone}).${keyNote(r)}\nNext: cosmic sync`);
}));
connect.command('pinterest-ads').description('Read-only: daily spend and results by campaign. No audiences, pins, creatives or people.')
    .option('--account <id>', 'Pinterest ad account id, the number in the Ads Manager address')
    .option('--client-id <id>', 'Pinterest app id from developers.pinterest.com')
    .option('--secret-env <name>', 'environment variable holding the Pinterest app secret')
    .option('--refresh-token-env <name>', 'environment variable holding a refresh token with the ads:read scope')
    .action(write('connect pinterest-ads', async (opts) => {
    const r = await connectPinterestAds(opts);
    emit(format(), r, () => `Connected to Pinterest ad account ${r.name || r.account} (${r.currency}${r.timezone ? `, ${r.timezone}` : ''}).${keyNote(r)}\nNext: cosmic sync`);
}));
const collectList = (v, prev = []) => [...prev, v];
// The store's key for scrambled customer ids: LIFECYCLE_SHOPIFY_CUSTOMER_KEY (the app and Cloud pass it), or this
// workspace's keychain entry, made on the first sync. With neither (no keychain, nothing passed), Shopify syncs in
// full each time as before 0.15.0 and no per-order state is kept. The key is never printed or logged.
export function storeKeyer() {
    let key = getSecret('shopify-customer-key');
    if (!key && useKeychain()) {
        key = newCustomerKey();
        setSecret('shopify-customer-key', key);
    }
    return key ? keyer(key) : null;
}
program.command('sync').description('Pull fresh totals from connected sources, then reconcile')
    .option('--since <date>', 'start of the Klaviyo report window')
    .option('--only <source>', `sync only this built-in source: ${NATIVE.join(', ')} (repeatable, or a comma list)`, collectList)
    .option('--cloud', 'start the sync on Starstead Cloud instead of on this machine. It returns at once. Needs cosmic login')
    .option('--export-wait <seconds>', 'for a large Shopify store, seconds to wait for its bulk export before leaving it for the next sync')
    .option('--full', 'for Shopify, read the whole order history now instead of only the orders changed since the last sync')
    .action(run(async (opts) => {
    if (opts.exportWait !== undefined && !(Number.isInteger(Number(opts.exportWait)) && Number(opts.exportWait) >= 0 && Number(opts.exportWait) <= 3600)) {
        throw new CliError('Use a whole number of seconds from 0 to 3600.', 'cosmic sync --only shopify --export-wait 120', 'bad_value');
    }
    if (opts.cloud) {
        const client = new CloudClient();
        const only = parseOnly(opts.only);
        let r;
        if (only) {
            const wanted = (await client.store()).connections.filter((c) => only.includes(c.source_id));
            if (!wanted.length)
                throw new CliError(`Not connected on Starstead Cloud: ${only.join(', ')}.`, 'cosmic sources list --cloud', 'not_connected');
            r = { started: [], already_running: [] };
            for (const c of wanted) {
                const one = await client.sync(c.id);
                r.started.push(...one.started);
                r.already_running.push(...one.already_running);
            }
        }
        else {
            r = await client.sync();
        }
        emit(format(), { cloud: true, started: r.started, alreadyRunning: r.already_running }, () => [`Starstead Cloud started ${r.started.length} sync${r.started.length === 1 ? '' : 's'}${r.already_running.length ? `. ${r.already_running.length} already running` : ''}.`, 'It runs on Cloud and finishes on its own. Check it with: cosmic logs --cloud'].join('\n'));
        return;
    }
    await withWriteLock('sync', async () => {
        const config = readConfig();
        const only = parseOnly(opts.only);
        const shopifySecret = getSecret('shopify-client-secret');
        const key = getSecret('klaviyo-read-key');
        const ga4Secret = getSecret('ga4-client-secret');
        const ga4Refresh = getSecret('ga4-refresh-token');
        const stripeKey = getSecret('stripe-read-key');
        const metaToken = getSecret('meta-ads-token');
        const hubspotToken = getSecret('hubspot-token');
        const gadsSecret = getSecret('google-ads-client-secret');
        const gadsRefresh = getSecret('google-ads-refresh-token');
        const gmcSecret = getSecret('google-merchant-center-client-secret');
        const gmcRefresh = getSecret('google-merchant-center-refresh-token');
        const msSecret = getSecret('microsoft-ads-client-secret');
        const msRefresh = getSecret('microsoft-ads-refresh-token');
        const msDeveloper = getSecret('microsoft-ads-developer-token');
        const liSecret = getSecret('linkedin-ads-client-secret');
        const liRefresh = getSecret('linkedin-ads-refresh-token');
        const radsSecret = getSecret('reddit-ads-client-secret');
        const radsRefresh = getSecret('reddit-ads-refresh-token');
        const sadsSecret = getSecret('snapchat-ads-client-secret');
        const sadsRefresh = getSecret('snapchat-ads-refresh-token');
        const tiktokToken = getSecret('tiktok-ads-access-token');
        const pinsSecret = getSecret('pinterest-ads-client-secret');
        const pinsRefresh = getSecret('pinterest-ads-refresh-token');
        // 0.19.0: Stripe or Shopify from the person's own Fivetran or Airbyte tables, when not connected natively.
        const pipe = (config.pipeline?.sources ?? {});
        const chosen = chooseSources(only, {
            shopify: Boolean((config.shopify && shopifySecret) || pipe.shopify),
            klaviyo: Boolean(key),
            ga4: Boolean(config.ga4 && ga4Secret && ga4Refresh),
            stripe: Boolean((config.stripe && stripeKey) || pipe.stripe),
            meta: Boolean(config.meta && metaToken),
            hubspot: Boolean(config.hubspot && hubspotToken),
            'google-ads': Boolean(config['google-ads'] && gadsSecret && gadsRefresh),
            'google-merchant-center': Boolean(config['google-merchant-center'] && gmcSecret && gmcRefresh),
            'microsoft-ads': Boolean(config['microsoft-ads'] && msSecret && msRefresh && msDeveloper),
            'linkedin-ads': Boolean(config['linkedin-ads'] && liSecret && liRefresh),
            'reddit-ads': Boolean(config['reddit-ads'] && radsSecret && radsRefresh),
            'snapchat-ads': Boolean(config['snapchat-ads'] && sadsSecret && sadsRefresh),
            'tiktok-ads': Boolean(config['tiktok-ads'] && tiktokToken),
            'pinterest-ads': Boolean(config['pinterest-ads'] && pinsSecret && pinsRefresh),
        });
        if (!chosen.length && (only || !pipelineSchemas(config).length))
            throw new CliError('No sources connected.', readWorkspace().type === 'shopify' ? 'cosmic connect klaviyo --key-env NAME' : `cosmic connect ${TYPES[readWorkspace().type].sources[0]}`, 'not_connected');
        const db = await openDb();
        try {
            await migrate(db);
            const results = [];
            // Each source is its own run row, so one failing never hides another's result.
            for (const source of chosen) {
                if ((source === 'stripe' || source === 'shopify') && pipe[source] && !config[source]) {
                    results.push(await syncFromPipeline(db, source, pipe[source]));
                    continue;
                }
                if (source === 'shopify') {
                    const { store, clientId } = config.shopify;
                    let token;
                    const tok = async () => (token ??= await shopifyToken(store, clientId, shopifySecret));
                    // A big store goes through one bulk export, picked up across syncs, instead of one request per 250 orders.
                    // When Shopify gives no exact count the export is used too, because the store may be large.
                    // A failure here (a bad key, a missing scope) falls through to the paged path, which records it as this run's error.
                    const total = await (async () => fetchOrderCount(store, await tok()))().catch(() => undefined);
                    const minOrders = settingValue('shopify.bulk_min_orders');
                    // 0.15.0: after the first full pull, a sync asks Shopify only for orders changed since the last one, and a
                    // full pull runs again every shopify.full_check_days as a check. Without a store key it is full every time.
                    const k = storeKeyer();
                    const p = shopifyPlan(k ? await readSyncState(db) : null, k, { force: Boolean(opts.full), fullEveryDays: settingValue('shopify.full_check_days') });
                    const changes = k ? {
                        keyer: k,
                        changed: async (since) => fetchOrders(store, await tok(), { query: changedSinceQuery(since) }),
                        reportedCount: async () => fetchOrderCount(store, await tok()),
                        overlapDays: settingValue('shopify.overlap_days'),
                    } : null;
                    if (p.mode === 'incremental' && changes) {
                        results.push(await syncShopifyChanges(db, changes));
                    }
                    else if (total !== undefined && (total === null || total >= minOrders)) {
                        results.push(await syncShopifyBulk(db, {
                            gql: shopifyGql(store, await tok()),
                            reportedCount: async (before) => fetchOrderCount(store, await tok(), before ?? undefined),
                            waitMs: (opts.exportWait !== undefined ? Number(opts.exportWait) : settingValue('shopify.export_wait_seconds')) * 1000,
                            expected: total,
                            keyer: k,
                            // A weekly check on a store whose state is fine: the changed orders keep it fresh while the export builds.
                            incremental: p.reason === 'weekly_check' && changes ? changes : undefined,
                        }));
                    }
                    else {
                        results.push(await syncShopify(db, async () => fetchOrders(store, await tok()), async () => fetchOrderCount(store, await tok()), { keyer: k }));
                    }
                    // Unit costs, once the owner has run cosmic costs sync. Its own result line, so a cost failure never hides the orders.
                    if (config.costs?.shopify) {
                        const at = new Date().toISOString();
                        try {
                            const { orders, currency } = await fetchCostOrders(store, await tok());
                            const w = await writeCosts(db, orders, currency ?? 'USD');
                            results.push({ source: 'shopify_costs', status: 'ok', rows: w.days });
                        }
                        catch (e) {
                            results.push({ source: 'shopify_costs', status: 'failed', rows: 0, detail: e instanceof Error ? e.message : String(e), code: e instanceof CliError ? e.code : 'error' });
                        }
                        await db.query(`INSERT INTO meta_sync_run (run_id, source, started_at, finished_at, status, rows_written, detail, code) VALUES ($1,'shopify_costs',$2,$3,$4,$5,$6,$7)`, [randomUUID(), at, new Date().toISOString(), results.at(-1).status, results.at(-1).rows, results.at(-1).detail ?? null, results.at(-1).code ?? null]);
                    }
                }
                else if (source === 'klaviyo') {
                    results.push(await syncKlaviyo(db, new Klaviyo(key), opts));
                }
                else if (source === 'ga4') {
                    const { property, clientId } = config.ga4;
                    const start = new Date(Date.now() - defaultDays() * 86400000).toISOString().slice(0, 10);
                    const end = new Date().toISOString().slice(0, 10);
                    results.push(await syncGa4(db, async () => fetchGa4Daily(property, await ga4AccessToken(clientId, ga4Secret, ga4Refresh), start, end), { start, end }));
                }
                else if (source === 'stripe') {
                    const stripe = new Stripe(stripeKey);
                    const r = await syncStripe(db, { charges: () => stripe.charges(), subscriptions: () => stripe.subscriptions() });
                    // 0.20.1: Stripe's own report for the last finished months, which cosmic verdict holds charge KPIs against.
                    if (r.status !== 'failed') {
                        const rep = await syncStripeReport(db, stripe).catch((e) => ({ status: 'pending', detail: `Stripe's own report could not be read this time: ${e instanceof Error ? e.message : e}` }));
                        r.detail = [r.detail, rep.detail].filter(Boolean).join(' ');
                    }
                    results.push(r);
                }
                else if (source === 'hubspot') {
                    const hs = new HubSpot(hubspotToken);
                    results.push(await syncHubspot(db, { deals: () => hs.deals(), contacts: () => hs.contacts(), total: (o) => hs.total(o) }, { currency: config.hubspot.currency }));
                }
                else if (source === 'meta') {
                    const meta = new MetaAds(metaToken, config.meta.account);
                    results.push(await syncMeta(db, (since, until) => meta.insights(since, until), { currency: config.meta.currency, account: config.meta.account }));
                }
                else if (source === 'google-merchant-center') {
                    const g = config['google-merchant-center'];
                    let mc;
                    const api = async () => (mc ??= new MerchantCenter(await merchantAccessToken(g.clientId, gmcSecret, gmcRefresh), g.account));
                    results.push(await syncMerchantCenter(db, { performance: async (s, u) => (await api()).performance(s, u), products: async () => (await api()).products() }, { account: g.account }));
                }
                else if (source === 'microsoft-ads') {
                    const m = config['microsoft-ads'];
                    const api = async () => {
                        const t = await microsoftAdsAccessToken(m.clientId, msSecret, msRefresh);
                        keepRotated('microsoft-ads-refresh-token', t.refreshToken, msRefresh);
                        return new MicrosoftAds(t.accessToken, msDeveloper, m.account, m.customer);
                    };
                    results.push(await syncMicrosoftAds(db, async (s, u) => (await api()).campaigns(s, u), { account: m.account, currency: m.currency }));
                }
                else if (source === 'linkedin-ads') {
                    const l = config['linkedin-ads'];
                    let li;
                    const api = async () => (li ??= new LinkedinAds(await linkedinAccessToken(l.clientId, liSecret, liRefresh), l.account));
                    results.push(await syncLinkedinAds(db, { analytics: async (s, u) => (await api()).analytics(s, u), campaignNames: async () => (await api()).campaignNames() }, { account: l.account, currency: l.currency, test: l.test }));
                }
                else if (source === 'reddit-ads') {
                    const r = config['reddit-ads'];
                    let api;
                    const client = async () => (api ??= new RedditAds(await redditAccessToken(r.clientId, radsSecret, radsRefresh), r.account));
                    results.push(await syncRedditAds(db, { names: async () => (await client()).campaignNames(), report: async (s, u) => (await client()).report(s, u, r.timezone) }, { account: r.account, currency: r.currency, timezone: r.timezone }));
                }
                else if (source === 'snapchat-ads') {
                    const sc = config['snapchat-ads'];
                    let api;
                    const client = async () => (api ??= new SnapchatAds(await snapAccessToken(sc.clientId, sadsSecret, sadsRefresh), sc.account));
                    results.push(await syncSnapchatAds(db, { names: async () => (await client()).campaignNames(), stats: async (s, u) => (await client()).stats(s, u, sc.timezone) }, { account: sc.account, currency: sc.currency, timezone: sc.timezone }));
                }
                else if (source === 'tiktok-ads') {
                    const t = config['tiktok-ads'];
                    const tiktok = new TikTokAds(tiktokToken, t.account);
                    results.push(await syncTiktokAds(db, (s, u) => tiktok.report(s, u), { account: t.account, currency: t.currency }));
                }
                else if (source === 'pinterest-ads') {
                    const p = config['pinterest-ads'];
                    results.push(await syncPinterestAds(db, async (s, u) => {
                        const t = await pinterestAccessToken(p.clientId, pinsSecret, pinsRefresh);
                        keepRotated('pinterest-ads-refresh-token', t.refreshToken, pinsRefresh);
                        return new PinterestAds(t.accessToken, p.account).report(s, u, p.timezone);
                    }, { account: p.account, currency: p.currency }));
                }
                else {
                    const g = config['google-ads'];
                    let ads;
                    const api = async () => (ads ??= new GoogleAds(await googleAdsAccessToken(g.clientId, gadsSecret, gadsRefresh), g.customer, g.loginCustomer));
                    results.push(await syncGoogleAds(db, { campaigns: async (s, u) => (await api()).campaigns(s, u), adGroups: async (s, u) => (await api()).adGroups(s, u) }, { customer: g.customer, currency: g.currency }));
                }
            }
            const check = await reconcile(db);
            const failed = check.checks.filter((c) => c.status === 'fail');
            // 0.21.0: pipeline schemas are read in place, so a sync only checks when their loader last wrote.
            const pipeline = [];
            if (!only) {
                for (const p of pipelineSchemas(config)) {
                    let conn;
                    try {
                        conn = pipelineConn(p.urlEnv);
                        // The tables the loader has now, not the list saved at connect time, so a table added later is checked too.
                        const tables = (await discoverTables(conn.query, p.tool, p.schema)).map((x) => x.table);
                        const t = freshnessTrust(p.schema, await tableFreshness((q, ps) => conn.readOnly(q, ps), p.tool, p.schema, tables, settingValue('reconcile.freshness_days')), settingValue('reconcile.freshness_days'));
                        pipeline.push({ schema: p.schema, status: t.status, line: t.line });
                    }
                    catch (e) {
                        pipeline.push({ schema: p.schema, status: 'failed', line: e instanceof Error ? e.message : String(e) });
                    }
                    finally {
                        await conn?.close().catch(() => undefined);
                    }
                }
            }
            // One JSON document per command, so an agent can parse stdout whole.
            emit(format(), { results, reconcile: check, ...(pipeline.length ? { pipeline } : {}) }, () => [
                ...results.map((r) => `${r.source}: ${r.status}, ${r.rows} rows${r.detail ? `. ${r.detail}` : ''}${r.code ? ` (${r.code})` : ''}`),
                ...pipeline.map((p) => `${p.schema} (pipeline tables): ${p.line}`),
                // Pipeline tables read in place are never reconciled, so a sync of only those says nothing about reconcile.
                ...(results.length ? [failed.length ? `Reconcile: ${failed.length} failed. Run cosmic reconcile for details.` : check.passed ? 'Reconcile: passed.' : 'Reconcile: nothing checked yet.'] : []),
            ].join('\n'));
            // A pipeline schema whose database could not be read fails the sync too, so a scheduled job sees it.
            if (results.some((r) => r.status === 'failed') || pipeline.some((p) => p.status === 'failed'))
                process.exitCode = 1;
        }
        finally {
            await db.close();
        }
    });
}));
program.command('disconnect').argument('<source>', `${NATIVE.join(', ')}, a warehouse source, or pipeline:SCHEMA`)
    .description('Forget a source: its settings and saved keys. Loaded data is kept unless --delete-data')
    .option('--delete-data', 'also delete the data this source loaded')
    .action(write('disconnect', async (source, opts) => {
    // 0.21.0: a pipeline schema read in place. Nothing was copied, so there is no data to delete.
    const schema = source.startsWith('pipeline:') ? source.slice('pipeline:'.length) : null;
    if (schema !== null) {
        if (!removePipelineSchema(schema))
            throw new CliError(`No pipeline schema ${schema} is connected.`, 'cosmic schema lists the connected pipeline schemas', 'not_connected');
        emit(format(), { source, removed: true }, () => `Disconnected the ${schema} pipeline schema. Nothing was copied from it, so nothing else to delete.`);
        return;
    }
    // ClickHouse is read in place, so there is no loaded data to delete.
    if (source === 'clickhouse') {
        const configRemoved = removeConfigSection('clickhouse');
        const key = deleteSecret('clickhouse-password');
        if (!configRemoved && !key.removed)
            throw new CliError('ClickHouse is not connected.', 'cosmic connect clickhouse --url https://HOST:8443 --user NAME --password-env NAME', 'not_connected');
        emit(format(), { source, removed: true, configRemoved, keyRemoved: key.removed }, () => 'Disconnected ClickHouse. Nothing was copied from it, so nothing else to delete.');
        return;
    }
    if (!isNative(source)) {
        if (opts.deleteData)
            throw new CliError('--delete-data works for built-in sources only.', `cosmic warehouse disconnect ${source}, then drop its schema yourself`, 'bad_value');
        const r = disconnectSource(source);
        emit(format(), { source, ...r }, () => `Disconnected ${source}. ${r.keysRemoved} key(s) removed. ${r.note}`);
        return;
    }
    readConfig();
    const db = await openDb().catch((e) => {
        if (opts.deleteData)
            throw e;
        return null;
    });
    try {
        if (db)
            await migrate(db);
        const r = await disconnectNative(source, { deleteData: opts.deleteData, db });
        emit(format(), r, () => `Disconnected ${source}. ${r.keysRemoved.length} saved key(s) removed.${r.configRemoved ? ' Settings removed.' : ''} ${r.note}`);
    }
    finally {
        await db?.close();
    }
}));
// 0.21.1: a new workspace, where no source has finished a sync, sees one block and the next step instead of a
// column of SKIPs. Once anything has synced, every check is listed, except those skipped only because their source
// is not connected (decided by reconcile from the connected list), which are counted on one line. The source of
// truth line is never folded. --format json always lists every check.
const NOT_CONNECTED = / is not connected\./;
function reconcileText(checks, mark, anySynced, checked) {
    const ws = readWorkspace();
    if (!anySynced) {
        return [
            'Nothing to check yet: no source has synced.',
            'Next: connect a source, then sync:',
            `  ${firstConnect(ws.type)}`,
            '  cosmic sync',
            ...(ws.reference === 'none' ? ['No source of truth is set for this workspace yet: cosmic config set workspace.reference stripe (or hubspot, shopify, ga4).'] : []),
        ].join('\n');
    }
    const waiting = checks.filter((c) => c.status === 'skipped' && c.name !== 'reference' && NOT_CONNECTED.test(c.detail));
    const shown = checks.filter((c) => !waiting.includes(c));
    const n = waiting.length;
    return [
        ...shown.map((c) => `${mark[c.status]} ${c.name}: ${c.detail}${c.status === 'fail' && c.heldSince ? ` held since ${c.heldSince}` : ''}`),
        ...(n ? [`${n} more check${n === 1 ? ' runs once its source is' : 's run once their sources are'} connected and synced: ${waiting.map((c) => c.name).join(', ')}.`] : []),
        ...(checked ? [] : ['Nothing was checked: every check was skipped. Treat these numbers as unchecked.']),
    ].join('\n');
}
program.command('reconcile').description('Prove the numbers agree across sources')
    .addHelpText('after', '\nExit codes: 0 the checks passed, 1 a check failed, 3 nothing was checked (every check was skipped).')
    .action(write('reconcile', async () => {
    const db = await openDb();
    try {
        await migrate(db);
        const r = await reconcile(db);
        const mark = { pass: 'PASS', warn: 'WARN', fail: 'FAIL', skipped: 'SKIP' };
        const anySynced = (await db.query(`SELECT 1 FROM meta_sync_run WHERE status IN ('ok', 'warning') AND finished_at IS NOT NULL LIMIT 1`)).length > 0;
        emit(format(), r, () => reconcileText(r.checks, mark, anySynced, r.checked));
        process.exitCode = reconcileExit(r);
    }
    finally {
        await db.close();
    }
}));
program.command('verdict').description('Which KPIs can go in a report for one month, and which are held back and why')
    .option('--period <YYYY-MM>', 'The calendar month, such as 2026-10. Default: the last finished month')
    .addHelpText('after', '\nExit codes: 0 every KPI can be reported, 3 any KPI is held back (or there is none to report), 1 bad input or an error.\nUse the global --workspace NAME for a client workspace.')
    .action(write('verdict', async (opts) => {
    // 0.21.1: no --period means the last finished month, in UTC.
    const d = new Date();
    const period = opts.period ?? new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() - 1, 1)).toISOString().slice(0, 7);
    parsePeriod(period); // bad input fails before the database is opened
    const db = await openDb();
    try {
        await migrate(db);
        const v = await verdictFor(db, period);
        emit(format(), v, () => formatVerdict(v, { defaulted: !opts.period, connect: firstConnect(readWorkspace().type) }));
        process.exitCode = verdictExit(v);
    }
    finally {
        await db.close();
    }
}));
// 0.21.0: pipeline schemas read in place. Groups them by database, since one query runs on one database.
const pipelineSchemas = (config = readConfig()) => Object.entries(config.pipeline?.schemas ?? {}).map(([schema, x]) => ({ schema, ...x }));
program.command('schema').argument('[table]').description('List tables and columns').option('--cloud', CLOUD_FLAG).action(run(async (table, opts) => {
    if (opts.cloud) {
        const all = await new CloudClient().schema();
        const schemas = table ? all.schemas.map((s) => ({ ...s, tables: s.tables.filter((t) => t.name === table || `${s.name}.${t.name}` === table) })).filter((s) => s.tables.length) : all.schemas;
        if (table && !schemas.length)
            throw new CliError(`Starstead Cloud has no table ${table}.`, 'cosmic schema --cloud', 'unknown_table');
        emit(format(), { cloud: true, schemas }, () => schemas.flatMap((s) => s.tables.map((t) => `${s.name}.${t.name}${typeof t.rows === 'number' ? ` (${t.rows} rows)` : ''}\n${t.columns.map((c) => `  ${c.name} ${c.type}${c.personal ? ' (personal)' : ''}`).join('\n')}`)).join('\n\n') || 'Starstead Cloud holds no tables yet. Start a sync: cosmic sync --cloud');
        return;
    }
    const piped = pipelineSchemas();
    const pipeOne = table ? piped.find((p) => table === p.schema || table.startsWith(`${p.schema}.`)) : undefined;
    if (pipeOne) {
        const conn = pipelineConn(pipeOne.urlEnv);
        try {
            const info = (await pipelineSchemaInfo(conn, pipeOne.tool, pipeOne.schema)).filter((t) => table === pipeOne.schema || t.table === table);
            if (!info.length)
                throw new CliError(`Unknown table ${table}.`, `cosmic schema ${pipeOne.schema}`, 'unknown_table');
            emit(format(), { pipeline: { schema: pipeOne.schema, tool: pipeOne.tool, checks: 'freshness only' }, tables: info }, () => info.map((t) => `${t.table} (${pipeOne.tool === 'fivetran' ? 'Fivetran' : 'Airbyte'}, freshness checked only)\n${t.columns.map((c) => `  ${c}`).join('\n')}${t.leftOut ? `\n  (${t.leftOut} personal column${t.leftOut === 1 ? '' : 's'} left out)` : ''}`).join('\n\n'));
        }
        finally {
            await conn.close().catch(() => undefined);
        }
        return;
    }
    const db = await openDb();
    try {
        const known = [...PUBLIC_TABLES, ...(await customTables(db))];
        const names = table ? [table] : known;
        if (table && !known.includes(table))
            throw new CliError(`Unknown table ${table}.`, piped.length ? `cosmic schema, or cosmic schema ${piped[0].schema}` : 'cosmic schema');
        const out = {};
        for (const n of names) {
            const rows = await db.query(`SELECT column_name, data_type FROM information_schema.columns WHERE table_name = $1 ORDER BY ordinal_position`, [n]);
            out[n] = rows.map((r) => {
                const kind = classifyColumn({ table: n, column: String(r.column_name), type: String(r.data_type) });
                return { column: String(r.column_name), type: String(r.data_type), personal: kind === 'personal', freeText: kind === 'free_text' };
            });
        }
        // Pipeline schemas are listed by name only here; their tables are read live with cosmic schema NAME.
        const pipeline = table ? [] : piped.map((p) => ({ schema: p.schema, tool: p.tool, tables: p.tables.map((t) => `${p.schema}.${t}`), checks: 'freshness only' }));
        emit(format(), pipeline.length ? { ...out, pipeline } : out, () => [
            Object.entries(out).map(([t, cols]) => `${t}\n${cols.map((c) => `  ${c.column} ${c.type}${c.personal ? ' (personal)' : ''}`).join('\n')}`).join('\n\n'),
            ...pipeline.map((p) => `${p.schema} (${p.tool === 'fivetran' ? 'Fivetran' : 'Airbyte'} tables read in place, freshness checked only): ${p.tables.join(', ')}. Columns: cosmic schema ${p.schema}`),
        ].join('\n\n'));
    }
    finally {
        await db.close();
    }
}));
program.command('query').argument('<sql>').description('Run one read-only SQL query').option('--cloud', CLOUD_FLAG).action(run(async (sql, opts) => {
    if (opts.cloud) {
        // The same check as on this machine, so a write is refused before anything is sent.
        const r = await new CloudClient().query(assertReadOnlySql(sql));
        emit(format(), { cloud: true, ...r }, () => `${JSON.stringify(r.rows, null, 2)}\n${r.rowCount} rows${r.truncated ? ' (capped)' : ''}`);
        return;
    }
    const piped = await queryNamedPipeline(sql, pipelineSchemas(), rowCap(), settingValue('reconcile.freshness_days'));
    if (piped) {
        emit(format(), piped, () => `${piped.trust.line}\n${JSON.stringify(piped.rows, null, 2)}\n${piped.rowCount} rows${piped.truncated ? ' (capped)' : ''}`);
        return;
    }
    const db = await openDb();
    try {
        const r = await runQuery(db, sql);
        // Logging the query is a write. If a sync holds the store right now, skip the log, never the answer.
        const lock = tryWriteLock('query log');
        if (lock) {
            try {
                await recordCustomQuery(db, sql);
            }
            finally {
                lock();
            }
        }
        emit(format(), r, () => `${JSON.stringify(r.rows, null, 2)}\n${r.rowCount} rows${r.truncated ? ' (capped)' : ''}`);
    }
    finally {
        await db.close();
    }
}));
// A ClickHouse warehouse a loader writes to, read in place. Works from CLICKHOUSE_URL, CLICKHOUSE_USER and
// CLICKHOUSE_PASSWORD alone, so it needs no cosmic init.
const clickhouse = program.command('clickhouse').description('Read a ClickHouse warehouse your loader (such as Fivetran) writes to. Read-only: every answer names its host and tables and says how fresh they are');
clickhouse.command('tables').description('Databases and tables with row counts and when the loader last wrote each one (max of _fivetran_synced). Stale tables are flagged')
    .option('--database <name>', 'only this database')
    .action(run(async (opts) => {
    const s = requireClickhouse();
    const r = await clickhouseTables(s, clickhouseRun(s), { database: opts.database, maxDays: settingValue('reconcile.freshness_days') });
    emit(format(), r, () => {
        const rows = r.tables.map((t) => [`${t.database}.${t.table}`, t.rows === null ? '?' : String(t.rows), t.lastLoaded ? `${clock(t.lastLoaded)} UTC` : 'no load time', t.ageHours === null ? '' : `${t.ageHours} h`, t.status === 'stale' ? 'STALE' : t.status]);
        const head = ['table', 'rows', 'last loaded', 'age', 'freshness'];
        const w = head.map((h, i) => Math.max(h.length, ...rows.map((x) => x[i].length)));
        return [`Source: ClickHouse ${r.source.host}`, [head, ...rows].map((x) => x.map((c, i) => c.padEnd(w[i])).join('  ').trimEnd()).join('\n'), r.trust.line].join('\n');
    });
}));
clickhouse.command('columns').argument('<table>', 'DATABASE.TABLE').description('The columns of one table. Columns that look personal (emails, names, phone numbers, addresses) are left out, and queries that name them are refused')
    .action(run(async (table) => {
    const s = requireClickhouse();
    const r = await clickhouseColumns(s, clickhouseRun(s), table);
    emit(format(), r, () => [`Source: ClickHouse ${r.source.host}, ${r.source.tables[0]}`, ...r.columns.map((c) => `${c.name}  ${c.type}`), r.personalColumnsHidden ? `${r.personalColumnsHidden} personal column${r.personalColumnsHidden === 1 ? '' : 's'} left out.` : ''].filter(Boolean).join('\n'));
}));
clickhouse.command('query').argument('<sql>').description('Run one read-only SELECT. Write tables as database.table. Writes, settings and personal columns are refused before anything is sent')
    .action(run(async (sql) => {
    const s = requireClickhouse();
    const r = await clickhouseQuery(s, clickhouseRun(s), sql, { cap: rowCap(), maxDays: settingValue('reconcile.freshness_days') });
    emit(format(), r, () => `Source: ClickHouse ${r.source.host}${r.source.tables.length ? `, ${r.source.tables.join(', ')}` : ''}\n${r.trust.line}\n${JSON.stringify(r.rows, null, 2)}\n${r.rowCount} rows${r.truncated ? ' (capped)' : ''}`);
}));
// Verified metrics: fixed SQL, so the same question gets the same answer every time.
const metrics = program.command('metrics').description('Verified metrics: the same SQL every time, with a trust line. Plus numbers of your own: metrics save');
metrics.command('list').description('List the verified metrics for this workspace type, then the numbers the owner saved').option('--pack <name>', `a metric pack: ${[...WORKSPACE_TYPES, 'all'].join(', ')}. Default: this workspace's type`).option('--cloud', CLOUD_FLAG).action(run(async (opts) => {
    if (opts.cloud) {
        const m = await new CloudClient().metrics();
        emit(format(), m, () => m.map((x) => (x.saved ? `${x.name}: ${x.title ?? x.name} (saved by the owner, not reviewed)` : `${x.name}: ${x.description ?? x.title ?? ''}${x.needs?.length ? ` (needs ${x.needs.join(', ')})` : ''}`)).join('\n') || 'Starstead Cloud lists no metrics yet.');
        return;
    }
    const db = await openIfSetUp();
    try {
        const m = await listAllMetrics(db, opts.pack ? assertPack(opts.pack) : undefined);
        emit(format(), m, () => m.map((x) => (x.saved ? `${x.name}: ${x.title} (saved by the owner, not reviewed)` : `${x.name}: ${x.description} (needs ${x.needs.join(', ')})`)).join('\n'));
    }
    finally {
        await db?.close();
    }
}));
metrics.command('show').argument('<name>').description('Show what a metric measures and its exact SQL').action(run(async (name) => {
    const db = await openIfSetUp();
    try {
        const m = await describeMetric(db, name);
        emit(format(), m, () => [`${m.title} (${m.name})${m.saved ? ', saved by the owner' : ''}`, m.description, `${m.needs.length ? `Needs: ${m.needs.join(', ')}. ` : ''}Unit: ${m.unit}.`, ...(m.saved ? [] : (m.notes ?? [])), ...(m.saved ? (m.notes ?? []).slice(1) : []), '', 'SQL ($1 is the first day of the window):', m.sql].join('\n'));
    }
    finally {
        await db?.close();
    }
}));
metrics.command('save').argument('<name>').description('Save a SELECT as a named number of your own. It runs read-only, with the trust line, and cannot take a built-in name')
    .requiredOption('--sql <select>', 'one SELECT returning one row, in single quotes. $1 is the first day of the window. The number is the column named value, or the first column')
    .option('--title <text>', 'a label for people')
    .option('--unit <unit>', UNITS.join(', '), 'count')
    .action(write('metrics save', async (name, opts) => {
    const db = await openDb();
    try {
        await migrate(db);
        const r = await saveMetric(db, name, opts);
        emit(format(), r, () => [`${r.replaced ? 'Replaced' : 'Saved'} ${r.name} (${r.unit}). It shows in cosmic metrics list as saved by the owner.`, ...r.notes.slice(1), `Run it: cosmic metrics run ${r.name}`].join('\n'));
    }
    finally {
        await db.close();
    }
}));
metrics.command('delete').argument('<name>').description('Delete a saved number. Built-in metrics cannot be deleted').action(write('metrics delete', async (name) => {
    const db = await openDb();
    try {
        await migrate(db);
        const r = await deleteMetric(db, name);
        emit(format(), r, () => `Deleted ${r.name}.`);
    }
    finally {
        await db.close();
    }
}));
metrics.command('run').argument('<names...>').option('--days <n>', 'window in days (default: metrics.default_days, 90)').option('--cloud', CLOUD_FLAG)
    .option('--all-stores', 'add the metric up across every workspace on this machine, in one currency')
    .option('--stores <names>', 'add it up across these workspaces only, a comma list (default is the unnamed one)')
    .option('--currency <code>', 'currency for --all-stores or --stores. Default: the rollup.currency setting')
    .option('--rate-date <date>', 'exchange rate date, YYYY-MM-DD. Default: the latest rate')
    .option('--rate <CODE=RATE>', 'give a rate by hand: one CODE in the reporting currency (repeatable)', collectList)
    .description('Run one or more metrics').action(run(async (names, opts) => {
    if (opts.allStores || opts.stores) {
        const days = opts.days === undefined ? defaultDays() : Number(opts.days);
        const stores = opts.allStores ? 'all' : String(opts.stores).split(',').map((x) => x.trim()).filter(Boolean);
        const results = [];
        for (const n of names)
            results.push(await rollupMetric(n, { stores, currency: opts.currency, days, rateDate: opts.rateDate, rates: opts.rate }));
        const out = names.length === 1 ? results[0] : { rollup: true, currency: results[0].currency, metrics: results };
        emit(format(), out, () => results.map((r) => [
            r.trust.line,
            `${r.title}, all stores, last ${r.days} days: ${r.total === null ? 'no value' : r.unit === 'usd' ? `${r.total.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} ${r.currency}` : formatValue(r.unit, r.total)}`,
            r.line,
            ...r.stores.map((x) => `  ${x.store}: ${x.status === 'ok' ? `${x.value} ${x.currency ?? ''}${x.rate && x.rate !== 1 ? ` / ${x.rate} = ${x.converted} ${r.currency}` : ''}` : x.detail ?? x.status}`),
            ...r.notes,
        ].join('\n')).join('\n\n'));
        if (results.some((r) => r.stores.some((x) => x.status !== 'ok')))
            process.exitCode = 1;
        return;
    }
    if (opts.cloud) {
        const client = new CloudClient();
        const days = opts.days === undefined ? undefined : Number(opts.days);
        if (days !== undefined && (!Number.isInteger(days) || days < 1 || days > 730))
            throw new CliError('Use a whole number of days from 1 to 730.', `cosmic metrics run ${names[0]} --days 30 --cloud`, 'bad_value');
        const results = [];
        for (const n of names)
            results.push(await client.metric(n, days));
        const trust = results[0].trust ?? null;
        emit(format(), names.length === 1 ? results[0] : { metrics: results, trust }, () => [
            trust?.line ?? 'Starstead Cloud sent no trust line. Treat these numbers as unchecked.',
            ...results.map((r) => `${r.title ?? r.metric ?? r.name}${r.saved ? ' (saved by the owner)' : ''}, last ${r.days} days: ${r.value === null || r.value === undefined ? 'no data' : formatValue(r.unit, r.value)}${r.detail ? `. ${r.detail}` : ''}`),
            ...[...new Set(results.flatMap((r) => (Array.isArray(r.notes) ? r.notes : [])))],
        ].join('\n'));
        return;
    }
    const db = await openDb();
    try {
        const days = opts.days === undefined ? defaultDays() : Number(opts.days);
        const results = [];
        for (const n of names)
            results.push(await runMetric(db, n, days));
        const owner = [...new Map(names.flatMap((n) => notesFor(n)).map((x) => [x.id, x])).values()];
        const base = names.length === 1 ? results[0] : { metrics: results, trust: results[0].trust };
        const out = owner.length ? { ...base, owner_notes: { rule: NOTES_RULE, notes: owner } } : base;
        emit(format(), out, () => [
            results[0].trust.line,
            ...results.map((r) => `${r.title}${r.saved ? ' (saved by the owner)' : ''}, last ${r.days} days: ${formatValue(r.unit, r.value)}${r.detail ? `. ${r.detail}` : ''}`),
            ...[...new Set(results.flatMap((r) => r.notes))],
            ...(owner.length ? ['Owner notes:', ...owner.map((x) => `  [${x.id}] ${x.text}`)] : []),
        ].join('\n'));
    }
    finally {
        await db.close();
    }
}));
metrics.command('candidates').description('Custom queries run more than once: candidates for a new verified metric').option('--min-runs <n>', 'only queries run at least this often', '2').action(run(async (opts) => {
    const db = await openDb();
    try {
        await migrateIfFree(db, 'metrics candidates');
        const c = await metricCandidates(db, Number(opts.minRuns));
        emit(format(), c, () => (c.length ? [...c.map((x) => `${x.runs} runs  ${x.sql}`), '', 'To ask for one as a verified metric: cosmic feedback "metric request: ..."'].join('\n') : 'No repeated custom queries yet.'));
    }
    finally {
        await db.close();
    }
}));
// Costs for contribution margin: the owner's own rates, plus Shopify unit costs.
const costs = program.command('costs').description('Cost inputs for contribution margin, in costs.json, the file the Starstead AI app writes: cost of goods, shipping, payment fees and ad spend');
costs.command('show').description('The cost inputs in costs.json, and how much of Shopify the cost sync has read').action(run(async () => {
    const c = readCosts();
    const db = await openDb();
    try {
        await migrateIfFree(db, 'costs show');
        const cov = (await db.query(`SELECT count(*)::int AS days, coalesce(sum(lines), 0)::int AS lines, coalesce(sum(lines_with_cost), 0)::int AS costed, max(source_synced_at) AS at FROM fact_cogs_daily`))[0] ?? {};
        const out = { file: costsPath(), costs: c, shopifyCosts: { days: Number(cov.days ?? 0), lines: Number(cov.lines ?? 0), linesWithCost: Number(cov.costed ?? 0), syncedAt: cov.at ? new Date(String(cov.at)).toISOString() : null } };
        emit(format(), out, () => [c ? JSON.stringify(c, null, 2) : 'No costs set. Start with: cosmic costs set currency USD', out.shopifyCosts.days ? `Shopify product costs: ${out.shopifyCosts.linesWithCost} of ${out.shopifyCosts.lines} line items, synced ${clock(out.shopifyCosts.syncedAt)}` : 'Shopify product costs: not synced. cosmic costs sync'].join('\n'));
    }
    finally {
        await db.close();
    }
}));
costs.command('set').argument('<key>', COST_KEYS.join(', ')).argument('<value>', 'such as USD, shopify, percent:35, per_order:6.50, none, 2.9, meta').description('Set one cost input in costs.json, the same file the Starstead AI app writes').action(run(async (key, value) => {
    const c = setCost(key, value);
    emit(format(), c, () => `Saved ${key}. cosmic costs show prints them all.`);
}));
costs.command('products').argument('<csv>', 'a CSV of sku,unit_cost').option('--fallback <percent>', 'cost of goods for SKUs not in the file, as a percent of their revenue').description('Use your own cost per product instead of Shopify\'s').action(run(async (file, opts) => {
    const c = setProductCosts(readFileSync(file, 'utf8'), opts.fallback);
    emit(format(), c, () => `Saved ${c.cogs.mode === 'per_product' ? c.cogs.items.length : 0} product costs. Run cosmic costs sync so sales by SKU are read.`);
}));
costs.command('sync').description('Read each line item\'s unit cost from Shopify. Needs read_inventory and read_products on the app. After the first one, cosmic sync does it too').action(write('costs sync', async () => {
    const config = readConfig();
    const secret = getSecret('shopify-client-secret');
    if (!config.shopify || !secret)
        throw new CliError('Shopify is not connected.', 'cosmic connect shopify', 'not_connected');
    const db = await openDb();
    try {
        await migrate(db);
        const token = await shopifyToken(config.shopify.store, config.shopify.clientId, secret);
        const { orders, currency } = await fetchCostOrders(config.shopify.store, token);
        const r = await writeCosts(db, orders, currency ?? 'USD');
        writeConfig({ ...readConfig(), costs: { shopify: true } });
        emit(format(), { ...r, currency }, () => [`Read unit costs for ${r.linesWithCost} of ${r.lines} line items over ${r.days} days (${currency ?? 'currency unknown'}).`, r.truncatedOrders ? `${r.truncatedOrders} orders have more than 100 line items; lines past the first 100 are not counted.` : '', r.coveragePct !== null && r.coveragePct < 100 ? 'Lines with no unit cost use cogs_percent: cosmic costs set cogs_percent 35' : '', 'Next: cosmic metrics run contribution_margin'].filter(Boolean).join('\n'));
    }
    finally {
        await db.close();
    }
}));
const sources = program.command('sources').description('What can be connected, and what is connected');
sources
    .command('catalog')
    .description('Every source: the native ones, warehouse connectors, and what is planned')
    .option('--query <text>', 'search by name, slug or category')
    .option('--category <name>', 'only one category, such as reviews or helpdesk')
    .option('--readiness <level>', 'native, tested, built or planned')
    .option('--type <type>', `only the sources a workspace of this type usually connects: ${WORKSPACE_TYPES.join(', ')}`)
    .action(run(async (opts) => {
    const typeSources = opts.type ? TYPES[assertType(opts.type)].sources : null;
    const warehouse = searchCatalog(opts).filter((s) => s.readiness !== 'native' && (!typeSources || typeSources.includes(s.slug)));
    const native = opts.query || opts.category || (opts.readiness && opts.readiness !== 'native') ? [] : ALL_NATIVE.filter((s) => !typeSources || typeSources.includes(s.slug));
    const out = { native, warehouse: warehouse.map(({ config, ...s }) => ({ ...s, hasConnector: Boolean(config) })), legend: READINESS_LEGEND };
    emit(format(), out, () => {
        const nativeText = native.map((s) => [`${s.name} (${s.slug}), built in, about ${s.setupMinutes} minutes`, `  Syncs: ${s.syncs}`, `  Connect: ${s.connect}`, `  Tested: ${s.tested}`].join('\n'));
        const byCategory = new Map();
        for (const s of warehouse)
            byCategory.set(s.category, [...(byCategory.get(s.category) ?? []), s]);
        const whText = [...byCategory.entries()].map(([cat, list]) => `${cat}\n${list.map((s) => `  ${s.readiness.padEnd(7)} ${s.name} (${s.slug})`).join('\n')}`);
        return [
            ...(nativeText.length ? ['Built in', ...nativeText, ''] : []),
            `Warehouse connectors (${warehouse.length})`,
            ...whText,
            '',
            READINESS_LEGEND,
            `Details for one: cosmic warehouse show SLUG. ${CUSTOM_SOURCE_NOTE}`,
        ].join('\n');
    });
}));
sources.command('list', { isDefault: true }).description('Which sources are connected, and when each last synced. The default for cosmic sources').argument('[unknown]').option('--cloud', CLOUD_FLAG).action(run(async (unknown, opts) => {
    // As the default subcommand, list also receives a mistyped subcommand: name it, and the real ones.
    if (unknown)
        throw new CliError(`Unknown sources command: ${unknown}.`, 'Use cosmic sources catalog, cosmic sources list or cosmic sources import NAME --csv FILE', 'bad_value');
    if (opts.cloud) {
        const r = (await new CloudClient().store()).connections.map((c) => ({ slug: c.source_id, name: c.source_name ?? c.source_id, connected: true, lastSync: c.last_success_at ?? null, lastStatus: c.status ?? null, statusCode: c.status_code ?? null, freshness: c.freshness ?? null, nextSync: c.next_sync_at ?? null, next: null }));
        emit(format(), r, () => r.map((s) => `connected     ${s.name}, last good sync ${clock(s.lastSync)} (${s.lastStatus ?? 'unknown'}${s.statusCode ? `, ${s.statusCode}` : ''})`).join('\n') || 'No sources are connected on Starstead Cloud yet.');
        return;
    }
    let config = null;
    try {
        config = readConfig();
    }
    catch {
        config = null;
    }
    const db = config ? await openDb().catch(() => null) : null;
    try {
        const r = await sourceStatus(config, (slug) => Boolean(getSecret(SECRET_FOR[slug])), db);
        emit(format(), r, () => [...r.map((s) => `${s.connected ? 'connected    ' : 'not connected'} ${s.name}${s.lastSync ? `, last sync ${s.lastSync} (${s.lastStatus})` : ''}${s.next ? `\n    Next: ${s.next}` : ''}`), ...(r.some((s) => !s.connected) ? ['', EASY_SETUP] : [])].join('\n'));
    }
    finally {
        await db?.close();
    }
}));
const report = program.command('report').description('Reports, each with a trust line');
report.command('revenue-per-flow').option('--days <n>', 'window in days (default: metrics.default_days, 90)').option('--html <file>', 'also write an HTML report').action(run(async (opts) => {
    const db = await openDb();
    try {
        await migrateIfFree(db, 'report');
        const r = await revenuePerFlow(db, opts.days === undefined ? defaultDays() : Number(opts.days));
        if (opts.html) {
            const html = revenueHtml(r);
            writeHtml(opts.html, html);
            saveArtifact(basename(opts.html), html);
        }
        emit(format(), r, () => [r.trust.line, ...r.flows.map((f) => `${f.name}: ${f.recipients} recipients, $${f.revenue}, $${f.revenuePerRecipient} per recipient`), r.flows.length ? '' : 'No flow data yet.', ...r.notes].join('\n'));
    }
    finally {
        await db.close();
    }
}));
program.command('audit').description('Find what to fix').command('flows').option('--html <file>', 'also write an HTML report').action(run(async (opts) => {
    const db = await openDb();
    try {
        await migrateIfFree(db, 'audit');
        const a = await auditFlows(db);
        if (opts.html) {
            const html = auditHtml(a);
            writeHtml(opts.html, html);
            saveArtifact(basename(opts.html), html);
        }
        emit(format(), a, () => [a.trust.line, `${a.flowsReviewed} flows reviewed, ${a.liveFlows} live.`, ...a.findings.map((f) => `[${f.severity}] ${f.title}\n  ${f.evidence}\n  Next: ${f.action}`), ...a.notes].join('\n'));
    }
    finally {
        await db.close();
    }
}));
const segments = program.command('segments').description('Propose and create Klaviyo segments. Never sends.');
segments.command('propose').argument('<kind>', 'winback').option('--out <file>', 'plan file', 'winback-plan.json').option('--days <n>', 'override lapsed days').action(run(async (kind, opts) => {
    if (kind !== 'winback')
        throw new CliError(`No segment type ${kind}.`, 'cosmic segments propose winback');
    const key = getSecret('klaviyo-read-key');
    if (!key)
        throw new CliError('Klaviyo is not connected.', 'cosmic connect klaviyo --key-env NAME');
    const metricId = await new Klaviyo(key).placedOrderMetricId();
    if (!metricId)
        throw new CliError('Klaviyo has no Placed Order metric.', 'Connect Shopify to Klaviyo first.');
    const db = await openDb();
    try {
        await migrateIfFree(db, 'segments propose');
        const s = opts.days ? { days: Number(opts.days), basis: `Set by hand to ${opts.days} days.` } : await suggestLapsedDays(db);
        const plan = buildPlan({ lapsedAfterDays: s.days, basis: s.basis, metricId });
        writePlan(opts.out, plan);
        saveArtifact(basename(opts.out), JSON.stringify(plan, null, 2));
        emit(format(), { plan, file: opts.out }, () => `Plan written to ${opts.out}. Nothing was created.\nSegment: ${plan.name}\nWhy: ${plan.reason}\nReview it, then run: cosmic segments apply ${opts.out} --confirm`);
    }
    finally {
        await db.close();
    }
}));
segments.command('apply').argument('<plan>').option('--confirm', 'create the segment').option('--key-env <name>', 'variable holding a Klaviyo key with segments write access').action(run(async (file, opts) => {
    const plan = readPlan(file);
    const key = (opts.keyEnv ? process.env[opts.keyEnv] : undefined) ?? getSecret('klaviyo-write-key');
    if (opts.confirm && !key)
        throw new CliError('A separate Klaviyo key with Segments write access is needed.', 'cosmic segments apply PLAN --confirm --key-env NAME', 'missing_secret');
    const r = await applyPlan(plan, key ?? '', opts);
    emit(format(), r, () => `Created segment ${r.name} (${r.segmentId}). Nothing was sent.`);
}));
// Registry warnings go to stderr so JSON on stdout stays clean for agents.
const registry = (opts) => {
    const reg = ensureRegistry({ uri: opts.registry, refresh: opts.refresh });
    if (reg.warning)
        console.error(`Warning: ${reg.warning}`);
    return reg;
};
const withRegistry = (c) => c.option('--registry <path-or-url>', 'kit registry: a local folder or a git URL').option('--refresh', 'fetch the latest kits now');
const kits = program.command('kits').description('Runbooks your agent can follow, from the kit registry');
withRegistry(kits.command('list').description('List kits in the registry').option('--type <type>', `only kits for this workspace type: ${WORKSPACE_TYPES.join(', ')}`)).action(run(async (opts) => {
    const reg = registry(opts);
    const k = listKits(reg, opts.type ? assertType(opts.type) : undefined);
    const store = readWorkspace().type === 'shopify' && !opts.type;
    emit(format(), { source: reg.source, kits: k }, () => k.map((x) => `${x.name} ${x.version}: ${x.summary}${store ? '' : ` (for ${x.types.join(', ')})`}`).join('\n') || `No kits for ${opts.type} yet. cosmic kits list shows them all.`);
}));
withRegistry(kits.command('search').argument('<query>').description('Find kits by name, keyword or summary')).action(run(async (query, opts) => {
    const k = searchKits(registry(opts), query);
    emit(format(), k, () => (k.length ? k.map((x) => `${x.name} ${x.version}: ${x.summary}`).join('\n') : `No kits match "${query}". Try cosmic kits list`));
}));
withRegistry(kits.command('show').argument('<name>').description("Show a kit's README, needs and secrets before adding it")).action(run(async (name, opts) => {
    const r = showKit(registry(opts), name);
    const m = r.manifest;
    const prompt = kitPrompt(m);
    emit(format(), { ...r, prompt }, () => [r.readme.trim(), '', `Version: ${m.version}`, `Needs: ${m.needs.join(', ')}`, `Writes: ${m.writes}`, `Secrets: ${m.secrets.map((s) => `${s.name}${s.required ? '' : ' (optional)'}`).join(', ') || 'none'}`, `Files (${r.files.length}):`, ...r.files.map((f) => `  ${f}`), '', `Add it: cosmic kits add ${m.name}`, '', 'Or paste this into your agent:', prompt].join('\n'));
}));
withRegistry(kits.command('prompt').argument('<name>').description('Print a setup prompt to paste into Claude Code, Cursor or Codex')).action(run(async (name, opts) => {
    const prompt = kitPrompt(showKit(registry(opts), name).manifest);
    emit(format(), { kit: name, prompt }, () => prompt);
}));
withRegistry(kits.command('add').argument('<name>').description('Stage a kit for your agent to follow'))
    .option('--into <dir>', 'folder to copy into', 'lifecycle-kits')
    .option('--force', 'stage it even if it needs a newer lifecycle')
    .action(run(async (name, opts) => {
    const r = addKit(registry(opts), name, { into: opts.into, force: opts.force });
    emit(format(), r, () => [`Added ${r.kit} ${r.version} to ${r.path}.`, `Needs: ${r.needs.join(', ')}. Secrets: ${r.secrets.join(', ') || 'none'}.`, `Writes: ${r.writes}`, `Next: ask your agent to follow ${r.runbook}`].join('\n'));
}));
kits.command('validate').argument('[dir]', 'registry folder', '.').description('Check a registry folder: index, manifests, runbooks and file references')
    .option('--write-index', 'rebuild index.json and the README catalog from the kit folders')
    .action(run(async (dir, opts) => {
    const r = validateRegistry(dir, { writeIndex: opts.writeIndex });
    emit(format(), r, () => (r.ok ? `OK: ${r.kits.length} kits${opts.writeIndex ? ', index.json written' : ''}.` : r.problems.map((p) => `${p.kit ? `${p.kit}: ` : ''}${p.problem}`).join('\n')));
    if (!r.ok)
        process.exitCode = 1;
}));
const targets = (t) => {
    if (t === undefined)
        return undefined;
    if (t === 'all')
        return ['claude', 'cursor'];
    if (t === 'claude' || t === 'cursor')
        return [t];
    throw new CliError(`Unknown target ${t}.`, 'Use --target claude, cursor or all');
};
const skills = program.command('skills').description('Install kit skills into Claude Code and Cursor, and keep the workspace\'s own skills on Starstead Cloud');
withRegistry(skills.command('sync').description('Install or update /lifecycle and one /lifecycle:kits:<kit> skill per kit. When logged in to Starstead Cloud, also the workspace\'s own skills'))
    .option('--target <target>', 'claude, cursor or all. Default: claude, plus cursor when it is installed')
    .option('--dry-run', 'show what would change')
    .option('--force', 'overwrite files you edited')
    .action(run(async (opts) => {
    // The store's own skills come from Starstead Cloud. If Cloud cannot be asked, kits still sync and
    // store skills already installed are left alone.
    let account;
    let info = { status: 'not_logged_in', skills: [], skipped: [] };
    if (loggedIn()) {
        try {
            const a = accountSkillFiles(await new CloudClient().skillsWithFiles());
            account = a.files;
            info = { status: 'ok', skills: a.installed, skipped: a.skipped };
        }
        catch (e) {
            info = { status: isNotBuilt(e) ? 'not_built' : 'failed', skills: [], skipped: [], code: e instanceof CliError ? e.code : 'error' };
            console.error(`Warning: the store's own skills were not synced. ${e instanceof Error ? e.message : String(e)}`);
        }
    }
    const r = syncSkills(registry(opts), { targets: targets(opts.target), dryRun: opts.dryRun, force: opts.force, account }).map((t) => ({ ...t, account: info }));
    emit(format(), r, () => r.map((t) => [`${t.target}: ${t.dir}`, `  ${opts.dryRun ? 'would write' : 'wrote'} ${t.written.length}, unchanged ${t.unchanged.length}, removed ${t.removed.length}`, ...t.kept.map((k) => `  kept your edit: ${k}`)].join('\n')).join('\n') + (info.status === 'ok' ? `\nStore skills from Starstead Cloud: ${info.skills.join(', ') || 'none'}${info.skipped.length ? `. Skipped as unsafe: ${info.skipped.join(', ')}` : ''}` : '') + (opts.dryRun ? '\nNothing was written.' : '\nRestart Claude Code to load new skills.'));
}));
skills.command('push').argument('<directory>', 'a folder with a SKILL.md at the top').option('--slug <name>', 'name to store it under. Default: the folder name')
    .description('Save a skill folder to this workspace on Starstead Cloud. At most 200 KB of text files. A file that looks like it holds a key is refused')
    .action(run(async (dir, opts) => {
    const s = readSkillDir(dir, opts.slug);
    await new CloudClient().putSkill(s.slug, s.files);
    emit(format(), { slug: s.slug, pushed: true, files: s.files.map((f) => f.path), bytes: s.bytes }, () => `Pushed ${s.slug} to Starstead Cloud: ${s.files.length} file${s.files.length === 1 ? '' : 's'}, ${Math.ceil(s.bytes / 1024)} KB.\nInstall it on a machine with: cosmic skills sync`);
}));
skills.command('delete').argument('<slug>').description('Delete one of the workspace\'s own skills from Starstead Cloud').action(run(async (slug) => {
    assertSlug(slug);
    const client = new CloudClient();
    // Listing first tells "no such skill" apart from "Cloud does not have skills yet".
    if (!(await client.skills()).some((x) => x.slug === slug))
        throw new CliError(`This workspace has no skill named ${slug} on Starstead Cloud.`, 'cosmic skills status', 'unknown_skill');
    await client.deleteSkill(slug);
    emit(format(), { slug, deleted: true }, () => `Deleted ${slug} from Starstead Cloud.\nCopies installed on a machine are removed by its next cosmic skills sync.`);
}));
withRegistry(skills.command('status').description('Show installed skills and kits not installed yet. When logged in to Starstead Cloud, also the workspace\'s own skills there')).action(run(async (opts) => {
    // What the store keeps on Starstead Cloud, beside what is installed here. Status never fails because Cloud did.
    let onCloud = { status: 'not_logged_in', skills: [] };
    if (loggedIn()) {
        try {
            onCloud = { status: 'ok', skills: (await new CloudClient().skills()).map((x) => clean(String(x.slug), 63)) };
        }
        catch (e) {
            onCloud = { status: isNotBuilt(e) ? 'not_built' : 'failed', skills: [] };
        }
    }
    const r = skillsStatus(registry(opts)).map((t) => ({ ...t, account: onCloud }));
    emit(format(), r, () => (onCloud.status === 'ok' ? `On Starstead Cloud: ${onCloud.skills.join(', ') || 'no workspace skills'}\n` : '') + r.map((t) => `${t.target}: ${t.installed ? `installed (${t.installedVersion}), kits: ${t.kits.join(', ') || 'none'}${t.storeSkills.length ? `, store skills: ${t.storeSkills.join(', ')}` : ''}` : 'not installed'}${t.installed && t.newKits.length ? `\n  new: ${t.newKits.join(', ')}. Run cosmic skills sync` : ''}`).join('\n'));
}));
skills.command('uninstall').description('Remove the skills this CLI installed. Files you edited are kept').option('--target <target>', 'claude, cursor or all', 'all').action(run(async (opts) => {
    const r = uninstallSkills(targets(opts.target));
    emit(format(), r, () => r.map((t) => `${t.target}: removed ${t.removed.length}${t.kept.length ? `, kept your edits: ${t.kept.join(', ')}` : ''}`).join('\n'));
}));
program.command('feedback').argument('<message...>').description('Report a bug or a missing feature as a GitHub issue').option('--open', 'open the issue page in your browser').action(run(async (words, opts) => {
    const url = feedbackUrl(words.join(' '));
    const opened = opts.open ? openUrl(url) : false;
    emit(format(), { url, opened }, () => `${opened ? 'Opened' : 'Open this to send it'}: ${url}\nIt includes your lifecycle, Node and OS versions. Nothing else.`);
}));
// 0.17.0: the owner's notes and past corrections, handed to the agent with every metric.
const notes = program.command('notes').description('Business context and past corrections, such as "exclude wholesale orders". The MCP server hands them to the agent with every metric. Stored in this workspace only; sources are never written');
notes.command('add').argument('<text...>').option('--metric <name>', 'tie the note to one metric; without it the note goes with every metric').description('Add a note').action(run(async (words, opts) => {
    const n = addNote(words.join(' '), opts.metric);
    emit(format(), n, () => `Added note ${n.id}${n.metric ? ` for ${n.metric}` : ' for every metric'}: ${n.text}`);
}));
notes.command('list').description('List the notes').action(run(async () => {
    const all = readNotes();
    emit(format(), { rule: NOTES_RULE, notes: all }, () => (all.length ? all.map((n) => `[${n.id}] ${n.metric ?? 'all metrics'}: ${n.text}`).join('\n') : 'No notes yet. Add one: cosmic notes add "Exclude wholesale orders from revenue"'));
}));
notes.command('remove').argument('<id>').description('Remove a note by its id').action(run(async (id) => {
    const n = removeNote(id);
    emit(format(), n, () => `Removed note ${n.id}: ${n.text}`);
}));
// Win ledger v1. Same workspace file pattern as notes: wins.json beside notes.json, never a source.
// Holdout sorts first. Before and after is stored and always labeled as weaker evidence.
const wins = program.command('wins').description('A record of each change (a flow, a campaign, a fix) and its measured result. Each result has an evidence method. Holdout is listed first. Before and after is weaker evidence than a holdout. Stored in this workspace only. Sources are never written');
wins.command('list').description('List recorded wins, then held rows. Holdout comes first among wins. Before and after is labeled as weaker evidence. A held row is not a win').action(run(async () => {
    const all = listWins();
    emit(format(), { rule: WINS_RULE, wins: all }, () => (all.length ? `${WINS_RULE}\n\n${formatWins(all)}` : 'No wins yet. Add one: cosmic wins add "Welcome flow subject" --kind flow --method holdout --metric orders --value 1 --unit count --source "the table and window the count came from"'));
}));
wins.command('add').argument('<change...>').description('Record one change and its measured result. A win with no method is refused. Every number needs a source saying where it came from')
    .option('--kind <kind>', 'flow, campaign or fix')
    .option('--method <method>', 'holdout or before_after')
    .option('--metric <name>', 'what was counted, such as orders')
    .option('--value <number>', 'the result')
    .option('--unit <unit>', 'count, percent or ratio')
    .option('--source <text>', 'where the result number came from')
    .option('--compare-label <text>', 'control for a holdout, or before for a before and after')
    .option('--compare-value <number>', 'the comparison number')
    .option('--compare-unit <unit>', 'count, percent or ratio. Defaults to the result unit')
    .option('--compare-source <text>', 'where the comparison number came from')
    .option('--window-start <date>', 'window start, YYYY-MM-DD')
    .option('--window-end <date>', 'window end, YYYY-MM-DD')
    .option('--held', 'record the row as held, not as a win. Requires --held-reason')
    .option('--held-reason <text>', 'why the row is held. Refused on a recorded row')
    .option('--example', 'mark the row as an example that is not from a business')
    .action(run(async (words, opts) => {
    let held = opts.held === true;
    let heldReason = opts.heldReason;
    let heldSince;
    let value = opts.value;
    let unit = opts.unit;
    let source = opts.source;
    let compareLabel = opts.compareLabel;
    let compareValue = opts.compareValue;
    let compareUnit = opts.compareUnit;
    let compareSource = opts.compareSource;
    const db = await openIfSetUp();
    if (db) {
        try {
            await migrateIfFree(db, 'wins add');
            const filled = await fillWinFromWorkspace(db, {
                change: words.join(' '),
                kind: opts.kind,
                method: opts.method,
                metric: opts.metric,
                value,
                unit,
                source,
                compareLabel,
                compareValue,
                compareUnit,
                compareSource,
                windowStart: opts.windowStart,
                windowEnd: opts.windowEnd,
            });
            value = filled.value;
            unit = filled.unit;
            source = filled.source;
            compareLabel = filled.compareLabel;
            compareValue = filled.compareValue;
            compareUnit = filled.compareUnit;
            compareSource = filled.compareSource;
            const check = await evaluateWinCheck(db, opts.metric);
            // A source that stopped matching store orders, or a missing margin cost, is not a verified win.
            // Leave an explicit --held-reason without --held alone, so that call is still refused.
            if (check.held && !held && !opts.heldReason) {
                held = true;
                heldReason = check.reason ?? undefined;
            }
            if (held && check.heldSince !== undefined)
                heldSince = check.heldSince;
        }
        finally {
            await db.close();
        }
    }
    const win = addWin({
        change: words.join(' '),
        kind: opts.kind,
        method: opts.method,
        metric: opts.metric,
        value,
        unit,
        source,
        compareLabel,
        compareValue,
        compareUnit,
        compareSource,
        windowStart: opts.windowStart,
        windowEnd: opts.windowEnd,
        held,
        heldReason,
        heldSince,
        example: opts.example === true,
    });
    const lead = win.status === 'held' ? `Recorded a held row ${win.id}.` : `Added win ${win.id}.`;
    emit(format(), win, () => `${lead}\n${formatWins([win])}`);
}));
program.command('mcp').description('Start the read-only MCP server').action(run(startMcp));
program.command('deploy').description('Run the daily sync from your own GitHub account')
    .option('--repo <owner/name>', 'private repo to create. Defaults to the deploy.repo setting')
    .option('--yes', 'create it. Without this, only prints the plan')
    .option('--write <dir>', 'write the project files to a folder instead, and create nothing')
    .action(run(async (opts) => {
    const config = readConfig();
    if (opts.write) {
        const w = writeProject(config, opts.write);
        emit(format(), w, () => `Wrote ${w.files.join(', ')} to ${w.dir}. Nothing was created on GitHub.`);
        return;
    }
    const repo = opts.repo ?? config.deploy?.repo;
    if (!repo)
        throw new CliError('Which repo should run the sync?', 'cosmic deploy --repo OWNER/NAME', 'no_repo');
    opts.repo = repo;
    const plan = deployPlan(config, opts.repo);
    if (!opts.yes) {
        emit(format(), plan, () => [`This would create:`, ...plan.creates.map((c) => `  ${c}`), `Secrets to set: ${plan.secrets.join(', ')}`, `Cost: ${plan.expectedCost}`, `Nothing was created. Add --yes to go ahead.`].join('\n'));
        return;
    }
    const names = { LIFECYCLE_DATABASE_URL: 'database-url', LIFECYCLE_KLAVIYO_READ_KEY: 'klaviyo-read-key', LIFECYCLE_SHOPIFY_CLIENT_SECRET: 'shopify-client-secret', LIFECYCLE_SHOPIFY_CUSTOMER_KEY: 'shopify-customer-key', LIFECYCLE_GA4_CLIENT_SECRET: 'ga4-client-secret', LIFECYCLE_GA4_REFRESH_TOKEN: 'ga4-refresh-token', LIFECYCLE_STRIPE_READ_KEY: 'stripe-read-key', LIFECYCLE_META_ADS_TOKEN: 'meta-ads-token', LIFECYCLE_HUBSPOT_TOKEN: 'hubspot-token', LIFECYCLE_GOOGLE_ADS_CLIENT_SECRET: 'google-ads-client-secret', LIFECYCLE_GOOGLE_ADS_REFRESH_TOKEN: 'google-ads-refresh-token', LIFECYCLE_GOOGLE_MERCHANT_CENTER_CLIENT_SECRET: 'google-merchant-center-client-secret', LIFECYCLE_GOOGLE_MERCHANT_CENTER_REFRESH_TOKEN: 'google-merchant-center-refresh-token', LIFECYCLE_MICROSOFT_ADS_CLIENT_SECRET: 'microsoft-ads-client-secret', LIFECYCLE_MICROSOFT_ADS_REFRESH_TOKEN: 'microsoft-ads-refresh-token', LIFECYCLE_MICROSOFT_ADS_DEVELOPER_TOKEN: 'microsoft-ads-developer-token', LIFECYCLE_LINKEDIN_ADS_CLIENT_SECRET: 'linkedin-ads-client-secret', LIFECYCLE_LINKEDIN_ADS_REFRESH_TOKEN: 'linkedin-ads-refresh-token', LIFECYCLE_REDDIT_ADS_CLIENT_SECRET: 'reddit-ads-client-secret', LIFECYCLE_REDDIT_ADS_REFRESH_TOKEN: 'reddit-ads-refresh-token', LIFECYCLE_SNAPCHAT_ADS_CLIENT_SECRET: 'snapchat-ads-client-secret', LIFECYCLE_SNAPCHAT_ADS_REFRESH_TOKEN: 'snapchat-ads-refresh-token', LIFECYCLE_TIKTOK_ADS_ACCESS_TOKEN: 'tiktok-ads-access-token', LIFECYCLE_PINTEREST_ADS_CLIENT_SECRET: 'pinterest-ads-client-secret', LIFECYCLE_PINTEREST_ADS_REFRESH_TOKEN: 'pinterest-ads-refresh-token' };
    const secrets = {};
    // The daily sync in GitHub Actions uses the same store key as this machine, so both keep the same scrambled ids.
    if (plan.secrets.includes('LIFECYCLE_SHOPIFY_CUSTOMER_KEY'))
        storeKeyer();
    const wh = new Map(warehouseSecrets(config).map((w) => [w.env, w]));
    for (const s of plan.secrets) {
        const w = wh.get(s);
        const v = w ? getSourceSecret(w.slug, w.field) : getSecret(names[s]);
        if (!v)
            throw new CliError(`Missing ${s}.`, s === 'LIFECYCLE_DATABASE_URL' ? 'Create a Postgres database, then cosmic init --database-url-env NAME' : 'cosmic doctor', 'missing_secret');
        secrets[s] = v;
    }
    const r = deploy(config, opts.repo, secrets);
    setSetting('deploy.repo', opts.repo);
    emit(format(), r, () => `Deployed to ${r.url}\nRun it once now: ${r.firstRun}`);
}));
// The daily sync in GitHub Actions.
const jobs = program.command('jobs').description('The daily sync running in your GitHub account');
jobs.command('list').description('Recent runs of the daily sync, and the current success streak').option('--repo <owner/name>').option('--limit <n>', 'runs to show', '7').action(run(async (opts) => {
    const r = deployStatus(opts.repo ?? readConfig().deploy?.repo, Number(opts.limit));
    emit(format(), r, () => [`${r.repo}: ${r.successStreak} successful run${r.successStreak === 1 ? '' : 's'} in a row`, ...r.runs.map((x) => `  ${x.createdAt.slice(0, 16).replace('T', ' ')}  ${x.conclusion ?? x.status}  (${x.event})`)].join('\n'));
}));
jobs.command('run').description('Start the daily sync now').option('--repo <owner/name>').action(run(async (opts) => {
    const r = deployRun(opts.repo ?? readConfig().deploy?.repo);
    emit(format(), r, () => `Started a sync in ${r.repo}. Check it with cosmic jobs list`);
}));
program.command('logs').description('Recent sync runs on this machine. --cloud shows the runs on Starstead Cloud, --actions the last GitHub Actions log, --follow waits for a running one')
    .option('--cloud', 'recent sync runs on Starstead Cloud. When not logged in, the same as --actions, as before 0.13.0')
    .option('--actions', 'show the log of the last daily sync in GitHub Actions')
    .option('--follow', 'wait for the daily sync that is running in GitHub Actions to finish, then show its log')
    .option('--limit <n>', 'runs to show', '10')
    .option('--repo <owner/name>')
    .action(run(async (opts) => {
    let followed;
    if (opts.follow) {
        const repo = opts.repo ?? readConfig().deploy?.repo;
        const text = format() === 'text';
        followed = await followRun(() => deployStatus(repo, 1).runs[0], (id) => deployRunById(repo, id), (r) => { if (text)
            console.error(`${new Date().toISOString().slice(11, 19)}  ${r.conclusion ?? r.status}`); });
        if (followed.conclusion !== 'success')
            process.exitCode = 1;
    }
    if (opts.cloud && !opts.follow && !opts.actions && !opts.repo && loggedIn()) {
        const limit = Number(opts.limit);
        if (!Number.isInteger(limit) || limit < 1 || limit > 200)
            throw new CliError('Use a limit from 1 to 200.', 'cosmic logs --cloud --limit 20', 'bad_value');
        const runs = (await new CloudClient().runs(limit)).map((r) => ({ source: String(r.source_id ?? r.source ?? ''), status: String(r.status ?? ''), rows: Number(r.rows ?? 0), startedAt: r.started_at ?? null, finishedAt: r.finished_at ?? null, detail: null, code: r.code ?? null }));
        emit(format(), runs, () => (runs.length ? runs.map((r) => `${clock(r.startedAt)}  ${r.source.padEnd(8)} ${r.status.padEnd(8)} ${r.rows} rows${r.code ? ` (${r.code})` : ''}`).join('\n') : 'Nothing has synced on Starstead Cloud yet. Start one: cosmic sync --cloud'));
        return;
    }
    if (opts.cloud && !opts.actions && !opts.follow && !opts.repo && format() === 'text')
        console.error('Not logged in to Starstead Cloud, so this is the GitHub Actions log. Its own flag is now --actions.');
    if (opts.cloud || opts.actions || opts.follow) {
        const r = deployLogs(opts.repo ?? readConfig().deploy?.repo, 60, followed);
        emit(format(), r, () => `${r.run.url}\n${r.log}`);
        return;
    }
    const db = await openDb();
    try {
        await migrateIfFree(db, 'logs');
        const rows = await db.query(`SELECT source, status, rows_written, started_at, finished_at, detail, code FROM meta_sync_run ORDER BY started_at DESC LIMIT $1`, [Number(opts.limit)]);
        const runs = rows.map((r) => ({ source: String(r.source), status: String(r.status), rows: Number(r.rows_written), startedAt: new Date(String(r.started_at)).toISOString(), detail: r.detail ? String(r.detail) : null, code: r.code ? String(r.code) : null }));
        emit(format(), runs, () => (runs.length ? runs.map((r) => `${r.startedAt.slice(0, 16).replace('T', ' ')}  ${r.source.padEnd(8)} ${r.status.padEnd(8)} ${r.rows} rows${r.detail ? `  ${r.detail}` : ''}${r.code ? ` (${r.code})` : ''}`).join('\n') : 'Nothing synced yet. Run cosmic sync'));
    }
    finally {
        await db.close();
    }
}));
const configCmd = program.command('config').description('Settings, such as reconcile tolerances, the query row cap and the default window. cosmic config list shows them all');
configCmd.command('list').action(run(async () => {
    const s = listSettings();
    emit(format(), s, () => s.map((x) => `${x.key} = ${x.value ?? (x.default !== null ? `${x.default} (default)` : '(not set)')}    ${x.description}`).join('\n'));
}));
configCmd.command('get').argument('<key>').action(run(async (key) => {
    const set = getSetting(key);
    const d = defaultOf(key) ?? null;
    const value = set ?? d;
    emit(format(), { key, value, default: d, isDefault: set === undefined && d !== null }, () => (value === null ? '(not set)' : `${value}${set === undefined && d !== null ? ' (default)' : ''}`));
}));
configCmd.command('set').argument('<key>').argument('<value>').action(run(async (key, value) => {
    const v = setSetting(key, value);
    emit(format(), { key, value: v }, () => `${key} = ${v}`);
}));
configCmd.command('unset').argument('<key>').action(run(async (key) => {
    unsetSetting(key);
    emit(format(), { key, value: null }, () => `${key} removed`);
}));
const secretsCmd = program.command('secrets').description('Where each key comes from. Values are never shown');
secretsCmd.command('list').action(run(async () => {
    const s = secretStatus();
    emit(format(), s, () => s.map((x) => `${x.source.padEnd(8)} ${x.name}  (env: ${x.env})`).join('\n'));
}));
secretsCmd.command('set').argument('<name>').requiredOption('--from-env <var>', 'environment variable that holds the value').description('Save a key to the keychain from an environment variable').action(run(async (name, opts) => {
    if (!SECRET_NAMES.includes(name))
        throw new CliError(`Unknown secret ${name}.`, `Secrets: ${SECRET_NAMES.join(', ')}`, 'unknown_secret');
    const value = process.env[opts.fromEnv];
    if (!value)
        throw new CliError(`${opts.fromEnv} is empty.`, `export ${opts.fromEnv}=...`, 'missing_secret');
    setSecret(name, value);
    emit(format(), { name, saved: true }, () => `Saved ${name} to the keychain.`);
}));
secretsCmd.command('delete').argument('<name>').action(run(async (name) => {
    if (!SECRET_NAMES.includes(name))
        throw new CliError(`Unknown secret ${name}.`, `Secrets: ${SECRET_NAMES.join(', ')}`, 'unknown_secret');
    const r = deleteSecret(name);
    emit(format(), r, () => r.note);
}));
program.command('dashboard').description('Write one local HTML page: trust line, checks, metrics, flows, fixes and syncs. By default lifecycle-dashboard.html in the current folder')
    .option('--html <file>', 'where to write it', 'lifecycle-dashboard.html')
    .option('--days <n>', 'window in days (default: metrics.default_days, 90)')
    .action(run(async (opts) => {
    const db = await openDb();
    try {
        const d = await buildDashboard(db, opts.days === undefined ? defaultDays() : Number(opts.days));
        const html = dashboardHtml(d);
        writeHtml(opts.html, html);
        saveArtifact(basename(opts.html), html);
        emit(format(), { ...d, file: opts.html, path: resolve(opts.html) }, () => `${d.trust.line}\nWrote ${resolve(opts.html)}. It stays on this machine.`);
    }
    finally {
        await db.close();
    }
}));
// Tools: read-only Klaviyo and Shopify calls on your own keys. No credits, no middleman.
// When logged in to Starstead Cloud, each run's record (never its output, never a key) is also sent there.
// That is best effort: whatever happens to it, the run itself is not affected.
const postRunToCloud = async (r) => {
    try {
        if (!loggedIn())
            return undefined;
        await new CloudClient().postToolRun(cloudRunRecord(r));
        return { posted: true };
    }
    catch (e) {
        return { posted: false, code: e instanceof CliError ? e.code : 'error' };
    }
};
const withCloud = (r, c) => (c ? { ...r, cloud: c } : r);
const tools = program.command('tools').description('Read-only Klaviyo and Shopify tools, plus any Kie, fal, Apify or ScrapeCreators ref, all on your own keys');
tools.command('catalog').option('--query <text>', 'only tools whose id or description contains this').description('List the built-in tools and their inputs').action(run(async (opts) => {
    const q = String(opts.query ?? '').toLowerCase();
    const c = toolCatalog().filter((t) => !q || `${t.id} ${t.description}`.toLowerCase().includes(q));
    const note = 'Not limited to this list: any kie:, fal:, apify: or scrapecreators: ref also runs. See cosmic tools providers';
    emit(format(), c, () => [...(c.length ? c.map((t) => `${t.id}${t.input.length ? ` (${t.input.join(', ')})` : ''}\n  ${t.description}`) : [`No built-in tool matches "${opts.query}".`]), note].join('\n'));
}));
tools.command('providers').description('The four open providers: ref shape, where ids are listed, which key each needs').action(run(async () => {
    const p = openProviders();
    emit(format(), p, () => p.map((x) => `${x.ref}  ${x.connected ? 'key set' : `no key. cosmic secrets set ${x.secret} --from-env YOUR_VAR`}\n  Example: ${x.example}\n  Ids: ${x.catalog}\n  ${x.billing}`).join('\n'));
}));
tools.command('run').argument('<tool>', 'a built-in tool id, or kie:<model>, fal:<endpoint_id>, apify:<owner~actor>, scrapecreators:<path>')
    .option('--input <json>', 'tool input as JSON', '{}')
    .option('--body <json>', 'same as --input')
    .option('--wait', 'for a provider ref, wait until the job finishes')
    .option('--timeout <seconds>', 'how long --wait waits', '300')
    .option('--method <method>', 'for scrapecreators: GET or POST', 'GET')
    .option('--out <file>', 'write the output to a file')
    .description('Run a tool and save the result').action(run(async (id, opts) => {
    let input;
    try {
        input = JSON.parse(opts.body ?? opts.input);
    }
    catch {
        throw new CliError('--input is not valid JSON.', `cosmic tools run ${id} --input '{"start":"2026-10-01","end":"2026-10-31"}'`, 'bad_input');
    }
    let r;
    if (parseRef(id)) {
        const ctx = defaultOpenContext();
        r = await startOpenTool(id, input, ctx, { method: opts.method });
        if (opts.wait)
            r = await waitForRun(r, ctx, { timeoutMs: Number(opts.timeout) * 1000 });
    }
    else {
        r = await runTool(id, input, defaultToolContext());
    }
    if (opts.out && r.status === 'succeeded')
        writeHtml(opts.out, JSON.stringify(r.output ?? null, null, 2));
    emit(format(), withCloud(r, await postRunToCloud(r)), () => {
        if (r.status === 'failed')
            return `Run ${r.id} failed: ${r.error}`;
        if (r.status === 'running')
            return opts.wait
                ? `Run ${r.id} is still going after ${opts.timeout} seconds. It was not stopped and it is still billing.\nDo not run it again. Check it with: cosmic tools get ${r.id}`
                : `Started run ${r.id} on ${r.provider}. Check it with: cosmic tools get ${r.id}`;
        return [opts.out ? `Wrote the output to ${opts.out}` : JSON.stringify(r.output, null, 2), costLine(r), `Run ${r.id} saved. cosmic tools get ${r.id}`].filter(Boolean).join('\n');
    });
    if (r.status === 'failed')
        process.exitCode = 1;
}));
tools.command('get').argument('<run>').option('--out <file>', 'write the output to a file').description('Print a saved run with the request that was sent, or write its output to a file. A run that is still going is checked first').action(run(async (id, opts) => {
    let r = getRun(id);
    const was = r.status;
    if (r.status === 'running')
        r = await refreshRun(r, defaultOpenContext());
    if (opts.out && r.status === 'succeeded')
        writeHtml(opts.out, JSON.stringify(r.output ?? null, null, 2));
    // Cloud saw this run as running. Tell it how the run ended.
    const sent = r.status !== was ? await postRunToCloud(r) : undefined;
    emit(format(), withCloud(r, sent), () => (r.status === 'running' ? `Run ${r.id} is still going on ${r.provider}. Ask again in a moment.` : opts.out && r.status === 'succeeded' ? [`Wrote run ${r.id} output to ${opts.out}`, costLine(r)].filter(Boolean).join('\n') : JSON.stringify(r, null, 2)));
}));
tools.command('abort').argument('<run>').description('Ask the provider to stop a run that is still going. Works for Apify and fal. Work already done may still be billed').action(run(async (id) => {
    const a = await abortRun(getRun(id), defaultOpenContext());
    const sent = await postRunToCloud(a.run);
    emit(format(), { ...withCloud(a.run, sent), aborted: a.aborted }, () => (a.aborted ? `Stopped run ${a.run.id} on ${a.run.provider}. ${a.run.error}` : `Run ${a.run.id} had already ${a.run.status === 'succeeded' ? 'finished' : a.run.status}. Nothing was stopped. cosmic tools get ${a.run.id}`));
}));
tools.command('runs').option('--limit <n>', 'runs to show', '20').description('Recent tool runs').action(run(async (opts) => {
    const r = listRuns(Number(opts.limit));
    emit(format(), r, () => (r.length ? r.map((x) => `${x.id}  ${x.startedAt.slice(0, 16).replace('T', ' ')}  ${x.status.padEnd(9)} ${x.tool}`).join('\n') : 'No tool runs yet.'));
}));
// Takes --yes, then an optional --, from the front. Anything after the command's first word is the command's.
function splitExecArgs(args) {
    const rest = [...args];
    const yes = rest[0] === '--yes';
    if (yes)
        rest.shift();
    if (rest[0] === '--')
        rest.shift();
    return { yes, command: rest };
}
// Exec: runs any command with your keys in its environment,
// so a script or agent can use them without the keys ever being printed or pasted.
program.command('exec').argument('<command...>').description('Run a command with your saved keys in its environment. The command can read and send every key. Put --yes before the command to confirm when no person is at the keyboard').usage('[--yes] [--] <command...>').allowUnknownOption().action(run(async (args) => {
    // --yes counts only before the command, so a --yes meant for the command (npx --yes) still reaches it.
    // Read by hand: commander would take it from anywhere, and positional options would break --format after a command.
    const { yes, command } = splitExecArgs(args);
    if (!command.length)
        throw new CliError('No command to run.', 'cosmic exec --yes -- your-command', 'bad_args');
    // Every saved key goes to the command. A script or agent must say so on purpose.
    if (!process.stdin.isTTY && !yes)
        throw new CliError('cosmic exec gives the command every saved key, and no person is at the keyboard to see it.', `Check the command, then run: cosmic exec --yes -- ${command.join(' ')}`, 'confirm_needed');
    const env = { ...process.env };
    const provided = [];
    for (const name of ALL_SECRETS) {
        // The Starstead Cloud token signs in as the store. A script gets the source keys. This one is not added.
        if (name === 'cloud-token')
            continue;
        const v = getSecret(name);
        if (v) {
            env[envName(name)] = v;
            provided.push(envName(name));
        }
    }
    try {
        const config = readConfig();
        if (config.shopify)
            Object.assign(env, { LIFECYCLE_SHOPIFY_STORE: config.shopify.store, LIFECYCLE_SHOPIFY_CLIENT_ID: config.shopify.clientId });
        if (config.database.kind === 'postgres' && env.LIFECYCLE_DATABASE_URL)
            env.DATABASE_URL = env.LIFECYCLE_DATABASE_URL;
    }
    catch {
        // Not set up: pass only what exists.
    }
    if (format() === 'text')
        console.error(`cosmic exec: passing ${provided.length ? provided.join(', ') : 'no keys'}`);
    const r = spawnSync(command[0], command.slice(1), { stdio: 'inherit', env });
    if (r.error)
        throw new CliError(`Could not run ${command[0]}: ${r.error.message}`, 'Check the command name.', 'exec_failed');
    process.exitCode = r.status ?? 1;
}));
// Serve: the dashboard and a JSON API on 127.0.0.1, read-only.
program.command('serve').description('Serve the dashboard and a read-only JSON API on this machine').option('--port <n>', 'port', '4173').action(run(async (opts) => {
    // Holds the store only while answering a request, so syncs and agents still get their turn.
    const db = idleDb();
    const s = await serve(db, Number(opts.port));
    emit(format(), { url: s.url, routes: ROUTES }, () => `Serving ${s.url}  (read-only, this machine only)\nRoutes: ${ROUTES.join(', ')}\nStop with Ctrl+C.`);
    const stop = async () => {
        await s.close();
        await db.close();
        process.exit(0);
    };
    process.on('SIGINT', stop);
    process.on('SIGTERM', stop);
}));
// Files: every report, dashboard and plan, kept by date.
const files = program.command('files').description('Reports, dashboards and plans this CLI has written, plus the daily cloud dashboard');
files.command('ls').argument('[path]', 'folder inside the workspace files, such as cloud or a date', '').action(run(async (path) => {
    const f = listFiles(path);
    emit(format(), { dir: filesDir(), files: f }, () => (f.length ? f.map((x) => `${x.modified.slice(0, 16).replace('T', ' ')}  ${String(x.bytes).padStart(8)}  ${x.path}`).join('\n') : `No files yet in ${filesDir()}`));
}));
files.command('cat').argument('<path>').action(run(async (path) => {
    const text = readFile(path);
    emit(format(), { path, content: text }, () => text);
}));
files.command('get').argument('<path>').argument('[dir]', 'where to copy it', '.').description('Copy a stored file to a folder').action(run(async (path, dir) => {
    const dest = getFile(path, dir);
    emit(format(), { path, dest }, () => `Copied to ${dest}`);
}));
files.command('put').argument('<file>').argument('[name]').description('Keep a local file with the workspace files, under today').action(run(async (file, name) => {
    const path = putFile(file, name);
    emit(format(), { path }, () => `Stored as ${path}`);
}));
files.command('path').description('Print where the workspace files live').action(run(async () => {
    emit(format(), { dir: filesDir() }, () => filesDir());
}));
files.command('pull').option('--repo <owner/name>').description('Download the dashboard from the latest successful daily sync').action(run(async (opts) => {
    const r = pullCloud(opts.repo ?? readConfig().deploy?.repo);
    emit(format(), r, () => `Pulled run ${r.run} (${r.createdAt}):\n${r.files.map((f) => `  ${f}`).join('\n')}`);
}));
sources.command('import').argument('<name>').requiredOption('--csv <file>', 'CSV of daily totals').option('--date-column <name>', 'the date column', 'date').description('Import daily totals from any other tool as a custom source').action(write('sources import', async (name, opts) => {
    const db = await openDb();
    try {
        await migrate(db);
        const r = await importCsv(db, name, opts.csv, opts.dateColumn);
        emit(format(), r, () => `Imported ${r.days} day${r.days === 1 ? '' : 's'} (${r.from} to ${r.to}) into ${r.table}: ${r.columns.join(', ')}\nQuery it with cosmic query "SELECT * FROM ${r.table} ORDER BY date DESC"`);
    }
    finally {
        await db.close();
    }
}));
// Provision: a managed Postgres in your own Neon account, so the daily sync has somewhere to write.
// The warehouse: raw tables from many tools, one schema per source, loaded by dlt.
const warehouse = program.command('warehouse').description('Load raw data from many tools into your database, one schema per source');
const collect = (v, prev = []) => [...prev, v];
warehouse.command('show').argument('<slug>').description('What a source needs, what it loads, and how far it is proven').action(run(async (slug) => {
    const s = findSource(slug);
    const { config, ...rest } = s;
    const resources = (config?.resources ?? []).map((r) => r.name);
    const connectCmd = `cosmic warehouse connect ${s.slug} ${[...s.credentials.map((c) => `--secret ${c.name}=${c.name.toUpperCase()}_VAR`), ...s.params.map((p) => `--set ${p.name}=${p.example}`)].join(' ')}`.trim();
    const out = { ...rest, resources, schema: datasetFor(s.slug), connect: config ? connectCmd : null };
    emit(format(), out, () => [
        `${s.name} (${s.slug}), ${s.category}, ${s.readiness}`,
        `Why: ${s.why}`,
        s.docs ? `API docs: ${s.docs}` : '',
        resources.length ? `Loads: ${resources.join(', ')} into schema ${datasetFor(s.slug)}` : 'No connector yet. Bring daily totals in with: cosmic sources import NAME --csv FILE',
        ...s.credentials.map((c) => `Needs ${c.name}: ${c.label}. ${c.help}`),
        ...s.params.map((p) => `Needs setting ${p.name}: ${p.label} (for example ${p.example})`),
        s.tested ? `Tested: ${s.tested}` : '',
        s.notes ? `Notes: ${s.notes}` : '',
        config ? `Connect: ${connectCmd}` : '',
    ].filter(Boolean).join('\n'));
}));
warehouse.command('connect').argument('<slug>')
    .description('Check a key with one page of data, then save it. Keys come from environment variables, never the command line')
    .option('--secret <field=ENV_VAR>', 'credential field and the variable holding it (repeatable)', collect)
    .option('--set <name=value>', 'a setting such as your shop domain or subdomain (repeatable)', collect)
    .option('--keep-personal-data', 'also load emails, names, phones and addresses. Off by default')
    .option('--skip-check', 'save without calling the API first')
    .action(write('warehouse connect', async (slug, opts) => {
    const r = await connectSource(slug, opts);
    emit(format(), r, () => `Connected ${slug}. Check: ${typeof r.check === 'string' ? r.check : `${r.check.rows} rows from ${r.check.resource}`}. Personal data: ${r.personalData}.\nNext: ${r.next}`);
}));
warehouse.command('disconnect').argument('<slug>').description('Forget a source and its keys. Loaded data is kept').action(write('warehouse disconnect', async (slug) => {
    const r = disconnectSource(slug);
    emit(format(), r, () => `Disconnected ${slug}. ${r.keysRemoved} key(s) removed. ${r.note}`);
}));
warehouse.command('list').description('Connected warehouse sources').action(run(async () => {
    const list = connectedSources(readConfig()).map((c) => ({ ...c, schema: datasetFor(c.slug), name: findSource(c.slug).name }));
    emit(format(), list, () => list.length ? list.map((c) => `${c.name} (${c.slug}) -> ${c.schema}, personal data ${c.personalData === 'keep' ? 'kept' : 'removed'}, connected ${c.connectedAt.slice(0, 10)}`).join('\n') : 'No warehouse sources connected. See cosmic sources catalog');
}));
warehouse.command('sync').argument('[slugs...]').description('Load fresh data from connected warehouse sources').option('--verbose', 'show the loader log').action(write('warehouse sync', async (slugs, opts) => {
    const config = readConfig();
    const db = await openDb();
    try {
        await migrate(db);
        const record = async (r, startedAt) => {
            await db.query(`INSERT INTO meta_sync_run (run_id, source, started_at, finished_at, status, rows_written, detail, code) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`, [randomUUID(), r.source, startedAt, new Date().toISOString(), r.status, r.rows, r.detail ?? null, r.code ?? null]);
        };
        const results = await syncSources(slugs, { verbose: opts.verbose, record });
        const failed = results.filter((r) => r.status === 'failed');
        if (failed.length)
            process.exitCode = 1;
        emit(format(), { database: config.database.kind, results }, () => results.map((r) => r.status === 'ok' ? `ok      ${r.source}: ${r.rows} rows${r.tables ? ` (${Object.entries(r.tables).map(([t, n]) => `${t} ${n}`).join(', ')})` : ''}` : `failed  ${r.source}: ${r.detail}${r.code ? ` (${r.code})` : ''}`).join('\n'));
    }
    finally {
        await db.close();
    }
}));
warehouse.command('schema').argument('[slug]').description('Tables and columns the warehouse holds, each column marked personal or not').action(run(async (slug) => {
    const config = readConfig();
    let cols;
    if (config.database.kind === 'local')
        cols = await duckSchema(slug);
    else {
        const db = await openDb();
        try {
            const rows = await db.query(`SELECT table_schema, table_name, column_name, data_type FROM information_schema.columns WHERE table_schema LIKE 'src\_%' AND table_schema NOT LIKE '%\_staging' AND column_name NOT LIKE '\_dlt%' AND table_name NOT LIKE '\_dlt%' ${slug ? 'AND table_schema = $1' : ''} ORDER BY 1, 2, ordinal_position`, slug ? [datasetFor(slug)] : []);
            cols = markColumns(rows.map((r) => ({ schema: String(r.table_schema), table: String(r.table_name), column: String(r.column_name), type: String(r.data_type) }))).map(({ kind: _kind, ...c }) => c);
        }
        finally {
            await db.close();
        }
    }
    // JSON: one object per column, the same shape as cosmic schema. Text: one line per column.
    const grouped = {};
    for (const c of cols)
        (grouped[`${c.schema}.${c.table}`] ??= []).push({ column: c.column, type: c.type, personal: c.personal, freeText: c.freeText });
    emit(format(), grouped, () => Object.keys(grouped).length ? Object.entries(grouped).map(([t, c]) => `${t}\n  ${c.map((x) => `${x.column} ${x.type}${x.personal ? ' (personal)' : ''}`).join('\n  ')}`).join('\n\n') : 'Nothing loaded yet. Run cosmic warehouse sync');
}));
warehouse.command('scrub').description('Empty personal columns that an older version stored. Shows counts first; --confirm applies').option('--confirm', 'empty the columns. Without it nothing is changed').action(write('warehouse scrub', async (opts) => {
    const config = readConfig();
    const db = config.database.kind === 'postgres' ? await openDb() : null;
    try {
        const r = await scrubWarehouse({ confirm: Boolean(opts.confirm), db });
        if (r.totals.failed)
            process.exitCode = 1;
        emit(format(), r, () => [
            // Text shows what there is to do. The JSON lists every column that was looked at.
            (() => {
                const busy = r.tables.map((t) => ({ ...t, columns: t.columns.filter((c) => c.rows > 0 || c.status === 'blocked' || c.status === 'failed') })).filter((t) => t.columns.length);
                if (!busy.length)
                    return 'No stored personal values were found.';
                const words = (c) => c.status === 'blocked' ? 'left alone, it may not be empty' : c.status === 'failed' ? 'could not be changed' : `${c.rows} rows ${r.applied ? (c.action === 'rewrite' ? 'rewritten' : 'emptied') : c.action === 'rewrite' ? 'to rewrite' : 'to empty'}`;
                return busy.map((t) => `${t.table}\n${t.columns.map((c) => `  ${c.column}: ${words(c)} (${c.why === 'personal' ? 'personal' : 'free text'})`).join('\n')}`).join('\n\n');
            })(),
            r.note,
            `Next: ${r.next}`,
        ].join('\n\n'));
    }
    finally {
        await db?.close();
    }
}));
warehouse.command('query').argument('<sql>').description('Run one read-only SQL query across warehouse schemas, such as src_gorgias.tickets').action(run(async (sql) => {
    const config = readConfig();
    if (config.database.kind === 'local') {
        const r = await duckQuery(sql);
        emit(format(), r, () => `${JSON.stringify(r.rows, null, 2)}\n${r.rows.length} rows`);
        return;
    }
    const db = await openDb();
    try {
        const r = await runQuery(db, sql);
        emit(format(), r, () => `${JSON.stringify(r.rows, null, 2)}\n${r.rowCount} rows${r.truncated ? ' (capped)' : ''}`);
    }
    finally {
        await db.close();
    }
}));
warehouse.command('add-api').argument('<slug>').requiredOption('--spec <file>', 'JSON spec: name, credentials, params and a dlt rest_api config').description('Add any REST API as a source. See cosmic docs warehouse').action(run(async (slug, opts) => {
    const r = addCustomSource(slug, opts.spec);
    emit(format(), r, () => `Added ${slug}.\nNext: ${r.next}`);
}));
program.command('provision').description('Create a managed database in your own cloud account').argument('<provider>', 'neon')
    .requiredOption('--key-env <name>', 'environment variable holding your Neon API key')
    .option('--name <name>', 'project name', 'lifecycle')
    .option('--region <id>', 'Neon region', 'aws-us-east-2')
    .option('--yes', 'create it. Without this, only prints the plan')
    .action(write('provision', async (provider, opts) => {
    if (provider !== 'neon')
        throw new CliError(`Unsupported provider ${provider}.`, 'cosmic provision neon --key-env NEON_API_KEY', 'bad_provider');
    if (!opts.yes) {
        const plan = neonPlan(opts.name, opts.region);
        emit(format(), plan, () => ['This would create:', ...plan.creates.map((c) => `  ${c}`), `Cost: ${plan.cost}`, 'Nothing was created. Add --yes to go ahead.'].join('\n'));
        return;
    }
    const key = process.env[opts.keyEnv];
    if (!key)
        throw new CliError(`${opts.keyEnv} is empty.`, `export ${opts.keyEnv}=your_neon_api_key`, 'missing_secret');
    const p = await provisionNeon(key, opts.name, opts.region);
    // The connection string is a secret: it goes to the keychain and is never printed.
    process.env.LIFECYCLE_PROVISIONED_URL = p.uri;
    try {
        await init({ databaseUrlEnv: 'LIFECYCLE_PROVISIONED_URL' });
    }
    catch (e) {
        if (e instanceof CliError && e.code === 'no_keychain')
            throw new CliError('Created the Neon project, but there is no keychain here to store its connection string.', 'Copy the connection string from the Neon console into LIFECYCLE_DATABASE_URL, then cosmic init --database-url-env LIFECYCLE_DATABASE_URL', 'no_keychain');
        throw e;
    }
    finally {
        delete process.env.LIFECYCLE_PROVISIONED_URL;
    }
    emit(format(), { provider, projectId: p.projectId, region: p.region, database: 'postgres' }, () => `Created Neon project ${p.projectId} in ${p.region} and set it as this CLI's database.\nNext: cosmic sync, then cosmic deploy --repo OWNER/NAME`);
}));
program.command('status').description('One-screen summary: setup, sources, trust, the daily sync and updates').action(run(async () => {
    let config = null;
    try {
        config = readConfig();
    }
    catch {
        config = null;
    }
    const db = config ? await openDb().catch(() => null) : null;
    try {
        const sources = await sourceStatus(config, (slug) => Boolean(getSecret(SECRET_FOR[slug])), db);
        const trust = db ? await trustLine(db).catch(() => null) : null;
        const update = await checkForUpdate();
        const checklist = await loadChecklist(db, config);
        const shopifyExport = db ? await exportProgress(db) : null;
        const out = { version: VERSION, setUp: Boolean(config), database: config?.database.kind ?? null, sources, trust, deployRepo: config?.deploy?.repo ?? null, update, checklist, shopifyExport };
        emit(format(), out, () => [
            `lifecycle ${VERSION}${update.newer ? `  (update available: ${update.latest}. To get it, ${UPDATE_HINT})` : ''}`,
            config ? `Database: ${config.database.kind}` : 'Not set up. Run cosmic init, or follow cosmic docs quickstart',
            ...sources.map((s) => `${s.connected ? 'connected    ' : 'not connected'} ${s.name}${s.lastSync ? `, last sync ${s.lastSync.slice(0, 16).replace('T', ' ')}` : ''}`),
            trust ? `Trust: ${trust.line}` : '',
            shopifyExport?.state === 'running' ? `Shopify order export: ${shopifyExport.ordersExported}${shopifyExport.ordersExpected ? ` of about ${shopifyExport.ordersExpected}` : ''} orders so far. The next sync picks it up.` : '',
            `Daily sync: ${config?.deploy?.repo ?? 'not deployed. cosmic deploy --repo OWNER/NAME'}`,
            ...(checklist.done < checklist.total ? checklistLines(checklist) : []),
        ].filter(Boolean).join('\n'));
    }
    finally {
        await db?.close();
    }
}));
program.command('demo').description('See what each check does, on an example. No keys needed').option('--html <file>', 'also write the example report (store demo only)').option('--type <type>', `which demo: ${DEMO_TYPES.join(', ')}. Default: the one for this workspace's type`).action(run(async (opts) => {
    const mark = { pass: 'PASS', warn: 'WARN', fail: 'FAIL', skipped: 'SKIP' };
    const kind = opts.type ? DEMO_TYPES.includes(opts.type) ? opts.type : demoFor(assertType(opts.type)) : demoFor(readWorkspace().type);
    if (kind !== 'shopify') {
        const d = await runTypeDemo(kind);
        emit(format(), d, () => {
            const first = d.broken.checks.find((c) => c.status === 'fail');
            return [
                DEMO_BANNER, '',
                kind === 'saas' ? '1. A Stripe sync loses 6 charges without any error. Reconcile catches it:' : '1. A HubSpot sync misses 12 deals without any error. Reconcile catches it:',
                `   ${first ? `${mark[first.status]} ${first.detail}` : 'No check failed.'}`, '',
                '2. After a clean sync, the checks run against the source of truth:',
                ...d.fixed.checks.filter((c) => c.status !== 'skipped').map((c) => `   ${mark[c.status]} ${c.name}${c.status === 'warn' ? `: ${c.detail}` : ''}`), '',
                `3. ${kind === 'saas' ? 'SaaS' : 'B2B'} metrics, last 90 days. ${d.trust.line}`,
                ...d.metrics.map((m) => `   ${m.title}: ${formatValue(m.unit, m.value)}`), '',
                ...(d.bySource.length ? ['4. Pipeline created by original source:', ...d.bySource.map((r) => `   ${r.source}: ${r.deals} deals, ${formatValue('usd', r.pipeline)}`), ''] : []),
                // The type asked for, so ecommerce, agency or creator are suggested as themselves, not as the sample shown.
                ...demoNext(opts.type && isWorkspaceType(opts.type) ? opts.type : kind),
            ].join('\n');
        });
        return;
    }
    const d = await runDemo({ html: opts.html, write: writeHtml });
    emit(format(), d, () => {
        const lost = d.broken.checks.find((c) => c.name === 'orders_complete');
        return [
            DEMO_BANNER, '',
            '1. A sync loses 14 orders without any error. Reconcile catches it:',
            `   ${mark[lost.status]} ${lost.detail}`, '',
            '2. After a clean sync, the checks pass:',
            ...d.fixed.checks.filter((c) => c.status !== 'skipped').map((c) => `   ${mark[c.status]} ${c.name}`), '',
            `3. Revenue per flow. ${d.revenue.trust.line}`,
            ...d.revenue.flows.map((f) => `   ${f.name}: $${f.revenuePerRecipient.toFixed(2)} per recipient`), '',
            `4. Flow audit found ${d.audit.findings.length} things to fix. The top three:`,
            ...d.audit.findings.slice(0, 3).map((f) => `   [${f.severity}] ${f.title}`), '',
            ...demoNext(opts.type && isWorkspaceType(opts.type) ? opts.type : 'shopify'),
        ].join('\n');
    });
}));
program.command('doctor').description('Check keys, connections and sync age').action(run(async () => {
    const r = await doctor();
    emit(format(), r, () => r.checks.map((c) => `${c.ok ? 'OK ' : 'NO '} ${c.name}: ${c.detail}${c.next ? `\n    Next: ${c.next}` : ''}`).join('\n'));
    if (!r.healthy)
        process.exitCode = 1;
}));
program.command('docs').argument('[topic]', `one of: ${Object.keys(DOCS).join(', ')}`).description('Read the built-in docs. With no topic, lists the topics').action(run(async (topic) => {
    if (!topic) {
        const topics = [...new Set([...Object.keys(DOC_TOPICS), ...Object.keys(DOCS)])].filter((t) => t in DOCS).map((t) => ({ topic: t, about: DOC_TOPICS[t] ?? '' }));
        emit(format(), { topics }, () => ['Topics. Read one with cosmic docs TOPIC:', ...topics.map((t) => `  ${t.topic.padEnd(16)}${t.about}`), '', 'New here? cosmic docs quickstart'].join('\n'));
        return;
    }
    const doc = DOCS[topic];
    if (!doc)
        throw new CliError(`No doc named ${topic}.`, 'cosmic docs commands');
    emit(format(), { topic, doc }, () => doc);
}));
// FU-10: a group typed alone, such as cosmic cloud, shows its commands and exits 0. A mistyped one still fails.
// sources is left out: cosmic sources runs sources list.
for (const g of [cloud, workspaceCmd, connect, clickhouse, metrics, costs, report, segments, kits, skills, notes, wins, jobs, configCmd, secretsCmd, tools, files, warehouse]) {
    g.allowExcessArguments().action(run(async (_opts, cmd) => {
        if (cmd.args.length)
            throw new CliError(`Unknown ${g.name()} command: ${cmd.args[0]}.`, `cosmic ${g.name()} --help`, 'bad_value');
        g.help();
    }));
}
// Bare cosmic: where to start, then the full help, exit 0.
const START_HERE = [
    'Start here:',
    '  cosmic demo                   See every check work on an example. No keys needed.',
    '  cosmic docs quickstart        Three steps to your own numbers.',
    '  cosmic init --type shopify    Set up this machine (or ecommerce, saas, b2b, agency, creator).',
    `  Or paste into Claude Code, Cursor or Codex: "${AGENT_PROMPT}"`,
].join('\n');
if (process.argv.length <= 2) {
    console.log(`${START_HERE}\n`);
    program.help();
}
await program.parseAsync();
