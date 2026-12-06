/**
 * Ask gh for each watched task's PR (pr-merge-done-watcher.ts) — on the computer that
 * holds the task's checkout, like every gh call: in the task's path scope, through
 * the routed executor (gh-cli.ts), as the hub's own work (no acting user, whatever
 * request triggered the check).
 *
 * One `gh pr view` per task, the same question the PR panel asks:
 *  - linked PR: `gh pr view <url>` — by url, so any repo; run in the task's own
 *    folder, else its project's folder on that computer;
 *  - otherwise the branch's PR: `gh pr view` in the task's own folder (gh resolves
 *    the head, fork-aware, preferring an open PR).
 * Not batched per repo (`gh pr list --search`): that needs every task's branch first
 * (a git call per task anyway), loses gh's fork-aware resolution, and a sweep checks
 * only open tasks with a PR every few minutes — fewer calls than one open PR panel
 * polling at 30 s.
 *
 * Per task: its PR, `pr: null` (no PR, gh said no, checkout not reachable — nothing
 * to act on), or `error` when the request itself failed (computer gone, refused):
 * the watcher backs off when every check fails.
 */
import type { SlayzoneDb } from '@slayzone/platform'
import { inPathScopeOf } from '@slayzone/platform/path-scope'
import { runAsSecurityActor } from '@slayzone/platform/security-log'
import { TASK_PATHS_MAX, taskOwnFolder, type TaskPathState } from '@slayzone/task-contracts'
import { spawnGh } from './gh-cli'
import type { ObservedPr, PrObservationResult, PrWatchTask } from './pr-merge-done'

export interface PrObserveDeps {
  db: SlayzoneDb
  /** The tasks' folders, from the computers holding them (task `readTaskPaths`). */
  readPaths(taskIds: readonly string[]): Promise<Record<string, TaskPathState>>
  /** The project's folder on the computer that runs the task's work, if known. */
  projectRootForTask(taskId: string, projectId: string): Promise<string | null>
  /** gh processes at once. Default 4. */
  concurrency?: number
}

const PR_FIELDS = 'url,number,state,mergedAt'
const GH_TIMEOUT_MS = 20_000
const STATES = new Set<ObservedPr['state']>(['OPEN', 'CLOSED', 'MERGED'])

export function observeTaskPrs(
  tasks: readonly PrWatchTask[],
  deps: PrObserveDeps
): Promise<PrObservationResult[]> {
  // The hub's own work: placement and the computer's gate judge the task, not
  // whichever request (a user's merge) asked for the check.
  return runAsSecurityActor(null, () => observeAll(tasks, deps))
}

async function observeAll(
  tasks: readonly PrWatchTask[],
  deps: PrObserveDeps
): Promise<PrObservationResult[]> {
  const own = tasks.filter((t) => t.hasOwnCheckout).map((t) => t.id)
  const paths = new Map<string, TaskPathState | Error>()
  for (let i = 0; i < own.length; i += TASK_PATHS_MAX) {
    const slice = own.slice(i, i + TASK_PATHS_MAX)
    try {
      const answer = await deps.readPaths(slice)
      for (const id of slice) if (answer[id]) paths.set(id, answer[id])
    } catch (error) {
      for (const id of slice)
        paths.set(id, error instanceof Error ? error : new Error(String(error)))
    }
  }

  const results: PrObservationResult[] = new Array(tasks.length)
  let next = 0
  const worker = async () => {
    while (next < tasks.length) {
      const index = next++
      results[index] = await observeOne(tasks[index], paths.get(tasks[index].id), deps)
    }
  }
  await Promise.all(Array.from({ length: Math.min(deps.concurrency ?? 4, tasks.length) }, worker))
  return results
}

async function observeOne(
  task: PrWatchTask,
  paths: TaskPathState | Error | undefined,
  deps: PrObserveDeps
): Promise<PrObservationResult> {
  const source = task.prUrl ? 'linked' : 'branch'
  try {
    if (paths instanceof Error) throw paths
    const cwd = task.hasOwnCheckout
      ? taskOwnFolder(paths)
      : await deps.projectRootForTask(task.id, task.projectId)
    if (!cwd) return { taskId: task.id, source, pr: null }
    const args = task.prUrl
      ? ['pr', 'view', task.prUrl, '--json', PR_FIELDS]
      : ['pr', 'view', '--json', PR_FIELDS]
    const result = await inPathScopeOf(deps.db, { taskId: task.id }, 'worktrees.prMergeDone', () =>
      spawnGh(args, { cwd, timeout: GH_TIMEOUT_MS })
    )
    return { taskId: task.id, source, pr: result.status === 0 ? parsePr(result.stdout) : null }
  } catch (error) {
    return { taskId: task.id, error }
  }
}

function parsePr(stdout: string): ObservedPr | null {
  let raw: unknown
  try {
    raw = JSON.parse(stdout)
  } catch {
    return null
  }
  const pr = raw as Partial<Record<keyof ObservedPr, unknown>> | null
  if (!pr || typeof pr.url !== 'string' || typeof pr.number !== 'number') return null
  const state = typeof pr.state === 'string' ? pr.state.toUpperCase() : ''
  if (!STATES.has(state as ObservedPr['state'])) return null
  return {
    url: pr.url,
    number: pr.number,
    state: state as ObservedPr['state'],
    mergedAt: typeof pr.mergedAt === 'string' && pr.mergedAt ? pr.mergedAt : null
  }
}
