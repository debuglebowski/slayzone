/**
 * Each task's place — this device or a remote computer — for the sidebar's computer
 * icon. One `computers.list` per hub the tasks live on (not a `resolveTaskComputer`
 * per task), matched in the client by `taskComputerPlace`, the same rule the screenshot
 * button uses to ask "is this terminal on my machine".
 *
 * A task whose hub list is not in yet has no entry: no icon rather than a guess.
 * Lists refresh the moment a hub reports a computer connecting or dropping
 * (`computers.onStatusChange`), and when that push (re)starts (a dropped socket missed
 * what was pushed meanwhile). Only a hub whose push is not running (an older hub
 * without it) is polled, every minute.
 *
 * @module task/client/useTaskComputerPlaces
 */
import { useEffect, useMemo, useState } from 'react'
import { useQueries, useQuery } from '@slayzone/transport/client/pane-queries'
import { useQueryClient } from '@tanstack/react-query'
import type { Task } from '@slayzone/task-contracts'
import type { Project } from '@slayzone/projects-contracts'
import { workComputerId } from '@slayzone/projects-contracts/placements'
import {
  electronBootstrap,
  getClientForHub,
  LOCAL_COMPUTER_HUBS_KEY,
  useHubOwnershipStore,
  useHubRegistryStore
} from '@slayzone/transport/client'
import { useTRPCClient } from './trpc'
import {
  taskComputerPlace,
  type PlaceComputerRow,
  type TaskComputerPlace
} from './task-computer-place'

/** The root of every per-hub list key here. */
export const TASK_COMPUTER_PLACES_QUERY_ROOT = ['task-computer-places'] as const

interface ComputersClient {
  computers: {
    list: { query(): Promise<PlaceComputerRow[]> }
    onStatusChange: {
      subscribe(
        input: undefined,
        opts: { onData: () => void; onStarted?: () => void; onError?: (err: unknown) => void }
      ): { unsubscribe(): void }
    }
  }
}

export function useTaskComputerPlaces(
  tasks: readonly Task[],
  projects: readonly Project[]
): ReadonlyMap<string, TaskComputerPlace> {
  const ambient = useTRPCClient()
  const queryClient = useQueryClient()
  const hubs = useHubRegistryStore((s) => s.hubs)
  const defaultHubId = useHubRegistryStore((s) => s.defaultHubId)
  const hubIdByProject = useHubOwnershipStore((s) => s.hubIdByProject)

  const hubOf = (projectId: string): string => hubIdByProject.get(projectId) ?? defaultHubId
  const hubIds = [...new Set(tasks.map((t) => hubOf(t.project_id)))].sort()
  const clientFor = (hubId: string): ComputersClient =>
    getClientForHub(hubId, ambient as never) as unknown as ComputersClient
  // Hubs whose status push is running: their lists need no poll.
  const [pushing, setPushing] = useState<ReadonlySet<string>>(() => new Set())

  const lists = useQueries({
    queries: hubIds.map((hubId) => ({
      queryKey: [...TASK_COMPUTER_PLACES_QUERY_ROOT, hubId],
      queryFn: () => clientFor(hubId).computers.list.query(),
      staleTime: 30_000,
      refetchInterval: pushing.has(hubId) ? (false as const) : 60_000,
      retry: false
    }))
  })
  const anyRemoteHub = hubIds.some((id) => !hubs.some((h) => h.id === id && h.kind === 'local'))
  const myComputers = useQuery({
    queryKey: [...LOCAL_COMPUTER_HUBS_KEY],
    queryFn: () => electronBootstrap.getLocalComputerHubs(),
    enabled: anyRemoteHub,
    staleTime: 30_000
  }).data

  // Push: refetch a hub's list as soon as it reports a computer connecting or
  // dropping, and when the push restarts (it missed what was pushed while down).
  const hubKey = hubIds.join('\0')
  useEffect(() => {
    const ids = hubKey.split('\0').filter(Boolean)
    const mark = (hubId: string, on: boolean): void =>
      setPushing((prev) => {
        if (prev.has(hubId) === on) return prev
        const next = new Set(prev)
        if (on) next.add(hubId)
        else next.delete(hubId)
        return next
      })
    const subs = ids.map((hubId) => {
      const refetch = (): void =>
        void queryClient.invalidateQueries({
          queryKey: [...TASK_COMPUTER_PLACES_QUERY_ROOT, hubId]
        })
      let started = false
      return (
        getClientForHub(hubId, ambient as never) as unknown as ComputersClient
      ).computers.onStatusChange.subscribe(undefined, {
        onStarted: () => {
          // The first start follows the list's own first read.
          if (started) refetch()
          started = true
          mark(hubId, true)
        },
        onData: refetch,
        // An older hub without the event: the poll refreshes the list.
        onError: () => mark(hubId, false)
      })
    })
    // A hub's mark stays across a re-subscribe: its new push marks it again, or
    // unmarks it on an error.
    return () => subs.forEach((s) => s.unsubscribe())
  }, [hubKey, ambient, queryClient])

  const listByHub = new Map(hubIds.map((id, i) => [id, lists[i]?.data]))
  const projectById = new Map(projects.map((p) => [p.id, p]))
  const entries: Array<[string, TaskComputerPlace]> = []
  for (const task of tasks) {
    const hubId = hubOf(task.project_id)
    const hubIsLocal = hubs.some((h) => h.id === hubId && h.kind === 'local')
    const place = taskComputerPlace({
      computerId: workComputerId(task, projectById.get(task.project_id)),
      hubIsLocal,
      myComputerIdOnHub: hubIsLocal ? null : (myComputers?.[hubId]?.computerId ?? null),
      computers: listByHub.get(hubId)
    })
    if (place) entries.push([task.id, place])
  }
  // Same places → the same Map (rows memoize on it).
  const signature = JSON.stringify(entries)
  return useMemo(() => new Map<string, TaskComputerPlace>(JSON.parse(signature)), [signature])
}
