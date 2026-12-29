import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { spawnSync } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  applyJobsPath,
  applyPortalPath,
  approveApply,
  cancelApply,
  currentPortalValue,
  draftApply,
  executeApprovedApply,
  loadApplyJob,
  recordingUrlFor,
} from '../src/cloud-apply.js'

const fixture = JSON.parse(readFileSync(join(process.cwd(), 'test/fixtures/cloud-apply/test_brand.json'), 'utf8')) as {
  brand: string
  displayName: string
  tools: Record<string, { targets: Record<string, { field: string; value: string }> }>
}

const DRAFT = {
  tool: 'northwind-retail-portal',
  target: 'campaign-spring-sale',
  action: 'Raise the Spring sale daily budget',
  before: '40.00',
  after: '55.00',
}

let home: string
const homes: string[] = []

function freshHome() {
  const dir = mkdtempSync(join(tmpdir(), 'lc-apply-'))
  homes.push(dir)
  return dir
}

function useHome(dir: string) {
  home = dir
  process.env.LIFECYCLE_HOME = dir
  process.env.HOME = dir
  process.env.LIFECYCLE_NO_KEYCHAIN = '1'
  process.env.LIFECYCLE_NO_UPDATE_CHECK = '1'
  process.env.LIFECYCLE_WORKSPACE = ''
}

const cli = (dir: string, args: string[]) => spawnSync(process.execPath, ['--import', 'tsx', 'src/cli.ts', ...args], {
  cwd: process.cwd(),
  env: {
    ...process.env,
    LIFECYCLE_HOME: dir,
    HOME: dir,
    LIFECYCLE_NO_KEYCHAIN: '1',
    LIFECYCLE_NO_UPDATE_CHECK: '1',
    LIFECYCLE_WORKSPACE: '',
    LIFECYCLE_CLOUD_TOKEN: '',
    COSMIC_CLOUD_TOKEN: '',
    LIFECYCLE_CLOUD_URL: '',
  },
  encoding: 'utf8',
  input: '',
})

beforeEach(() => {
  homes.length = 0
  useHome(freshHome())
  vi.stubGlobal('fetch', () => {
    throw new Error('cloud-apply must not make a network call')
  })
})

afterEach(() => {
  vi.unstubAllGlobals()
  for (const dir of homes) rmSync(dir, { recursive: true, force: true })
  delete process.env.LIFECYCLE_HOME
  delete process.env.LIFECYCLE_NO_KEYCHAIN
  delete process.env.LIFECYCLE_NO_UPDATE_CHECK
  delete process.env.LIFECYCLE_WORKSPACE
})

