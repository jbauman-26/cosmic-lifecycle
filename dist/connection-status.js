import { getSecret } from './secrets.js';
import { ALL_NATIVE, sourceStatus } from './sources-catalog.js';
import { NATIVE_SECRETS } from './native.js';
import { SECRET_FOR } from './checklist.js';
// Exit 3 matches verdict and reconcile: the command finished, and a source is held.
export const AUTH_HELD_EXIT = 3;
const AUTH_HOLD = ['missing', 'expired', 'revoked', 'permission'];
export const authHeld = (status) => AUTH_HOLD.includes(status);
const SKIP_SECRETS = new Set(['shopify-customer-key', 'klaviyo-write-key']);
export function requiredSecrets(slug) {
    const names = NATIVE_SECRETS[slug];
    if (!names)
        return SECRET_FOR[slug] ? [SECRET_FOR[slug]] : [];
    return names.filter((n) => !SKIP_SECRETS.has(n));
}
export function hasRequiredKeys(slug) {
    const names = requiredSecrets(slug);
    if (!names.length)
        return Boolean(SECRET_FOR[slug] && getSecret(SECRET_FOR[slug]));
    return names.every((n) => Boolean(getSecret(n)));
}
function configured(config, slug) {
    if (!config)
        return false;
    if (config[slug])
        return true;
    const piped = config.pipeline?.sources?.[slug];
    return Boolean(piped);
}
function piped(config, slug) {
    return Boolean(config?.pipeline?.sources?.[slug]);
}
export function authFromLastRun(code, detail, status) {
    const text = `${code ?? ''} ${detail ?? ''}`.toLowerCase();
    if (code === 'key_rejected' || /\b401\b/.test(text) || /key was rejected|refused the saved key/.test(text)) {
        if (/revok/.test(text))
            return { status: 'revoked', reason: detail?.trim() || 'The saved key was revoked.' };
        return { status: 'expired', reason: detail?.trim() || 'The saved key was refused. It has expired or was revoked.' };
    }
    if (code === 'scope_denied' || (code ?? '').endsWith('_permission') || /\b403\b/.test(text) || /permission|scope/.test(text)) {
        return { status: 'permission', reason: detail?.trim() || 'The saved key lacks a read permission this source needs.' };
    }
    if (status === 'failed' && /expir/.test(text)) {
        return { status: 'expired', reason: detail?.trim() || 'The saved key has expired.' };
    }
    return null;
}
function clock(iso) {
    return iso ? iso.slice(0, 16).replace('T', ' ') : 'never';
}
function deltaText(delta) {
    if (delta === null)
        return 'none yet';
    if (delta === 0)
        return '0 unchanged';
    return delta > 0 ? `+${delta}` : String(delta);
}
// Last-synced and auth come first so a stale pull or a dead key is visible before the row count.
export function formatSourceCheck(s) {
    const auth = s.auth.reason ? `${s.auth.status}. ${s.auth.reason}` : s.auth.status;
    const rows = s.rows === null ? 'none' : String(s.rows);
    const state = s.held ? 'held         ' : s.connected ? 'connected    ' : 'not connected';
    return [
        `${state} ${s.name}`,
        `  last-synced ${clock(s.lastSynced)}  auth ${auth}`,
        `  rows ${rows}  delta ${deltaText(s.rowDelta)} since last sync`,
        ...(s.next ? [`  Next: ${s.next}`] : []),
    ].join('\n');
}
export function formatConnectionReport(rows, opts = {}) {
    const lines = rows.map(formatSourceCheck);
    if (opts.held || rows.some((s) => s.held)) {
        lines.push('', 'HOLD one or more sources. Refresh is held until the key or permission is restored.');
    }
    return lines.join('\n');
}
async function recentRuns(db) {
    const by = new Map();
    if (!db)
        return by;
    try {
        const rows = await db.query(`SELECT source, status, code, detail, rows_written, coalesce(finished_at, started_at) AS at
       FROM meta_sync_run
       WHERE status <> 'running'
       ORDER BY source, started_at DESC`);
        for (const r of rows) {
            const source = String(r.source);
            const list = by.get(source) ?? [];
            if (list.length >= 2)
                continue;
            list.push({
                source,
                status: String(r.status),
                code: r.code ? String(r.code) : null,
                detail: r.detail ? String(r.detail) : null,
                rows: Number(r.rows_written ?? 0),
                at: new Date(String(r.at)).toISOString(),
            });
            by.set(source, list);
        }
    }
    catch {
        // No sync table yet.
    }
    return by;
}
function checkFor(base, config, runs) {
    const last = runs[0];
    const prev = runs[1];
    const lastSynced = last?.at ?? base.lastSync;
    const rows = last ? last.rows : null;
    const previousRows = prev ? prev.rows : null;
    const rowDelta = last && prev ? last.rows - prev.rows : null;
    const isPiped = piped(config, base.slug);
    const isConfigured = configured(config, base.slug) || base.slug.startsWith('custom:') || base.slug.startsWith('pipeline:');
    let auth;
    if (!isConfigured && !base.connected) {
        auth = { status: 'not_connected', reason: null };
    }
    else if (!isPiped && !base.slug.startsWith('custom:') && !base.slug.startsWith('pipeline:') && !hasRequiredKeys(base.slug)) {
        const name = ALL_NATIVE.find((s) => s.slug === base.slug)?.name ?? base.name;
        auth = { status: 'missing', reason: `${name} key is missing.` };
    }
    else {
        auth = authFromLastRun(last?.code ?? null, last?.detail ?? null, last?.status ?? null) ?? { status: 'ok', reason: null };
    }
    const held = authHeld(auth.status);
    const next = held
        ? (auth.status === 'missing' ? (ALL_NATIVE.find((s) => s.slug === base.slug)?.connect ?? 'cosmic sources list') : 'cosmic doctor')
        : base.next;
    return {
        ...base,
        lastSync: lastSynced,
        lastStatus: last?.status ?? base.lastStatus,
        lastSynced,
        auth,
        rows,
        previousRows,
        rowDelta,
        held,
        next,
    };
}
export async function connectionStatus(config, db) {
    const base = await sourceStatus(config, (slug) => hasRequiredKeys(slug), db);
    const runs = await recentRuns(db);
    return base.map((s) => checkFor(s, config, runs.get(s.slug) ?? []));
}
export function heldSources(rows, only) {
    return rows.filter((s) => s.held && (!only?.length || only.includes(s.slug)));
}
export function missingAuthSources(rows, only) {
    return rows.filter((s) => s.auth.status === 'missing' && (!only?.length || only.includes(s.slug)));
}
