import { afterAll, beforeEach, describe, expect, it } from 'vitest'
import { createTestHarness } from '../../../../shared/test-utils/ipc-harness.js'
import { setGhExecutor } from './gh-cli'
import { worktreesRouter } from './worktrees-router'
import {
  setActivePrMergeDoneWatcher,
  type PrCheckScope,
  type PrMergeDoneWatcher
} from './pr-merge-done-watcher'

const h = await createTestHarness()
h.db.prepare('INSERT INTO projects (id, name, color) VALUES (?, ?, ?)').run('p1', 'P', '#000')
h.db.prepare('INSERT INTO tasks (id, project_id, title) VALUES (?, ?, ?)').run('t1', 'p1', 'T')
const caller = worktreesRouter.createCaller({ db: h.slayDb, dataRoot: '' } as never)

const checks: Array<PrCheckScope | undefined> = []
const watcher: PrMergeDoneWatcher = {
  start: () => undefined,
  stop: () => undefined,
  idle: async () => undefined,
  checkNow: async (scope) => {
    checks.push(scope)
    return { kind: 'skipped', reason: 'no-candidates' }
  }
}
let ghStatus = 0

beforeEach(() => {
  checks.length = 0
  ghStatus = 0
  setActivePrMergeDoneWatcher(watcher)
  setGhExecutor(async () => ({ status: ghStatus, stdout: '', stderr: ghStatus ? 'nope' : '' }))
})
afterAll(() => {
  setActivePrMergeDoneWatcher(null)
  setGhExecutor(null)
  h.cleanup()
})

const merge = (over: Record<string, unknown> = {}) =>
  caller.mergePr({
    repoPath: '/repo',
    prNumber: 1,
    strategy: 'squash',
    deleteBranch: false,
    target: { taskId: 't1' },
    ...over
  } as never)

describe('mergePr → mark the task done at once', () => {
  it("checks the merged PR's task right after a merge", async () => {
    await merge()
    expect(checks).toEqual([{ taskId: 't1' }])
  })

  it("checks a project's tasks after a project-wide merge", async () => {
    await merge({ target: { projectId: 'p1' } })
    expect(checks).toEqual([{ projectId: 'p1' }])
  })

  it('does not check an auto-merge (it merges later; the sweep finds it)', async () => {
    await merge({ auto: true })
    expect(checks).toEqual([])
  })

  it('does not check a merge that failed', async () => {
    ghStatus = 1
    await expect(merge()).rejects.toThrow(/gh pr merge failed/)
    expect(checks).toEqual([])
  })
})

describe('submitPrReview → move the task with its PR at once', () => {
  beforeEach(() => {
    // gh: no pending review; the REST review POST answers with ghStatus.
    setGhExecutor(async (args) =>
      args.includes('graphql')
        ? {
            status: 0,
            stdout: JSON.stringify({
              data: { repository: { pullRequest: { id: 'PR_1', reviews: { nodes: [] } } } }
            }),
            stderr: ''
          }
        : { status: ghStatus, stdout: '{}', stderr: ghStatus ? 'nope' : '' }
    )
  })
  const review = (over: Record<string, unknown> = {}) =>
    caller.submitPrReview({
      repoPath: '/repo',
      prNumber: 1,
      event: 'APPROVE',
      body: '',
      target: { taskId: 't1' },
      ...over
    } as never)

  it("checks the reviewed PR's task (approved / changes requested moves it)", async () => {
    await review()
    expect(checks).toEqual([{ taskId: 't1' }])
    await review({ target: { projectId: 'p1' } })
    expect(checks).toEqual([{ taskId: 't1' }, { projectId: 'p1' }])
  })

  it('does not check a review that failed', async () => {
    ghStatus = 1
    await expect(review()).rejects.toThrow(/gh api pulls reviews failed/)
    expect(checks).toEqual([])
  })
})

describe('markPrReady → move the task with its PR at once', () => {
  const ready = (over: Record<string, unknown> = {}) =>
    caller.markPrReady({
      repoPath: '/repo',
      prNumber: 1,
      target: { taskId: 't1' },
      ...over
    } as never)

  it("checks the PR's task right after it leaves draft (draft → ready moves it)", async () => {
    await ready()
    expect(checks).toEqual([{ taskId: 't1' }])
    await ready({ target: { projectId: 'p1' } })
    expect(checks).toEqual([{ taskId: 't1' }, { projectId: 'p1' }])
  })

  it('does not check when gh fails', async () => {
    ghStatus = 1
    await expect(ready()).rejects.toThrow()
    expect(checks).toEqual([])
  })
})
