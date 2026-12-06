/**
 * WorktreeExecAdapters seam contract tests (hub/computer split, wave 1).
 * maybeAutoCreateWorktree + cleanupTaskFull must run every git/fs side effect
 * through the injected `runtimeAdapters.worktrees` seam. Fake adapters record
 * call order against an in-memory DB:
 *   - happy path: create → link (DB UPDATE) → copy → setup ordering
 *   - recovered-worktree branch: createWorktree throws but pathExists() is true
 *     → task still linked, copy/setup skipped
 *   - cleanupTaskFull shared-worktree guard: removal skipped while another live
 *     task references the same worktree; batchIds unblocks it
 * Run with: vitest (packages/shared/test-utils/vitest.harness.config.ts).
 */
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, join, resolve } from 'node:path'
import crypto from 'node:crypto'
import { expect, test } from 'vitest'
import { createTestHarness } from '../../../../../shared/test-utils/ipc-harness.js'
import {
  cleanupTaskFull,
  configureTaskRuntimeAdapters,
  createTaskWorktreeOp,
  createWorktreeOnBranch,
  maybeAutoCreateWorktree,
  TaskWorktreeError,
  type WorktreeExecAdapters,
  type WorktreePolicyAdapters,
  setTaskPathsDelegate
} from './shared.js'

/**
 * The computer holding each task's folders (§9 7e: the hub keeps only whether a
 * worktree is set): this test's stand-in, reached through the task-paths delegate.
 */
const held = new Map<string, string>()
const hold = (taskId: string, path: string | null | undefined) => {
  if (path === undefined) return
  if (path) held.set(taskId, path)
  else held.delete(taskId)
}
setTaskPathsDelegate({
  changed: async (taskId, change) => {
    if (change.op === 'set') hold(taskId, change.worktreePath)
    else if (change.op === 'clear') held.delete(taskId)
    else hold(taskId, held.get(change.parentTaskId) ?? null)
  },
  apply: async (taskId, patch) => {
    hold(taskId, patch.worktreePath)
    return patch
  },
  read: async () => ({}),
  release: async (taskId, live) => {
    const own = held.get(taskId) ?? null
    const shared =
      own !== null && [...held].some(([id, p]) => id !== taskId && p === own && live.includes(id))
    return { worktreePath: own, shared, computerId: 'c' }
  },
  forget: async () => undefined
})

type Harness = Awaited<ReturnType<typeof createTestHarness>>

const seedProject = (
  h: Harness,
  pid: string,
  opts: { autoCreate?: number; copyBehavior?: string | null } = {}
): void => {
  h.db
    .prepare(
      `INSERT INTO projects (id, name, color, path, columns_config,
         auto_create_worktree_on_task_create, worktree_copy_behavior)
       VALUES (?, ?, ?, ?, ?, ?, ?)`
    )
    .run(
      pid,
      'WtProj-' + pid.slice(0, 8),
      '#000',
      '/tmp/wt-proj-' + pid.slice(0, 8),
      JSON.stringify([]),
      opts.autoCreate ?? 1,
      opts.copyBehavior ?? null
    )
}

const seedTask = (h: Harness, id: string, pid: string, title: string): void => {
  h.db
    .prepare(
      `INSERT INTO tasks (id, project_id, title, status, agent_id, created_at, updated_at)
       VALUES (?, ?, ?, 'in_progress', 'claude-code', datetime('now'), datetime('now'))`
    )
    .run(id, pid, title)
}

const taskRow = (
  h: Harness,
  id: string
): { worktree_path: string | null; worktree_parent_branch: string | null } => ({
  worktree_path: held.get(id) ?? null,
  worktree_parent_branch: (
    h.db.prepare('SELECT worktree_parent_branch FROM tasks WHERE id = ?').get(id) as {
      worktree_parent_branch: string | null
    }
  ).worktree_parent_branch
})

