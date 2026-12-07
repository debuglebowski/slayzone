import { useQuery } from '@tanstack/react-query'
import { taskCheckoutPath, useTaskFolders } from './task-folders'
import { useTRPC } from './trpc'
import { useCatchUpOnReveal } from './useCatchUpOnReveal'
import type { Task } from '@slayzone/task-contracts'

const POLL_MS = 30_000

/**
 * The PR gh resolves for the task's checked-out branch. Only consulted while the
 * task has no manually linked `pr_url` — a manual link is the override. The one
 * source for every consumer (tab visibility, PR tab, General header): one shared
 * query key, so they dedupe to one `gh pr view` per checkout + branch.
 *
 * Keyed by branch so a branch switch is a fresh key, never the old branch's PR.
 * A failed gh call (auth, network) throws server-side; react-query then keeps the
 * last PR it had instead of blinking it away.
 *
 * `poll: false` (a hidden tab's title chip) reads once and keeps it, without the
 * timer or focus refetches; shown again, what went stale meanwhile re-reads at once.
 */
export function useBranchPr({
  task,
  projectPath,
  enabled,
  poll = true
}: {
  task: Task | null | undefined
  projectPath: string | null
  enabled: boolean
  poll?: boolean
}) {
  const trpc = useTRPC()
  // The checkout a task's branch lives in: its worktree, else its base dir, else the project.
  const folders = useTaskFolders(task)
  const checkoutPath = task ? taskCheckoutPath(task, folders, projectPath) : null
  const active = enabled && !!task && !task.pr_url && !!checkoutPath
  const branchOptions = trpc.worktrees.getCurrentBranch.queryOptions(
    { path: checkoutPath ?? '' },
    { enabled: active, refetchInterval: poll ? POLL_MS : false, refetchOnWindowFocus: poll }
  )
  const branchQuery = useQuery(branchOptions)
  const branch = branchQuery.data ?? null
  const prOptions = trpc.worktrees.getPrForCheckout.queryOptions(
    { repoPath: checkoutPath ?? '', branch: branch ?? '' },
    {
      enabled: active && !!branch,
      refetchInterval: poll ? POLL_MS : false,
      refetchOnWindowFocus: poll,
      staleTime: 15_000
    }
  )
  const prQuery = useQuery(prOptions)
  useCatchUpOnReveal(poll, [branchOptions.queryKey, prOptions.queryKey])
  const pr = active && branch ? (prQuery.data ?? null) : null
  return {
    pr,
    checkoutPath,
    loading: branchQuery.isLoading || prQuery.isLoading,
    refetch: prQuery.refetch
  }
}
