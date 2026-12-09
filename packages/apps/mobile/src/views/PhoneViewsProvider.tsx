/**
 * The user's views and the questions they show, for the whole app (the Views tab, its
 * badge): read once, above every tab, the way `HubConnections` reads the boards.
 *
 * Which hub the views come from: desktop keeps them in the user's `viewState` setting
 * on its default hub — one per-user record, never merged across hubs. The phone cannot
 * know which hub that is, so it reads every signed-in hub's `viewState` and shows the
 * views of ONE hub (`pickViewsHub`): the PRIMARY hub's (the one signed in first, the hub
 * whose theme paints the app, `app/_layout.tsx`) when it holds views, else the first
 * other hub in sign-in order that does, else desktop's default views. Signing out of it
 * hands the views to the next hub. A change made on desktop arrives live
 * (`notify.onSettingsChanged` naming `viewState`, sent to the user's own clients only).
 *
 * The questions come from EVERY signed-in hub (`reports.asks`, each hub's own list of
 * the tasks the user may see there), like the board: a view across projects shows them
 * all, a view of one project those of the hub that has it. Each hub's list reloads when
 * that hub says tasks changed (`notify.onTasksChanged`: a question asked or answered
 * pings its task), when its socket comes back, and when the app returns to the
 * foreground. Answered ones load only while a screen shows them (`useAnsweredAsks`).
 * Which tasks have an open one is provided to the whole app too (`useOpenAskKeys`,
 * `open-asks.ts`): an open ask is a blocker of the agent group.
 */
import type { HubEntry } from '@slayzone/platform/hub-registry'
import { HubScope, hubFeatureOrThrow, useSubscription } from '@slayzone/transport/client'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import {
  createContext,
  type ReactNode,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState
} from 'react'
import { NO_OPEN_ASKS, type OpenAskKeys } from '../agents/hub-agents'
import { useHubFeeds } from '../hub-connections'
import { useTRPC, useTRPCClient } from '../trpc'
import {
  type HubViewState,
  hasSavedViews,
  type PhoneView,
  parsePhoneViews,
  pickViewsHub
} from './phone-views'
import {
  type AsksLoad,
  type HubAsks,
  type HubPeopleNames,
  mergeAsks,
  phoneBadgeCount
} from './view-asks'
import { OpenAsksContext, openAskKeysOf } from './open-asks'

/** The setting desktop keeps the views in (with its tabs and spaces). */
const VIEW_STATE = { key: 'viewState' } as const
const OPEN_ASKS = { state: 'open' } as const
/** The answered history a view shows: the newest hundred, like desktop's Inbox. */
const ANSWERED_ASKS = { state: 'answered', limit: 100 } as const

/** How the views loaded from their hub. */
export interface ViewsLoad {
  /** Every view in desktop's order, hidden ones too; undefined = none loaded yet. */
  list: PhoneView[] | undefined
  pending: boolean
  /** Why the last load failed; null = it didn't. */
  error: string | null
}

export interface PhoneViewsValue {
  /** The hub the views are read from (`pickViewsHub`); null = signed in to none. */
  viewsHub: HubEntry | null
  views: ViewsLoad
  /** Every signed-in hub's questions, in sign-in order. */
  hubs: HubAsks[]
  /** Load the answered questions until the returned release is called. */
  holdAnswered: () => () => void
}

const PhoneViewsContext = createContext<PhoneViewsValue | null>(null)

export function usePhoneViews(): PhoneViewsValue {
  const value = useContext(PhoneViewsContext)
  if (!value) throw new Error('usePhoneViews must be used within PhoneViewsProvider')
  return value
}

/** Every hub's answered questions load while the calling screen is mounted and `wanted`. */
export function useAnsweredAsks(wanted: boolean): void {
  const { holdAnswered } = usePhoneViews()
  useEffect(() => (wanted ? holdAnswered() : undefined), [wanted, holdAnswered])
}

/**
 * The Views tab's badge: the open questions of the views on the phone whose badge is on,
 * each question once (0 until the views are in).
 */
export function useViewsBadge(): number {
  const { feeds } = useHubFeeds()
  const { views, hubs } = usePhoneViews()
  return views.list ? phoneBadgeCount(views.list, mergeAsks(hubs, 'open'), feeds) : 0
}

const LOADING_VIEWS: ViewsLoad = { list: undefined, pending: true, error: null }
const NOT_LOADED: AsksLoad = { asks: undefined, pending: true, error: null }