/** Full fake set (override contract: complete object). Mutating exec ops
 *  (create/remove/setup/copy/removeArtifactDir) record into `calls` so ordering
 *  and unexpected mutations surface; read-only probes (isGitRepo,
 *  getCurrentBranch, colors, pathExists) return fixed values and are NOT
 *  ordering-checked. */
const makeFakes = (
  calls: string[],
  overrides: Partial<WorktreeExecAdapters> = {}
): WorktreeExecAdapters => ({
  createWorktree: async () => {
    calls.push('create')
    return { computerId: null }
  },
  removeWorktree: async () => {
    calls.push('remove')
    return {}
  },
  runWorktreeSetupScript: async () => {
    calls.push('setup')
    return { ran: false }
  },
  copyIgnoredFiles: async () => {
    calls.push('copy')
  },
  getCurrentBranch: async () => 'main',
  isGitRepo: async () => true,
  pathExists: () => false,
  hubPathExists: () => false,
  removeArtifactDir: () => {
    calls.push('removeArtifactDir')
  },
  ...overrides
})

/** Policy fake (the real impl lives in worktrees, which task must not import):
 *  copy behavior read from the seeded project row, default base-path template
 *  expanded project-relative. */
const makePolicy = (h: Harness): WorktreePolicyAdapters => ({
  resolveCopyBehavior: async (_db, projectId) => {
    const row = h.db
      .prepare('SELECT worktree_copy_behavior FROM projects WHERE id = ?')
      .get(projectId) as { worktree_copy_behavior: string | null } | undefined
    const behavior = (row?.worktree_copy_behavior ?? 'none') as 'ask' | 'none' | 'all' | 'custom'
    return { behavior, customPaths: [] }
  },
  defaultBasePathTemplate: '../{project-folder-name}-workspaces',
  resolveBasePathTemplate: (template, projectPath) =>
    resolve(projectPath, template.replaceAll('{project-folder-name}', basename(projectPath)))
})

test('maybeAutoCreateWorktree: create → link → copy → setup ordering', async () => {
  const h = await createTestHarness()
  const projectId = crypto.randomUUID()
  const taskId = crypto.randomUUID()
  seedProject(h, projectId, { copyBehavior: 'all' })
  seedTask(h, taskId, projectId, 'Order Test Task')

  const calls: string[] = []
  // Snapshot the DB link state at each exec boundary — fakes must not throw
  // (createWorktree/copyIgnoredFiles rejections are caught by design), so
  // record here and assert after the run.
  let linkAtCreate: string | null | undefined
  let linkAtCopy: string | null | undefined
  const fakes = makeFakes(calls, {
    createWorktree: async () => {
      linkAtCreate = taskRow(h, taskId).worktree_path
      calls.push('create')
      return { computerId: null }
    },
    copyIgnoredFiles: async () => {
      linkAtCopy = taskRow(h, taskId).worktree_path
      calls.push('copy')
    }
  })
  configureTaskRuntimeAdapters({
    getDataRoot: () => tmpdir(),
    worktrees: fakes,
    worktreePolicy: makePolicy(h)
  })

  await maybeAutoCreateWorktree(h.slayDb, taskId, projectId, 'Order Test Task')

  expect(calls).toEqual(['create', 'copy', 'setup'])
  expect(linkAtCreate).toBeNull() // not yet linked when git ran
  expect(typeof linkAtCopy).toBe('string') // linked before copy
  const row = taskRow(h, taskId)
  expect(row.worktree_path).toBe(linkAtCopy)
  expect(row.worktree_parent_branch).toBe('main')
  h.cleanup()
})

