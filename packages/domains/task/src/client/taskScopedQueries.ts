import { useEffect } from 'react'
import { useQueryClient, type Query, type QueryClient } from '@tanstack/react-query'
import { useSubscription } from '@slayzone/transport/client'
import type { TaskChangeKind, TasksChangedEvent } from '@slayzone/task-contracts'
import { useStableCallback } from '@slayzone/ui'
import { useTRPC } from './trpc'

/**
 * The per-task queries an open task tab reads, refreshed from ONE place.
 *
 * Every open tab used to hold its own `notify.onTasksChanged` subscription per
 * hook (tags, sub-tasks, artifacts), so one task write made ~5 refetches × every
 * open tab — 255 queries per event with 51 tabs, whether or not the write
 * touched those tasks, and whether or not the tab was on screen. Now the app's
 * single subscription (useTasksData) calls `refreshTaskScopedQueries`:
 *
 * - scoped to the tasks the event names (plus their parents, whose sub-task
 *   lists show them), or every task when the event's scope is unknown;
 * - a tab that is on screen refetches at once, exactly as before;
 * - a HIDDEN tab's queries are only marked stale, and refetch the moment the tab
 *   is revealed (`useTaskScopedQueriesFreshOnReveal`) — what the user sees is
 *   never older than before, hidden work is just not done until it is seen.
 *
 * - an event that says what of its tasks changed (`TasksChangedEvent.kinds`) refetches
 *   only the queries showing that ({@link TASK_SCOPED_KINDS}): a new artifact re-reads
 *   the artifact lists, not the row, tags, reports and findings too.
 *
 * Queries are matched by tRPC path + the input field naming the task, so this
 * works on any hub's QueryClient (keys carry no client identity).
 */
const TASK_SCOPED_INPUT: Record<string, string> = {
  // The task's own full row: the fields the board may not carry (useTaskFullRow).
  'task.get': 'id',
  'tags.getForTask': 'taskId',
  'task.getSubTasks': 'parentId',
  'artifacts.getByTask': 'taskId',
  'artifacts.foldersGetByTask': 'taskId',
  // Other tasks' entries this task shows (artifact links): also refreshed when a task
  // owning one of them changes (`linkedTaskIdsOf`).
  'artifacts.linksByTask': 'taskId',
  // The task's agent reports (Activity panel).
  'reports.listForTask': 'taskId',
  // What the task's agents did outside SlayZone (the findings badge and card).
  'findings.listForTask': 'taskId'
}

/** What of its task each per-task query shows: a change of any other kind leaves it. */
const TASK_SCOPED_KINDS: Record<string, readonly TaskChangeKind[]> = {
  'task.get': ['row'],
  // Sub-task rows (a child's row change names its parent too).
  'task.getSubTasks': ['row'],
  'tags.getForTask': ['tags'],
  'artifacts.getByTask': ['artifacts'],
  'artifacts.foldersGetByTask': ['artifacts'],
  'artifacts.linksByTask': ['artifacts'],
  'reports.listForTask': ['reports'],
  'findings.listForTask': ['findings']
}

/** What of a LINKED task (`linkedTaskIdsOf`) an artifact-links list shows: its entries
 *  and its row (the task's title names them). */
const LINKED_KINDS: readonly TaskChangeKind[] = ['artifacts', 'row']

const pathOf = (queryKey: readonly unknown[]): string | null =>
  Array.isArray(queryKey[0]) ? (queryKey[0] as string[]).join('.') : null

/** The task a per-task query belongs to, or null for any other query. */
export function taskIdOfScopedQuery(queryKey: readonly unknown[]): string | null {
  const [path, meta] = queryKey
  if (!Array.isArray(path)) return null
  const field = TASK_SCOPED_INPUT[path.join('.')]
  if (!field) return null
  const input = (meta as { input?: unknown } | undefined)?.input
  if (typeof input !== 'object' || input === null) return null
  const id = (input as Record<string, unknown>)[field]
  return typeof id === 'string' && id ? id : null
}

/**
 * The OTHER tasks a per-task query's result shows content of: an artifact-links list
 * shows entries owned by other tasks, so a change to any of those (an entry renamed,
 * added to a linked folder, deleted, moved away) refreshes it too. Read from the
 * cached result: the tasks it showed are the ones whose change can alter it.
 */
export function linkedTaskIdsOf(q: Pick<Query, 'queryKey' | 'state'>): string[] {
  const [path] = q.queryKey
  if (!Array.isArray(path) || path.join('.') !== 'artifacts.linksByTask') return []
  const links = (q.state.data as { links?: unknown } | undefined)?.links
  if (!Array.isArray(links)) return []
  return links.flatMap((l) => {
    const id = (l as { source_task_id?: unknown } | null)?.source_task_id
    return typeof id === 'string' && id ? [id] : []
  })
}

/** Task ids whose tab is mounted but not on screen. */
const hiddenTaskIds = new Set<string>()
/** Hidden tabs whose queries went stale while hidden: refetch on reveal. */
const staleWhileHidden = new Set<string>()

/**
 * Refresh the per-task queries of `taskIds` (null = every task) that show `kinds` of
 * them (null or absent = every kind). Visible tasks refetch now; hidden ones are marked
 * stale and refetch on reveal.
 */
