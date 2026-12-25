import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { spawnSync } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  approveCollect,
  cancelCollect,
  collectJobsPath,
  draftCollect,
  executeApprovedCollect,
  loadCollectJob,
  loadTestBrandCollectFixture,
  recordingUrlFor,
} from '../src/cloud-collect.js'

const fixture = JSON.parse(readFileSync(join(process.cwd(), 'test/fixtures/cloud-collect/test_brand.json'), 'utf8')) as {
  brand: string
  displayName: string
  competitors: Record<string, {
    slug: string
    domain: string
    name: string
    pages: Array<{ url: string; headline: string; offer: string; price: string | null }>
    ads: Array<{ id: string; platform: string; hook: string; cta: string; daysActive: number }>
  }>
}

let home: string
const homes: string[] = []

function freshHome() {
  const dir = mkdtempSync(join(tmpdir(), 'lc-collect-'))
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

function assertChecked(row: { value?: unknown; source?: unknown; checkStatus?: unknown }, label: string) {
  expect(row, label).toEqual(expect.objectContaining({
    source: expect.any(String),
    checkStatus: expect.stringMatching(/^(checked|held)$/),
  }))
  expect(String(row.source).length, `${label} source`).toBeGreaterThan(0)
}

beforeEach(() => {
  homes.length = 0
  useHome(freshHome())
  vi.stubGlobal('fetch', () => {
    throw new Error('cloud-collect must not make a network call')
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

describe('cloud collect fixture job', () => {
  it('loads the Northwind test_brand fixture with two competitors, pages, and ads', () => {
    expect(fixture.brand).toBe('test_brand')
    expect(fixture.displayName).toBe('Northwind')
    expect(Object.keys(fixture.competitors).length).toBeGreaterThanOrEqual(2)
    const loaded = loadTestBrandCollectFixture()
    expect(loaded.brand).toBe('test_brand')
    for (const competitor of Object.values(fixture.competitors)) {
      expect(competitor.pages.length).toBeGreaterThanOrEqual(2)
      expect(competitor.ads.length).toBeGreaterThanOrEqual(1)
      expect(competitor.pages.some((p) => p.headline && p.offer)).toBe(true)
      expect(competitor.ads.every((a) => a.hook && a.platform && a.cta)).toBe(true)
    }
  })

  it('drafts a job in awaiting_approval and does not collect yet', () => {
    const job = draftCollect({ competitor: 'harbor-pine' })
    expect(job).toMatchObject({
      brand: 'test_brand',
      competitor: 'harbor-pine',
      surfaces: ['pages', 'ads'],
      status: 'awaiting_approval',
      approvedBy: null,
      approvedAt: null,
      steps: [],
      brief: null,
      recordingUrl: null,
    })
    expect(job.id).toMatch(/^collect_[a-f0-9]{8}$/)
    expect(job.createdAt).toMatch(/^\d{4}-\d{2}-\d{2}T/)
    expect(existsSync(collectJobsPath())).toBe(true)
    expect(collectJobsPath().startsWith(home)).toBe(true)
    expect(collectJobsPath().startsWith(join(homedir(), '.lifecycle'))).toBe(false)
  })

  it('resolves a competitor by domain as well as slug', () => {
    const job = draftCollect({ competitor: 'https://cedarlane.example/' })
    expect(job.competitor).toBe('cedar-lane')
    expect(job.status).toBe('awaiting_approval')
  })

  it('refuses to execute a drafted job that has no approval metadata', () => {
    const job = draftCollect({ competitor: 'harbor-pine' })
    expect(() => executeApprovedCollect(job)).toThrow(/cannot run without approval/)
    expect(loadCollectJob(job.id).status).toBe('awaiting_approval')
    expect(loadCollectJob(job.id).brief).toBeNull()
  })

  it('runs the happy path after --by approval and records steps, brief, and recording', () => {
    const drafted = draftCollect({ competitor: 'harbor-pine' })
    const done = approveCollect(drafted.id, 'qa-operator')
    expect(done.status).toBe('completed')
    expect(done.approvedBy).toBe('qa-operator')
    expect(done.approvedAt).toMatch(/^\d{4}-\d{2}-\d{2}T/)
    expect(done.steps.map((s) => s.action)).toEqual([
      'open_browser_session',
      'visit_competitor_pages',
      'capture_page_snapshots',
      'open_ad_library',
      'capture_active_ads',
      'compile_coo_brief',
    ])
    expect(done.recordingUrl).toBe(recordingUrlFor(done.id))
    expect(done.recordingUrl).toBe(`fixture://test_brand/cloud-collect/${done.id}`)
    expect(done.brief).toBeTruthy()
    expect(done.brief?.competitor.slug).toBe('harbor-pine')
    expect(done.brief?.pagesCollected.length).toBe(2)
    expect(done.brief?.adsCollected.length).toBe(2)
    expect(done.brief?.pagesCollected[0]?.snapshotUrl).toContain(done.id)
    expect(done.brief?.adsCollected[0]?.evidenceUrl).toContain(done.id)
    expect(done.brief?.topMessagingAngles.length).toBeGreaterThan(0)
    assertChecked(done.brief!.checkedNumbers.pageCount, 'pageCount')
    assertChecked(done.brief!.checkedNumbers.adCount, 'adCount')
    expect(done.brief!.checkedNumbers.pageCount.value).toBe(2)
    expect(done.brief!.checkedNumbers.adCount.value).toBe(2)
    expect(done.brief!.checkedNumbers.pageCount.checkStatus).toBe('checked')
    for (const page of done.brief!.pagesCollected) assertChecked(page.price, page.url)
    for (const ad of done.brief!.adsCollected) assertChecked(ad.daysActive, ad.id)
  })

  it('holds a missing observed price instead of inventing a number', () => {
    const done = approveCollect(draftCollect({ competitor: 'cedar-lane' }).id, 'qa-operator')
    const held = done.brief!.pagesCollected.find((p) => p.url.includes('/pricing'))
    expect(held?.price.value).toBeNull()
    expect(held?.price.checkStatus).toBe('held')
    expect(held?.price.source).toBeTruthy()
  })

  it('collects only the requested surfaces', () => {
    const pagesOnly = approveCollect(draftCollect({ competitor: 'harbor-pine', surfaces: 'pages' }).id, 'qa-operator')
    expect(pagesOnly.surfaces).toEqual(['pages'])
    expect(pagesOnly.brief!.pagesCollected.length).toBe(2)
    expect(pagesOnly.brief!.adsCollected.length).toBe(0)
    expect(pagesOnly.steps.map((s) => s.action)).toEqual([
      'open_browser_session',
      'visit_competitor_pages',
      'capture_page_snapshots',
      'compile_coo_brief',
    ])
    expect(pagesOnly.brief!.checkedNumbers.adCount.checkStatus).toBe('held')

    const adsOnly = approveCollect(draftCollect({ competitor: 'harbor-pine', surfaces: ['ads'] }).id, 'qa-operator')
    expect(adsOnly.surfaces).toEqual(['ads'])
    expect(adsOnly.brief!.pagesCollected.length).toBe(0)
    expect(adsOnly.brief!.adsCollected.length).toBe(2)
    expect(adsOnly.brief!.checkedNumbers.pageCount.checkStatus).toBe('held')
  })

  it('refuses approve without --by, and refuses invalid transitions', () => {
    const drafted = draftCollect({ competitor: 'harbor-pine' })
    expect(() => approveCollect(drafted.id, undefined)).toThrow(/needs --by/)
    expect(() => approveCollect(drafted.id, '   ')).toThrow(/needs --by/)
    const done = approveCollect(drafted.id, 'qa-operator')
    expect(() => approveCollect(done.id, 'qa-operator')).toThrow(/already|completed/)
    expect(() => cancelCollect(done.id)).toThrow(/already completed/)
    const waiting = draftCollect({ competitor: 'cedar-lane' })
    const cancelled = cancelCollect(waiting.id, 'not this week')
    expect(cancelled.status).toBe('cancelled')
    expect(cancelled.cancelReason).toBe('not this week')
    expect(cancelled.cancelledAt).toMatch(/^\d{4}-\d{2}-\d{2}T/)
    expect(() => cancelCollect(waiting.id)).toThrow(/already cancelled/)
    expect(() => approveCollect(waiting.id, 'qa-operator')).toThrow(/cancelled/)
  })

  it('refuses a brand other than test_brand, an unknown competitor, and invalid surfaces', () => {
    expect(() => draftCollect({ competitor: 'harbor-pine', brand: 'Northwind' })).toThrow(/test_brand/)
    expect(() => draftCollect({ competitor: '' })).toThrow(/competitor/i)
    expect(() => draftCollect({ competitor: 'unknown-shop.example' })).toThrow(/unknown|fixture/i)
    expect(() => draftCollect({ competitor: 'harbor-pine', surfaces: 'pages,email' })).toThrow(/surface/i)
    expect(() => draftCollect({ competitor: 'harbor-pine', surfaces: '' })).toThrow(/surface/i)
  })

  it('keeps jobs inside the workspace home and isolates two homes', () => {
    const first = draftCollect({ competitor: 'harbor-pine' })
    const other = freshHome()
    useHome(other)
    expect(() => loadCollectJob(first.id)).toThrow(/No collect job/)
    const second = draftCollect({ competitor: 'harbor-pine' })
    expect(second.id).not.toBe(first.id)
    expect(collectJobsPath().startsWith(other)).toBe(true)
    useHome(homes[0]!)
    expect(loadCollectJob(first.id).id).toBe(first.id)
  })
})

describe('cosmic collect CLI', { timeout: 60_000 }, () => {
  it('runs draft, status, approve, and status again in text and json', () => {
    const dir = freshHome()
    const draft = cli(dir, ['collect', 'draft', '--competitor', 'harbor-pine', '--json'])
    expect(draft.status, draft.stderr).toBe(0)
    const created = JSON.parse(draft.stdout)
    expect(created).toMatchObject({
      status: 'awaiting_approval',
      brand: 'test_brand',
      competitor: 'harbor-pine',
      surfaces: ['pages', 'ads'],
      stepCount: 0,
      recordingUrl: null,
    })
    expect(created.approvedBy).toBeNull()
    expect(created.brief).toBeNull()

    const waiting = cli(dir, ['collect', 'status', created.id])
    expect(waiting.status, waiting.stderr).toBe(0)
    expect(waiting.stdout).toContain('awaiting_approval')
    expect(waiting.stdout).toContain('Approval: none')
    expect(waiting.stdout).toContain('harbor-pine')
    expect(waiting.stdout).toContain('pages, ads')

    const approve = cli(dir, ['--format', 'json', 'collect', 'approve', created.id, '--by', 'qa-operator'])
    expect(approve.status, approve.stderr).toBe(0)
    const done = JSON.parse(approve.stdout)
    expect(done.status).toBe('completed')
    expect(done.approvedBy).toBe('qa-operator')
    expect(done.approvedAt).toBeTruthy()
    expect(done.stepCount).toBe(6)
    expect(done.recordingUrl).toBe(`fixture://test_brand/cloud-collect/${created.id}`)
    expect(done.steps.map((s: { action: string }) => s.action)).toEqual([
      'open_browser_session',
      'visit_competitor_pages',
      'capture_page_snapshots',
      'open_ad_library',
      'capture_active_ads',
      'compile_coo_brief',
    ])
    expect(done.brief.pagesCollected[0]).toMatchObject({
      url: 'https://harborpine.example/',
      headline: 'Refill the jar. Keep the scent.',
    })
    expect(done.brief.adsCollected[0]).toMatchObject({
      id: 'ad_hp_meta_01',
      platform: 'meta',
      hook: 'The jar stays. Only the scent ships.',
      cta: 'Shop the starter kit',
    })
    assertChecked(done.brief.checkedNumbers.pageCount, 'cli pageCount')
    assertChecked(done.brief.pagesCollected[0].price, 'cli page price')
    assertChecked(done.brief.adsCollected[0].daysActive, 'cli daysActive')

    const after = cli(dir, ['collect', 'status', created.id, '--json'])
    expect(after.status).toBe(0)
    expect(JSON.parse(after.stdout).status).toBe('completed')
    const text = cli(dir, ['collect', 'status', created.id])
    expect(text.status).toBe(0)
    expect(text.stdout).toContain('completed')
    expect(text.stdout).toContain('Approved by: qa-operator')
    expect(text.stdout).toContain('Steps: 6')
    expect(text.stdout).toContain(`Recording: fixture://test_brand/cloud-collect/${created.id}`)
    expect(text.stdout).toContain('COO brief')
    expect(text.stdout).toContain('source:')
    expect(text.stdout).toContain('checked')
    expect(text.stdout).toContain('42.00')
  })

  it('exits non-zero when approval is missing, competitor is unknown, or a transition is invalid', () => {
    const dir = freshHome()
    const missing = cli(dir, ['collect', 'draft'])
    expect(missing.status).not.toBe(0)

    const unknown = cli(dir, ['--format', 'json', 'collect', 'draft', '--competitor', 'not-a-fixture.example'])
    expect(unknown.status).not.toBe(0)
    expect(JSON.parse(unknown.stderr).code).toMatch(/unknown|bad_value|not_found/)

    const badSurface = cli(dir, ['collect', 'draft', '--competitor', 'harbor-pine', '--surfaces', 'email'])
    expect(badSurface.status).not.toBe(0)

    const draft = cli(dir, ['--format', 'json', 'collect', 'draft', '--competitor', 'harborpine.example'])
    expect(draft.status, draft.stderr).toBe(0)
    const id = JSON.parse(draft.stdout).id as string

    const noBy = cli(dir, ['collect', 'approve', id])
    expect(noBy.status).not.toBe(0)
    expect(cli(dir, ['--format', 'json', 'collect', 'status', id]).stdout).toContain('awaiting_approval')

    const approve = cli(dir, ['collect', 'approve', id, '--by', 'qa-operator'])
    expect(approve.status).toBe(0)
    const again = cli(dir, ['--format', 'json', 'collect', 'approve', id, '--by', 'qa-operator'])
    expect(again.status).not.toBe(0)
    expect(JSON.parse(again.stderr).code).toBe('bad_state')
  })

  it('cancels a waiting job and refuses to cancel completed or cancelled jobs', () => {
    const dir = freshHome()
    const draft = cli(dir, ['--json', 'collect', 'draft', '--competitor', 'cedar-lane'])
    const id = JSON.parse(draft.stdout).id as string
    const cancel = cli(dir, ['--json', 'collect', 'cancel', id, '--reason', 'hold for Monday'])
    expect(cancel.status, cancel.stderr).toBe(0)
    expect(JSON.parse(cancel.stdout)).toMatchObject({ status: 'cancelled', cancelReason: 'hold for Monday' })

    const again = cli(dir, ['--format', 'json', 'collect', 'cancel', id])
    expect(again.status).not.toBe(0)
    expect(JSON.parse(again.stderr).error).toMatch(/already cancelled/)

    const next = cli(dir, ['--json', 'collect', 'draft', '--competitor', 'harbor-pine'])
    const doneId = JSON.parse(next.stdout).id as string
    expect(cli(dir, ['collect', 'approve', doneId, '--by', 'qa-operator']).status).toBe(0)
    const cancelDone = cli(dir, ['--format', 'json', 'collect', 'cancel', doneId])
    expect(cancelDone.status).not.toBe(0)
    expect(JSON.parse(cancelDone.stderr).error).toMatch(/already completed/)
  })

  it('does not write collect jobs into the real home directory', () => {
    const dir = freshHome()
    const realJobs = join(homedir(), '.lifecycle', 'cloud-collect', 'jobs.json')
    const before = existsSync(realJobs) ? readFileSync(realJobs, 'utf8') : null
    const draft = cli(dir, ['collect', 'draft', '--competitor', 'harbor-pine'])
    expect(draft.status, draft.stderr).toBe(0)
    expect(existsSync(join(dir, 'cloud-collect', 'jobs.json'))).toBe(true)
    const after = existsSync(realJobs) ? readFileSync(realJobs, 'utf8') : null
    expect(after).toBe(before)
  })

  it('fails if any network call is attempted during collection', () => {
    const dir = freshHome()
    const draft = cli(dir, ['--json', 'collect', 'draft', '--competitor', 'harbor-pine'])
    expect(draft.status, draft.stderr).toBe(0)
    const id = JSON.parse(draft.stdout).id as string
    const approve = spawnSync(process.execPath, ['--import', 'tsx', 'src/cli.ts', '--json', 'collect', 'approve', id, '--by', 'qa-operator'], {
      cwd: process.cwd(),
      env: {
        ...process.env,
        LIFECYCLE_HOME: dir,
        HOME: dir,
        LIFECYCLE_NO_KEYCHAIN: '1',
        LIFECYCLE_NO_UPDATE_CHECK: '1',
        LIFECYCLE_WORKSPACE: '',
        NODE_OPTIONS: `${process.env.NODE_OPTIONS ?? ''} --require ${join(process.cwd(), 'test/fixtures/fail-on-fetch.cjs')}`.trim(),
      },
      encoding: 'utf8',
      input: '',
    })
    expect(approve.status, approve.stderr).toBe(0)
    expect(JSON.parse(approve.stdout).status).toBe('completed')
  })
})