test('maybeAutoCreateWorktree: create throws but dir exists → task still linked, copy/setup skipped', async () => {
  const h = await createTestHarness()
  const projectId = crypto.randomUUID()
  const taskId = crypto.randomUUID()
  seedProject(h, projectId, { copyBehavior: 'all' })
  seedTask(h, taskId, projectId, 'Recovered Worktree Task')

  const calls: string[] = []
  const fakes = makeFakes(calls, {
    createWorktree: async () => {
      calls.push('create')
      throw new Error('post-checkout hook failed')
    },
    pathExists: (p) => {
      calls.push('pathExists:' + p)
      return true
    }
  })
  configureTaskRuntimeAdapters({
    getDataRoot: () => tmpdir(),
    worktrees: fakes,
    worktreePolicy: makePolicy(h)
  })

  await maybeAutoCreateWorktree(h.slayDb, taskId, projectId, 'Recovered Worktree Task')

  const row = taskRow(h, taskId)
  expect(typeof row.worktree_path).toBe('string') // recovered link
  expect(row.worktree_parent_branch).toBe('main')
  expect(calls[0]).toBe('create')
  expect(calls.filter((c) => c === 'copy' || c === 'setup')).toHaveLength(0)
  h.cleanup()
})

test('maybeAutoCreateWorktree: create throws and dir missing → no link, no copy/setup', async () => {
  const h = await createTestHarness()
  const projectId = crypto.randomUUID()
  const taskId = crypto.randomUUID()
  seedProject(h, projectId, { copyBehavior: 'all' })
  seedTask(h, taskId, projectId, 'Failed Worktree Task')

  const calls: string[] = []
  const fakes = makeFakes(calls, {
    createWorktree: async () => {
      calls.push('create')
      throw new Error('fatal: could not create work tree')
    }
    // pathExists stays false
  })
  configureTaskRuntimeAdapters({
    getDataRoot: () => tmpdir(),
    worktrees: fakes,
    worktreePolicy: makePolicy(h)
  })

  await maybeAutoCreateWorktree(h.slayDb, taskId, projectId, 'Failed Worktree Task')

  expect(taskRow(h, taskId).worktree_path).toBeNull()
  expect(calls).toEqual(['create'])
  h.cleanup()
})

test('cleanupTaskFull: shared-worktree guard skips removal, batchIds unblocks it', async () => {
  const h = await createTestHarness()
  const projectId = crypto.randomUUID()
  const taskA = crypto.randomUUID()
  const taskB = crypto.randomUUID()
  seedProject(h, projectId)
  seedTask(h, taskA, projectId, 'Shared A')
  seedTask(h, taskB, projectId, 'Shared B')
  const sharedWt = '/tmp/wt/shared-' + taskA.slice(0, 8)
  h.db.prepare('UPDATE tasks SET has_worktree = 1 WHERE id IN (?, ?)').run(taskA, taskB)
  held.set(taskA, sharedWt)
  held.set(taskB, sharedWt)
  const projectPath = (
    h.db.prepare('SELECT path FROM projects WHERE id = ?').get(projectId) as { path: string }
  ).path

  const dataRoot = mkdtempSync(join(tmpdir(), 'wt-exec-'))
  const removeCalls: Array<[string, string]> = []
  const calls: string[] = []
  const fakes = makeFakes(calls, {
    // Signature is (taskId, projectPath, worktreePath) — the leading taskId is
    // what lets a routing impl pick the computer this task's worktree lives on.
    removeWorktree: async (_taskId, projPath, wtPath) => {
      removeCalls.push([projPath, wtPath])
      return {}
    },
    // Artifacts dir "exists" → removeArtifactDir seam must fire. It's HUB storage,
    // so the guard is hubPathExists (never routed to a computer).
    hubPathExists: () => true
  })
  configureTaskRuntimeAdapters({
    getDataRoot: () => dataRoot,
    worktrees: fakes,
    worktreePolicy: makePolicy(h)
  })

  // taskB still live and outside the batch → guard skips removal.
  await cleanupTaskFull(h.slayDb, taskA)
  expect(removeCalls).toHaveLength(0)
  expect(calls.filter((c) => c === 'removeArtifactDir')).toHaveLength(1)

  // Whole batch covers both referencing tasks → removal proceeds.
  await cleanupTaskFull(h.slayDb, taskA, [taskA, taskB])
  expect(removeCalls).toHaveLength(1)
  expect(removeCalls[0]).toEqual([projectPath, sharedWt])
  h.cleanup()
})

