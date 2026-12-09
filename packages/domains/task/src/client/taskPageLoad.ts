import { useCallback } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { useHubId } from '@slayzone/transport/client'
import { isFullTaskRow } from '@slayzone/task-contracts'
import { taskDetailCache } from './taskDetailCache'
import { useTRPC } from './trpc'

type TaskTrpc = ReturnType<typeof useTRPC>

/**
 * The task's full row as the page waits for it (`WithFullRow` in
 * TaskDetailDataLoader) — one definition, so a load and the page's read share
 * the cache entry.
 */
export function taskFullRowQuery(trpc: TaskTrpc, taskId: string) {
  return trpc.task.get.queryOptions(
    { id: taskId },
    { staleTime: Infinity, refetchOnWindowFocus: false }
  )
}

/**
 * Loads everything `TaskDetailDataLoader` suspends on for a task, on the
 * enclosing HubScope's hub: its detail (`taskDetailCache`) and, when that detail
 * carries only a board card row, the task's full row. Once the returned promise
 * settles, the loader renders the page without suspending.
 *
 * A hidden tab's pane hydrates only after this (pane-hydration.ts): a hydration
 * that suspended instead committed a Suspense fallback, and every fallback a
 * commit shows or hides holds back React's next Suspense-retry commit by 300ms —
 * with one hydration per ~100ms, the on-screen tab's own retry (its page after its
 * data or chunks arrived) waited until the whole queue drained, ~4s on a 40-tab
 * restore.
 *
 * Never rejects: a failed load leaves the page to fetch again and show its error.
 */
export function useTaskPageLoad(): (taskId: string) => Promise<void> {
  const hubId = useHubId() ?? undefined
  const trpc = useTRPC()
  const queryClient = useQueryClient()
  return useCallback(
    async (taskId: string) => {
      await taskDetailCache.prefetch('taskDetail', taskId, hubId)
      const data = taskDetailCache.peek('taskDetail', taskId, hubId)
      if (data?.task && !isFullTaskRow(data.task)) {
        // prefetchQuery never throws.
        await queryClient.prefetchQuery(taskFullRowQuery(trpc, taskId))
      }
    },
    [hubId, trpc, queryClient]
  )
}
