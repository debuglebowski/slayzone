/**
 * A task's worktree path and custom working folder, read from the computer holding
 * them (robustness plan §9, P0; Phase 7d). `task.paths` relays a single read for an
 * open task and batches list reads by their recorded holder. With that computer
 * away the answer is `offline` and the UI says the task is "on <computer>".
 *
 * Never throws during render: a task without a folder of its own answers at once
 * without asking; a read that fails is shown as offline; no task is `loading`'s
 * stand-in. Lookups in event handlers use {@link peekTaskPath} (the cached answer).
 *
 * @module task/client/useTaskPath
 */
import { useMemo, useState } from 'react'
import { useQueries, useQuery } from '@slayzone/transport/client/pane-queries'
import { useQueryClient, type QueryClient } from '@tanstack/react-query'
import type { Task, TaskPathState } from '@slayzone/task-contracts'
import { TASK_PATHS_MAX } from '@slayzone/task-contracts'
import { getClientForHub, getHubIdForTask, useSubscription } from '@slayzone/transport/client'
import { useClientForTask, useTRPC } from './trpc'
import { hasOwnFolder } from '../shared/main-terminal'

/** A task's paths as rendered: the computer's answer, or still asking. */
export type TaskPathView = TaskPathState | { state: 'loading' }

/**
 * The fields of a task its paths depend on. Not its version (`updated_at`): a status
 * or title change must not re-read them — a new key answers `loading` and the task
 * page would replace its terminal (B2). A path changes through an explicit event
 * ({@link useTaskPathChanges}) or a flag / holder in the key.
 */
export type TaskPathSubject = Pick<Task, 'id' | 'has_worktree' | 'has_base_dir' | 'computer_id'> & {
  worktree_computer_id?: string | null
}

const NONE: TaskPathState = { state: 'ok', worktreePath: null, baseDir: null }
const LOADING: TaskPathView = { state: 'loading' }
const UNKNOWN: TaskPathState = { state: 'offline', computerId: null }

interface PathsClient {
  task: { paths: { query(input: { taskIds: string[] }): Promise<Record<string, TaskPathState>> } }
}

async function requestPaths(
  client: PathsClient,
  taskIds: string[]
): Promise<Record<string, TaskPathState>> {
  try {
    return await client.task.paths.query({ taskIds })
  } catch {
    return {}
  }
}

async function requestPath(client: PathsClient, taskId: string): Promise<TaskPathState> {
  return (await requestPaths(client, [taskId]))[taskId] ?? UNKNOWN
}

type PathBatch = Map<string, Array<(state: TaskPathState) => void>>
type BatchLoader = (task: TaskPathSubject) => Promise<TaskPathState>

/** Batch by the recorded holder. The hub resolves the actual route for every id. */
const loaders = new WeakMap<PathsClient, BatchLoader>()
function loaderFor(client: PathsClient): BatchLoader {
  const known = loaders.get(client)
  if (known) return known
  let pending: Map<string | null, PathBatch> | null = null
  const flush = async (batch: PathBatch) => {
    const ids = [...batch.keys()]
    for (let i = 0; i < ids.length; i += TASK_PATHS_MAX) {
      const slice = ids.slice(i, i + TASK_PATHS_MAX)
      const answer = await requestPaths(client, slice)
      for (const id of slice) {
        const state = answer[id] ?? UNKNOWN
        for (const resolve of batch.get(id) ?? []) resolve(state)
      }
    }
  }
  const load: BatchLoader = (task) => {
    // Unknown holders share their own batch. The pin can differ from the actual
    // holder, e.g. for staged inheritance, so keep them away from known holders.
    const holder = task.worktree_computer_id ?? null
    return new Promise<TaskPathState>((resolve) => {
      if (!pending) {
        const groups = new Map<string | null, PathBatch>()
        pending = groups
        queueMicrotask(() => {
          pending = null
          for (const batch of groups.values()) void flush(batch)
        })
      }
      const batch: PathBatch = pending.get(holder) ?? new Map()
      const waiting = batch.get(task.id) ?? []
      waiting.push(resolve)
      batch.set(task.id, waiting)
      pending.set(holder, batch)
    })
  }
  loaders.set(client, load)
  return load
}

/**
 * The root of every task-path query key. A computer connecting invalidates it (the
 * app shell's computer-connect refetch): an `offline` answer read before the local
 * computer enrolled — `retry: false`, and the connect does not change the key —
 * would otherwise stick until the row's version changed.
 */
export const TASK_PATHS_QUERY_ROOT = ['task-paths'] as const

/**
 * First wait before an `unanswered` answer is asked again; it doubles with each
 * unanswered answer in a row, up to {@link TASK_PATH_UNANSWERED_RETRY_MAX_MS}. Its
 * computer is connected but did not answer (swamped, e.g. just after a reconnect):
 * no connect will follow to re-read it, and a fixed fast poll would pile reads onto
 * a computer already behind.
 */