test('maybeAutoCreateWorktree: no computer → skips the worktree, task creation still succeeds', async () => {
  const h = await createTestHarness()
  const projectId = crypto.randomUUID()
  const taskId = crypto.randomUUID()
  seedProject(h, projectId, { copyBehavior: 'all' })
  seedTask(h, taskId, projectId, 'No Computer Task')

  // The exec seams throw NoComputerAvailableError when nothing routes. Auto-creation
  // runs during task CREATE — before any agent exists to need a workspace — so it
  // must degrade to a skip rather than fail the create. (It did fail it, which is
  // what broke task creation e2e-wide.)
  const noComputer = (): never => {
    const err = new Error('No computer available to run git repo probe')
    err.name = 'NoComputerAvailableError'
    throw err
  }
  const calls: string[] = []
  configureTaskRuntimeAdapters({
    getDataRoot: () => tmpdir(),
    worktrees: makeFakes(calls, { isGitRepo: async () => noComputer() }),
    worktreePolicy: makePolicy(h)
  })

  // Must NOT throw.
  await maybeAutoCreateWorktree(h.slayDb, taskId, projectId, 'No Computer Task')

  expect(taskRow(h, taskId).worktree_path).toBeNull() // skipped, not half-linked
  expect(calls.filter((c) => c === 'create' || c === 'copy' || c === 'setup')).toHaveLength(0)
  h.cleanup()
})

test('maybeAutoCreateWorktree: git cannot start → skips with an error event, create still succeeds', async () => {
  const h = await createTestHarness()
  const projectId = crypto.randomUUID()
  const taskId = crypto.randomUUID()
  seedProject(h, projectId, { copyBehavior: 'all' })
  seedTask(h, taskId, projectId, 'Git Unavailable Task')

  // isGitRepo throws (not false) when git could not be started — e.g. an
  // fd-exhausted hub. The create must degrade to the old skip, but say why.
  const events: Array<{ level: string; event: string; message?: string }> = []
  const calls: string[] = []
  configureTaskRuntimeAdapters({
    getDataRoot: () => tmpdir(),
    recordDiagnosticEvent: (e) => events.push(e),
    worktrees: makeFakes(calls, {
      isGitRepo: async () => {
        throw new Error('Could not start git: spawn git EMFILE')
      }
    }),
    worktreePolicy: makePolicy(h)
  })

  await maybeAutoCreateWorktree(h.slayDb, taskId, projectId, 'Git Unavailable Task')

  expect(taskRow(h, taskId).worktree_path).toBeNull()
  expect(calls.filter((c) => c === 'create' || c === 'copy' || c === 'setup')).toHaveLength(0)
  const skip = events.find((e) => e.event === 'task.auto_worktree_skipped')
  expect(skip?.level).toBe('error')
  expect(/EMFILE/.test(skip?.message ?? '')).toBe(true)
  h.cleanup()
})

// ── createTaskWorktreeOp: an explicit request (`slay tasks worktree`, REST) ────

/** Records every createWorktree call's arguments (after taskId). */
const recordCreates = (calls: string[], created: unknown[][]) =>
  makeFakes(calls, {
    createWorktree: async (_taskId, ...args) => {
      created.push(args)
      calls.push('create')
      return { computerId: null }
    }
  })

const projectPathOf = (pid: string) => '/tmp/wt-proj-' + pid.slice(0, 8)
const basePathOf = (pid: string) => projectPathOf(pid) + '-workspaces'

