import { useEffect, useMemo, useState } from 'react'
import { useQueries, useQuery } from '@tanstack/react-query'
import { hubHasFeature, useFederationOrNull } from '@slayzone/transport/client'
import type { Task } from '@slayzone/task-contracts'
import { useTRPCClient } from './client/trpc'

/** Typing pause before the hubs are asked. */
export const HUB_TASK_SEARCH_DEBOUNCE_MS = 200
/** Shorter queries stay with the board search (too broad for the hub's). */
export const HUB_TASK_SEARCH_MIN_CHARS = 2

type Client = Parameters<typeof hubHasFeature>[0]
type SearchClient = {
  task: {
    search: { query: (input: { query: string; limit: number }) => Promise<{ tasks: Task[] }> }
  }
}

/** One hub's search: asked only when the hub has `task-search`. */
async function searchHub(client: Client, query: string): Promise<Task[]> {
  if (!(await hubHasFeature(client, 'task-search'))) return []
  const { tasks } = await (client as unknown as SearchClient).task.search.query({
    query,
    limit: 25
  })
  return tasks
}

/**
 * Every connected hub's task search (`task.search`) for the palette's query, once
 * typing pauses: titles and descriptions, archived tasks included. The default hub's
 * hits first. Undefined while off or waiting; a hub without the `task-search` feature
 * adds none — the palette then shows the board search alone for it, as before.
 */
export function useHubTaskSearch(query: string, enabled: boolean): readonly Task[] | undefined {
  const defaultClient = useTRPCClient() as unknown as Client
  const fed = useFederationOrNull()
  const trimmed = query.trim()
  const [settled, setSettled] = useState('')
  useEffect(() => {
    const t = setTimeout(() => setSettled(trimmed), HUB_TASK_SEARCH_DEBOUNCE_MS)
    return () => clearTimeout(t)
  }, [trimmed])
  const ask = enabled && settled.length >= HUB_TASK_SEARCH_MIN_CHARS
  // The default hub through the ambient client; every other hub through its own.
  const others = useMemo(
    () =>
      (fed?.hubs ?? [])
        .filter((h) => h.id !== fed?.defaultHubId && !!h.url)
        .flatMap((h) => {
          const resolved = fed?.resolve(h.id)
          return resolved ? [{ id: h.id, client: resolved.ws.client as unknown as Client }] : []
        }),
    [fed]
  )
  const { data: own } = useQuery({
    queryKey: ['hub-task-search', 'default', settled],
    queryFn: () => searchHub(defaultClient, settled),
    enabled: ask,
    staleTime: 30_000
  })
  // One array of every other hub's hits (react-query keeps it stable while unchanged).
  const extra = useQueries({
    queries: others.map((h) => ({
      queryKey: ['hub-task-search', h.id, settled],
      queryFn: () => searchHub(h.client, settled),
      enabled: ask,
      staleTime: 30_000
    })),
    combine: (results) => results.flatMap((r) => r.data ?? [])
  })
  return useMemo(() => {
    if (!ask || settled !== trimmed) return undefined
    const all = [...(own ?? []), ...extra]
    return own === undefined && all.length === 0 ? undefined : all
  }, [ask, settled, trimmed, own, extra])
}
