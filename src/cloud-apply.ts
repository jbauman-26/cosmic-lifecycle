import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { randomBytes } from 'node:crypto'
import { fileURLToPath } from 'node:url'
import { appHome, ensureHome } from './paths.js'
import { CliError } from './errors.js'

// Second cloud-computer job: apply a pre-approved change in a tool that has no API.
// The CLI drafts the change, waits for an explicit approver, then runs a local
// fixture-backed browser simulation on test_brand (Northwind). Nothing here opens
// a network connection or talks to a live account.

export const APPLY_BRAND = 'test_brand'
export const APPLY_DISPLAY_NAME = 'Northwind'
export const APPLY_TOOL = 'northwind-retail-portal'
export const APPLY_STATES = ['awaiting_approval', 'running', 'completed', 'cancelled', 'failed'] as const
export type ApplyState = (typeof APPLY_STATES)[number]

export type ApplyStepAction = 'open_tool' | 'verify_before' | 'apply_after' | 'verify_after'
export type ApplyStep = { n: number; action: ApplyStepAction; detail: string; at: string }
export type ApplyDiff = { field: string; before: string; after: string; changed: boolean; verified: boolean }

export type ApplyJob = {
  id: string
  brand: string
  displayName: string
  tool: string
  target: string
  action: string
  before: string
  after: string
  createdAt: string
  state: ApplyState
  approvedBy: string | null
  approvedAt: string | null
  cancelledAt: string | null
  cancelReason: string | null
  startedAt: string | null
  completedAt: string | null
  failedAt: string | null
  failReason: string | null
  steps: ApplyStep[]
  diff: ApplyDiff | null
  recordingUrl: string | null
}

type FixtureTarget = { label: string; field: string; value: string }
type FixtureTool = { title: string; hasApi: boolean; targets: Record<string, FixtureTarget> }
type FixtureFile = { brand: string; displayName: string; tools: Record<string, FixtureTool> }
type JobStore = { jobs: ApplyJob[] }
type PortalStore = { values: Record<string, string> }

const JOB_ID = /^apply_[a-f0-9]{8}$/
const TEXT_MAX = 200
const APPROVER = /^[A-Za-z0-9][A-Za-z0-9._@-]{0,79}$/

export const applyDir = () => join(appHome(), 'cloud-apply')
export const applyJobsPath = () => join(applyDir(), 'jobs.json')
export const applyPortalPath = () => join(applyDir(), 'portal.json')

const fixturePath = () => join(dirname(fileURLToPath(import.meta.url)), '..', 'test', 'fixtures', 'cloud-apply', 'test_brand.json')

export function recordingUrlFor(id: string) {
  return `fixture://test_brand/cloud-apply/${id}`
}

function isApplyState(v: unknown): v is ApplyState {
  return typeof v === 'string' && (APPLY_STATES as readonly string[]).includes(v)
}

function cleanText(raw: unknown, label: string, next: string): string {
  if (typeof raw !== 'string') throw new CliError(`${label} is required.`, next, 'bad_value')
  const text = raw.replace(/[\u0000-\u001f\u007f-\u009f]+/g, ' ').trim()
  if (!text) throw new CliError(`${label} is required.`, next, 'bad_value')
  if (text.length > TEXT_MAX) throw new CliError(`${label} is at most ${TEXT_MAX} characters.`, next, 'bad_value')
  return text
}

function readJsonFile<T>(path: string, fallback: T, bad: string): T {
  if (!existsSync(path)) return fallback
  try {
    return JSON.parse(readFileSync(path, 'utf8')) as T
  } catch {
    throw new CliError(bad, 'Fix or delete the file, then run the command again.', 'bad_value')
  }
}

function writeJsonFile(path: string, data: unknown) {
  ensureHome()
  mkdirSync(dirname(path), { recursive: true, mode: 0o700 })
  const tmp = `${path}.${process.pid}.tmp`
  writeFileSync(tmp, JSON.stringify(data, null, 2) + '\n', { mode: 0o600 })
  renameSync(tmp, path)
}

