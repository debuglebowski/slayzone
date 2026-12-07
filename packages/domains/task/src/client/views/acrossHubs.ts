import { useEffect } from 'react'
import {
  keepPreviousData,
  useQueries,
  useQueryClient,
  type QueryClient
} from '@tanstack/react-query'
import { hubFeatureOrThrow, useFederationOrNull, useHubId } from '@slayzone/transport/client'
import type { HubFeature } from '@slayzone/trpc-server/api-version'
import { useTRPCClient, type TaskTrpcClient } from '../trpc'

/**
 * Reads across every hub (docs/plans/spaces-and-views.md, "Data across tasks"): a view
 * shows the tasks of every hub the user is signed in to, so its panels ask each hub and
 * merge the answers, each row tagged with its hub — like the board. A hub older than
 * the procedure's feature (`hub.describe` → `features`) is never called: it has nothing
 * to show and is listed in `tooOld`, so the panel can say to update it.
 *
 * Keys live under {@link ACROSS_HUBS_KEY} (never a hub's `trpc` key: the rows here are
 * tagged). Every query client that holds such reads registers itself, so
 * `invalidateAcrossHubs` refreshes them all after the app's own write — from a view or
 * from a task page (which reads through its hub's own client); every hub is also polled.
 */

export const ACROSS_HUBS_KEY = 'acrossHubs'

/** The default hub's id where there is no federation (a single-hub renderer). */
const LOCAL = 'local'

export interface HubClient {
  hubId: string
  client: TaskTrpcClient
  /** The hub this component already talks to (its HubScope's, else the default hub). */
  isHere: boolean
}

/**
 * Every hub the user is signed in to: the one this component already talks to first
 * (the ambient client), then the others, the default hub among them.
 */
export function useHubClients(): HubClient[] {
  const here = useTRPCClient()
  const fed = useFederationOrNull()
  const hereId = useHubId() ?? fed?.defaultHubId ?? LOCAL
  const others = (fed?.hubs ?? []).flatMap((hub) => {
    if (hub.id === hereId || !hub.url) return []
    const resolved = fed?.resolve(hub.id)
    return resolved
      ? [{ hubId: hub.id, client: resolved.ws.client as TaskTrpcClient, isHere: false }]
      : []
  })
  return [{ hubId: hereId, client: here, isHere: true }, ...others]
}

export type OnHub<T> = T & { hubId: string }

export interface AcrossHubs<T> {
  /** Every hub's rows, tagged with their hub; absent until one hub answered. */
  data: OnHub<T>[] | undefined
  /**
   * Each asked hub: its rows (absent until it answered; a too-old hub has none) and
   * its last read's error (null: fine). A hub that failed after answering keeps its
   * last rows.
   */
  byHub: { hubId: string; rows: OnHub<T>[] | undefined; error: string | null }[]
  /** Hubs older than the feature: nothing to show from them. */
  tooOld: string[]
  /**
   * Ask every asked hub again now, with `read` (default: the spec's), and show what
   * they answer. One hub failing does not stop the others; it resolves once all
   * settled.
   */
  refresh: (read?: (client: TaskTrpcClient) => Promise<readonly T[]>) => Promise<void>
}

interface HubAnswer<T> {
  rows: readonly T[]
  tooOld: boolean
}