export const TASK_PATH_UNANSWERED_RETRY_MS = 1_000
export const TASK_PATH_UNANSWERED_RETRY_MAX_MS = 15_000
/**
 * Backstop recheck of a plain `offline` answer (its computer is away). Its connect
 * re-reads every answer at once (computer-connect-refetch), but only for computers of
 * the hub this window follows; a task on another hub has no such event here.
 */
export const TASK_PATH_OFFLINE_RECHECK_MS = 30_000

const TASK_PATH_STALE_MS = 15_000

type CachedTaskPath = { answer: TaskPathState; readAt: number; unansweredStreak?: number }

function freshTaskPath(queryClient: QueryClient, queryKey: readonly unknown[]) {
  const query = queryClient.getQueryState<CachedTaskPath>(queryKey)
  const data = query?.data
  if (
    !query?.isInvalidated &&
    data?.answer.state === 'ok' &&
    Date.now() - data.readAt < TASK_PATH_STALE_MS
  )
    return data
  return undefined
}

function readTaskPath(
  queryClient: QueryClient,
  queryKey: readonly unknown[],
  sharedKey: readonly unknown[],
  load: () => Promise<TaskPathState>
): Promise<CachedTaskPath> {
  // Share completed, fresh answers without joining a list's in-flight request.
  const shared = freshTaskPath(queryClient, sharedKey)
  if (shared) return Promise.resolve(shared)
  return load().then((answer) => {
    const readAt = Date.now()
    if (answer.state !== 'offline' || !answer.unanswered) return { answer, readAt }
    const prev = queryClient.getQueryData<CachedTaskPath>(queryKey)
    const streak =
      prev?.answer.state === 'offline' && prev.answer.unanswered
        ? (prev.unansweredStreak ?? 0) + 1
        : 0
    return { answer, readAt, unansweredStreak: streak }
  })
}

/** When a cached answer is read again by itself: never while ok. */
function refetchMs(data: CachedTaskPath | undefined): number | false {
  if (data?.answer.state !== 'offline') return false
  if (!data.answer.unanswered) return TASK_PATH_OFFLINE_RECHECK_MS
  return Math.min(
    TASK_PATH_UNANSWERED_RETRY_MS * 2 ** (data.unansweredStreak ?? 0),
    TASK_PATH_UNANSWERED_RETRY_MAX_MS
  )
}

/** Shared by every task-path query. */
const TASK_PATH_QUERY_OPTIONS = {
  // Copying a completed read between queries must preserve its original age.
  staleTime: (query: { state: { data?: CachedTaskPath; dataUpdatedAt: number } }) => {
    const { data, dataUpdatedAt } = query.state
    return Math.max(0, (data?.readAt ?? dataUpdatedAt) + TASK_PATH_STALE_MS - dataUpdatedAt)
  },
  retry: false,
  refetchInterval: (query: { state: { data?: CachedTaskPath } }) => refetchMs(query.state.data)
} as const

/**
 * The react-query key of one task's paths: the task, whether it has each folder, and
 * the computers that may hold them. Never its version (see {@link TaskPathSubject}).
 */
export function taskPathQueryKey(task: TaskPathSubject): readonly unknown[] {
  return [
    ...TASK_PATHS_QUERY_ROOT,
    task.id,
    task.has_worktree,
    task.has_base_dir,
    task.worktree_computer_id ?? null,
    task.computer_id ?? null
  ]
}

function singleTaskPathQuery(
  queryClient: QueryClient,
  client: PathsClient,
  task: TaskPathSubject | null | undefined
) {
  const queryKey = task ? taskPathQueryKey(task) : [...TASK_PATHS_QUERY_ROOT, null]
  return {
    queryKey,
    queryFn: () =>
      readTaskPath(queryClient, queryKey, [...queryKey, 'batch'], () =>
        requestPath(client, task!.id)
      ),
    ...TASK_PATH_QUERY_OPTIONS
  }
}

/** Start the open task's folder read while its full row and page load. */
export async function prefetchTaskPath(
  queryClient: QueryClient,
  client: PathsClient,
  task: TaskPathSubject
): Promise<void> {
  if (hasOwnFolder(task))
    await queryClient.prefetchQuery(singleTaskPathQuery(queryClient, client, task))
}

/**
 * The task's paths changed (a worktree made or removed, a custom folder set, a
 * project move, an archive): its answer is DROPPED, not just marked stale — a reader
 * sees `loading`, never the old path — and read again.
 */
export function resetTaskPath(queryClient: QueryClient, taskId: string): Promise<void> {
  return queryClient.resetQueries({ queryKey: [...TASK_PATHS_QUERY_ROOT, taskId] })
}

/**
 * Mounted once by the app shell: the hub's `task.onPathsChanged` (every writer of a
 * task's worktree path / base dir emits it) resets that task's answer.
 */