export function loadTestBrandFixture(): FixtureFile {
  const path = fixturePath()
  if (!existsSync(path)) throw new CliError('The test_brand apply fixture is missing.', 'Keep test/fixtures/cloud-apply/test_brand.json in the repo.', 'missing_file')
  const data = readJsonFile<FixtureFile>(path, { brand: '', displayName: '', tools: {} }, 'The test_brand apply fixture is not valid JSON.')
  if (data.brand !== APPLY_BRAND || data.displayName !== APPLY_DISPLAY_NAME) {
    throw new CliError('The apply fixture is not the test_brand Northwind fixture.', 'Use test/fixtures/cloud-apply/test_brand.json.', 'bad_value')
  }
  return data
}

function portalKey(tool: string, target: string) {
  return `${tool}:${target}`
}

function readPortal(): PortalStore {
  const data = readJsonFile<PortalStore>(applyPortalPath(), { values: {} }, `cloud-apply portal state is not valid JSON: ${applyPortalPath()}`)
  return { values: data?.values && typeof data.values === 'object' ? data.values : {} }
}

function writePortal(store: PortalStore) {
  writeJsonFile(applyPortalPath(), store)
}

function fixtureTarget(tool: string, target: string): { tool: FixtureTool; row: FixtureTarget } {
  const fixture = loadTestBrandFixture()
  const found = fixture.tools[tool]
  if (!found) throw new CliError(`No apply tool named ${tool} on the test_brand fixture.`, `Use --tool ${APPLY_TOOL}`, 'unknown_tool')
  if (found.hasApi) throw new CliError(`${tool} has an API, so this browser apply job does not use it.`, `Use --tool ${APPLY_TOOL}`, 'bad_value')
  const row = found.targets[target]
  if (!row) throw new CliError(`No target ${target} on ${tool}.`, 'Use a target from the test_brand fixture, such as campaign-spring-sale.', 'unknown_target')
  return { tool: found, row }
}

export function currentPortalValue(tool: string, target: string): string {
  const { row } = fixtureTarget(tool, target)
  const overlay = readPortal().values[portalKey(tool, target)]
  return typeof overlay === 'string' ? overlay : row.value
}

function readJobs(): ApplyJob[] {
  const data = readJsonFile<JobStore>(applyJobsPath(), { jobs: [] }, `cloud-apply jobs are not valid JSON: ${applyJobsPath()}`)
  return Array.isArray(data?.jobs) ? data.jobs.filter((j) => j && typeof j.id === 'string') : []
}

function writeJobs(jobs: ApplyJob[]) {
  writeJsonFile(applyJobsPath(), { jobs })
}

function saveJob(job: ApplyJob) {
  const jobs = readJobs()
  const at = jobs.findIndex((j) => j.id === job.id)
  if (at >= 0) jobs[at] = job
  else jobs.push(job)
  writeJobs(jobs)
}

export function assertApplyId(id: string) {
  if (!JOB_ID.test(id)) throw new CliError('That is not an apply job id.', 'cosmic apply status ID', 'bad_value')
}

export function loadApplyJob(id: string): ApplyJob {
  assertApplyId(id)
  const job = readJobs().find((j) => j.id === id)
  if (!job) throw new CliError(`No apply job ${id} in this workspace.`, 'cosmic apply draft --tool TOOL --target TARGET --action TEXT --before VALUE --after VALUE', 'not_found')
  if (!isApplyState(job.state)) throw new CliError(`Apply job ${id} has an unknown state.`, 'cosmic apply status ID', 'bad_value')
  return job
}

function newJobId(existing: ApplyJob[]) {
  for (let i = 0; i < 8; i++) {
    const id = `apply_${randomBytes(4).toString('hex')}`
    if (!existing.some((j) => j.id === id)) return id
  }
  throw new CliError('Could not allocate an apply job id.', 'Run cosmic apply draft again.', 'error')
}

function assertBrand(brand: string) {
  if (brand !== APPLY_BRAND) {
    throw new CliError(`This apply job only runs on the ${APPLY_BRAND} fixture (${APPLY_DISPLAY_NAME}).`, `cosmic apply draft --brand ${APPLY_BRAND} ...`, 'not_test_brand')
  }
}

export type DraftInput = {
  brand?: string
  tool?: string
  target?: string
  action?: string
  before?: string
  after?: string
  now?: Date
}

