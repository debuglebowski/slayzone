/**
 * What a Done does with what is linked to the task — its worktree and its pull request
 * (`@slayzone/task-contracts` completion-links: the rules). Read here
 * (`inspectCompletionLinksOp`, the Complete dialog and the CLI), and carried out by the
 * one Done path: `completeTasksOp` with `linked` (the CLI, REST) — the PR first, then
 * the status (which stops the task's agents), then the worktree once they exited. The
 * desktop's Complete dialog runs the same three steps around its own status write
 * (`task.linkedPr` before, `task.removeCompletedWorktree` after).
 *
 * The git and gh work runs on the computer holding the task's folders: the host injects
 * it (`CompletionLinksAdapter`, worktrees/server `createCompletionLinksAdapter`).
 */
import type { SlayzoneDb } from '@slayzone/platform'
import { isTerminalStatus } from '@slayzone/projects-contracts'
import {
  worktreeLosesWork,
  worktreeLossText,
  type CompletionLinks,
  type CompletionPrLink,
  type CompletionWorktreeLink,
  type LinkedPlan,
  type PrMergeStrategy
} from '@slayzone/task-contracts'
import {
  getProjectColumns,
  getRuntimeAdapters,
  getTaskPathsDelegate,
  type OpDeps
} from './shared.js'
import { updateTaskOp } from './update.js'

/** A task as the adapter's gh work needs it. */
export interface LinkedTaskRef {
  id: string
  projectId: string
  prUrl: string | null
  /** A worktree or custom folder of its own: its branch's PR is its PR. */
  hasOwnCheckout: boolean
}

/** The host's git and gh work for a Done's links, each on the task's computer. */
export interface CompletionLinksAdapter {
  /** What removing the worktree at `worktreePath` would lose (git op `getWorktreeLossReport`). */
  worktreeLossReport(
    taskId: string,
    worktreePath: string
  ): Promise<Omit<CompletionWorktreeLink, 'path' | 'shared' | 'error'>>
  /** Each task's PR (linked, else its own checkout's branch's); none: null. */
  readPrs(
    tasks: readonly LinkedTaskRef[]
  ): Promise<Record<string, { pr: CompletionPrLink | null; error?: string }>>
  closePr(task: LinkedTaskRef, pr: CompletionPrLink): Promise<void>
  mergePr(task: LinkedTaskRef, pr: CompletionPrLink, strategy: PrMergeStrategy): Promise<void>
  /** Session ids of the task's agents whose process is still alive (PTYs + chats). */
  liveAgentSessionIds(taskId: string): Promise<string[]>
}

async function taskRefs(db: SlayzoneDb, ids: readonly string[]): Promise<LinkedTaskRef[]> {
  const out: LinkedTaskRef[] = []
  for (const id of ids) {
    const row = await db.get<{
      project_id: string
      pr_url: string | null
      has_worktree: number
      has_base_dir: number
    }>('SELECT project_id, pr_url, has_worktree, has_base_dir FROM tasks WHERE id = ?', [id])
    if (!row) continue
    out.push({
      id,
      projectId: row.project_id,
      prUrl: row.pr_url,
      hasOwnCheckout: row.has_worktree === 1 || row.has_base_dir === 1
    })
  }
  return out
}

/** Open tasks of the project (outside `batch`): a worktree one of them names is kept. */
async function openTaskIds(
  db: SlayzoneDb,
  projectId: string,
  batch: ReadonlySet<string>
): Promise<string[]> {
  const columns = await getProjectColumns(db, projectId)
  const rows = await db.all<{ id: string; status: string }>(
    'SELECT id, status FROM tasks WHERE project_id = ? AND archived_at IS NULL AND deleted_at IS NULL',
    [projectId]
  )
  return rows
    .filter((r) => !batch.has(r.id) && !isTerminalStatus(r.status, columns))
    .map((r) => r.id)
}

const errorText = (e: unknown): string => (e instanceof Error ? e.message : String(e))

/** The task's own worktree, as the computer holding it reports it; null: it has none. */
async function inspectWorktree(
  db: SlayzoneDb,
  task: LinkedTaskRef,
  batch: ReadonlySet<string>,
  adapter: CompletionLinksAdapter
): Promise<CompletionWorktreeLink | null> {
  const delegate = getTaskPathsDelegate()
  if (!delegate) return null
  const release = await delegate.release(task.id, await openTaskIds(db, task.projectId, batch))
  if (!release.worktreePath) return null
  const base: CompletionWorktreeLink = {
    path: release.worktreePath,
    exists: true,
    shared: release.shared,
    branch: null,
    uncommitted: { staged: 0, unstaged: 0, untracked: 0, files: [] },
    unreachableCommits: 0,
    unpushedCommits: 0,
    unmergedCommits: 0,
    defaultBranch: null
  }
  try {
    return { ...base, ...(await adapter.worktreeLossReport(task.id, release.worktreePath)) }
  } catch (error) {
    return { ...base, error: errorText(error) }
  }
}

/**
 * What is linked to each task: its own worktree (with what removing it would lose)
 * and its PR. `batch`: the tasks completed together — one of them naming a worktree
 * does not keep it.
 */