/** A hub whose source has not reported yet (the render before its first effect). */
const notReported = (hub: HubEntry): HubAsks => ({
  hub,
  open: NOT_LOADED,
  answered: NOT_LOADED,
  people: null
})

/** A hub whose `viewState` has not been reported yet. */
const notRead = (hub: HubEntry): HubViewState => ({
  hub,
  value: undefined,
  saved: false,
  error: null
})

type ReportAsks = (hubId: string, asks: HubAsks | null) => void
type ReportViewState = (hubId: string, state: HubViewState | null) => void

/** Report into a by-hub map (null: the hub left). */
function reportInto<T>(
  set: (update: (prev: ReadonlyMap<string, T>) => ReadonlyMap<string, T>) => void
) {
  return (hubId: string, value: T | null) =>
    set((prev) => {
      const next = new Map(prev)
      if (value) next.set(hubId, value)
      else next.delete(hubId)
      return next
    })
}

export function PhoneViewsProvider({ children }: { children: ReactNode }) {
  const { feeds } = useHubFeeds()
  const hubs = useMemo(() => feeds.map((f) => f.hub), [feeds])
  const [viewStates, setViewStates] = useState<ReadonlyMap<string, HubViewState>>(new Map())
  const [reports, setReports] = useState<ReadonlyMap<string, HubAsks>>(new Map())
  const [holds, setHolds] = useState(0)

  const reportAsks = useMemo<ReportAsks>(() => reportInto(setReports), [])
  const reportViewState = useMemo<ReportViewState>(() => reportInto(setViewStates), [])
  const holdAnswered = useCallback(() => {
    setHolds((n) => n + 1)
    let released = false
    return () => {
      if (released) return
      released = true
      setHolds((n) => n - 1)
    }
  }, [])

  const source = pickViewsHub(hubs.map((hub) => viewStates.get(hub.id) ?? notRead(hub)))
  // Parsed once per saved text, not on every render.
  const read = source?.kind === 'read' ? source.value : undefined
  const failed = source?.kind === 'failed' ? source.message : null
  const list = useMemo(() => (read === undefined ? undefined : parsePhoneViews(read)), [read])
  const views = useMemo<ViewsLoad>(() => {
    if (failed !== null) return { list: undefined, pending: false, error: failed }
    return list ? { list, pending: false, error: null } : LOADING_VIEWS
  }, [failed, list])
  const viewsHub = source?.hub ?? null

  const value = useMemo<PhoneViewsValue>(
    () => ({
      viewsHub,
      views,
      hubs: hubs.map((hub) => reports.get(hub.id) ?? notReported(hub)),
      holdAnswered
    }),
    [viewsHub, views, hubs, reports, holdAnswered]
  )
  // The tasks with an open question (a blocker of the agent group): a new set only when
  // which tasks have one changes, not on every reload of the lists.
  const askSignature = [...openAskKeysOf(value.hubs)].sort().join('\u0000')
  const openAsks = useMemo<OpenAskKeys>(
    () => (askSignature ? new Set(askSignature.split('\u0000')) : NO_OPEN_ASKS),
    [askSignature]
  )

  return (
    <PhoneViewsContext.Provider value={value}>
      <OpenAsksContext.Provider value={openAsks}>
        {hubs.map((hub) => (
          <HubScope key={hub.id} hubId={hub.id}>
            <HubAsksSource hub={hub} answered={holds > 0} onAsks={reportAsks} />
            <ViewStateSource hub={hub} onViewState={reportViewState} />
          </HubScope>
        ))}
        {children}
      </OpenAsksContext.Provider>
    </PhoneViewsContext.Provider>
  )
}

/**
 * This hub's saved `viewState` (the user's own, on a hub with login), kept current when
 * the user changes it elsewhere. Must sit inside the hub's `HubScope`; renders nothing.
 */