// Draft records the change and stops. It never opens the tool and never writes the after value.
export function draftApply(input: DraftInput): ApplyJob {
  const next = 'cosmic apply draft --tool northwind-retail-portal --target campaign-spring-sale --action TEXT --before VALUE --after VALUE'
  const brand = (input.brand ?? APPLY_BRAND).trim() || APPLY_BRAND
  assertBrand(brand)
  const tool = cleanText(input.tool, 'A tool name', next)
  const target = cleanText(input.target, 'A target', next)
  const action = cleanText(input.action, 'An action', next)
  const before = cleanText(input.before, 'A before value', next)
  const after = cleanText(input.after, 'An after value', next)
  if (before === after) throw new CliError('The after value must differ from the before value.', next, 'bad_value')
  const { row } = fixtureTarget(tool, target)
  const current = currentPortalValue(tool, target)
  if (current !== before) {
    throw new CliError(`The current ${row.field} on ${target} is ${current}, not ${before}.`, `Draft again with --before ${current}`, 'before_mismatch')
  }
  const now = (input.now ?? new Date()).toISOString()
  const job: ApplyJob = {
    id: newJobId(readJobs()),
    brand: APPLY_BRAND,
    displayName: APPLY_DISPLAY_NAME,
    tool,
    target,
    action,
    before,
    after,
    createdAt: now,
    state: 'awaiting_approval',
    approvedBy: null,
    approvedAt: null,
    cancelledAt: null,
    cancelReason: null,
    startedAt: null,
    completedAt: null,
    failedAt: null,
    failReason: null,
    steps: [],
    diff: null,
    recordingUrl: null,
  }
  saveJob(job)
  return job
}

function requireApproval(job: ApplyJob) {
  if (!job.approvedBy || !job.approvedAt) {
    throw new CliError('This change cannot run without approval metadata.', `cosmic apply approve ${job.id} --by NAME`, 'not_approved')
  }
}

function step(n: number, action: ApplyStepAction, detail: string, at: string): ApplyStep {
  return { n, action, detail, at }
}

// The only execution path. It refuses to run unless approvedBy and approvedAt are both set.
export function executeApprovedApply(job: ApplyJob, now = new Date()): ApplyJob {
  requireApproval(job)
  if (job.state !== 'running' && job.state !== 'awaiting_approval') {
    throw new CliError(`Apply job ${job.id} is ${job.state}, so it cannot run.`, `cosmic apply status ${job.id}`, 'bad_state')
  }
  const at = now.toISOString()
  const { tool, row } = fixtureTarget(job.tool, job.target)
  const current = currentPortalValue(job.tool, job.target)
  const steps: ApplyStep[] = [
    step(1, 'open_tool', `Opened ${tool.title} for ${APPLY_DISPLAY_NAME}.`, at),
  ]
  if (current !== job.before) {
    const failed: ApplyJob = {
      ...job,
      state: 'failed',
      startedAt: job.startedAt ?? at,
      failedAt: at,
      failReason: `Current ${row.field} is ${current}, not the approved before value ${job.before}.`,
      steps: [...steps, step(2, 'verify_before', `Current ${row.field} is ${current}.`, at)],
      diff: { field: row.field, before: job.before, after: job.after, changed: false, verified: false },
      recordingUrl: recordingUrlFor(job.id),
    }
    saveJob(failed)
    return failed
  }
  steps.push(step(2, 'verify_before', `Current ${row.field} is ${job.before}.`, at))
  const portal = readPortal()
  portal.values[portalKey(job.tool, job.target)] = job.after
  writePortal(portal)
  steps.push(step(3, 'apply_after', `Set ${row.field} to ${job.after}.`, at))
  const saved = currentPortalValue(job.tool, job.target)
  steps.push(step(4, 'verify_after', `Saved ${row.field} is ${saved}.`, at))
  const verified = saved === job.after
  const done: ApplyJob = {
    ...job,
    state: verified ? 'completed' : 'failed',
    startedAt: job.startedAt ?? at,
    completedAt: verified ? at : null,
    failedAt: verified ? null : at,
    failReason: verified ? null : `Saved ${row.field} is ${saved}, not ${job.after}.`,
    steps,
    diff: { field: row.field, before: job.before, after: job.after, changed: job.before !== job.after, verified },
    recordingUrl: recordingUrlFor(job.id),
  }
  saveJob(done)
  return done
}

