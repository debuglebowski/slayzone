/**
 * A Done that acts on what is linked to the task (`completeTasksOp` with `linked`):
 * the PR closed or merged BEFORE the status (a failure refuses the Done), the worktree
 * removed AFTER the task's agents exited, never one that loses work unless told.
 * Run with: vitest (packages/shared/test-utils/vitest.harness.config.ts).
 */
import crypto from 'node:crypto'
import { tmpdir } from 'node:os'
import { afterAll, beforeEach, describe, expect, test } from 'vitest'
import type { CompletionPrLink, CompletionWorktreeLink } from '@slayzone/task-contracts'
import { LinkedActionRefusedError } from '@slayzone/task-contracts'
import { createTestHarness } from '../../../../shared/test-utils/ipc-harness.js'
import { createTaskOp } from './ops/create.js'
import { completeTasksOp } from './ops/complete.js'
import type { CompletionLinksAdapter } from './ops/complete-links.js'
import {
  configureTaskRuntimeAdapters,
  getRuntimeAdapters,
  getTaskPathsDelegate,
  setTaskPathsDelegate,
  type TaskPathsDelegate
} from './ops/shared.js'

const NOOP_DEPS = { ipcMain: undefined, onMutation: undefined }
const h = await createTestHarness()
const savedDelegate = getTaskPathsDelegate()
const savedAdapters = getRuntimeAdapters()
afterAll(() => {
  setTaskPathsDelegate(savedDelegate)
  configureTaskRuntimeAdapters(savedAdapters)
  h.cleanup()
})

/** Everything that happened, in order. */
let log: string[]
/** Worktree paths the stand-in computer holds, by task. */
let paths: Map<string, string | null>
let report: Omit<CompletionWorktreeLink, 'path' | 'shared' | 'error'>
let prs: Map<string, CompletionPrLink>
let liveAgents: Map<string, number>
let failPr: boolean

const CLEAN = {
  exists: true,
  branch: 'feat',
  uncommitted: { staged: 0, unstaged: 0, untracked: 0, files: [] },
  unreachableCommits: 0,
  unpushedCommits: 0,
  unmergedCommits: 0,
  defaultBranch: 'main'
}

const delegate: TaskPathsDelegate = {
  changed: async () => undefined,
  release: async (taskId) => ({
    worktreePath: paths.get(taskId) ?? null,
    shared: false,
    computerId: 'c1'
  }),
  apply: async (taskId, patch) => {
    if (patch.worktreePath !== undefined) paths.set(taskId, patch.worktreePath)
    log.push(`path:${patch.worktreePath ?? 'null'}`)
    return patch
  },
  forget: async () => undefined,
  read: async () => ({})
}

const adapter: CompletionLinksAdapter = {
  worktreeLossReport: async () => report,
  readPrs: async (tasks) =>
    Object.fromEntries(tasks.map((t) => [t.id, { pr: prs.get(t.id) ?? null }])),
  closePr: async (_t, pr) => {
    if (failPr) throw new Error('gh: boom')
    log.push(`close:#${pr.number}`)
  },
  mergePr: async (_t, pr, strategy) => {
    if (failPr) throw new Error('gh: boom')
    log.push(`merge:#${pr.number}:${strategy}`)
  },
  liveAgentSessionIds: async (taskId) => {
    const n = liveAgents.get(taskId) ?? 0
    // Each look finds one fewer: the stop is under way.
    if (n > 0) liveAgents.set(taskId, n - 1)
    return n > 0 ? ['s'] : []
  }
}

beforeEach(() => {
  log = []
  paths = new Map()
  report = CLEAN
  prs = new Map()
  liveAgents = new Map()
  failPr = false
  setTaskPathsDelegate(delegate)
  configureTaskRuntimeAdapters({
    getDataRoot: () => tmpdir(),
    stopTaskAgents: async (taskId) => void log.push(`stop:${taskId.slice(0, 4)}`),
    onReachedTerminal: () => void log.push('status-stop'),
    worktreeRootForTask: async () => '/repo',
    worktrees: {
      ...savedAdapters.worktrees,
      removeWorktree: async (_taskId, _root, wt) => {
        log.push(`rm:${wt}`)
        return {}
      }
    }
  })
})

const project = (): string => {
  const pid = crypto.randomUUID()
  h.db
    .prepare('INSERT INTO projects (id, name, color, path) VALUES (?, ?, ?, ?)')
    .run(pid, `P-${pid.slice(0, 4)}`, '#000', '/tmp/p')
  return pid
}
const taskWithWorktree = async (pid = project()): Promise<string> => {
  const id = (await createTaskOp(h.slayDb, { projectId: pid, title: 't' }, NOOP_DEPS))!.id
  h.db.prepare('UPDATE tasks SET has_worktree = 1 WHERE id = ?').run(id)
  paths.set(id, `/wt/${id.slice(0, 4)}`)
  return id
}
const statusOf = (id: string): string =>
  (h.db.prepare('SELECT status FROM tasks WHERE id = ?').get(id) as { status: string }).status