function ViewStateSource({ hub, onViewState }: { hub: HubEntry; onViewState: ReportViewState }) {
  const trpc = useTRPC()
  const queryClient = useQueryClient()
  const saved = useQuery(trpc.settings.get.queryOptions(VIEW_STATE, { staleTime: 30_000 }))
  useSubscription(
    trpc.notify.onSettingsChanged.subscriptionOptions(undefined, {
      onData: (event) => {
        if (event.keys && !event.keys.includes(VIEW_STATE.key)) return
        void queryClient.invalidateQueries(trpc.settings.get.queryFilter(VIEW_STATE))
      }
    })
  )
  const { data: value, error } = saved
  const hasViews = useMemo(() => hasSavedViews(value), [value])
  const message = error ? error.message : null
  useEffect(() => {
    onViewState(hub.id, { hub, value, saved: hasViews, error: message })
  }, [onViewState, hub, value, hasViews, message])
  // Signed out of: its views are not offered any more.
  useEffect(() => () => onViewState(hub.id, null), [onViewState, hub.id])
  return null
}

/**
 * One hub's questions (open; answered while `answered`) and who its people are (for
 * "who answered"). Must sit inside the hub's `HubScope`; renders nothing.
 */
function HubAsksSource({
  hub,
  answered,
  onAsks
}: {
  hub: HubEntry
  answered: boolean
  onAsks: ReportAsks
}) {
  const trpc = useTRPC()
  const queryClient = useQueryClient()
  // A hub older than agents' questions has none: it is never asked (it would answer
  // NOT_FOUND), and says so.
  const supported = useHubHasReports()
  const open = useQuery(
    trpc.reports.asks.queryOptions(OPEN_ASKS, { enabled: supported === true, staleTime: 15_000 })
  )
  const done = useQuery(
    trpc.reports.asks.queryOptions(ANSWERED_ASKS, {
      enabled: answered && supported === true,
      staleTime: 15_000
    })
  )
  const people = useHubPeopleNames()
  // A question asked or answered pings its task: the lists load again. A load already
  // on its way is not restarted (a burst of pings is one reload).
  useSubscription(
    trpc.notify.onTasksChanged.subscriptionOptions(undefined, {
      onData: () =>
        void queryClient.invalidateQueries(trpc.reports.asks.queryFilter(), {
          cancelRefetch: false
        })
    })
  )

  const openLoad = useAsksLoad(open, supported)
  const doneLoad = useAsksLoad(done, supported)
  useEffect(() => {
    onAsks(hub.id, { hub, open: openLoad, answered: doneLoad, people })
  }, [onAsks, hub, openLoad, doneLoad, people])
  // Signed out of: none of its questions stay.
  useEffect(() => () => onAsks(hub.id, null), [onAsks, hub.id])
  return null
}

function useAsksLoad(
  query: {
    data: AsksLoad['asks']
    isPending: boolean
    error: { message: string } | null
  },
  supported: boolean | undefined
): AsksLoad {
  const { data, isPending, error } = query
  const message = error ? error.message : null
  return useMemo(
    () => (supported === false ? HUB_TOO_OLD : { asks: data, pending: isPending, error: message }),
    [data, isPending, message, supported]
  )
}

const HUB_TOO_OLD: AsksLoad = {
  asks: [],
  pending: false,
  error: 'This hub needs an update to show questions.'
}

/** Whether the scoped hub keeps agents' questions (`task-reports`); undefined until it says. */
function useHubHasReports(): boolean | undefined {
  const client = useTRPCClient()
  return useQuery({
    queryKey: ['hub-feature', 'task-reports'],
    queryFn: () =>
      // Rejects while the hub cannot be asked (retried), never a lasting "too old".
      hubFeatureOrThrow(
        client as unknown as Parameters<typeof hubFeatureOrThrow>[0],
        'task-reports'
      ),
    staleTime: Infinity
  }).data
}

/**
 * The signed-in user and every user's name, on a hub with login (`sharing.status`,
 * `sharing.directory`, what the board's assignee badges read); null on a hub without
 * login, or one that cannot say.
 */
function useHubPeopleNames(): HubPeopleNames | null {
  const trpc = useTRPC()
  const status = useQuery({
    ...trpc.sharing.status.queryOptions(),
    staleTime: Number.POSITIVE_INFINITY,
    retry: false
  })
  const viewerId = status.data?.enabled ? (status.data.userId ?? null) : null
  const directory = useQuery({
    ...trpc.sharing.directory.queryOptions(),
    enabled: viewerId !== null,
    staleTime: 60_000,
    retry: false
  })
  const users = directory.data
  return useMemo(() => {
    if (viewerId === null) return null
    const names = new Map((users ?? []).map((u) => [u.id, u.name || u.email]))
    return { viewerId, names }
  }, [viewerId, users])
}