export function useTaskPathChanges(): void {
  const trpc = useTRPC()
  const queryClient = useQueryClient()
  useSubscription(
    trpc.task.onPathsChanged.subscriptionOptions(undefined, {
      onData: ({ taskId }) => void resetTaskPath(queryClient, taskId)
    })
  )
}

/**
 * The task's paths. `null` task (not loaded yet) → loading. Offline answers carry the
 * computer that holds them (else the one that made the worktree / the task's own).
 */
export function useTaskPath(task: TaskPathSubject | null | undefined): TaskPathView {
  const client = useClientForTask(task?.id ?? null) as unknown as PathsClient
  const queryClient = useQueryClient()
  const own = hasOwnFolder(task)
  const options = singleTaskPathQuery(queryClient, client, task)
  const query = useQuery({ ...options, enabled: !!task && own })
  if (!task) return LOADING
  if (!own) return NONE
  const data = (query.data ?? freshTaskPath(queryClient, [...options.queryKey, 'batch']))?.answer
  if (!data) return LOADING
  if (data.state === 'offline')
    return {
      state: 'offline',
      computerId: data.computerId ?? task.worktree_computer_id ?? task.computer_id ?? null,
      ...(data.unanswered ? { unanswered: true as const } : {})
    }
  return data
}

/**
 * The task page's view of its paths: only the FIRST answer gates its terminal. Once
 * a task's folder is known, a later `loading` (a path-change reset) or `offline`
 * (a refetch while its computer is briefly away) keeps that answer until the next
 * one arrives — the terminal is never unmounted and remounted by a refetch. Held per
 * path identity (task, folder flags, holder): never carried to another task, nor
 * across a worktree / custom-folder flip.
 */
export function useHeldTaskPath(
  task: TaskPathSubject | null | undefined,
  view: TaskPathView
): TaskPathView {
  const identity = task ? JSON.stringify(taskPathQueryKey(task)) : null
  const [held, setHeld] = useState<{ identity: string; view: TaskPathView } | null>(null)
  if (
    identity !== null &&
    view.state === 'ok' &&
    (held?.identity !== identity || held.view !== view)
  )
    setHeld({ identity, view })
  if (view.state !== 'ok' && held !== null && held.identity === identity) return held.view
  return view
}

/**
 * Many tasks' paths at once (a project's task list, the sidebar), batched by holder.
 * The map holds the WORKTREE path of each task whose computer answered; a task still
 * loading or away is absent (callers treat it as unknown, never as "no worktree").
 */
export function useTaskWorktreePaths(
  tasks: readonly TaskPathSubject[]
): ReadonlyMap<string, string> {
  // Each task is read through the hub that owns it (the sidebar spans hubs).
  const ambient = useClientForTask(null)
  const queryClient = useQueryClient()
  const withWorktree = tasks.filter((t) => t.has_worktree)
  const results = useQueries({
    queries: withWorktree.map((task) => {
      const singleKey = taskPathQueryKey(task)
      const queryKey = [...singleKey, 'batch']
      return {
        queryKey,
        queryFn: () =>
          readTaskPath(queryClient, queryKey, singleKey, () =>
            loaderFor(
              getClientForHub(getHubIdForTask(task.id), ambient as never) as unknown as PathsClient
            )(task)
          ),
        ...TASK_PATH_QUERY_OPTIONS
      }
    })
  })
  const entries: Array<[string, string]> = []
  withWorktree.forEach((task, i) => {
    const data = results[i]?.data?.answer
    if (data?.state === 'ok' && data.worktreePath) entries.push([task.id, data.worktreePath])
  })
  // Same answers → the same Map (consumers memoize on it).
  const signature = JSON.stringify(entries)
  return useMemo(() => new Map<string, string>(JSON.parse(signature)), [signature])
}

/** The answer already cached for `task` (event handlers, store callbacks); null = not read. */
export function peekTaskPath(
  queryClient: QueryClient,
  task: TaskPathSubject | null | undefined
): TaskPathState | null {
  if (!task) return null
  if (!hasOwnFolder(task)) return NONE
  const key = taskPathQueryKey(task)
  const single = queryClient.getQueryData<CachedTaskPath>(key)
  const batch = queryClient.getQueryData<CachedTaskPath>([...key, 'batch'])
  return (batch && (!single || batch.readAt > single.readAt) ? batch : single)?.answer ?? null
}

/**
 * "on <computer>": where an offline task's folder is. The computer's name when this
 * hub lists it, else a neutral "another computer" (never throws, never blocks).
 */
export function useTaskPathLocation(view: TaskPathView): string | null {
  const trpc = useTRPC()
  const computerId = view.state === 'offline' ? view.computerId : null
  const computers = useQuery({
    ...trpc.computers.list.queryOptions(),
    enabled: computerId !== null
  })
  if (view.state !== 'offline') return null
  const name = computers.data?.find((c) => c.id === computerId)?.name
  return `on ${name ?? 'another computer'}`
}