test('createTaskWorktreeOp: no branch → new branch named after the task, linked', async () => {
  const h = await createTestHarness()
  const projectId = crypto.randomUUID()
  const taskId = crypto.randomUUID()
  seedProject(h, projectId, { autoCreate: 0, copyBehavior: 'all' })
  seedTask(h, taskId, projectId, 'Fix The Panel')
  const calls: string[] = []
  const created: unknown[][] = []
  configureTaskRuntimeAdapters({
    getDataRoot: () => tmpdir(),
    worktrees: recordCreates(calls, created),
    worktreePolicy: makePolicy(h)
  })

  const result = await createTaskWorktreeOp(h.slayDb, taskId, {})

  const wt = join(basePathOf(projectId), 'fix-the-panel')
  expect(created).toEqual([[projectPathOf(projectId), wt, 'fix-the-panel', undefined]])
  expect(result).toEqual({
    worktreePath: wt,
    branch: 'fix-the-panel',
    existingBranch: false,
    parentBranch: 'main',
    recovered: false
  })
  expect(taskRow(h, taskId)).toEqual({ worktree_path: wt, worktree_parent_branch: 'main' })
  expect(calls).toEqual(['create', 'copy', 'setup'])
  h.cleanup()
})

test('createTaskWorktreeOp: --branch → that new branch, slashes flattened in the folder', async () => {
  const h = await createTestHarness()
  const projectId = crypto.randomUUID()
  const taskId = crypto.randomUUID()
  seedProject(h, projectId, { autoCreate: 0 })
  seedTask(h, taskId, projectId, 'Whatever')
  const created: unknown[][] = []
  configureTaskRuntimeAdapters({
    getDataRoot: () => tmpdir(),
    worktrees: recordCreates([], created),
    worktreePolicy: makePolicy(h)
  })

  const result = await createTaskWorktreeOp(h.slayDb, taskId, { branch: 'feat/x-y' })

  const wt = join(basePathOf(projectId), 'feat-x-y')
  expect(created).toEqual([[projectPathOf(projectId), wt, 'feat/x-y', undefined]])
  expect(result.branch).toBe('feat/x-y')
  expect(result.existingBranch).toBe(false)
  h.cleanup()
})

test('createTaskWorktreeOp: --existing → checks out that branch (no -b), linked', async () => {
  const h = await createTestHarness()
  const projectId = crypto.randomUUID()
  const taskId = crypto.randomUUID()
  seedProject(h, projectId, { autoCreate: 0 })
  seedTask(h, taskId, projectId, 'Whatever')
  const created: unknown[][] = []
  configureTaskRuntimeAdapters({
    getDataRoot: () => tmpdir(),
    worktrees: recordCreates([], created),
    worktreePolicy: makePolicy(h)
  })

  const result = await createTaskWorktreeOp(h.slayDb, taskId, { existingBranch: 'test/bogus-pr' })

  const wt = join(basePathOf(projectId), 'test-bogus-pr')
  expect(created).toEqual([[projectPathOf(projectId), wt, undefined, 'test/bogus-pr']])
  expect(result).toMatchObject({ worktreePath: wt, branch: 'test/bogus-pr', existingBranch: true })
  expect(taskRow(h, taskId).worktree_path).toBe(wt)
  h.cleanup()
})

test('createWorktreeOnBranch: a PR head branch checked out (no -b) whatever auto-create says', async () => {
  const h = await createTestHarness()
  const projectId = crypto.randomUUID()
  const taskId = crypto.randomUUID()
  seedProject(h, projectId, { autoCreate: 0 })
  seedTask(h, taskId, projectId, 'Review #7: thing')
  const created: unknown[][] = []
  configureTaskRuntimeAdapters({
    getDataRoot: () => tmpdir(),
    worktrees: recordCreates([], created),
    worktreePolicy: makePolicy(h)
  })

  await createWorktreeOnBranch(h.slayDb, taskId, projectId, 'feat/pr-head')

  const wt = join(basePathOf(projectId), 'feat-pr-head')
  expect(created).toEqual([[projectPathOf(projectId), wt, undefined, 'feat/pr-head']])
  expect(taskRow(h, taskId).worktree_path).toBe(wt)
  h.cleanup()
})