export function useAcrossHubs<T>(spec: {
  /** Names the read (with `input`) in its key: the same name and input share one query. */
  name: string
  input?: unknown
  feature: HubFeature
  read: (client: TaskTrpcClient) => Promise<readonly T[]>
  /** Ask only these hubs (those signed in); absent: every hub signed in. */
  hubIds?: readonly string[]
  enabled?: boolean
  refetchInterval?: number
  /** Read again when the window gets focus. Default off. */
  refetchOnWindowFocus?: boolean
  /** How long an answer counts as fresh (a remount reads again after it). Default 0. */
  staleTime?: number
  /** Attempts after a failed read (default 3: a hub briefly unreachable). */
  retry?: number
  /** While a new `input` loads, keep showing the last one's rows (no flicker). */
  keepPrevious?: boolean
}): AcrossHubs<T> {
  const signedIn = useHubClients()
  const only = spec.hubIds ? new Set(spec.hubIds) : null
  const hubs = only ? signedIn.filter((h) => only.has(h.hubId)) : signedIn
  const queryClient = useQueryClient()
  useEffect(() => registerClient(queryClient), [queryClient])
  const keyOf = (hubId: string) => [ACROSS_HUBS_KEY, spec.name, hubId, spec.input ?? null] as const
  const results = useQueries({
    queries: hubs.map(({ hubId, client }) => ({
      queryKey: keyOf(hubId),
      queryFn: () => answerOf(client, spec.feature, spec.read),
      enabled: spec.enabled ?? true,
      refetchInterval: spec.refetchInterval ?? POLL_MS,
      refetchOnWindowFocus: spec.refetchOnWindowFocus ?? false,
      staleTime: spec.staleTime ?? 0,
      // A hub briefly unreachable (booting, reconnecting): ask again soon, not at the
      // next poll (the app's queries do not retry by default).
      retry: spec.retry ?? RETRIES,
      retryDelay: RETRY_DELAY_MS,
      placeholderData: spec.keepPrevious ? keepPreviousData : undefined
    }))
  })
  const byHub = hubs.map(({ hubId }, i) => {
    const answer = results[i]?.data as HubAnswer<T> | undefined
    const error = results[i]?.error
    return {
      hubId,
      rows: answer?.rows.map((row) => ({ ...row, hubId })),
      error: error ? (error instanceof Error ? error.message : String(error)) : null
    }
  })
  const tooOld = hubs.flatMap(({ hubId }, i) =>
    (results[i]?.data as HubAnswer<T> | undefined)?.tooOld ? [hubId] : []
  )
  const specRead = spec.read
  const feature = spec.feature
  const refresh = (read?: (client: TaskTrpcClient) => Promise<readonly T[]>): Promise<void> => {
    const reader = read ?? specRead
    return Promise.allSettled(
      hubs.map(({ hubId, client }) =>
        answerOf(client, feature, reader).then((answer) => {
          queryClient.setQueryData(keyOf(hubId), answer)
        })
      )
    ).then(() => undefined)
  }
  return {
    data: byHub.some((h) => h.rows !== undefined) ? byHub.flatMap((h) => h.rows ?? []) : undefined,
    byHub,
    tooOld,
    refresh
  }
}

/** One hub's answer: its rows, or none when it is older than `feature`. */
async function answerOf<T>(
  client: TaskTrpcClient,
  feature: HubFeature,
  read: (client: TaskTrpcClient) => Promise<readonly T[]>
): Promise<HubAnswer<T>> {
  // A hub that cannot be asked right now fails the read (it is retried), never counts
  // as too old: that answer would stick until the next poll.
  const supported = await hubFeatureOrThrow(
    client as unknown as Parameters<typeof hubFeatureOrThrow>[0],
    feature
  )
  return supported ? { rows: await read(client), tooOld: false } : NO_ROWS
}

const POLL_MS = 15_000
const RETRIES = 3
const RETRY_DELAY_MS = 1_000
const NO_ROWS: HubAnswer<never> = { rows: [], tooOld: true }

/** Query clients holding reads across hubs, with how many readers each (mounted). */
const clients = new Map<QueryClient, number>()
function registerClient(queryClient: QueryClient): () => void {
  clients.set(queryClient, (clients.get(queryClient) ?? 0) + 1)
  return () => {
    const n = (clients.get(queryClient) ?? 1) - 1
    if (n > 0) clients.set(queryClient, n)
    else clients.delete(queryClient)
  }
}

/**
 * Refresh the reads across hubs (`name`: one kind, e.g. `controls.list`; none: all)
 * after the app's own write — an answer, a handoff, a Controlled by link — wherever
 * they are shown.
 */
export function invalidateAcrossHubs(name?: string): Promise<void> {
  const queryKey = name ? [ACROSS_HUBS_KEY, name] : [ACROSS_HUBS_KEY]
  return Promise.all([...clients.keys()].map((c) => c.invalidateQueries({ queryKey }))).then(
    () => undefined
  )
}

/** At most one refresh per this window while a hub keeps saying tasks changed. */
const CHANGE_REFRESH_MS = 1_500
let changeTimer: ReturnType<typeof setTimeout> | null = null
let changeAgain = false

/**
 * A hub said tasks changed (`notify.onTasksChanged`): an agent may have reported (a
 * question, a note, an answer) or a Controlled by link changed. Refresh the shown reads
 * across hubs — at once, then at most once per {@link CHANGE_REFRESH_MS} while changes
 * keep coming (a busy agent writes often), the last change always included.
 */
export function acrossHubsTasksChanged(): void {
  if (clients.size === 0) return
  if (changeTimer) {
    changeAgain = true
    return
  }
  void invalidateAcrossHubs()
  changeTimer = setTimeout(function settle() {
    if (!changeAgain) {
      changeTimer = null
      return
    }
    changeAgain = false
    void invalidateAcrossHubs()
    changeTimer = setTimeout(settle, CHANGE_REFRESH_MS)
  }, CHANGE_REFRESH_MS)
}