export function approveApply(id: string, by: string | undefined, now = new Date()): ApplyJob {
  const job = loadApplyJob(id)
  if (job.state !== 'awaiting_approval') {
    throw new CliError(`Apply job ${id} is ${job.state}, so it cannot be approved.`, `cosmic apply status ${id}`, 'bad_state')
  }
  const approver = typeof by === 'string' ? by.trim() : ''
  if (!approver) throw new CliError('Approving a change needs --by NAME.', `cosmic apply approve ${id} --by NAME`, 'not_approved')
  if (!APPROVER.test(approver)) throw new CliError('An approver name is letters, numbers, dots, underscores, @ or dashes.', `cosmic apply approve ${id} --by NAME`, 'bad_value')
  const approvedAt = now.toISOString()
  const running: ApplyJob = { ...job, state: 'running', approvedBy: approver, approvedAt, startedAt: approvedAt }
  saveJob(running)
  return executeApprovedApply(running, now)
}

export function cancelApply(id: string, reason?: string, now = new Date()): ApplyJob {
  const job = loadApplyJob(id)
  switch (job.state) {
    case 'awaiting_approval': {
      const text = typeof reason === 'string' ? reason.replace(/[\u0000-\u001f\u007f-\u009f]+/g, ' ').trim() : ''
      if (text.length > TEXT_MAX) throw new CliError(`A cancel reason is at most ${TEXT_MAX} characters.`, `cosmic apply cancel ${id}`, 'bad_value')
      const cancelled: ApplyJob = {
        ...job,
        state: 'cancelled',
        cancelledAt: now.toISOString(),
        cancelReason: text || null,
      }
      saveJob(cancelled)
      return cancelled
    }
    case 'completed':
      throw new CliError(`Apply job ${id} is already completed, so it cannot be cancelled.`, `cosmic apply status ${id}`, 'bad_state')
    case 'cancelled':
      throw new CliError(`Apply job ${id} is already cancelled.`, `cosmic apply status ${id}`, 'bad_state')
    case 'running':
      throw new CliError(`Apply job ${id} is running, so it cannot be cancelled.`, `cosmic apply status ${id}`, 'bad_state')
    case 'failed':
      throw new CliError(`Apply job ${id} is failed, so it cannot be cancelled.`, `cosmic apply status ${id}`, 'bad_state')
    default: {
      const never: never = job.state
      throw new CliError(`Apply job ${id} is ${never}.`, `cosmic apply status ${id}`, 'bad_state')
    }
  }
}

export function applyStatusView(job: ApplyJob) {
  return {
    id: job.id,
    state: job.state,
    brand: job.brand,
    displayName: job.displayName,
    tool: job.tool,
    target: job.target,
    action: job.action,
    before: job.before,
    after: job.after,
    createdAt: job.createdAt,
    approvedBy: job.approvedBy,
    approvedAt: job.approvedAt,
    cancelledAt: job.cancelledAt,
    cancelReason: job.cancelReason,
    startedAt: job.startedAt,
    completedAt: job.completedAt,
    failedAt: job.failedAt,
    failReason: job.failReason,
    diff: job.diff,
    stepCount: job.steps.length,
    steps: job.steps,
    recordingUrl: job.recordingUrl,
  }
}

export function applyText(job: ApplyJob) {
  const lines = [
    `Job ${job.id} is ${job.state}.`,
    `Brand: ${job.brand} (${job.displayName})`,
    `Tool: ${job.tool}`,
    `Target: ${job.target}`,
    `Action: ${job.action}`,
    `Before: ${job.before}`,
    `After: ${job.after}`,
    `Created: ${job.createdAt}`,
    job.approvedBy && job.approvedAt ? `Approved by: ${job.approvedBy} at ${job.approvedAt}` : 'Approval: none',
    job.cancelledAt ? `Cancelled: ${job.cancelledAt}${job.cancelReason ? ` (${job.cancelReason})` : ''}` : null,
    job.failReason ? `Failed: ${job.failReason}` : null,
    job.diff ? `Diff: ${job.diff.field} ${job.diff.before} -> ${job.diff.after}${job.diff.verified ? ' (verified)' : ' (not verified)'}` : 'Diff: none',
    `Steps: ${job.steps.length}`,
    ...job.steps.map((s) => `  ${s.n}. ${s.action}: ${s.detail}`),
    job.recordingUrl ? `Recording: ${job.recordingUrl}` : 'Recording: none',
  ]
  if (job.state === 'awaiting_approval') lines.push(`Next: cosmic apply approve ${job.id} --by NAME`)
  return lines.filter((line) => line !== null).join('\n')
}
