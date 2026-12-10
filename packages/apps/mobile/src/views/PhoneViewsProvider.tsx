/**
 * The user's views, for the whole app (the Views tab, its badge): read once, above
 * every tab, the way `HubConnections` reads the boards.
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
 * A view's tasks come from EVERY signed-in hub's board and agents (`useHubFeeds`,
 * `view-tasks.ts`), like the board: a view across projects shows them all, a view of
 * one project those of the hub that has it.
 */
import type { HubEntry } from '@slayzone/platform/hub-registry'
import { HubScope, useSubscription } from '@slayzone/transport/client'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { createContext, type ReactNode, useContext, useEffect, useMemo, useState } from 'react'
import { useHubFeeds } from '../hub-connections'
import { useTRPC } from '../trpc'
import {
  type HubViewState,
  hasSavedViews,
  type PhoneView,
  parsePhoneViews,
  pickViewsHub
} from './phone-views'
import { openHubTasks, phoneBadgeCount } from './view-tasks'

/** The setting desktop keeps the views in (with its tabs and spaces). */
const VIEW_STATE = { key: 'viewState' } as const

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
}

const PhoneViewsContext = createContext<PhoneViewsValue | null>(null)

export function usePhoneViews(): PhoneViewsValue {
  const value = useContext(PhoneViewsContext)
  if (!value) throw new Error('usePhoneViews must be used within PhoneViewsProvider')
  return value
}

/**
 * The Views tab's badge: the tasks in Needs you of the views on the phone whose badge is
 * on, each task once (0 until the views are in).
 */
export function useViewsBadge(): number {
  const { feeds } = useHubFeeds()
  const { views } = usePhoneViews()
  return views.list ? phoneBadgeCount(views.list, openHubTasks(feeds)) : 0
}

const LOADING_VIEWS: ViewsLoad = { list: undefined, pending: true, error: null }

/** A hub whose `viewState` has not been reported yet. */
const notRead = (hub: HubEntry): HubViewState => ({
  hub,
  value: undefined,
  saved: false,
  error: null
})

type ReportViewState = (hubId: string, state: HubViewState | null) => void

export function PhoneViewsProvider({ children }: { children: ReactNode }) {
  const { feeds } = useHubFeeds()
  const hubs = useMemo(() => feeds.map((f) => f.hub), [feeds])
  const [viewStates, setViewStates] = useState<ReadonlyMap<string, HubViewState>>(new Map())

  const reportViewState = useMemo<ReportViewState>(
    () => (hubId, value) =>
      setViewStates((prev) => {
        const next = new Map(prev)
        if (value) next.set(hubId, value)
        else next.delete(hubId)
        return next
      }),
    []
  )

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

  const value = useMemo<PhoneViewsValue>(() => ({ viewsHub, views }), [viewsHub, views])

  return (
    <PhoneViewsContext.Provider value={value}>
      {hubs.map((hub) => (
        <HubScope key={hub.id} hubId={hub.id}>
          <ViewStateSource hub={hub} onViewState={reportViewState} />
        </HubScope>
      ))}
      {children}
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
