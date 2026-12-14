import { afterAll, beforeEach, describe, expect, it } from 'vitest'
import { createTestHarness } from '../../../../shared/test-utils/ipc-harness.js'
import { currentPathScope } from '@slayzone/platform/path-scope'
import { currentSecurityContext, runWithSecurityContext } from '@slayzone/platform/security-log'
import type { TaskPathState } from '@slayzone/task-contracts'
import { setGhExecutor } from './gh-cli'
import { observeTaskPrs, type PrObserveDeps } from './pr-merge-done-gh'
import type { PrWatchTask } from './pr-merge-done'

const h = await createTestHarness()
h.db.prepare('INSERT INTO projects (id, name, color) VALUES (?, ?, ?)').run('p1', 'P', '#000')
for (const id of ['linked', 'linked-wt', 'branch', 'offline', 'fails', 'throws'])
  h.db.prepare('INSERT INTO tasks (id, project_id, title) VALUES (?, ?, ?)').run(id, 'p1', id)

interface Call {
  args: string[]
  cwd?: string
  background?: boolean
  scope: unknown
  actor: string | null | undefined
}
const calls: Call[] = []
let answer: (
  args: string[],
  cwd?: string
) => { status: number | null; stdout: string; stderr: string }

beforeEach(() => {
  calls.length = 0
  answer = (args) => ({
    status: 0,
    stdout: JSON.stringify({
      url: args[2]?.startsWith('https://') ? args[2] : 'https://github.com/a/b/pull/9',
      number: 9,
      state: 'MERGED',
      mergedAt: '2026-12-03T10:00:00Z',
      isDraft: false,
      reviewDecision: 'APPROVED',
      createdAt: '2026-12-01T09:00:00Z'
    }),
    stderr: ''
  })
  setGhExecutor(async (args, opts) => {
    calls.push({
      args,
      cwd: opts.cwd,
      background: opts.background,
      scope: currentPathScope(),
      actor: currentSecurityContext()?.actor
    })
    if (opts.cwd === '/wt/throws') throw new Error('computer offline')
    return answer(args, opts.cwd)
  })
})
afterAll(() => {
  setGhExecutor(null)
  h.cleanup()
})

const paths: Record<string, TaskPathState> = {
  'linked-wt': { state: 'ok', worktreePath: '/wt/linked', baseDir: null },
  branch: { state: 'ok', worktreePath: null, baseDir: '/base/branch' },
  offline: { state: 'offline', computerId: 'c1' },
  fails: { state: 'ok', worktreePath: '/wt/fails', baseDir: null },
  throws: { state: 'ok', worktreePath: '/wt/throws', baseDir: null }
}
const pathReads: string[][] = []
const deps: PrObserveDeps = {
  db: h.slayDb,
  readPaths: async (ids) => {
    pathReads.push([...ids])
    return Object.fromEntries(ids.map((id) => [id, paths[id]]))
  },
  projectRootForTask: async (taskId, projectId) =>
    taskId === 'linked' && projectId === 'p1' ? '/home/p1' : null
}
const t = (id: string, over: Partial<PrWatchTask> = {}): PrWatchTask => ({
  id,
  projectId: 'p1',
  prUrl: null,
  hasOwnCheckout: true,
  ...over
})
const FIELDS = 'url,number,state,mergedAt,isDraft,reviewDecision,createdAt'

describe('observeTaskPrs', () => {
  it("the watcher's gh calls are background reads (skipped while that gh is signed out)", async () => {
    calls.length = 0
    await observeTaskPrs([t('branch')], deps)
    expect(calls.map((c) => c.background)).toEqual([true])
    calls.length = 0
  })

  it('reads a PR without a review decision or open time as none / unknown', async () => {
    answer = () => ({
      status: 0,
      stdout: JSON.stringify({
        url: 'https://github.com/a/b/pull/5',
        number: 5,
        state: 'OPEN',
        mergedAt: null,
        isDraft: true,
        reviewDecision: ''
      }),
      stderr: ''
    })
    const [r] = await observeTaskPrs([t('branch')], deps)
    expect(r).toEqual({
      taskId: 'branch',
      source: 'branch',
      pr: {
        url: 'https://github.com/a/b/pull/5',
        number: 5,
        state: 'OPEN',
        mergedAt: null,
        isDraft: true,
        reviewDecision: null,
        createdAt: null
      }
    })
  })

  it("asks gh for a linked PR by url, in the project folder, under the task's scope, as the hub", async () => {
    const url = 'https://github.com/a/b/pull/3'
    const [r] = await runWithSecurityContext({ actor: 'u1', ip: null, route: 'x' }, () =>
      observeTaskPrs([t('linked', { prUrl: url, hasOwnCheckout: false })], deps)
    )
    expect(calls).toEqual([
      {
        args: ['pr', 'view', url, '--json', FIELDS],
        cwd: '/home/p1',
        background: true,
        scope: expect.objectContaining({ kind: 'task', taskId: 'linked', projectId: 'p1' }),
        // The hub's own work, never the request that triggered it.
        actor: null
      }
    ])
    expect(r).toEqual({
      taskId: 'linked',
      source: 'linked',
      pr: {
        url,
        number: 9,
        state: 'MERGED',
        mergedAt: '2026-12-03T10:00:00Z',
        isDraft: false,
        reviewDecision: 'APPROVED',
        createdAt: '2026-12-01T09:00:00Z'
      }
    })
  })

  it("asks a linked PR in the task's own checkout when it has one", async () => {
    const url = 'https://github.com/a/b/pull/4'
    await observeTaskPrs([t('linked-wt', { prUrl: url })], deps)
    expect(calls.map((c) => c.cwd)).toEqual(['/wt/linked'])
  })

  it("resolves the branch's PR with gh in the task's own checkout", async () => {
    const [r] = await observeTaskPrs([t('branch')], deps)
    expect(calls.map((c) => [c.args, c.cwd])).toEqual([
      [['pr', 'view', '--json', FIELDS], '/base/branch']
    ])
    expect(r).toMatchObject({ taskId: 'branch', source: 'branch', pr: { state: 'MERGED' } })
  })

  it('reads every task path in one batch', async () => {
    pathReads.length = 0
    await observeTaskPrs(
      [
        t('branch'),
        t('fails'),
        t('linked', { prUrl: 'https://x/a/b/pull/1', hasOwnCheckout: false })
      ],
      deps
    )
    expect(pathReads).toEqual([['branch', 'fails']])
  })

  it('answers no PR, without asking gh, when the checkout is not reachable', async () => {
    const [r] = await observeTaskPrs([t('offline')], deps)
    expect(calls).toEqual([])
    expect(r).toEqual({ taskId: 'offline', source: 'branch', pr: null })
  })

  it('answers no PR when gh says so (non-zero exit)', async () => {
    answer = () => ({ status: 1, stdout: '', stderr: 'no pull requests found for branch "x"' })
    const [r] = await observeTaskPrs([t('fails')], deps)
    expect(r).toEqual({ taskId: 'fails', source: 'branch', pr: null })
  })

  it('reports a failure (not "no PR") when the request itself fails', async () => {
    const [r] = await observeTaskPrs([t('throws')], deps)
    expect(r).toMatchObject({ taskId: 'throws', error: expect.any(Error) })
  })

  it('answers no PR for output it cannot read', async () => {
    answer = () => ({ status: 0, stdout: 'not json', stderr: '' })
    const [r] = await observeTaskPrs([t('fails')], deps)
    expect(r).toEqual({ taskId: 'fails', source: 'branch', pr: null })
  })
})
