/**
 * Queries that rest while their pane is off screen.
 *
 * Every open tab stays mounted (hidden with `display: none`), so each hidden task page
 * kept refetching its queries on every window focus and kept its polls running: one
 * focus cost every open tab's reads. Inside a {@link PaneActiveProvider} that says
 * the pane is not on screen, these drop-in replacements for TanStack's hooks turn off
 * the query's OWN work — `refetchOnWindowFocus` and `refetchInterval` — and nothing
 * else: the query stays enabled and subscribed, so an invalidation (a push) still
 * refetches it, and what the pane shows when revealed is never older than before.
 *
 * When the pane shows again it does the work it skipped: a query refetches if a focus
 * went by while hidden and that focus would have refetched it (stale, focus refetch
 * on), or if a poll tick went by (hidden for at least its interval).
 *
 * Outside a provider (any surface that is not a tab pane) they behave exactly like
 * TanStack's. Same signatures; the task-page packages import them from here (lint).
 *
 * @module transport/client/paneQueries
 */
import { createContext, useContext, useEffect, useRef, type ReactNode } from 'react'
import {
  focusManager,
  useInfiniteQuery as tanstackUseInfiniteQuery,
  useQueries as tanstackUseQueries,
  useQuery as tanstackUseQuery,
  useQueryClient,
  useSuspenseQuery as tanstackUseSuspenseQuery,
  type Query,
  type QueryClient,
  type QueryKey
} from '@tanstack/react-query'
import { useStableCallback } from './useStableCallback'

const PaneActiveContext = createContext(true)

/** Whether the pane around this component is on screen (true outside any pane). */
export function usePaneActive(): boolean {
  return useContext(PaneActiveContext)
}

/** Says whether the content is on screen: its queries rest while it is not. */
export function PaneActiveProvider({
  active,
  children
}: {
  active: boolean
  children: ReactNode
}): React.JSX.Element {
  return <PaneActiveContext.Provider value={active}>{children}</PaneActiveContext.Provider>
}

/** The options these hooks read and change; everything else passes through. */
type GatedOptions = {
  queryKey: QueryKey
  refetchOnWindowFocus?: unknown
  refetchInterval?: unknown
}

/** Window focuses so far: a pane revealed after one missed its focus refetch. */
let focusCount = 0
let countingFocus = false
function countFocus(): void {
  if (countingFocus) return
  countingFocus = true
  focusManager.subscribe((focused) => {
    if (focused) focusCount++
  })
}

const resting = <O extends GatedOptions>(options: O): O => ({
  ...options,
  refetchOnWindowFocus: false,
  refetchInterval: false
})

type Hidden = { focusCount: number; at: number }

/** Would a focus refetch this query now (as TanStack's own focus handling decides)? */
function focusRefetches(value: unknown, query: Query): boolean {
  const v = typeof value === 'function' ? (value as (q: Query) => unknown)(query) : value
  if (v === 'always') return true
  return v !== false && query.isStale()
}

function pollInterval(value: unknown, query: Query): number | null {
  const v = typeof value === 'function' ? (value as (q: Query) => unknown)(query) : value
  return typeof v === 'number' && v > 0 ? v : null
}

/** On reveal: refetch each query a skipped focus or poll tick would have refetched. */
function catchUp(client: QueryClient, options: readonly GatedOptions[], hidden: Hidden): void {
  const focused = focusCount !== hidden.focusCount
  const hiddenFor = Date.now() - hidden.at
  for (const raw of options) {
    const defaulted = client.defaultQueryOptions(raw as never) as unknown as GatedOptions
    const query = client.getQueryCache().find({ queryKey: defaulted.queryKey, exact: true })
    if (!query) continue
    const interval = pollInterval(defaulted.refetchInterval, query)
    const missed =
      (focused && focusRefetches(defaulted.refetchOnWindowFocus, query)) ||
      (interval !== null && hiddenFor >= interval)
    if (missed)
      void client.refetchQueries(
        { queryKey: defaulted.queryKey, exact: true, type: 'active' },
        { cancelRefetch: false }
      )
  }
}

/** Remember when the pane hid; when it shows again, catch up on what it skipped. */
function useRevealCatchUp(
  active: boolean,
  client: QueryClient,
  options: readonly GatedOptions[]
): void {
  const hiddenSince = useRef<Hidden | null>(null)
  const onReveal = useStableCallback((hidden: Hidden) => catchUp(client, options, hidden))
  useEffect(() => {
    if (!active) {
      countFocus()
      if (hiddenSince.current === null) hiddenSince.current = { focusCount, at: Date.now() }
      return
    }
    const hidden = hiddenSince.current
    hiddenSince.current = null
    if (hidden) onReveal(hidden)
  }, [active, onReveal])
}

function usePaneQuery(options: GatedOptions, queryClient?: QueryClient): unknown {
  const active = usePaneActive()
  useRevealCatchUp(active, useQueryClient(queryClient), [options])
  return tanstackUseQuery((active ? options : resting(options)) as never, queryClient)
}

function usePaneSuspenseQuery(options: GatedOptions, queryClient?: QueryClient): unknown {
  const active = usePaneActive()
  useRevealCatchUp(active, useQueryClient(queryClient), [options])
  return tanstackUseSuspenseQuery((active ? options : resting(options)) as never, queryClient)
}

function usePaneInfiniteQuery(options: GatedOptions, queryClient?: QueryClient): unknown {
  const active = usePaneActive()
  useRevealCatchUp(active, useQueryClient(queryClient), [options])
  return tanstackUseInfiniteQuery((active ? options : resting(options)) as never, queryClient)
}

function usePaneQueries(
  options: { queries: readonly GatedOptions[]; combine?: unknown },
  queryClient?: QueryClient
): unknown {
  const active = usePaneActive()
  useRevealCatchUp(active, useQueryClient(queryClient), options.queries)
  return tanstackUseQueries(
    (active ? options : { ...options, queries: options.queries.map(resting) }) as never,
    queryClient
  )
}

/** TanStack's `useQuery`, resting while its pane is off screen (see the module doc). */
export const useQuery = usePaneQuery as unknown as typeof tanstackUseQuery
/** TanStack's `useSuspenseQuery`, resting while its pane is off screen. */
export const useSuspenseQuery = usePaneSuspenseQuery as unknown as typeof tanstackUseSuspenseQuery
/** TanStack's `useInfiniteQuery`, resting while its pane is off screen. */
export const useInfiniteQuery = usePaneInfiniteQuery as unknown as typeof tanstackUseInfiniteQuery
/** TanStack's `useQueries`, resting while its pane is off screen. */
export const useQueries = usePaneQueries as unknown as typeof tanstackUseQueries