const hasWorktree = (id: string): number =>
  (h.db.prepare('SELECT has_worktree FROM tasks WHERE id = ?').get(id) as { has_worktree: number })
    .has_worktree
const pr = (over: Partial<CompletionPrLink> = {}): CompletionPrLink => ({
  url: 'https://github.com/o/r/pull/9',
  number: 9,
  title: 'P',
  state: 'OPEN',
  isDraft: false,
  mergeable: 'MERGEABLE',
  checks: { passed: 1, failed: 0, pending: 0, total: 1 },
  source: 'branch',
  ...over
})
const deps = { ...NOOP_DEPS, completionLinks: adapter }

describe('completeTasksOp linked', () => {
  test('PR merged first, then done (agents stop), then the worktree once they exited', async () => {
    const id = await taskWithWorktree()
    prs.set(id, pr())
    liveAgents.set(id, 2)
    const r = await completeTasksOp(
      h.slayDb,
      { ids: [id], linked: { worktree: 'remove', pr: 'merge', mergeStrategy: 'rebase' } },
      deps
    )
    expect(statusOf(id)).toBe('done')
    expect(hasWorktree(id)).toBe(0)
    const wt = `/wt/${id.slice(0, 4)}`
    expect(log).toEqual([
      'merge:#9:rebase',
      'status-stop',
      `stop:${id.slice(0, 4)}`,
      `rm:${wt}`,
      'path:null'
    ])
    expect(r.linked).toEqual([
      { taskId: id, worktree: 'removed', pr: 'merged', notes: [], prNumber: 9 }
    ])
  })

  test('a PR that fails to close refuses the Done: nothing written', async () => {
    const id = await taskWithWorktree()
    prs.set(id, pr())
    failPr = true
    await expect(
      completeTasksOp(h.slayDb, { ids: [id], linked: { pr: 'close', worktree: 'remove' } }, deps)
    ).rejects.toThrow(/Couldn't close PR #9: gh: boom/)
    expect(statusOf(id)).not.toBe('done')
    expect(hasWorktree(id)).toBe(1)
  })

  test('removing a dirty worktree is refused before anything; discardChanges removes it', async () => {
    const id = await taskWithWorktree()
    report = { ...CLEAN, uncommitted: { staged: 0, unstaged: 1, untracked: 0, files: ['a'] } }
    await expect(
      completeTasksOp(h.slayDb, { ids: [id], linked: { worktree: 'remove' } }, deps)
    ).rejects.toThrow(LinkedActionRefusedError)
    expect(statusOf(id)).not.toBe('done')

    await completeTasksOp(
      h.slayDb,
      { ids: [id], linked: { worktree: 'remove', discardChanges: true } },
      deps
    )
    expect(statusOf(id)).toBe('done')
    expect(hasWorktree(id)).toBe(0)
  })

  test('agents that never exit keep the worktree; the task is still done', async () => {
    const id = await taskWithWorktree()
    liveAgents.set(id, 1_000_000)
    const { removeCompletedWorktreeOp } = await import('./ops/complete-links.js')
    await completeTasksOp(h.slayDb, { ids: [id] }, deps)
    const r = await removeCompletedWorktreeOp(
      h.slayDb,
      id,
      { agentsExitTimeoutMs: 300 },
      adapter,
      NOOP_DEPS
    )
    expect(r).toEqual({ outcome: 'kept', reason: "the task's agents did not stop" })
    expect(hasWorktree(id)).toBe(1)
  })

  test('saved defaults (the CLI without flags): a "remove" default keeps a dirty worktree', async () => {
    h.db
      .prepare(
        "INSERT OR REPLACE INTO settings (key, value) VALUES ('complete_task_worktree', 'remove')"
      )
      .run()
    try {
      const dirty = await taskWithWorktree()
      report = {
        ...CLEAN,
        uncommitted: { staged: 0, unstaged: 0, untracked: 2, files: ['x', 'y'] }
      }
      const r = await completeTasksOp(
        h.slayDb,
        { ids: [dirty], linked: { worktree: 'default', pr: 'default' } },
        deps
      )
      expect(statusOf(dirty)).toBe('done')
      expect(hasWorktree(dirty)).toBe(1)
      expect(r.linked?.[0].notes).toEqual(['worktree kept: removing it loses 2 uncommitted files'])

      report = CLEAN
      const clean = await taskWithWorktree()
      await completeTasksOp(h.slayDb, { ids: [clean], linked: { worktree: 'default' } }, deps)
      expect(hasWorktree(clean)).toBe(0)
    } finally {
      h.db.prepare("DELETE FROM settings WHERE key = 'complete_task_worktree'").run()
    }
  })

  test('without linked nothing linked is touched', async () => {
    const id = await taskWithWorktree()
    prs.set(id, pr())
    await completeTasksOp(h.slayDb, { ids: [id] }, deps)
    expect(statusOf(id)).toBe('done')
    expect(hasWorktree(id)).toBe(1)
    expect(log).toEqual(['status-stop'])
  })
})
