import type { Task } from '@slayzone/task-contracts'
import type { DetectedWorktree, GhPullRequest } from '../shared/types'

/**
 * PR url → the task it belongs to. A manually linked `pr_url` wins; otherwise a
 * task whose worktree has the PR's head branch checked out claims it — the same
 * rule the task's own Git panel uses. Fork PRs never match by branch: their head
 * name says nothing about which local branch they came from. A PR claimed by more
 * than one task (by branch) is left unmatched rather than guessed.
 */
export function mapPrsToTasks<T extends Pick<Task, 'id' | 'pr_url'>>(
  prs: readonly Pick<GhPullRequest, 'url' | 'headRefName' | 'isCrossRepository'>[],
  tasks: readonly T[],
  worktrees: readonly Pick<DetectedWorktree, 'path' | 'branch'>[],
  /** A task's worktree path as its computer answered; undefined = not known (yet). */
  worktreeOf: (task: T) => string | undefined
): Map<string, T> {
  const map = new Map<string, T>()
  for (const task of tasks) {
    if (task.pr_url) map.set(task.pr_url, task)
  }

  const branchByPath = new Map(worktrees.map((w) => [w.path, w.branch]))
  const tasksByBranch = new Map<string, T[]>()
  for (const task of tasks) {
    const worktreePath = task.pr_url ? undefined : worktreeOf(task)
    if (!worktreePath) continue
    const branch = branchByPath.get(worktreePath)
    if (!branch) continue
    tasksByBranch.set(branch, [...(tasksByBranch.get(branch) ?? []), task])
  }

  for (const pr of prs) {
    if (map.has(pr.url) || pr.isCrossRepository) continue
    const claimants = tasksByBranch.get(pr.headRefName)
    if (claimants?.length === 1) map.set(pr.url, claimants[0])
  }
  return map
}