describe('cloud apply fixture job', () => {
  it('loads the Northwind test_brand fixture and keeps the starting portal value', () => {
    expect(fixture.brand).toBe('test_brand')
    expect(fixture.displayName).toBe('Northwind')
    expect(fixture.tools['northwind-retail-portal']?.targets['campaign-spring-sale']?.value).toBe('40.00')
    expect(currentPortalValue(DRAFT.tool, DRAFT.target)).toBe('40.00')
  })

  it('drafts a job in awaiting_approval and does not execute or change the portal', () => {
    const job = draftApply(DRAFT)
    expect(job).toMatchObject({
      brand: 'test_brand',
      displayName: 'Northwind',
      tool: DRAFT.tool,
      target: DRAFT.target,
      action: DRAFT.action,
      before: '40.00',
      after: '55.00',
      state: 'awaiting_approval',
      approvedBy: null,
      approvedAt: null,
      steps: [],
      diff: null,
      recordingUrl: null,
    })
    expect(job.id).toMatch(/^apply_[a-f0-9]{8}$/)
    expect(job.createdAt).toMatch(/^\d{4}-\d{2}-\d{2}T/)
    expect(currentPortalValue(DRAFT.tool, DRAFT.target)).toBe('40.00')
    expect(existsSync(applyJobsPath())).toBe(true)
    expect(applyJobsPath().startsWith(home)).toBe(true)
    expect(applyJobsPath().startsWith(join(homedir(), '.lifecycle'))).toBe(false)
  })

  it('refuses to execute a drafted job that has no approval metadata', () => {
    const job = draftApply(DRAFT)
    expect(() => executeApprovedApply(job)).toThrow(/cannot run without approval/)
    expect(loadApplyJob(job.id).state).toBe('awaiting_approval')
    expect(currentPortalValue(DRAFT.tool, DRAFT.target)).toBe('40.00')
  })

  it('runs the happy path after --by approval and records steps, diff, and recording', () => {
    const drafted = draftApply(DRAFT)
    const done = approveApply(drafted.id, 'qa-operator')
    expect(done.state).toBe('completed')
    expect(done.approvedBy).toBe('qa-operator')
    expect(done.approvedAt).toMatch(/^\d{4}-\d{2}-\d{2}T/)
    expect(done.steps.map((s) => s.action)).toEqual(['open_tool', 'verify_before', 'apply_after', 'verify_after'])
    expect(done.diff).toEqual({ field: 'daily_budget', before: '40.00', after: '55.00', changed: true, verified: true })
    expect(done.recordingUrl).toBe(recordingUrlFor(done.id))
    expect(done.recordingUrl).toBe(`fixture://test_brand/cloud-apply/${done.id}`)
    expect(currentPortalValue(DRAFT.tool, DRAFT.target)).toBe('55.00')
    expect(existsSync(applyPortalPath())).toBe(true)
  })

  it('refuses approve without --by, and refuses invalid transitions', () => {
    const drafted = draftApply(DRAFT)
    expect(() => approveApply(drafted.id, undefined)).toThrow(/needs --by/)
    expect(() => approveApply(drafted.id, '   ')).toThrow(/needs --by/)
    const done = approveApply(drafted.id, 'qa-operator')
    expect(() => approveApply(done.id, 'qa-operator')).toThrow(/already|completed/)
    expect(() => cancelApply(done.id)).toThrow(/already completed/)
    const waiting = draftApply({ ...DRAFT, before: '55.00', after: '60.00', action: 'Raise the budget again' })
    const cancelled = cancelApply(waiting.id, 'not this week')
    expect(cancelled.state).toBe('cancelled')
    expect(cancelled.cancelReason).toBe('not this week')
    expect(cancelled.cancelledAt).toMatch(/^\d{4}-\d{2}-\d{2}T/)
    expect(() => cancelApply(waiting.id)).toThrow(/already cancelled/)
    expect(() => approveApply(waiting.id, 'qa-operator')).toThrow(/cancelled/)
    expect(currentPortalValue(DRAFT.tool, DRAFT.target)).toBe('55.00')
  })

  it('refuses a brand other than test_brand and a before value that does not match', () => {
    expect(() => draftApply({ ...DRAFT, brand: 'Northwind' })).toThrow(/test_brand/)
    expect(() => draftApply({ ...DRAFT, before: '12.00' })).toThrow(/not 12.00/)
    expect(currentPortalValue(DRAFT.tool, DRAFT.target)).toBe('40.00')
  })

  it('keeps jobs inside the workspace home and isolates two homes', () => {
    const first = draftApply(DRAFT)
    const other = freshHome()
    useHome(other)
    expect(() => loadApplyJob(first.id)).toThrow(/No apply job/)
    const second = draftApply(DRAFT)
    expect(second.id).not.toBe(first.id)
    expect(applyJobsPath().startsWith(other)).toBe(true)
    useHome(homes[0]!)
    expect(loadApplyJob(first.id).id).toBe(first.id)
  })
})