export function refreshTaskScopedQueries(
  queryClient: QueryClient,
  taskIds: readonly string[] | null,
  kinds?: readonly TaskChangeKind[] | null
): Promise<void> {
  const wanted = taskIds ? new Set(taskIds) : null
  const changed = kinds && taskIds ? new Set(kinds) : null
  const shows = (shown: readonly TaskChangeKind[] | undefined): boolean =>
    changed === null || !shown || shown.some((k) => changed.has(k))
  const matches = (q: Query): string | null => {
    const id = taskIdOfScopedQuery(q.queryKey)
    if (id === null) return null
    const path = pathOf(q.queryKey) ?? ''
    if (wanted === null || wanted.has(id)) return shows(TASK_SCOPED_KINDS[path]) ? id : null
    if (!shows(LINKED_KINDS)) return null
    return linkedTaskIdsOf(q).some((other) => wanted.has(other)) ? id : null
  }
  let anyHidden = false
  for (const q of queryClient.getQueryCache().getAll()) {
    const id = matches(q)
    if (id !== null && hiddenTaskIds.has(id)) {
      staleWhileHidden.add(id)
      anyHidden = true
    }
  }
  const hiddenDone = anyHidden
    ? queryClient.invalidateQueries({
        predicate: (q) => {
          const id = matches(q)
          return id !== null && hiddenTaskIds.has(id)
        },
        refetchType: 'none'
      })
    : Promise.resolve()
  const visibleDone = queryClient.invalidateQueries({
    predicate: (q) => {
      const id = matches(q)
      return id !== null && !hiddenTaskIds.has(id)
    }
  })
  return Promise.all([hiddenDone, visibleDone]).then(() => undefined)
}

/**
 * Drop the per-task queries of a task whose tab closed, keeping any that something
 * still reads (the task shown in a view panel, or another tab instance).
 *
 * A closed tab's queries are no longer refreshed: a `tasks-changed` only marks them
 * stale. And a reopened page READ that stale copy, since a cached query does not
 * suspend: its full row (`task.get`) gave the panels the old saved state (the
 * artifacts panel reopened on the artifact before the one saved at close), and a
 * refetch landing after mount is not adopted as a selection. Dropped, a reopened tab
 * loads them fresh, as on its first open.
 */
export function dropTaskScopedQueries(queryClient: QueryClient, taskId: string): void {
  queryClient.removeQueries({
    predicate: (q) => taskIdOfScopedQuery(q.queryKey) === taskId,
    type: 'inactive'
  })
}

/**
 * Register a task tab's visibility. While hidden, refreshes of its per-task
 * queries are deferred; on reveal, any that went stale refetch at once.
 */
export function useTaskScopedQueriesFreshOnReveal(
  taskId: string | null | undefined,
  isVisible: boolean
): void {
  const queryClient = useQueryClient()
  useEffect(() => {
    if (!taskId) return
    if (!isVisible) {
      hiddenTaskIds.add(taskId)
      return () => {
        hiddenTaskIds.delete(taskId)
      }
    }
    if (staleWhileHidden.delete(taskId)) {
      void queryClient.refetchQueries({
        predicate: (q) => taskIdOfScopedQuery(q.queryKey) === taskId,
        type: 'active'
      })
    }
    return undefined
  }, [taskId, isVisible, queryClient])
}

/**
 * The `tasks-changed` refresh for a renderer WITHOUT the app shell — a task opened in
 * its own window. The main window's one subscription lives in the board's data hook
 * (`useTasksData`), which also patches the board and scopes the refresh with the
 * board's parent links; a task window has neither, so nothing refreshed its per-task
 * queries and an artifact created outside the app (CLI, REST, an agent) never showed
 * in that window's open Artifacts panel until Reload.
 *
 * An event that may have changed a task's row refreshes every per-task query in this
 * renderer: a task window holds one task's few queries, and without the board it
 * cannot tell whether an event's task is a child of its own (whose sub-task list would
 * change). One that says only other things of its tasks changed (`kinds` without
 * `row`: an artifact, a report) refreshes those tasks' queries showing that.
 */
export function useTaskScopedQueriesFreshOnTasksChanged(): void {
  const trpc = useTRPC()
  const queryClient = useQueryClient()
  const onChanged = useStableCallback((event: TasksChangedEvent | undefined) => {
    const kinds = event?.kinds
    const taskIds = event?.taskIds ?? null
    if (kinds && taskIds && !kinds.includes('row') && (event?.parts ?? []).length === 0) {
      void refreshTaskScopedQueries(queryClient, taskIds, kinds)
      return
    }
    void refreshTaskScopedQueries(queryClient, null)
  })
  useSubscription(
    trpc.notify.onTasksChanged.subscriptionOptions(TASK_WINDOW_INPUT, { onData: onChanged })
  )
}

/** This window reads an event's `kinds` (an older hub ignores the ask). */
const TASK_WINDOW_INPUT = { changeKinds: true } as const

/** Test seam. */
export function __resetTaskScopedQueriesForTest(): void {
  hiddenTaskIds.clear()
  staleWhileHidden.clear()
}