test('createWorktreeOnBranch: no computer → skipped, never throws', async () => {
  const h = await createTestHarness()
  const projectId = crypto.randomUUID()
  const taskId = crypto.randomUUID()
  seedProject(h, projectId)
  seedTask(h, taskId, projectId, 'Offline review')
  const calls: string[] = []
  configureTaskRuntimeAdapters({
    getDataRoot: () => tmpdir(),
    worktrees: makeFakes(calls, {
      isGitRepo: async () => {
        const err = new Error('No computer available')
        err.name = 'NoComputerAvailableError'
        throw err
      }
    }),
    worktreePolicy: makePolicy(h)
  })

  await createWorktreeOnBranch(h.slayDb, taskId, projectId, 'feat/x')

  expect(taskRow(h, taskId).worktree_path).toBeNull()
  expect(calls).toEqual([])
  h.cleanup()
})

test('createTaskWorktreeOp: both --branch and --existing → refused, nothing run', async () => {
  const h = await createTestHarness()
  const projectId = crypto.randomUUID()
  const taskId = crypto.randomUUID()
  seedProject(h, projectId, { autoCreate: 0 })
  seedTask(h, taskId, projectId, 'Whatever')
  const calls: string[] = []
  configureTaskRuntimeAdapters({
    getDataRoot: () => tmpdir(),
    worktrees: makeFakes(calls),
    worktreePolicy: makePolicy(h)
  })

  await expect(
    createTaskWorktreeOp(h.slayDb, taskId, { branch: 'a', existingBranch: 'b' })
  ).rejects.toMatchObject({ name: 'TaskWorktreeError', status: 400 })
  expect(calls).toEqual([])
  h.cleanup()
})

test('createTaskWorktreeOp: task already has a worktree → refused, nothing run', async () => {
  const h = await createTestHarness()
  const projectId = crypto.randomUUID()
  const taskId = crypto.randomUUID()
  seedProject(h, projectId, { autoCreate: 0 })
  seedTask(h, taskId, projectId, 'Whatever')
  h.db.prepare('UPDATE tasks SET has_worktree = 1 WHERE id = ?').run(taskId)
  const calls: string[] = []
  configureTaskRuntimeAdapters({
    getDataRoot: () => tmpdir(),
    worktrees: makeFakes(calls),
    worktreePolicy: makePolicy(h)
  })

  const err = await createTaskWorktreeOp(h.slayDb, taskId, {}).catch((e: unknown) => e)
  expect(err).toBeInstanceOf(TaskWorktreeError)
  expect((err as TaskWorktreeError).status).toBe(409)
  expect(calls).toEqual([])
  h.cleanup()
})

test('createTaskWorktreeOp: git fails and no folder → git error surfaced, not linked', async () => {
  const h = await createTestHarness()
  const projectId = crypto.randomUUID()
  const taskId = crypto.randomUUID()
  seedProject(h, projectId, { autoCreate: 0 })
  seedTask(h, taskId, projectId, 'Whatever')
  configureTaskRuntimeAdapters({
    getDataRoot: () => tmpdir(),
    worktrees: makeFakes([], {
      createWorktree: async () => {
        throw new Error('fatal: invalid reference: nope')
      }
    }),
    worktreePolicy: makePolicy(h)
  })

  await expect(
    createTaskWorktreeOp(h.slayDb, taskId, { existingBranch: 'nope' })
  ).rejects.toMatchObject({ name: 'TaskWorktreeError', message: /invalid reference: nope/ })
  expect(taskRow(h, taskId).worktree_path).toBeNull()
  h.cleanup()
})

test('createTaskWorktreeOp: project folder not a git repo → refused', async () => {
  const h = await createTestHarness()
  const projectId = crypto.randomUUID()
  const taskId = crypto.randomUUID()
  seedProject(h, projectId, { autoCreate: 0 })
  seedTask(h, taskId, projectId, 'Whatever')
  const calls: string[] = []
  configureTaskRuntimeAdapters({
    getDataRoot: () => tmpdir(),
    worktrees: makeFakes(calls, { isGitRepo: async () => false }),
    worktreePolicy: makePolicy(h)
  })

  await expect(createTaskWorktreeOp(h.slayDb, taskId, {})).rejects.toMatchObject({
    name: 'TaskWorktreeError',
    status: 400,
    message: /not a git repository/
  })
  expect(calls).toEqual([])
  h.cleanup()
})