describe('cosmic apply CLI', { timeout: 60_000 }, () => {
  it('runs draft, status, approve, and status again in text and json', () => {
    const dir = freshHome()
    const draft = cli(dir, ['apply', 'draft', '--target', DRAFT.target, '--action', DRAFT.action, '--before', DRAFT.before, '--after', DRAFT.after, '--json'])
    expect(draft.status, draft.stderr).toBe(0)
    const created = JSON.parse(draft.stdout)
    expect(created).toMatchObject({ state: 'awaiting_approval', brand: 'test_brand', displayName: 'Northwind', before: '40.00', after: '55.00', stepCount: 0, recordingUrl: null })
    expect(created.approvedBy).toBeNull()

    const waiting = cli(dir, ['apply', 'status', created.id])
    expect(waiting.status, waiting.stderr).toBe(0)
    expect(waiting.stdout).toContain('awaiting_approval')
    expect(waiting.stdout).toContain('Approval: none')
    expect(waiting.stdout).toContain('Before: 40.00')
    expect(waiting.stdout).toContain('After: 55.00')

    const approve = cli(dir, ['--format', 'json', 'apply', 'approve', created.id, '--by', 'qa-operator'])
    expect(approve.status, approve.stderr).toBe(0)
    const done = JSON.parse(approve.stdout)
    expect(done.state).toBe('completed')
    expect(done.approvedBy).toBe('qa-operator')
    expect(done.approvedAt).toBeTruthy()
    expect(done.stepCount).toBe(4)
    expect(done.diff).toMatchObject({ field: 'daily_budget', before: '40.00', after: '55.00', verified: true })
    expect(done.recordingUrl).toBe(`fixture://test_brand/cloud-apply/${created.id}`)
    expect(done.steps.map((s: { action: string }) => s.action)).toEqual(['open_tool', 'verify_before', 'apply_after', 'verify_after'])

    const after = cli(dir, ['apply', 'status', created.id, '--json'])
    expect(after.status).toBe(0)
    expect(JSON.parse(after.stdout).state).toBe('completed')
    const text = cli(dir, ['apply', 'status', created.id])
    expect(text.status).toBe(0)
    expect(text.stdout).toContain('completed')
    expect(text.stdout).toContain('Approved by: qa-operator')
    expect(text.stdout).toContain('Diff: daily_budget 40.00 -> 55.00 (verified)')
    expect(text.stdout).toContain('Steps: 4')
    expect(text.stdout).toContain(`Recording: fixture://test_brand/cloud-apply/${created.id}`)
  })

  it('exits non-zero when approval is missing or a transition is invalid', () => {
    const dir = freshHome()
    const draft = cli(dir, ['--format', 'json', 'apply', 'draft', '--target', DRAFT.target, '--action', DRAFT.action, '--before', DRAFT.before, '--after', DRAFT.after])
    expect(draft.status).toBe(0)
    const id = JSON.parse(draft.stdout).id as string

    const noBy = cli(dir, ['apply', 'approve', id])
    expect(noBy.status).not.toBe(0)
    expect(cli(dir, ['--format', 'json', 'apply', 'status', id]).stdout).toContain('awaiting_approval')

    const approve = cli(dir, ['apply', 'approve', id, '--by', 'qa-operator'])
    expect(approve.status).toBe(0)
    const again = cli(dir, ['--format', 'json', 'apply', 'approve', id, '--by', 'qa-operator'])
    expect(again.status).not.toBe(0)
    expect(JSON.parse(again.stderr).code).toBe('bad_state')
  })

  it('cancels a waiting job and refuses to cancel completed or cancelled jobs', () => {
    const dir = freshHome()
    const draft = cli(dir, ['--json', 'apply', 'draft', '--target', DRAFT.target, '--action', DRAFT.action, '--before', DRAFT.before, '--after', DRAFT.after])
    const id = JSON.parse(draft.stdout).id as string
    const cancel = cli(dir, ['--json', 'apply', 'cancel', id, '--reason', 'hold for review'])
    expect(cancel.status, cancel.stderr).toBe(0)
    expect(JSON.parse(cancel.stdout)).toMatchObject({ state: 'cancelled', cancelReason: 'hold for review' })

    const cancelAgain = cli(dir, ['--format', 'json', 'apply', 'cancel', id])
    expect(cancelAgain.status).not.toBe(0)
    expect(JSON.parse(cancelAgain.stderr).error).toMatch(/already cancelled/)

    const next = cli(dir, ['--json', 'apply', 'draft', '--target', DRAFT.target, '--action', DRAFT.action, '--before', DRAFT.before, '--after', DRAFT.after])
    const doneId = JSON.parse(next.stdout).id as string
    expect(cli(dir, ['apply', 'approve', doneId, '--by', 'qa-operator']).status).toBe(0)
    const cancelDone = cli(dir, ['--format', 'json', 'apply', 'cancel', doneId])
    expect(cancelDone.status).not.toBe(0)
    expect(JSON.parse(cancelDone.stderr).error).toMatch(/already completed/)
  })

  it('does not write apply jobs into the real home directory', () => {
    const dir = freshHome()
    const realJobs = join(homedir(), '.lifecycle', 'cloud-apply', 'jobs.json')
    const before = existsSync(realJobs) ? readFileSync(realJobs, 'utf8') : null
    const draft = cli(dir, ['apply', 'draft', '--target', DRAFT.target, '--action', DRAFT.action, '--before', DRAFT.before, '--after', DRAFT.after])
    expect(draft.status, draft.stderr).toBe(0)
    expect(existsSync(join(dir, 'cloud-apply', 'jobs.json'))).toBe(true)
    const after = existsSync(realJobs) ? readFileSync(realJobs, 'utf8') : null
    expect(after).toBe(before)
  })
})
