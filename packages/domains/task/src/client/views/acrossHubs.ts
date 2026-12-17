import { useEffect } from 'react'
import { useQueries } from '@slayzone/transport/client/pane-queries'
import { hashKey, keepPreviousData, useQueryClient, type QueryClient } from '@tanstack/react-query'
import { hubFeatureOrThrow, useFederationOrNull, useHubId } from '@slayzone/transport/client'
import type { HubFeature } from '@slayzone/trpc-server/api-version'
import type { TaskChangeKind } from '@slayzone/task-contracts'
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
 * from a task page (which reads through its hub's own client).
 *
 * A hub's `tasks-changed` refreshes the reads on that hub alone, and only those showing
 * what changed (`refreshOn` vs the event's kinds). A hub that names kinds
 * (`task-change-kinds`: every report and control write signals) is polled only as a
 * slow backstop; an older one every 15 s, as before. Polls pause while the window is
 * hidden (react-query's `refetchIntervalInBackground` is off).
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
  /** The hub names change kinds (`task-change-kinds`): its events keep this read fresh. */
  changeKinds?: boolean
  /** A delta read's (`DeltaRead`): where the next starts, and when it was last read whole. */
  cursor?: number
  fullAt?: number
}

/**
 * What changed on a hub since a delta read: `news` = something it shows may have been
 * added (its kinds, or unknown), `touched` = tasks whose row or controller changed (what
 * it shows of them may have).
 */
export interface DeltaChange {
  news: boolean
  touched: readonly string[]
}

/**
 * A read across hubs kept fresh by deltas: read whole once, then on each task change
 * the hub names only what changed since (`held.cursor`). Read whole again on a change
 * of unknown kinds, at each poll (at most every {@link BACKSTOP_MS}) and on any other
 * refetch (mount, reconnect) — a missed or misapplied delta heals there.
 */
export interface DeltaRead<T> {
  /** The hub feature the delta procedure needs; without it `read` is used, as before. */
  feature: HubFeature
  /** `held` null: read whole. Else what is held, and what changed since. */
  read: (
    client: TaskTrpcClient,
    held: { rows: readonly T[]; cursor: number } | null,
    change: DeltaChange
  ) => Promise<{ rows: readonly T[]; cursor: number }>
}

export function useAcrossHubs<T>(spec: {
  /** Names the read (with `input`) in its key: the same name and input share one query. */
  name: string
  input?: unknown
  feature: HubFeature
  read: (client: TaskTrpcClient) => Promise<readonly T[]>
  /** Ask only these hubs (those signed in); absent: every hub signed in. */
  hubIds?: readonly string[]
  /**
   * What of a task, changed on a hub, this read shows (`TasksChangedEvent.kinds`): a
   * change of another kind does not refresh it. Absent: any change refreshes it. `[]`:
   * never refreshed by task changes (only by its poll and `invalidateAcrossHubs`).
   */
  refreshOn?: readonly TaskChangeKind[]
  /** On a hub with its feature, a task change reads only what changed (`DeltaRead`). */
  delta?: DeltaRead<T>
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
      queryFn: () => {
        const key = keyOf(hubId)
        const held = queryClient.getQueryData<HubAnswer<T>>(key)
        return answerOf(client, spec, held, takeDeltaChange(hashKey(key)))
      },
      // What `acrossHubsTasksChanged` matches an event's kinds against, and whether it
      // notes the changes for a delta read.
      meta: { [REFRESH_ON]: spec.refreshOn ?? null, [DELTA]: !!spec.delta },
      enabled: spec.enabled ?? true,
      refetchInterval: (query: { state: { data?: unknown } }) =>
        pollIntervalOf(query.state.data as HubAnswer<T> | undefined, spec.refetchInterval),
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
  const refresh = (read?: (client: TaskTrpcClient) => Promise<readonly T[]>): Promise<void> => {
    const asked = read ? { feature: spec.feature, read } : spec
    return Promise.allSettled(
      hubs.map(({ hubId, client }) =>
        answerOf(client, asked, undefined, undefined).then((answer) => {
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

/**
 * One hub's answer: its rows, or none when it is older than `feature`. A delta read
 * (`spec.delta`, on a hub with its feature) asks only what changed when a task change
 * was noted for it (`change`) and what it holds was read whole within the backstop.
 */
async function answerOf<T>(
  client: TaskTrpcClient,
  spec: {
    feature: HubFeature
    read: (client: TaskTrpcClient) => Promise<readonly T[]>
    delta?: DeltaRead<T>
  },
  held: HubAnswer<T> | undefined,
  change: DeltaChange | 'full' | undefined
): Promise<HubAnswer<T>> {
  // A hub that cannot be asked right now fails the read (it is retried), never counts
  // as too old: that answer would stick until the next poll.
  const asked = client as unknown as Parameters<typeof hubFeatureOrThrow>[0]
  const supported = await hubFeatureOrThrow(asked, spec.feature)
  if (!supported) return NO_ROWS
  // Cached per client (`hub.describe` once): never a second request per read.
  const changeKinds = await hubFeatureOrThrow(asked, 'task-change-kinds').catch(() => false)
  const delta = spec.delta
  if (delta && (await hubFeatureOrThrow(asked, delta.feature).catch(() => false))) {
    const now = Date.now()
    if (
      !held ||
      held.cursor === undefined ||
      change === undefined ||
      change === 'full' ||
      now - (held.fullAt ?? 0) >= BACKSTOP_MS
    ) {
      const out = await delta.read(client, null, { news: true, touched: [] })
      return { rows: out.rows, cursor: out.cursor, fullAt: now, tooOld: false, changeKinds }
    }
    const out = await delta.read(client, { rows: held.rows, cursor: held.cursor }, change)
    return { ...held, rows: out.rows, cursor: out.cursor, changeKinds }
  }
  return { rows: await spec.read(client), tooOld: false, changeKinds }
}

/** Task changes noted for delta reads (by query hash), taken by their next read. */
const deltaChanges = new Map<string, { news: boolean; touched: Set<string> } | 'full'>()

function takeDeltaChange(hash: string): DeltaChange | 'full' | undefined {
  const noted = deltaChanges.get(hash)
  deltaChanges.delete(hash)
  if (noted === undefined || noted === 'full') return noted
  return { news: noted.news, touched: [...noted.touched] }
}

/** Note a hub's task change for its delta reads (their next read asks only for it). */
function noteDeltaChange(
  hubId: string,
  taskIds: readonly string[] | null,
  kinds: ReadonlySet<TaskChangeKind> | null
): void {
  for (const c of clients.keys()) {
    for (const q of c.getQueryCache().findAll({ queryKey: [ACROSS_HUBS_KEY] })) {
      if (!q.meta?.[DELTA] || (hubId && q.queryKey[2] !== hubId)) continue
      const noted = deltaChanges.get(q.queryHash)
      if (noted === 'full') continue
      if (taskIds === null || kinds === null) {
        deltaChanges.set(q.queryHash, 'full')
        continue
      }
      const next = noted ?? { news: false, touched: new Set<string>() }
      const shows = q.meta?.[REFRESH_ON] as readonly TaskChangeKind[] | null | undefined
      // Something it shows may have been added: a kind it refreshes on besides the
      // row and controller (which change what it shows of held tasks).
      if (!shows || shows.some((k) => k !== 'row' && k !== 'controls' && kinds.has(k)))
        next.news = true
      if (kinds.has('row') || kinds.has('controls')) for (const id of taskIds) next.touched.add(id)
      deltaChanges.set(q.queryHash, next)
    }
  }
}

/**
 * How often a hub's read is polled: its own interval when it has one, else a slow
 * backstop for a hub whose events name their kinds (a writer that missed one), else
 * 15 s (an older hub's report and control writes may not signal).
 */
export function pollIntervalOf(
  answer: Pick<HubAnswer<unknown>, 'changeKinds'> | undefined,
  own: number | undefined
): number {
  if (own !== undefined) return own
  return answer?.changeKinds ? BACKSTOP_MS : POLL_MS
}

const POLL_MS = 15_000
const BACKSTOP_MS = 2 * 60_000
/** Query `meta` key: the spec's `refreshOn`. */
const REFRESH_ON = 'acrossHubsRefreshOn'
/** Query `meta` key: the read is a delta read (`spec.delta`). */
const DELTA = 'acrossHubsDelta'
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

/** What a hub said changed: its tasks' `kinds` (null: any). */
export interface AcrossHubsChange {
  hubId: string
  /** The tasks named; null = unknown scope (any kind). */
  taskIds: readonly string[] | null
  kinds: readonly TaskChangeKind[] | null
}

interface PendingRefresh {
  timer: ReturnType<typeof setTimeout>
  /** Changed since the last refresh: null = any kind; undefined = nothing. */
  kinds: Set<TaskChangeKind> | null | undefined
}
/** One throttle per hub (`''`: every hub, a change of unknown origin). */
const pending = new Map<string, PendingRefresh>()

/** Refresh the reads of `hubId` ('' = every hub) showing one of `kinds` (null: any). */
function refreshChanged(hubId: string, kinds: ReadonlySet<TaskChangeKind> | null): Promise<void> {
  return Promise.all(
    [...clients.keys()].map((c) =>
      c.invalidateQueries({
        queryKey: [ACROSS_HUBS_KEY],
        predicate: (q) => {
          if (hubId && q.queryKey[2] !== hubId) return false
          const shows = q.meta?.[REFRESH_ON] as readonly TaskChangeKind[] | null | undefined
          if (!shows) return true
          if (shows.length === 0) return false
          return kinds === null || shows.some((k) => kinds.has(k))
        }
      })
    )
  ).then(() => undefined)
}

/**
 * A hub said tasks changed (`notify.onTasksChanged`): an agent may have reported (a
 * question, a note, an answer) or a Controlled by link changed. Refresh the shown reads
 * of that hub that show what changed — at once, then at most once per
 * {@link CHANGE_REFRESH_MS} while changes keep coming (a busy agent writes often), the
 * last change always included. Without `change` (its hub unknown): every hub's.
 */
export function acrossHubsTasksChanged(change?: AcrossHubsChange): void {
  if (clients.size === 0) return
  const hubId = change?.hubId ?? ''
  const kinds = change && change.taskIds !== null && change.kinds ? new Set(change.kinds) : null
  noteDeltaChange(hubId, change ? change.taskIds : null, kinds)
  const open = pending.get(hubId)
  if (open) {
    if (kinds === null || open.kinds === null) open.kinds = null
    else open.kinds = new Set([...(open.kinds ?? []), ...kinds])
    return
  }
  void refreshChanged(hubId, kinds)
  const state: PendingRefresh = {
    kinds: undefined,
    timer: setTimeout(function settle() {
      if (state.kinds === undefined) {
        pending.delete(hubId)
        return
      }
      const merged = state.kinds
      state.kinds = undefined
      void refreshChanged(hubId, merged)
      state.timer = setTimeout(settle, CHANGE_REFRESH_MS)
    }, CHANGE_REFRESH_MS)
  }
  pending.set(hubId, state)
}

/** Test seam: forget the throttles. */
export function __resetAcrossHubsForTest(): void {
  for (const p of pending.values()) clearTimeout(p.timer)
  pending.clear()
  deltaChanges.clear()
}
