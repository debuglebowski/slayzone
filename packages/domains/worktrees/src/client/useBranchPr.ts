import { useQuery } from '@slayzone/transport/client/pane-queries'
import { taskCheckoutPath, useTaskFolders } from './task-folders'
import { useTRPC } from './trpc'
import { useCatchUpOnReveal } from './useCatchUpOnReveal'
import { useWindowFocused } from './useWindowFocused'
import { branchPrPollMs, type BranchPrPollQuery } from './branch-pr-poll'
import type { Task } from '@slayzone/task-contracts'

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
 * The timer also stops while the window is in the background (another app in
 * front) and catches up the same way on focus. After a failure it waits longer
 * (`branchPrPollMs`: doubling per failure in a row, capped), and when the hub says
 * gh is not signed in on that computer it stops until a change (shown again, window
 * focused again, a refresh) re-reads it.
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
  const focused = useWindowFocused()
  const ticking = poll && focused
  // Always counted (failures in a row), whether the timer runs or not.
  const refetchInterval = (query: BranchPrPollQuery) => {
    const ms = branchPrPollMs(query)
    return ticking ? ms : false
  }
  const branchOptions = trpc.worktrees.getCurrentBranch.queryOptions(
    { path: checkoutPath ?? '' },
    { enabled: active, refetchInterval, refetchOnWindowFocus: poll }
  )
  const branchQuery = useQuery(branchOptions)
  const branch = branchQuery.data ?? null
  const prOptions = trpc.worktrees.getPrForCheckout.queryOptions(
    { repoPath: checkoutPath ?? '', branch: branch ?? '' },
    {
      enabled: active && !!branch,
      refetchInterval,
      refetchOnWindowFocus: poll,
      staleTime: 15_000
    }
  )
  const prQuery = useQuery(prOptions)
  useCatchUpOnReveal(ticking, [branchOptions.queryKey, prOptions.queryKey])
  const pr = active && branch ? (prQuery.data ?? null) : null
  return {
    pr,
    checkoutPath,
    loading: branchQuery.isLoading || prQuery.isLoading,
    refetch: prQuery.refetch
  }
}
