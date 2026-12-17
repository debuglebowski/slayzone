import { useMemo } from 'react'
import { useQuery } from '@slayzone/transport/client/pane-queries'
import { hubHasFeature } from '@slayzone/transport/client'
import type { Task } from '@slayzone/task-contracts'
import { useTRPC, useUnscopedTRPCClient } from './trpc'

/**
 * `tasks` plus the project's archived tasks, for a view that matches against them
 * (a pull request linked to a task that has since been archived). A board without
 * archived tasks (`board-archived-scope`) does not hold them, so they are loaded while
 * the view is shown; on an older hub the board already does.
 */
export function useWithArchivedTasks(
  tasks: Task[],
  projectId: string | null,
  enabled: boolean
): Task[] {
  const trpc = useTRPC()
  // The unscoped client: the hub's `describe` answer is remembered per client.
  const client = useUnscopedTRPCClient()
  const { data: supported } = useQuery({
    queryKey: ['hub-feature', 'board-archived-scope'],
    queryFn: () =>
      hubHasFeature(
        client as unknown as Parameters<typeof hubHasFeature>[0],
        'board-archived-scope'
      ),
    staleTime: Infinity,
    enabled
  })
  const { data } = useQuery(
    trpc.task.loadArchivedRows.queryOptions(
      { projectId: projectId ?? '', rows: 'card' },
      { enabled: enabled && !!projectId && supported === true, staleTime: 30_000 }
    )
  )
  return useMemo(() => {
    const archived = (data?.tasks ?? []) as Task[]
    if (archived.length === 0) return tasks
    const have = new Set(tasks.map((t) => t.id))
    const extra = archived.filter((t) => !have.has(t.id))
    return extra.length ? [...tasks, ...extra] : tasks
  }, [tasks, data])
}
