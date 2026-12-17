import { useCallback } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { primedQuery, useHubId } from '@slayzone/transport/client'
import { isFullTaskRow } from '@slayzone/task-contracts'
import { taskDetailCache } from './taskDetailCache'
import { useTRPC, useTRPCClient, type TaskTrpcClient } from './trpc'

type TaskTrpc = ReturnType<typeof useTRPC>

/**
 * The task's full row as the page waits for it (`WithFullRow` in
 * TaskDetailDataLoader, and the terminal-first pane) — one definition, so a load and
 * the page's read share the cache entry. An open's `task.openPage` answers it when
 * one is under way (taskPage.ts); else `task.get`.
 */
export function taskFullRowQuery(trpc: TaskTrpc, client: TaskTrpcClient, taskId: string) {
  return primedQuery(
    client,
    'task.get',
    { id: taskId },
    trpc.task.get.queryOptions({ id: taskId }, { staleTime: Infinity, refetchOnWindowFocus: false })
  )
}

/**
 * Warms all the data needed to mount a hidden task's full page on its own hub.
 * A visible task can show its header while a board card's full row loads.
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
  const client = useTRPCClient()
  const queryClient = useQueryClient()
  return useCallback(
    async (taskId: string) => {
      await taskDetailCache.prefetch('taskDetail', taskId, hubId)
      const data = taskDetailCache.peek('taskDetail', taskId, hubId)
      if (data?.task && !isFullTaskRow(data.task)) {
        // prefetchQuery never throws.
        await queryClient.prefetchQuery(taskFullRowQuery(trpc, client, taskId))
      }
    },
    [hubId, trpc, client, queryClient]
  )
}
