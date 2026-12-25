import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { randomBytes } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { appHome, ensureHome } from './paths.js';
import { CliError } from './errors.js';
// Third cloud-computer job: collect competitor pages and ads for the COO.
// The CLI drafts the collection, waits for an explicit approver, then runs a local
// fixture-backed browser simulation on test_brand (Northwind). Nothing here opens
// a network connection or visits a live competitor site.
export const COLLECT_BRAND = 'test_brand';
export const COLLECT_DISPLAY_NAME = 'Northwind';
export const COLLECT_SURFACES = ['pages', 'ads'];
export const COLLECT_STATES = ['awaiting_approval', 'running', 'completed', 'cancelled'];
const JOB_ID = /^collect_[a-f0-9]{8}$/;
const TEXT_MAX = 200;
const APPROVER = /^[A-Za-z0-9][A-Za-z0-9._@-]{0,79}$/;
const DRAFT_NEXT = 'cosmic collect draft --competitor SLUG_OR_DOMAIN';
export const collectDir = () => join(appHome(), 'cloud-collect');
export const collectJobsPath = () => join(collectDir(), 'jobs.json');
const fixturePath = () => join(dirname(fileURLToPath(import.meta.url)), '..', 'test', 'fixtures', 'cloud-collect', 'test_brand.json');
export function recordingUrlFor(id) {
    return `fixture://test_brand/cloud-collect/${id}`;
}
function isCollectState(v) {
    return typeof v === 'string' && COLLECT_STATES.includes(v);
}
function isCollectSurface(v) {
    return typeof v === 'string' && COLLECT_SURFACES.includes(v);
}
function cleanText(raw, label, next) {
    if (typeof raw !== 'string')
        throw new CliError(`${label} is required.`, next, 'bad_value');
    const text = raw.replace(/[\u0000-\u001f\u007f-\u009f]+/g, ' ').trim();
    if (!text)
        throw new CliError(`${label} is required.`, next, 'bad_value');
    if (text.length > TEXT_MAX)
        throw new CliError(`${label} is at most ${TEXT_MAX} characters.`, next, 'bad_value');
    return text;
}
function readJsonFile(path, fallback, bad) {
    if (!existsSync(path))
        return fallback;
    try {
        return JSON.parse(readFileSync(path, 'utf8'));
    }
    catch {
        throw new CliError(bad, 'Fix or delete the file, then run the command again.', 'bad_value');
    }
}
function writeJsonFile(path, data) {
    ensureHome();
    mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
    const tmp = `${path}.${process.pid}.tmp`;
    writeFileSync(tmp, JSON.stringify(data, null, 2) + '\n', { mode: 0o600 });
    renameSync(tmp, path);
}
export function loadTestBrandCollectFixture() {
    const path = fixturePath();
    if (!existsSync(path))
        throw new CliError('The test_brand collect fixture is missing.', 'Keep test/fixtures/cloud-collect/test_brand.json in the repo.', 'missing_file');
    const data = readJsonFile(path, { brand: '', displayName: '', competitors: {} }, 'The test_brand collect fixture is not valid JSON.');
    if (data.brand !== COLLECT_BRAND || data.displayName !== COLLECT_DISPLAY_NAME) {
        throw new CliError('The collect fixture is not the test_brand Northwind fixture.', 'Use test/fixtures/cloud-collect/test_brand.json.', 'bad_value');
    }
    return data;
}
function normalizeCompetitorKey(raw) {
    return raw
        .trim()
        .toLowerCase()
        .replace(/^https?:\/\//, '')
        .replace(/^www\./, '')
        .replace(/\/.*$/, '');
}
export function resolveCompetitor(raw) {
    const input = cleanText(raw, 'A competitor slug or domain', DRAFT_NEXT);
    const key = normalizeCompetitorKey(input);
    const fixture = loadTestBrandCollectFixture();
    const bySlug = fixture.competitors[key];
    if (bySlug)
        return bySlug;
    const match = Object.values(fixture.competitors).find((row) => row.slug === key || row.domain === key);
    if (!match) {
        throw new CliError(`No test_brand fixture competitor matches ${input}.`, 'Use a competitor from the test_brand fixture, such as harbor-pine or harborpine.example.', 'unknown_competitor');
    }
    return match;
}
export function parseSurfaces(raw) {
    if (raw === undefined || raw === null)
        return [...COLLECT_SURFACES];
    const parts = Array.isArray(raw)
        ? raw.flatMap((item) => String(item).split(','))
        : String(raw).split(',');
    const tokens = parts.map((part) => part.trim().toLowerCase()).filter(Boolean);
    if (!tokens.length)
        throw new CliError('Surfaces must name pages, ads, or both.', `${DRAFT_NEXT} --surfaces pages,ads`, 'bad_value');
    const surfaces = [];
    for (const token of tokens) {
        if (!isCollectSurface(token)) {
            throw new CliError(`Unknown collect surface ${token}.`, 'Use --surfaces pages,ads or --surfaces pages or --surfaces ads.', 'bad_value');
        }
        if (!surfaces.includes(token))
            surfaces.push(token);
    }
    return surfaces;
}
function readJobs() {
    const data = readJsonFile(collectJobsPath(), { jobs: [] }, `cloud-collect jobs are not valid JSON: ${collectJobsPath()}`);
    return Array.isArray(data?.jobs) ? data.jobs.filter((j) => j && typeof j.id === 'string') : [];
}
function writeJobs(jobs) {
    writeJsonFile(collectJobsPath(), { jobs });
}
function saveJob(job) {
    const jobs = readJobs();
    const at = jobs.findIndex((j) => j.id === job.id);
    if (at >= 0)
        jobs[at] = job;
    else
        jobs.push(job);
    writeJobs(jobs);
}
export function assertCollectId(id) {
    if (!JOB_ID.test(id))
        throw new CliError('That is not a collect job id.', 'cosmic collect status ID', 'bad_value');
}
export function loadCollectJob(id) {
    assertCollectId(id);
    const job = readJobs().find((j) => j.id === id);
    if (!job)
        throw new CliError(`No collect job ${id} in this workspace.`, DRAFT_NEXT, 'not_found');
    if (!isCollectState(job.status))
        throw new CliError(`Collect job ${id} has an unknown status.`, 'cosmic collect status ID', 'bad_value');
    return job;
}
function newJobId(existing) {
    for (let i = 0; i < 8; i++) {
        const id = `collect_${randomBytes(4).toString('hex')}`;
        if (!existing.some((j) => j.id === id))
            return id;
    }
    throw new CliError('Could not allocate a collect job id.', 'Run cosmic collect draft again.', 'error');
}
function assertBrand(brand) {
    if (brand !== COLLECT_BRAND) {
        throw new CliError(`This collect job only runs on the ${COLLECT_BRAND} fixture (${COLLECT_DISPLAY_NAME}).`, `cosmic collect draft --brand ${COLLECT_BRAND} --competitor SLUG`, 'not_test_brand');
    }
}
// Draft records the collection and stops. It never opens a browser and never reads competitor pages.
export function draftCollect(input) {
    const brand = (input.brand ?? COLLECT_BRAND).trim() || COLLECT_BRAND;
    assertBrand(brand);
    const competitor = resolveCompetitor(input.competitor);
    const surfaces = parseSurfaces(input.surfaces);
    const now = (input.now ?? new Date()).toISOString();
    const job = {
        id: newJobId(readJobs()),
        brand: COLLECT_BRAND,
        displayName: COLLECT_DISPLAY_NAME,
        competitor: competitor.slug,
        competitorInput: cleanText(input.competitor, 'A competitor slug or domain', DRAFT_NEXT),
        surfaces,
        createdAt: now,
        status: 'awaiting_approval',
        approvedBy: null,
        approvedAt: null,
        cancelledAt: null,
        cancelReason: null,
        startedAt: null,
        completedAt: null,
        steps: [],
        brief: null,
        recordingUrl: null,
    };
    saveJob(job);
    return job;
}
function requireApproval(job) {
    if (!job.approvedBy || !job.approvedAt) {
        throw new CliError('This collection cannot run without approval metadata.', `cosmic collect approve ${job.id} --by NAME`, 'not_approved');
    }
}
function step(n, action, detail, at) {
    return { n, action, detail, at };
}
function checked(value, source, checkStatus) {
    return { value, source, checkStatus };
}
function pagePrice(page, competitor) {
    const source = `fixture://test_brand/cloud-collect/${competitor}/pages/${page.kind}`;
    if (page.price === null || page.price === undefined || page.price === '') {
        return checked(null, source, 'held');
    }
    return checked(page.price, source, 'checked');
}
function compileBrief(job, competitor) {
    const wantPages = job.surfaces.includes('pages');
    const wantAds = job.surfaces.includes('ads');
    const pagesCollected = wantPages
        ? competitor.pages.map((page) => ({
            url: page.url,
            kind: page.kind,
            headline: page.headline,
            offer: page.offer,
            price: pagePrice(page, competitor.slug),
            snapshotUrl: `${recordingUrlFor(job.id)}/pages/${page.kind}`,
        }))
        : [];
    const adsCollected = wantAds
        ? competitor.ads.map((ad) => ({
            id: ad.id,
            platform: ad.platform,
            hook: ad.hook,
            angle: ad.angle,
            cta: ad.cta,
            daysActive: checked(ad.daysActive, `fixture://test_brand/cloud-collect/${competitor.slug}/ads/${ad.id}`, 'checked'),
            evidenceUrl: `${recordingUrlFor(job.id)}/ads/${ad.id}`,
        }))
        : [];
    const angles = [...new Set((wantAds ? competitor.ads.map((ad) => ad.angle) : competitor.pages.map((page) => page.headline)).filter(Boolean))];
    const pageCount = wantPages
        ? checked(pagesCollected.length, `fixture://test_brand/cloud-collect/${competitor.slug}/pages`, 'checked')
        : checked(0, 'pages surface was not requested', 'held');
    const adCount = wantAds
        ? checked(adsCollected.length, `fixture://test_brand/cloud-collect/${competitor.slug}/ads`, 'checked')
        : checked(0, 'ads surface was not requested', 'held');
    return {
        competitor: {
            slug: competitor.slug,
            domain: competitor.domain,
            name: competitor.name,
            summary: competitor.summary,
        },
        pagesCollected,
        adsCollected,
        topMessagingAngles: angles,
        checkedNumbers: {
            pageCount,
            adCount,
            prices: pagesCollected.map((page) => page.price),
            daysActive: adsCollected.map((ad) => ad.daysActive),
        },
    };
}
// The only execution path. It refuses to run unless approvedBy and approvedAt are both set.
export function executeApprovedCollect(job, now = new Date()) {
    requireApproval(job);
    if (job.status !== 'running' && job.status !== 'awaiting_approval') {
        throw new CliError(`Collect job ${job.id} is ${job.status}, so it cannot run.`, `cosmic collect status ${job.id}`, 'bad_state');
    }
    const at = now.toISOString();
    const competitor = resolveCompetitor(job.competitor);
    const steps = [
        step(1, 'open_browser_session', `Opened a local browser session for ${COLLECT_DISPLAY_NAME} competitor collection.`, at),
    ];
    let n = 2;
    if (job.surfaces.includes('pages')) {
        steps.push(step(n++, 'visit_competitor_pages', `Visited ${competitor.pages.length} fixture pages for ${competitor.name}.`, at));
        steps.push(step(n++, 'capture_page_snapshots', `Captured ${competitor.pages.length} page snapshots for ${competitor.slug}.`, at));
    }
    if (job.surfaces.includes('ads')) {
        steps.push(step(n++, 'open_ad_library', `Opened the fixture ad library for ${competitor.name}.`, at));
        steps.push(step(n++, 'capture_active_ads', `Captured ${competitor.ads.length} active ads for ${competitor.slug}.`, at));
    }
    const brief = compileBrief(job, competitor);
    steps.push(step(n, 'compile_coo_brief', `Compiled the COO brief for ${competitor.name}.`, at));
    const done = {
        ...job,
        status: 'completed',
        startedAt: job.startedAt ?? at,
        completedAt: at,
        steps,
        brief,
        recordingUrl: recordingUrlFor(job.id),
    };
    saveJob(done);
    return done;
}
export function approveCollect(id, by, now = new Date()) {
    const job = loadCollectJob(id);
    if (job.status !== 'awaiting_approval') {
        throw new CliError(`Collect job ${id} is ${job.status}, so it cannot be approved.`, `cosmic collect status ${id}`, 'bad_state');
    }
    const approver = typeof by === 'string' ? by.trim() : '';
    if (!approver)
        throw new CliError('Approving a collection needs --by NAME.', `cosmic collect approve ${id} --by NAME`, 'not_approved');
    if (!APPROVER.test(approver))
        throw new CliError('An approver name is letters, numbers, dots, underscores, @ or dashes.', `cosmic collect approve ${id} --by NAME`, 'bad_value');
    const approvedAt = now.toISOString();
    const running = { ...job, status: 'running', approvedBy: approver, approvedAt, startedAt: approvedAt };
    saveJob(running);
    return executeApprovedCollect(running, now);
}
export function cancelCollect(id, reason, now = new Date()) {
    const job = loadCollectJob(id);
    switch (job.status) {
        case 'awaiting_approval': {
            const text = typeof reason === 'string' ? reason.replace(/[\u0000-\u001f\u007f-\u009f]+/g, ' ').trim() : '';
            if (text.length > TEXT_MAX)
                throw new CliError(`A cancel reason is at most ${TEXT_MAX} characters.`, `cosmic collect cancel ${id}`, 'bad_value');
            const cancelled = {
                ...job,
                status: 'cancelled',
                cancelledAt: now.toISOString(),
                cancelReason: text || null,
            };
            saveJob(cancelled);
            return cancelled;
        }
        case 'completed':
            throw new CliError(`Collect job ${id} is already completed, so it cannot be cancelled.`, `cosmic collect status ${id}`, 'bad_state');
        case 'cancelled':
            throw new CliError(`Collect job ${id} is already cancelled.`, `cosmic collect status ${id}`, 'bad_state');
        case 'running':
            throw new CliError(`Collect job ${id} is running, so it cannot be cancelled.`, `cosmic collect status ${id}`, 'bad_state');
        default: {
            const never = job.status;
            throw new CliError(`Collect job ${id} is ${never}.`, `cosmic collect status ${id}`, 'bad_state');
        }
    }
}
export function collectStatusView(job) {
    return {
        id: job.id,
        status: job.status,
        brand: job.brand,
        displayName: job.displayName,
        competitor: job.competitor,
        competitorInput: job.competitorInput,
        surfaces: job.surfaces,
        createdAt: job.createdAt,
        approvedBy: job.approvedBy,
        approvedAt: job.approvedAt,
        cancelledAt: job.cancelledAt,
        cancelReason: job.cancelReason,
        startedAt: job.startedAt,
        completedAt: job.completedAt,
        stepCount: job.steps.length,
        steps: job.steps,
        recordingUrl: job.recordingUrl,
        brief: job.brief,
    };
}
function checkedLine(label, row) {
    const value = row.value === null ? 'held' : String(row.value);
    return `${label}: ${value} (source: ${row.source}; ${row.checkStatus})`;
}
export function collectText(job) {
    const lines = [
        `Job ${job.id} is ${job.status}.`,
        `Brand: ${job.brand} (${job.displayName})`,
        `Competitor: ${job.competitor}`,
        `Surfaces: ${job.surfaces.join(', ')}`,
        `Created: ${job.createdAt}`,
        job.approvedBy && job.approvedAt ? `Approved by: ${job.approvedBy} at ${job.approvedAt}` : 'Approval: none',
        job.cancelledAt ? `Cancelled: ${job.cancelledAt}${job.cancelReason ? ` (${job.cancelReason})` : ''}` : null,
        `Steps: ${job.steps.length}`,
        ...job.steps.map((s) => `  ${s.n}. ${s.action}: ${s.detail}`),
        job.recordingUrl ? `Recording: ${job.recordingUrl}` : 'Recording: none',
    ];
    if (job.brief) {
        const brief = job.brief;
        lines.push('', 'COO brief', `Competitor: ${brief.competitor.name} (${brief.competitor.domain})`, brief.competitor.summary, checkedLine('Pages collected', brief.checkedNumbers.pageCount), ...brief.pagesCollected.map((page) => `  ${page.url} | ${page.headline} | ${page.offer} | ${checkedLine('price', page.price)} | snapshot ${page.snapshotUrl}`), checkedLine('Ads collected', brief.checkedNumbers.adCount), ...brief.adsCollected.map((ad) => `  ${ad.id} | ${ad.platform} | ${ad.hook} | ${ad.cta} | ${checkedLine('days active', ad.daysActive)} | evidence ${ad.evidenceUrl}`), `Top messaging angles: ${brief.topMessagingAngles.join('; ') || 'none'}`);
    }
    if (job.status === 'awaiting_approval')
        lines.push(`Next: cosmic collect approve ${job.id} --by NAME`);
    return lines.filter((line) => line !== null).join('\n');
}