export async function inspectCompletionLinksOp(
  db: SlayzoneDb,
  ids: readonly string[],
  adapter: CompletionLinksAdapter
): Promise<CompletionLinks[]> {
  const tasks = await taskRefs(db, [...new Set(ids)])
  const batch = new Set(tasks.map((t) => t.id))
  const [worktrees, prs] = await Promise.all([
    Promise.all(
      tasks.map(async (t): Promise<CompletionWorktreeLink | { error: string } | null> => {
        if (!t.hasOwnCheckout) return null
        try {
          return await inspectWorktree(db, t, batch, adapter)
        } catch (error) {
          // The computer could not be asked: no worktree to offer.
          return { error: errorText(error) }
        }
      })
    ),
    adapter
      .readPrs(tasks.filter((t) => t.prUrl || t.hasOwnCheckout))
      .catch((error: unknown) =>
        Object.fromEntries(tasks.map((t) => [t.id, { pr: null, error: errorText(error) }]))
      )
  ])
  return tasks.map((t, i) => {
    const w = worktrees[i]
    const pr = prs[t.id]
    return {
      taskId: t.id,
      worktree: w && 'path' in w ? w : null,
      pr: pr?.pr ?? null,
      ...(pr?.error ? { prError: pr.error } : {})
    }
  })
}

/** Close or merge each planned PR. Throws on the first that fails (nothing after it ran). */
export async function applyLinkedPrsOp(
  db: SlayzoneDb,
  plans: readonly LinkedPlan[],
  links: readonly CompletionLinks[],
  adapter: CompletionLinksAdapter,
  strategy: PrMergeStrategy = 'squash'
): Promise<void> {
  const refs = new Map(
    (
      await taskRefs(
        db,
        plans.map((p) => p.taskId)
      )
    ).map((t) => [t.id, t])
  )
  for (const plan of plans) {
    if (plan.pr === 'keep') continue
    const pr = links.find((l) => l.taskId === plan.taskId)?.pr
    const task = refs.get(plan.taskId)
    if (!pr || !task) continue
    try {
      if (plan.pr === 'close') await adapter.closePr(task, pr)
      else await adapter.mergePr(task, pr, strategy)
    } catch (error) {
      throw new LinkedPrFailedError(
        `Couldn't ${plan.pr} PR #${pr.number}: ${errorText(error)}`,
        plan.taskId
      )
    }
  }
}

/** A PR could not be closed or merged: the Done did not happen. */
export class LinkedPrFailedError extends Error {
  override name = 'LinkedPrFailedError'
  constructor(
    message: string,
    readonly taskId: string
  ) {
    super(message)
  }
}

/** How long a done task's agents get to exit; still running after it: the worktree is kept. */
const AGENTS_EXIT_TIMEOUT_MS = 15_000
const AGENTS_EXIT_POLL_MS = 200

async function waitForAgentsToExit(
  taskId: string,
  adapter: CompletionLinksAdapter,
  timeoutMs: number
): Promise<boolean> {
  const deadline = Date.now() + timeoutMs
  for (;;) {
    if ((await adapter.liveAgentSessionIds(taskId)).length === 0) return true
    if (Date.now() >= deadline) return false
    await new Promise((r) => setTimeout(r, AGENTS_EXIT_POLL_MS))
  }
}

export type WorktreeRemoval =
  | { outcome: 'removed' }
  | { outcome: 'kept'; reason: string }
  | { outcome: 'failed'; reason: string }

/**
 * Remove a completed task's worktree: once its agents exited (completing stopped them;
 * one still writing there must not find its folder gone), after reading it again — what
 * it would lose now, not when the dialog opened. Work that would be lost keeps it unless
 * `discardChanges`; a worktree another open task uses is always kept. Branches are never
 * deleted. The task forgets the path.
 */
export async function removeCompletedWorktreeOp(
  db: SlayzoneDb,
  taskId: string,
  opts: { discardChanges?: boolean; batch?: readonly string[]; agentsExitTimeoutMs?: number },
  adapter: CompletionLinksAdapter,
  deps: Pick<OpDeps, 'ipcMain' | 'onMutation'>
): Promise<WorktreeRemoval> {
  const [task] = await taskRefs(db, [taskId])
  if (!task?.hasOwnCheckout) return { outcome: 'kept', reason: 'the task has no worktree' }
  const runtime = getRuntimeAdapters()
  // Completing stopped them; stopping again is harmless and covers an agent started since.
  await runtime.stopTaskAgents(taskId).catch(() => undefined)
  if (
    !(await waitForAgentsToExit(
      taskId,
      adapter,
      opts.agentsExitTimeoutMs ?? AGENTS_EXIT_TIMEOUT_MS
    ))
  )
    return { outcome: 'kept', reason: "the task's agents did not stop" }

  let worktree: CompletionWorktreeLink | null
  try {
    worktree = await inspectWorktree(db, task, new Set(opts.batch ?? [taskId]), adapter)
  } catch (error) {
    return { outcome: 'failed', reason: errorText(error) }
  }
  if (!worktree) return { outcome: 'kept', reason: 'the task has no worktree' }
  if (worktree.shared) return { outcome: 'kept', reason: 'another open task uses it' }
  if (worktreeLosesWork(worktree) && !opts.discardChanges)
    return { outcome: 'kept', reason: `removing it loses ${worktreeLossText(worktree)}` }

  try {
    if (worktree.exists) {
      const projectRoot = await runtime.worktreeRootForTask(db, taskId, task.projectId)
      if (!projectRoot) return { outcome: 'failed', reason: "the project's folder is unknown" }
      await runtime.worktrees.removeWorktree(taskId, projectRoot, worktree.path)
    }
    await updateTaskOp(db, { id: taskId, worktreePath: null }, deps)
    return { outcome: 'removed' }
  } catch (error) {
    runtime.recordDiagnosticEvent({
      level: 'error',
      source: 'task',
      event: 'task.done_remove_worktree_failed',
      taskId,
      projectId: task.projectId,
      message: errorText(error)
    })
    return { outcome: 'failed', reason: errorText(error) }
  }
}
