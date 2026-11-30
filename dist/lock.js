import { linkSync, mkdirSync, openSync, closeSync, readFileSync, renameSync, rmSync, statSync, writeSync } from 'node:fs';
import { join } from 'node:path';
import { appHome } from './paths.js';
import { readRawConfig } from './config.js';
import { CliError } from './errors.js';
// One process per home folder. The local database is a PGlite folder, and two
// processes with it open at once corrupt each other, readers included: each runs
// its own Postgres on the same files. Every open of the local store takes this
// lock (see openDb), waits a short while for the holder, then fails with code `busy`.
//
// The lock is a file holding the holder's process id. A lock whose process is
// gone is cleared, so a crash or Ctrl+C never blocks the next run.
export const lockPath = () => join(appHome(), 'write.lock');
const DEFAULT_WAIT_MS = 10_000;
// A lock this old is treated as abandoned even if its process id is alive again
// under another program. No write command runs for half a day.
const MAX_AGE_MS = 12 * 60 * 60 * 1000;
export function lockWaitMs(env = process.env) {
    const n = Number(env.LIFECYCLE_LOCK_WAIT_MS);
    return env.LIFECYCLE_LOCK_WAIT_MS !== undefined && Number.isFinite(n) && n >= 0 ? n : DEFAULT_WAIT_MS;
}
// A Postgres store does its own locking, so only a local store (or one not set up yet) needs the file.
export function lockNeeded() {
    try {
        return readRawConfig()?.database?.kind !== 'postgres';
    }
    catch {
        return true;
    }
}
export function readLock(path = lockPath()) {
    try {
        const raw = JSON.parse(readFileSync(path, 'utf8'));
        if (typeof raw?.pid !== 'number')
            return null;
        return { pid: raw.pid, command: String(raw.command ?? ''), startedAt: String(raw.startedAt ?? '') };
    }
    catch {
        return null;
    }
}
function alive(pid) {
    try {
        process.kill(pid, 0);
        return true;
    }
    catch (e) {
        // EPERM means the process exists but belongs to someone else.
        return e.code === 'EPERM';
    }
}
function isStale(info) {
    if (!info) {
        // Unreadable: either half written this instant, or left behind. Give a writer a moment.
        try {
            return Date.now() - statSync(lockPath()).mtimeMs > 2000;
        }
        catch {
            return false;
        }
    }
    if (!alive(info.pid))
        return true;
    const age = Date.now() - Date.parse(info.startedAt);
    return Number.isFinite(age) && age > MAX_AGE_MS;
}
// Moves a stale lock aside rather than deleting it in place, so two processes
// clearing the same stale lock cannot delete each other's fresh one.
function clearStale(judged) {
    const aside = `${lockPath()}.stale-${process.pid}-${Date.now()}`;
    try {
        renameSync(lockPath(), aside);
    }
    catch {
        return;
    }
    let moved = null;
    try {
        const raw = JSON.parse(readFileSync(aside, 'utf8'));
        moved = typeof raw?.pid === 'number' ? raw : null;
    }
    catch {
        moved = null;
    }
    if (moved && (!judged || moved.pid !== judged.pid || moved.startedAt !== judged.startedAt) && alive(moved.pid)) {
        // Someone took the lock between our look and our move. Put it back.
        try {
            linkSync(aside, lockPath());
        }
        catch {
            // A third process holds it now; the moved holder will find out on release.
        }
    }
    rmSync(aside, { force: true });
}
function tryCreate(command) {
    mkdirSync(appHome(), { recursive: true, mode: 0o700 });
    let fd;
    try {
        fd = openSync(lockPath(), 'wx', 0o600);
    }
    catch (e) {
        if (e.code === 'EEXIST')
            return false;
        throw e;
    }
    try {
        writeSync(fd, JSON.stringify({ pid: process.pid, command, startedAt: new Date().toISOString() }));
    }
    finally {
        closeSync(fd);
    }
    return true;
}
// Nesting is counted per store (lock file), so holding one store never lets this
// process open another store, such as a rollup across workspaces, without its lock.
const depths = new Map();
let exitHook = false;
function release(path) {
    const depth = depths.get(path) ?? 0;
    if (depth === 0)
        return;
    if (depth > 1)
        return void depths.set(path, depth - 1);
    depths.delete(path);
    if (readLock(path)?.pid === process.pid)
        rmSync(path, { force: true });
}
function held(path) {
    depths.set(path, (depths.get(path) ?? 0) + 1);
    if (!exitHook) {
        exitHook = true;
        // process.exit() inside a command skips finally blocks; this still frees the lock.
        process.on('exit', () => {
            for (const p of depths.keys())
                if (readLock(p)?.pid === process.pid)
                    rmSync(p, { force: true });
        });
    }
    let done = false;
    return () => {
        if (done)
            return;
        done = true;
        release(path);
    };
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
export function busyError(info) {
    const who = info ? ` (${info.command || 'a command'}, started ${info.startedAt.slice(11, 19)} UTC, process ${info.pid})` : '';
    return new CliError(`Another lifecycle command has this store open${who}.`, 'Wait for it to finish, then run this again. An MCP server or dashboard lets go within a second of its last answer.', 'busy');
}
// Takes the lock without waiting. Returns the release function, or null when someone else holds it.
export function tryWriteLock(command, opts = {}) {
    if (!opts.force && !lockNeeded())
        return () => { };
    const path = lockPath();
    if ((depths.get(path) ?? 0) > 0)
        return held(path);
    if (tryCreate(command))
        return held(path);
    const info = readLock();
    if (isStale(info)) {
        clearStale(info);
        if (tryCreate(command))
            return held(path);
    }
    return null;
}
// Takes the lock, waiting up to waitMs (default 10 seconds, LIFECYCLE_LOCK_WAIT_MS) for the holder to finish.
export async function acquireWriteLock(command, opts = {}) {
    const waitMs = opts.waitMs ?? lockWaitMs();
    const pollMs = opts.pollMs ?? 100;
    const deadline = Date.now() + waitMs;
    for (;;) {
        const got = tryWriteLock(command, opts);
        if (got)
            return got;
        if (Date.now() >= deadline)
            throw busyError(readLock());
        await sleep(Math.min(pollMs, Math.max(1, deadline - Date.now())));
    }
}
export async function withWriteLock(command, fn, opts = {}) {
    const done = await acquireWriteLock(command, opts);
    try {
        return await fn();
    }
    finally {
        done();
    }
}
