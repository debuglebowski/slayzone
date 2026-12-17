import { hashKey, type QueryClient, type QueryKey } from '@tanstack/react-query'

/**
 * A hub's board, held ONCE: in that hub's QueryClient, under the board query's own key
 * (`task.loadBoardData` + `CARD_BOARD_INPUT`). The board hook (`useTasksData`) loads
 * it, patches it from that hub's `tasks-changed` events and catches it up after a
 * dropped socket; every reader in the hub's scope (`useBoardTasks` on a remote task
 * page, the palette, the blocker picker) reads that same entry instead of downloading
 * a second copy that nothing patches.
 *
 * Never stale, never refetched on focus, never garbage-collected: the board hook keeps
 * it current, and readers come and go.
 */
export function holdHubBoard(queryClient: QueryClient, key: QueryKey): void {
  queryClient.setQueryDefaults(key, {
    staleTime: Number.POSITIVE_INFINITY,
    gcTime: Number.POSITIVE_INFINITY,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false
  })
}

/**
 * Load the whole board anew. A load already in flight (a reader's, or an older one of
 * the hook's) may have begun before the change that asks for this one, so this one
 * starts once it is done; loads asked meanwhile share it.
 */
export async function loadHubBoard<T>(
  queryClient: QueryClient,
  key: QueryKey,
  fetchBoard: () => Promise<T>
): Promise<T> {
  if (queryClient.isFetching({ queryKey: key, exact: true }) > 0) {
    await queryClient
      .fetchQuery({ queryKey: key, queryFn: fetchBoard, staleTime: Number.POSITIVE_INFINITY })
      .catch(() => undefined)
  }
  return queryClient.fetchQuery({ queryKey: key, queryFn: fetchBoard, staleTime: 0 })
}

/**
 * Every whole board that lands in the cache (the hook's load or a reader's), never a
 * patch written into it (`setQueryData`).
 */
export function onHubBoardLanded(
  queryClient: QueryClient,
  key: QueryKey,
  onLanded: (board: unknown) => void
): () => void {
  const hash = hashKey(key)
  return queryClient.getQueryCache().subscribe((event) => {
    if (event.type !== 'updated' || event.query.queryHash !== hash) return
    if (event.action.type !== 'success' || event.action.manual) return
    onLanded(event.query.state.data)
  })
}
