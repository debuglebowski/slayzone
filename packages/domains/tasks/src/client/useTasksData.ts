import { useState, useEffect, useCallback, useMemo, useRef } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import {
  electronBootstrap,
  useSubscription,
  useFederationOrNull,
  useHubOwnershipStore,
  watchReopen
} from '@slayzone/transport/client'
import {
  useTRPC,
  useTRPCClient,
  getClientForHub,
  tasksClientOf,
  type TasksTrpcClient
} from './trpc'
import {
  CARD_BOARD_INPUT,
  CARD_ROWS_INPUT,
  decodeBoard,
  type BoardPart,
  type Task,
  type TaskStatus,
  type TasksChangedEvent
} from '@slayzone/task-contracts'
import {
  acrossHubsTasksChanged,
  withBoardDecoding,
  refreshTaskScopedQueries,
  settleDeleteTaskResult
} from '@slayzone/task/client'
import type { Project, ProjectGroup, TopLevelEntryRef } from '@slayzone/projects-contracts'
import type { Tag } from '@slayzone/tags/shared'
import { useTabStore } from '@slayzone/tabs-state'
import { applySidebarHubOrder, partitionSidebarOrder, sidebarTopLevelRefs } from './sidebar-order'
import { toast, useStableCallback } from '@slayzone/ui'
import type { GroupKey } from './kanban'
import { useBoardRefresh, type BoardRefreshTarget } from './useBoardRefresh'
import { reportBoardLoad, type BoardLoadReason } from './board-load-report'
import { ArchivedRows, liveRowsOf } from './archived-rows'
import { useBoardRoles, useSharingLiveUpdates } from '@slayzone/projects/client'
import {
  MAX_PATCH_ROWS,
  parentIdsOf,
  patchBoardRows,
  patchMirrorBlocked,
  patchMirrorTaskTags,
  patchMirrorTasks,
  withBoardParts,
  type BoardData,
  type BoardParts,
  type BoardRows
} from './board-patch'

/**
 * The board lists a `tasks-changed` event named (`parts`), loaded from that hub — the
 * tag definitions with which tasks carry them, and/or the project rows — instead of
 * the whole board. `projectGroups` live outside the board (`loadGroups`).
 */
async function loadBoardParts(
  client: TasksTrpcClient,
  parts: readonly BoardPart[]
): Promise<BoardParts> {
  const tags = parts.includes('tags')
  const [tagList, taskTags, projects] = await Promise.all([
    tags ? client.tags.list.query() : undefined,
    tags ? client.tags.getAllTaskTagIds.query() : undefined,
    parts.includes('projects') ? client.projects.list.query() : undefined
  ])
  return {
    tags: tagList as BoardParts['tags'],
    taskTags,
    projects: projects as BoardParts['projects']
  }
}

/** `notify.onTasksChanged` input: this client reads `parts` (see `TasksChangedEvent`). */
const boardPartsInput = { boardParts: true } as const

/** What a board-patch step of a `tasks-changed` event names. */
type BoardChange = { taskIds: string[]; parts: BoardPart[] }

function hasTaskIdentity(task: Task | null | undefined): task is Task {
  return !!task && typeof task.id === 'string' && task.id.length > 0
}

/** Sentinel used when no FederationProvider is mounted (e.g. the Chromium fork
 *  renders useTasksData without federation). Matches the local hub id, so every
 *  row is attributed to "the one hub" and all routing falls through to the
 *  ambient client — byte-identical to the pre-federation single-client world. */
const LOCAL_FALLBACK_HUB_ID = 'local'

/** Live reads of the cross-hub ownership maps. Module scope so the mutation
 *  callbacks below keep their existing dep lists (a `.getState()` read is not a
 *  subscription — the reactive copies come from the hook selectors instead). */
const ownedProjects = (): Map<string, string> => useHubOwnershipStore.getState().hubIdByProject
const ownedTasks = (): Map<string, string> => useHubOwnershipStore.getState().hubIdByTask

/** Partition an id list by owning hub (preserving order within each hub), for
 *  ops that can legitimately span hubs (e.g. the tree-global pinned list). Ids
 *  absent from the lookup fall to the default hub. */
function groupIdsByHub(
  ids: string[],
  lookup: Map<string, string>,
  defaultHubId: string
): Map<string, string[]> {
  const byHub = new Map<string, string[]>()
  for (const id of ids) {
    const hubId = lookup.get(id) ?? defaultHubId
    const bucket = byHub.get(hubId)
    if (bucket) bucket.push(id)
    else byHub.set(hubId, [id])
  }
  return byHub
}

/** One bulk call per owning hub: the ids whose hub call failed, and the first error. */
interface PerHubOutcome {
  failedIds: Set<string>
  error: unknown
}

/**
 * Run a bulk task op once per owning hub. A hub writes only its own tasks — ids
 * sent to any other hub are silently skipped — so a selection spanning hubs must
 * be split. Hubs run in parallel and fail independently (no cross-hub atomicity).
 */
async function runPerHub(
  ids: string[],
  lookup: Map<string, string>,
  defaultHubId: string,
  clientForHub: (hubId: string) => TasksTrpcClient,
  run: (client: TasksTrpcClient, hubIds: string[]) => Promise<unknown>
): Promise<PerHubOutcome> {
  const groups = [...groupIdsByHub(ids, lookup, defaultHubId)]
  const results = await Promise.allSettled(
    groups.map(([hubId, hubIds]) => run(clientForHub(hubId), hubIds))
  )
  const failedIds = new Set<string>()
  let error: unknown
  results.forEach((result, i) => {
    if (result.status === 'fulfilled') return
    for (const id of groups[i][1]) failedIds.add(id)
    error ??= result.reason
  })
  return { failedIds, error }
}

/** Toast why (part of) a bulk op snapped back. */
function toastBulkFailure(verb: string, total: number, outcome: PerHubOutcome): void {
  const failed = outcome.failedIds.size
  if (failed === 0) return
  const count = failed === total ? `${total}` : `${failed} of ${total}`
  const reason = outcome.error instanceof Error ? outcome.error.message : String(outcome.error)
  toast.error(`Couldn't ${verb} ${count} tasks: ${reason}`)
}

/**
 * Maps a snake_case `Partial<Task>` patch to the camelCase fields accepted by
 * `updateTask` / `updateTasks`. Single source of truth for the context-menu
 * update paths — a field omitted here is silently dropped before it reaches
 * the DB, so every editable task field must be listed. Except the project: a
 * move goes only through the move dialog (`MoveTaskDialog` → `task.moveToProject`),
 * which says what it does and can't be undone.
 */
function toUpdateTaskFields(updates: Partial<Task>) {
  return {
    title: updates.title,
    status: updates.status,
    priority: updates.priority,
    progress: updates.progress,
    snoozedUntil: updates.snoozed_until,
    isBlocked: updates.is_blocked,
    blockedComment: updates.blocked_comment,
    needsAttention: updates.needs_attention
  }
}

export interface UseTasksDataReturn {
  // Data
  tasks: Task[]
  projects: Project[]
  projectGroups: ProjectGroup[]
  tags: Tag[]
  taskTags: Map<string, string[]>
  blockedTaskIds: Set<string>

  // Multi-hub federation: project id → owning hub id. App derives the selected
  // project's hub from this (selection stays a bare id). Empty when single-hub.
  hubIdByProject: Map<string, string>
  // task id → owning hub id — lets App scope each open task tab to its hub.
  hubIdByTask: Map<string, string>
  // The hubs whose boards this hook loads (default included), and those whose
  // board has arrived at least once. Each hub answers on its own: a task missing
  // from `tasks` is only known gone once its own hub is in `loadedHubIds`.
  registeredHubIds: ReadonlySet<string>
  loadedHubIds: ReadonlySet<string>

  // Board-load lifecycle (the loadBoardData query) so consumers can tell
  // "connecting" / "failed to reach the server" apart from a genuinely empty
  // workspace — they read identical (all-empty) arrays otherwise.
  boardStatus: 'pending' | 'error' | 'success'
  boardError: { message: string } | null
  refreshData: () => Promise<void>
  isRefreshing: boolean
  refreshErrors: string[]

  // Setters (for dialog callbacks)
  setTasks: React.Dispatch<React.SetStateAction<Task[]>>
  setProjects: React.Dispatch<React.SetStateAction<Project[]>>
  setProjectGroups: React.Dispatch<React.SetStateAction<ProjectGroup[]>>
  setTags: React.Dispatch<React.SetStateAction<Tag[]>>
  setTaskTags: React.Dispatch<React.SetStateAction<Map<string, string[]>>>

  // Task handlers
  updateTask: (task: Task | null | undefined) => void
  /** A task an open tab shows, re-read because the board did not hold it (archived
   *  tasks are held beside a board that leaves them out). */
  recoverTask: (task: Task) => void
  /** Hold a project's archived tasks beside its board ("Show archived"). */
  loadArchived: (projectId: string) => Promise<void>
  moveTask: (taskId: string, newColumnId: string, targetIndex: number, groupBy: GroupKey) => void
  bulkMove: (taskIds: string[], newColumnId: string, targetIndex: number, groupBy: GroupKey) => void
  reorderTasks: (taskIds: string[]) => void
  reparentTask: (taskId: string, newParentId: string | null, newSiblingTaskIds: string[]) => void
  bulkReparent: (taskIds: string[], newParentId: string | null, newSiblingTaskIds: string[]) => void
  archiveTask: (taskId: string) => Promise<void>
  /** Bulk ops fan out per owning hub; each resolves to the ids that succeeded. */
  archiveTasks: (taskIds: string[]) => Promise<string[]>
  deleteTask: (taskId: string) => Promise<void>
  bulkDelete: (taskIds: string[]) => Promise<string[]>
  /** Answers whether the hub took the update (on failure: rolled back, toasted). */
  contextMenuUpdate: (taskId: string, updates: Partial<Task>) => Promise<boolean>
  bulkContextMenuUpdate: (taskIds: string[], updates: Partial<Task>) => Promise<string[]>
  setTaskPinned: (taskId: string, pinned: boolean) => void
  setTasksPinned: (taskIds: string[], pinned: boolean) => void
  setTaskCollapsed: (taskId: string, collapsed: boolean) => void
  reorderPinnedTasks: (taskIds: string[]) => void
  clearBlockers: (taskId: string) => Promise<void>

  // Project handlers
  updateProject: (project: Project) => void
  reorderProjects: (projectIds: string[]) => void
  setProjectStarred: (projectId: string, starred: boolean) => void
  deleteProject: (
    projectId: string,
    selectedProjectId: string,
    setSelectedProjectId: (id: string) => void
  ) => void

  // Project-group handlers (Discord folders / tree labels)
  createProjectGroup: (name?: string) => void
  createFolderWithProjects: (projectIds: string[]) => void
  renameProjectGroup: (id: string, name: string) => void
  deleteProjectGroup: (id: string) => void
  setGroupCollapsed: (id: string, collapsed: boolean) => void
  reorderTopLevel: (entries: TopLevelEntryRef[]) => void
  moveProjectToGroup: (projectId: string, groupId: string | null, targetIndex: number) => void
  reorderProjectsInGroup: (groupId: string, projectIds: string[]) => void
}

export function useTasksData(): UseTasksDataReturn {
  const trpc = useTRPC()
  const trpcClient = useTRPCClient()
  const queryClient = useQueryClient()
  const { refresh, isRefreshing, refreshErrors } = useBoardRefresh()

  const [tasks, setTasks] = useState<Task[]>([])
  const [projects, setProjects] = useState<Project[]>([])
  const [projectGroups, setProjectGroups] = useState<ProjectGroup[]>([])
  const [tags, setTags] = useState<Tag[]>([])
  const [taskTags, setTaskTags] = useState<Map<string, string[]>>(new Map())
  const [blockedTaskIds, setBlockedTaskIds] = useState<Set<string>>(new Set())
  const [loadedHubIds, setLoadedHubIds] = useState<ReadonlySet<string>>(new Set())

  // ── Multi-hub federation ──────────────────────────────────────────────────
  // The rail shows a flat union of every connected hub's projects/tasks. This
  // hook is the seam: the DEFAULT hub keeps the exact declarative path below
  // (byte-identical when single-hub); EXTRA hubs are fetched imperatively via
  // their registry vanilla clients and MERGED into the same state arrays. Rows
  // stay bare shared types — origin is tracked in side maps so App's ~48
  // `id === selectedProjectId` comparisons and the DB contract are untouched.
  const fed = useFederationOrNull()
  const defaultHubId = fed?.defaultHubId ?? LOCAL_FALLBACK_HUB_ID
  const extraHubs = useMemo(
    () => (fed ? fed.hubs.filter((h) => h.id !== fed.defaultHubId && !!h.url) : []),
    [fed]
  )
  const registeredHubIds = useMemo(
    () => new Set([defaultHubId, ...extraHubs.map((h) => h.id)]),
    [defaultHubId, extraHubs]
  )

  // Origin maps: id → owning hub id. They live in the transport-level ownership
  // store rather than in refs here, because every task-CREATION path sits
  // outside this hook (create-task dialog, scratch terminal, subtasks) and has
  // to route its write to the hub that owns the project — a create sent to the
  // wrong hub fails the `tasks.project_id` foreign key. This hook stays the
  // authoritative writer and subscribes for the reactive copies App re-derives
  // the selected project's hub from. Groups never leave this hook, so their
  // origin map stays a local ref.
  const groupHubIdRef = useRef<Map<string, string>>(new Map())
  const [hubIdByGroup, setHubIdByGroup] = useState<Map<string, string>>(new Map())
  const hubIdByProject = useHubOwnershipStore((s) => s.hubIdByProject)
  const hubIdByTask = useHubOwnershipStore((s) => s.hubIdByTask)
  const sidebarHubOrder = useTabStore((s) => s.sidebarHubOrder)
  const sidebarRows = useMemo(
    () =>
      applySidebarHubOrder(
        projects,
        projectGroups,
        hubIdByProject,
        hubIdByGroup,
        defaultHubId,
        sidebarHubOrder
      ),
    [projects, projectGroups, hubIdByProject, hubIdByGroup, defaultHubId, sidebarHubOrder]
  )

  // Per-hub raw payloads, recomposed into the merged arrays. The default hub's
  // board flows through `boardQ`; extra hubs through these refs.
  const extraBoardsRef = useRef<Map<string, BoardData>>(new Map())
  const defaultGroupsRef = useRef<ProjectGroup[]>([])
  const extraGroupsRef = useRef<Map<string, ProjectGroup[]>>(new Map())

  // Board data spine: declarative query is the source of truth for the DEFAULT
  // hub; the useState mirrors below stay so the many optimistic mutation
  // handlers keep working unchanged and consumers keep reading synchronous arrays.
  //
  // Never stale, never refetched on focus or on a reader's mount: every write pushes
  // a `tasks-changed` that patches the rows (or lists) it names, one of unknown scope
  // invalidates the board, and a socket that dropped reloads it when it reopens
  // (below). Refetching the whole board (MBs) on focus and on each task page's mount
  // was most of the traffic to the hub.
  const boardQ = useQuery(
    withBoardDecoding(
      trpc.task.loadBoardData.queryOptions(CARD_BOARD_INPUT, {
        staleTime: Infinity,
        refetchOnWindowFocus: false
      })
    )
  )

  // Rebuild the merged task/project/tag arrays + origin maps from the default
  // board (boardQ) plus every extra hub's board. With no extra hubs this is
  // exactly `setX(boardQ.data.x)` — byte-identical to the pre-federation seed.
  // Archived tasks outside boards that leave them out (`archived: 'exclude'`).
  const archivedRows = useRef(new ArchivedRows())
  /**
   * After a hub's board reloaded: re-read the archived rows held for it (they may
   * have changed while no event named them). A board that holds archived tasks itself
   * (an older hub) needs none held.
   */
  const refreshArchivedRows = useStableCallback(
    async (hubId: string, client: TasksTrpcClient, board: BoardData): Promise<void> => {
      if (!board.archivedExcluded) {
        archivedRows.current.dropHub(hubId)
        return
      }
      const ids = archivedRows.current.ids(hubId)
      if (ids.length === 0) return
      const rows = await client.task.loadBoardRows
        .query({ ids: ids.slice(0, MAX_PATCH_ROWS), ...CARD_ROWS_INPUT })
        .catch(() => null)
      if (rows) archivedRows.current.stash(hubId, ids.slice(0, MAX_PATCH_ROWS), rows as BoardRows)
    }
  )
  const recomposeBoards = useStableCallback(() => {
    const projByHub = new Map<string, string>()
    const taskByHub = new Map<string, string>()
    const allTasks: Task[] = []
    const allProjects: Project[] = []
    const allTags: Tag[] = []
    const allTaskTags = new Map<string, string[]>()
    const allBlocked = new Set<string>()
    const absorb = (hubId: string, d: BoardData): void => {
      for (const p of d.projects as Project[]) {
        allProjects.push(p)
        projByHub.set(p.id, hubId)
      }
      for (const t of d.tasks as Task[]) {
        allTasks.push(t)
        taskByHub.set(t.id, hubId)
      }
      for (const tag of d.tags as Tag[]) allTags.push(tag)
      for (const [k, v] of Object.entries(d.taskTags)) allTaskTags.set(k, v)
      for (const id of d.blockedTaskIds) allBlocked.add(id)
      // The archived tasks held outside this hub's board (`ArchivedRows`), after its
      // own rows; one the board itself holds (an older hub's board) is not doubled.
      for (const e of archivedRows.current.entries(hubId)) {
        if (taskByHub.has(e.task.id)) continue
        allTasks.push(e.task)
        taskByHub.set(e.task.id, hubId)
        if (e.tags.length) allTaskTags.set(e.task.id, e.tags)
        if (e.blocked) allBlocked.add(e.task.id)
      }
    }
    const loaded = new Set<string>()
    // The cache, not this render's `boardQ.data`: a patch that just stored a board
    // recomposes before the re-render that would carry it.
    const defaultBoard =
      queryClient.getQueryData<BoardData>(trpc.task.loadBoardData.queryKey(CARD_BOARD_INPUT)) ??
      (boardQ.data as BoardData | undefined)
    if (defaultBoard) {
      absorb(defaultHubId, defaultBoard)
      loaded.add(defaultHubId)
    }
    for (const [hubId, d] of extraBoardsRef.current) {
      absorb(hubId, d)
      loaded.add(hubId)
    }
    // Publish ownership before the rows land, so anything re-rendering off the
    // new arrays already resolves the right hub. `setOwnership` re-merges ids
    // noted by an in-flight create whose owning hub has not reloaded yet.
    useHubOwnershipStore.getState().setOwnership(projByHub, taskByHub)
    setTasks(allTasks)
    setProjects(allProjects)
    setTags(allTags)
    setTaskTags(allTaskTags)
    setBlockedTaskIds(allBlocked)
    // In the same batch as the tasks, so no render sees one without the other.
    setLoadedHubIds((prev) =>
      prev.size === loaded.size && [...loaded].every((id) => prev.has(id)) ? prev : loaded
    )
  })

  // Rebuild the merged project-groups array + origin map (default + extra hubs).
  const recomposeGroups = useCallback(() => {
    const byHub = new Map<string, string>()
    const all: ProjectGroup[] = []
    const absorb = (hubId: string, groups: ProjectGroup[]): void => {
      for (const g of groups) {
        all.push(g)
        byHub.set(g.id, hubId)
      }
    }
    absorb(defaultHubId, defaultGroupsRef.current)
    for (const [hubId, groups] of extraGroupsRef.current) absorb(hubId, groups)
    groupHubIdRef.current = byHub
    setHubIdByGroup(byHub)
    setProjectGroups(all)
  }, [defaultHubId])

  // Boot timing: mark the board-load start once on mount (the query auto-fires
  // here). Paired with the end/dataReady marks below. `app.bootMark` has no
  // tRPC router, so it stays on the IPC bridge.
  useEffect(() => {
    performance.mark('sz:loadBoardData:start')
    electronBootstrap.bootMark('loadBoardData start')
    reportBoardLoad(trpcClient, 'default', 'boot')
  }, [trpcClient])

  // Project groups loaded imperatively via the `projectGroups` tRPC router and
  // mirrored into `projectGroups` state (the many optimistic mutation handlers
  // below keep reading a synchronous array). The `__slayzone_refreshData` bridge
  // and the onTasksChanged subscription both re-run this loader alongside the
  // board query. Vanilla client (stable ref) — fire-and-forget, no hook deps churn.
  const loadGroups = useCallback(() => {
    return trpcClient.projectGroups.list.query().then((groups) => {
      defaultGroupsRef.current = groups as ProjectGroup[]
      recomposeGroups()
    })
  }, [trpcClient, recomposeGroups])

  // The board object a row patch produced. The patch already applied itself to
  // the mirrors (three-way, keeping pending optimistic edits — see
  // patchMirrorTasks), so the seeding effect below must not rebuild them from it.
  const patchedBoardRef = useRef<BoardData | null>(null)

  // A full reload whose answer equals the patched board keeps that very object
  // (react-query structural sharing), so the seeding effect never re-runs. Rebuild
  // the mirrors anyway: a full reload is where every optimistic leftover ends. A
  // different answer re-runs the seeding effect itself, with the new data.
  const afterFullBoardReload = useStableCallback((): void => {
    const patched = patchedBoardRef.current
    if (patched === null) return
    patchedBoardRef.current = null
    if (queryClient.getQueryData(trpc.task.loadBoardData.queryKey(CARD_BOARD_INPUT)) === patched) {
      recomposeBoards()
    }
  })

  // Seed the useState mirrors from the (default hub) board query result, merged
  // with any extra-hub boards already fetched.
  useEffect(() => {
    if (!boardQ.data) return
    if (boardQ.data === patchedBoardRef.current) return
    recomposeBoards()
    // A reloaded board: re-read the archived rows held beside it, then recompose.
    if (archivedRows.current.ids(defaultHubId).length === 0) return
    let stale = false
    void refreshArchivedRows(defaultHubId, trpcClient, boardQ.data as BoardData).then(() => {
      if (!stale) recomposeBoards()
    })
    return () => {
      stale = true
    }
  }, [boardQ.data, recomposeBoards, refreshArchivedRows, defaultHubId, trpcClient])

  // Initial groups load (mount-only; refresh paths re-run loadGroups directly).
  useEffect(() => {
    void loadGroups()
  }, [loadGroups])

  // ── Extra-hub board + group fetch (federation) ────────────────────────────
  // For each non-default hub, fetch its board + groups via its registry vanilla
  // client, stash into the extra refs, recompose, and subscribe to its
  // tasks-changed so external writes on that hub surface. No-op with a single
  // hub (extraHubs empty) → single-hub path is byte-identical.
  //
  // A load fails when the hub is unreachable past the connect deadline (e.g. down
  // at boot) or drops mid-request; it is retried when the hub's socket opens
  // again. After a drop the hub is loaded again regardless: what it pushed while
  // down never arrives.
  //
  // A `tasks-changed` that names its rows or lists patches just those into that
  // hub's board, like the default hub's; one of unknown scope reloads it.
  useEffect(() => {
    if (!fed || extraHubs.length === 0) return
    let cancelled = false
    const unsubs: Array<() => void> = []
    const liveHubIds = new Set(extraHubs.map((h) => h.id))
    // Drop stale hubs (removed from the registry) before refetch.
    for (const id of [...extraBoardsRef.current.keys()]) {
      if (!liveHubIds.has(id)) extraBoardsRef.current.delete(id)
    }
    for (const id of [...extraGroupsRef.current.keys()]) {
      if (!liveHubIds.has(id)) extraGroupsRef.current.delete(id)
    }
    const failedHubIds = new Set<string>()
    /** Hubs with a full board load in flight: a patch then cannot tell whether that
     *  load (begun before its event) or the patch is newer, so it reloads again. */
    const loadingHubIds = new Set<string>()
    const loadGroupsOf = (hubId: string, client: TasksTrpcClient): Promise<void> =>
      client.projectGroups.list.query().then((groups) => {
        if (cancelled) return
        extraGroupsRef.current.set(hubId, groups as ProjectGroup[])
        recomposeGroups()
      })
    const loadHub = (hubId: string, client: TasksTrpcClient, reason: BoardLoadReason): void => {
      reportBoardLoad(trpcClient, 'extra', reason)
      failedHubIds.delete(hubId)
      loadingHubIds.add(hubId)
      const fail = (): void => {
        failedHubIds.add(hubId)
      }
      void client.task.loadBoardData
        .query(CARD_BOARD_INPUT)
        .then(async (d) => {
          if (cancelled) return
          const board = decodeBoard(d) as BoardData
          extraBoardsRef.current.set(hubId, board)
          await refreshArchivedRows(hubId, client, board)
          if (cancelled) return
          recomposeBoards()
        })
        .catch(fail)
        .finally(() => loadingHubIds.delete(hubId))
      void loadGroupsOf(hubId, client).catch(fail)
    }
    /** Patch what an event names into a hub's board; anything it cannot vouch for
     *  reloads the hub instead. */
    const patchHub = async (
      hubId: string,
      client: TasksTrpcClient,
      change: BoardChange
    ): Promise<void> => {
      const reload = (why: string): void => loadHub(hubId, client, `patch-fallback:${why}`)
      if (!extraBoardsRef.current.has(hubId)) return reload('no-board')
      if (loadingHubIds.has(hubId)) return reload('loading')
      if (change.parts.includes('projectGroups')) await loadGroupsOf(hubId, client)
      const lists = await loadBoardParts(client, change.parts)
      const rows =
        change.taskIds.length === 0
          ? null
          : change.taskIds.length > MAX_PATCH_ROWS
            ? undefined
            : ((await client.task.loadBoardRows.query({
                ids: change.taskIds,
                ...CARD_ROWS_INPUT
              })) as BoardRows)
      if (rows === undefined) return reload('too-many-rows')
      if (cancelled) return
      if (loadingHubIds.has(hubId)) return reload('loading')
      const before = extraBoardsRef.current.get(hubId)
      if (!before) return reload('no-board')
      const withLists = withBoardParts(before, lists)
      // A board without archived tasks patches a now-archived row out; the row is held
      // outside it instead (`ArchivedRows`), for the tab or view that shows it.
      if (rows && before.archivedExcluded) archivedRows.current.stash(hubId, change.taskIds, rows)
      const boardRows = rows && before.archivedExcluded ? liveRowsOf(rows) : rows
      const next = boardRows ? patchBoardRows(withLists, change.taskIds, boardRows) : withLists
      if (!next) return reload('unplaceable')
      extraBoardsRef.current.set(hubId, next)
      recomposeBoards()
    }
    for (const hub of extraHubs) {
      const resolved = fed.resolve(hub.id)
      if (!resolved) continue
      const client = tasksClientOf(resolved.ws)
      loadHub(hub.id, client, 'boot')
      unsubs.push(
        watchReopen(resolved.ws.wsClient.connectionState, (dropped) => {
          if (!dropped && !failedHubIds.has(hub.id)) return
          loadHub(hub.id, client, dropped ? 'reconnect' : 'boot')
          if (dropped) void refreshTaskScopedQueries(resolved.queryClient, null)
        })
      )
      // One patch at a time per hub, so an older patch never lands over a newer one.
      let patchChain: Promise<void> = Promise.resolve()
      try {
        const sub = client.notify.onTasksChanged.subscribe(boardPartsInput, {
          onData: (event: TasksChangedEvent | undefined) => {
            acrossHubsTasksChanged()
            const taskIds = event?.taskIds ?? null
            const parts = event?.parts ?? []
            if (taskIds === null) loadHub(hub.id, client, 'unscoped-event')
            else if (taskIds.length > 0 || parts.length > 0) {
              patchChain = patchChain
                .then(() => patchHub(hub.id, client, { taskIds, parts }))
                .catch(() => loadHub(hub.id, client, 'patch-fallback:error'))
            }
            // That hub's task tabs read their per-task queries from its own
            // QueryClient — refresh them there (scoped, hidden tabs deferred). A
            // changed list (tags, projects) can show in any of them.
            void refreshTaskScopedQueries(resolved.queryClient, parts.length > 0 ? null : taskIds)
          }
        })
        unsubs.push(() => sub.unsubscribe())
      } catch {
        /* subscription unsupported — polled refresh via __slayzone_refreshData */
      }
    }
    return () => {
      cancelled = true
      for (const u of unsubs) u()
    }
  }, [fed, extraHubs, recomposeBoards, recomposeGroups, refreshArchivedRows, trpcClient])

  // Mutation routing: resolve the vanilla client that OWNS an entity so writes
  // land on the right hub. Falls back to the ambient default-hub client when the
  // id isn't federated (single-hub → always the default → byte-identical).
  const clientForHub = useCallback(
    (hubId: string | undefined): TasksTrpcClient => {
      if (!hubId || hubId === defaultHubId) return trpcClient
      return getClientForHub(hubId, trpcClient)
    },
    [defaultHubId, trpcClient]
  )
  const clientForProject = useCallback(
    (projectId: string | undefined): TasksTrpcClient =>
      clientForHub(projectId ? ownedProjects().get(projectId) : undefined),
    [clientForHub]
  )
  const clientForTask = useCallback(
    (taskId: string | undefined): TasksTrpcClient =>
      clientForHub(taskId ? ownedTasks().get(taskId) : undefined),
    [clientForHub]
  )
  const clientForGroup = useCallback(
    (groupId: string | undefined): TasksTrpcClient =>
      clientForHub(groupId ? groupHubIdRef.current.get(groupId) : undefined),
    [clientForHub]
  )
  // True when the given ids span more than one hub — such an op (cross-hub
  // reorder / folder) is structurally meaningless (groups + sort_order are
  // per-DB), so callers reject it.
  const spansHubs = useCallback(
    (ids: string[], lookup: Map<string, string>): boolean => {
      let seen: string | undefined
      for (const id of ids) {
        const h = lookup.get(id) ?? defaultHubId
        if (seen === undefined) seen = h
        else if (seen !== h) return true
      }
      return false
    },
    [defaultHubId]
  )

  // Boot instrumentation: fire bootMark/dataReady once the board query first
  // lands, preserving the legacy single-shot signal. `app.bootMark`/`dataReady`
  // have no tRPC router, so they stay on the IPC bridge.
  useEffect(() => {
    if (boardQ.isPending) return
    performance.mark('sz:loadBoardData:end')
    performance.mark('sz:dataReady')
    electronBootstrap.bootMark('dataReady (loadBoardData done)')
    electronBootstrap.dataReady()
    // Fires exactly once: isPending only ever goes true → false (refetches keep data).
  }, [boardQ.isPending])

  const refreshData = useCallback((): Promise<void> => {
    reportBoardLoad(trpcClient, 'default', 'refresh')
    const targets: BoardRefreshTarget[] = [
      {
        label: fed?.hubs.find((hub) => hub.id === defaultHubId)?.label ?? 'Local',
        requests: [
          () =>
            queryClient
              .refetchQueries(trpc.task.loadBoardData.queryFilter(), { throwOnError: true })
              .then(afterFullBoardReload),
          loadGroups
        ]
      }
    ]
    for (const hub of extraHubs) {
      const resolved = fed?.resolve(hub.id)
      const client = resolved ? tasksClientOf(resolved.ws) : null
      targets.push({
        label: hub.label,
        requests: client
          ? [
              () =>
                client.task.loadBoardData.query(CARD_BOARD_INPUT).then((data) => {
                  extraBoardsRef.current.set(hub.id, decodeBoard(data) as BoardData)
                  recomposeBoards()
                }),
              () =>
                client.projectGroups.list.query().then((groups) => {
                  extraGroupsRef.current.set(hub.id, groups as ProjectGroup[])
                  recomposeGroups()
                })
            ]
          : [() => Promise.reject(new Error('Hub unavailable'))]
      })
    }
    return refresh(targets)
  }, [
    trpcClient,
    fed,
    defaultHubId,
    extraHubs,
    queryClient,
    trpc,
    afterFullBoardReload,
    loadGroups,
    recomposeBoards,
    recomposeGroups,
    refresh
  ])

  // Bridge the global to REFETCH (not invalidate the board): callers `await
  // __slayzone_refreshData()` and need it to resolve AFTER fresh board data
  // lands. ALSO invalidate every other tRPC query so the cross-domain "refresh
  // everything" contract holds — external writes (CLI, IPC, e2e seeds, other
  // windows) that don't go through a tRPC mutation become visible app-wide.
  useEffect(() => {
    // `window` carries no typed slot for our bridges — same Record cast the
    // app's other global hooks use.
    const w = window as unknown as Record<string, unknown>
    w.__slayzone_refreshData = () => {
      void queryClient.invalidateQueries()
      return refreshData()
    }
    return () => {
      delete w.__slayzone_refreshData
    }
  }, [queryClient, refreshData])

  // External changes: the app's ONE `tasks-changed` subscription (CLI → REST →
  // notify bus, agent state, other windows). It refreshes the board AND every
  // open task tab's per-task queries (`refreshTaskScopedQueries` — tabs hold no
  // subscriptions of their own).
  //
  // An event that names its task rows patches just those rows into the board
  // (`task.loadBoardRows`, a few KB) instead of reloading every task (MBs) —
  // the common case: agent state / attention / conversation-id flips. An event
  // of unknown scope reloads the board and project groups as before.
  //
  // Patches run one at a time, so a slower older patch can never land over a
  // newer one. A full board fetch overlapping a patch wins: it is at least as
  // new as the event, so the patch is dropped (or, when the fetch was already in
  // flight before the event, the board is reloaded again).
  const boardPatchChainRef = useRef<Promise<void>>(Promise.resolve())
  const patchBoardFor = useStableCallback(async (taskIds: string[]): Promise<void> => {
    const boardFilter = trpc.task.loadBoardData.queryFilter()
    const boardKey = trpc.task.loadBoardData.queryKey(CARD_BOARD_INPUT)
    const before = queryClient.getQueryData<BoardData>(boardKey)
    const reload = (why: string): Promise<void> => {
      reportBoardLoad(trpcClient, 'default', `patch-fallback:${why}`)
      return queryClient.invalidateQueries(boardFilter)
    }
    const refreshTabs = (after: readonly Task[]): Promise<void> =>
      refreshTaskScopedQueries(queryClient, [
        ...taskIds,
        ...parentIdsOf(taskIds, before?.tasks, after)
      ])
    if (!before || taskIds.length > MAX_PATCH_ROWS || queryClient.isFetching(boardFilter) > 0) {
      const why = !before
        ? 'no-board'
        : taskIds.length > MAX_PATCH_ROWS
          ? 'too-many-rows'
          : 'fetching'
      await Promise.all([reload(why), refreshTabs([])])
      return
    }
    const startedAt = Date.now()
    const rows = await trpcClient.task.loadBoardRows
      .query({ ids: taskIds, ...CARD_ROWS_INPUT })
      .catch(() => null)
    if (!rows) {
      await Promise.all([reload('rows-failed'), refreshTabs([])])
      return
    }
    const state = queryClient.getQueryState(boardKey)
    const fetchedSince = !state || state.dataUpdatedAt > startedAt
    if (!fetchedSince && queryClient.isFetching(boardFilter) === 0) {
      const current = queryClient.getQueryData<BoardData>(boardKey)
      // A board without archived tasks patches a now-archived row out; the row is held
      // outside it (`ArchivedRows`) for the tab or view that shows it. Any change to
      // what is held rebuilds the task list from board + held rows.
      const excluded = !!current?.archivedExcluded
      const heldChanged =
        excluded && archivedRows.current.stash(defaultHubId, taskIds, rows as unknown as BoardRows)
      const boardRows = excluded
        ? liveRowsOf(rows as unknown as BoardRows)
        : (rows as unknown as BoardRows)
      const next = current ? patchBoardRows(current, taskIds, boardRows) : null
      if (current && next && heldChanged) {
        queryClient.setQueryData<BoardData>(boardKey, next)
        patchedBoardRef.current = queryClient.getQueryData<BoardData>(boardKey) ?? next
        recomposeBoards()
      } else if (current && next) {
        queryClient.setQueryData<BoardData>(boardKey, next)
        // What the cache STORED, not `next`: structural sharing keeps the previous
        // board's unchanged parts, so the stored object is a different one. Marking
        // `next` let the seeding effect take its own patch for a foreign board and
        // rebuild the mirror from it — a new object for every task, re-rendering
        // every open tab and board card on each row patch.
        patchedBoardRef.current = queryClient.getQueryData<BoardData>(boardKey) ?? next
        setTasks((prev) => patchMirrorTasks(prev, taskIds, current, next))
        setTaskTags((prev) => patchMirrorTaskTags(prev, taskIds, current, next))
        setBlockedTaskIds((prev) => patchMirrorBlocked(prev, taskIds, current, next))
      } else {
        void reload('unplaceable')
      }
    }
    await refreshTabs((rows as unknown as BoardRows).tasks)
  })
  // An event naming board lists (`parts`: tag definitions, projects, groups) reloads
  // those lists alone and swaps them into the board; the task rows stay as they are.
  // Same race rule as a row patch: a full board fetch overlapping it wins.
  const patchBoardPartsFor = useStableCallback(async (parts: BoardPart[]): Promise<void> => {
    const boardFilter = trpc.task.loadBoardData.queryFilter()
    const boardKey = trpc.task.loadBoardData.queryKey(CARD_BOARD_INPUT)
    const reload = (why: string): Promise<void> => {
      reportBoardLoad(trpcClient, 'default', `parts-fallback:${why}`)
      return queryClient.invalidateQueries(boardFilter)
    }
    const groups = parts.includes('projectGroups') ? loadGroups() : Promise.resolve()
    // A changed tag or project can show in any open tab (its tags, its folder).
    const tabs = refreshTaskScopedQueries(queryClient, null)
    if (!parts.some((part) => part !== 'projectGroups')) {
      await Promise.all([groups, tabs])
      return
    }
    if (!queryClient.getQueryData(boardKey) || queryClient.isFetching(boardFilter) > 0) {
      await Promise.all([
        reload(queryClient.getQueryData(boardKey) ? 'fetching' : 'no-board'),
        groups,
        tabs
      ])
      return
    }
    const startedAt = Date.now()
    const lists = await loadBoardParts(trpcClient, parts).catch(() => null)
    const state = queryClient.getQueryState(boardKey)
    const fetchedSince = !state || state.dataUpdatedAt > startedAt
    const current = queryClient.getQueryData<BoardData>(boardKey)
    if (!lists) await reload('lists-failed')
    else if (current && !fetchedSince && queryClient.isFetching(boardFilter) === 0) {
      queryClient.setQueryData<BoardData>(boardKey, withBoardParts(current, lists))
    }
    await Promise.all([groups, tabs])
  })
  const reloadEverything = useStableCallback((reason: BoardLoadReason) => {
    reportBoardLoad(trpcClient, 'default', reason)
    void queryClient
      .invalidateQueries(trpc.task.loadBoardData.queryFilter())
      .then(afterFullBoardReload)
    void loadGroups()
    void refreshTaskScopedQueries(queryClient, null)
  })
  const handleTasksChanged = useStableCallback((event: TasksChangedEvent | undefined) => {
    // Views' reads across hubs (questions, reports, links): an agent may have reported.
    acrossHubsTasksChanged()
    // Hubs that predate the payload send nothing: unknown scope.
    const taskIds = event?.taskIds ?? null
    if (!taskIds) {
      reloadEverything('unscoped-event')
      return
    }
    const parts = event?.parts ?? []
    if (parts.length > 0) {
      boardPatchChainRef.current = boardPatchChainRef.current
        .then(() => patchBoardPartsFor(parts))
        .catch(() => undefined)
    }
    if (taskIds.length > 0) {
      boardPatchChainRef.current = boardPatchChainRef.current
        .then(() => patchBoardFor(taskIds))
        .catch(() => undefined)
    }
  })
  useSubscription(
    trpc.notify.onTasksChanged.subscriptionOptions(boardPartsInput, {
      onData: handleTasksChanged
    })
  )
  // A dropped socket missed every push sent while it was down: when it reopens the
  // board reloads (the board has no focus refetch to catch up on).
  useEffect(() => {
    const ws = fed?.resolve(defaultHubId)?.ws
    if (!ws) return
    return watchReopen(ws.wsClient.connectionState, (dropped) => {
      if (dropped) reloadEverything('reconnect')
    })
  }, [fed, defaultHubId, reloadEverything])
  // Sharing (T-100): gaining or losing a project or task changes which projects and
  // tasks exist for this user at all, so the whole board reloads.
  const reloadForSharing = useStableCallback(() => reloadEverything('sharing'))
  useSharingLiveUpdates(reloadForSharing)
  // Which of these tasks the user may only view (T-100): one request for the board.
  const taskIds = useMemo(() => tasks.map((t) => t.id), [tasks])
  useBoardRoles(taskIds)

  // Tag CustomEvents patch local tags state directly (instant cross-component
  // sync without a board refetch). Blocked-changed re-pulls the blocked id set.
  useEffect(() => {
    const handleTagCreated = (e: Event) => {
      const tag = (e as CustomEvent).detail as Tag
      setTags((prev) => (prev.some((t) => t.id === tag.id) ? prev : [...prev, tag]))
    }
    const handleTagUpdated = (e: Event) => {
      const tag = (e as CustomEvent).detail as Tag
      setTags((prev) => prev.map((t) => (t.id === tag.id ? tag : t)))
    }
    const handleBlockedChanged = () => {
      void trpcClient.task.getAllBlockedTaskIds
        .query()
        .then((ids) => setBlockedTaskIds(new Set(ids)))
    }
    window.addEventListener('slayzone:tag-created', handleTagCreated)
    window.addEventListener('slayzone:tag-updated', handleTagUpdated)
    window.addEventListener('slayzone:blocked-changed', handleBlockedChanged)
    return () => {
      window.removeEventListener('slayzone:tag-created', handleTagCreated)
      window.removeEventListener('slayzone:tag-updated', handleTagUpdated)
      window.removeEventListener('slayzone:blocked-changed', handleBlockedChanged)
    }
  }, [trpcClient])

  // Update (or insert) a single task in state — upsert handles the race window
  // where a subtask exists in DB but loadBoardData hasn't refreshed yet
  const updateTask = useCallback((task: Task | null | undefined) => {
    if (!hasTaskIdentity(task)) return
    setTasks((prev) => {
      const idx = prev.findIndex((t) => t.id === task.id)
      if (idx >= 0) return prev.map((t) => (t.id === task.id ? task : t))
      return [...prev, task]
    })
  }, [])

  /** The board a hub's rows come from (null: not loaded). */
  const boardOf = useStableCallback((hubId: string): BoardData | null =>
    hubId === defaultHubId
      ? (queryClient.getQueryData<BoardData>(trpc.task.loadBoardData.queryKey(CARD_BOARD_INPUT)) ??
        null)
      : (extraBoardsRef.current.get(hubId) ?? null)
  )

  /**
   * A task an open tab shows that the board did not hold, re-read from its hub. An
   * archived one is held beside a board that leaves archived tasks out
   * (`ArchivedRows`), so the next board reload keeps it; any other is upserted as by
   * `updateTask`.
   */
  const recoverTask = useStableCallback((task: Task) => {
    if (!hasTaskIdentity(task)) return
    const hubId = useHubOwnershipStore.getState().hubIdByTask.get(task.id) ?? defaultHubId
    if (task.archived_at && boardOf(hubId)?.archivedExcluded) {
      archivedRows.current.put(hubId, task)
      recomposeBoards()
      return
    }
    updateTask(task)
  })

  /**
   * Hold a project's archived tasks beside its board ("Show archived", which a board
   * without archived tasks cannot answer). One load per project at a time; a board that
   * holds archived tasks itself (an older hub) needs none.
   */
  const archivedLoads = useRef(new Map<string, Promise<void>>())
  const loadArchived = useStableCallback((projectId: string): Promise<void> => {
    const hubId = hubIdByProject.get(projectId) ?? defaultHubId
    if (!boardOf(hubId)?.archivedExcluded) return Promise.resolve()
    const inFlight = archivedLoads.current.get(projectId)
    if (inFlight) return inFlight
    const client = clientForHub(hubId)
    const load = client.task.loadArchivedRows
      .query({ projectId, rows: 'card' })
      .then((rows) => {
        const loaded = rows as unknown as BoardRows
        // Every row held for the project too: one no longer archived (or gone) is let go.
        const held = archivedRows.current
          .entries(hubId)
          .filter((e) => e.task.project_id === projectId)
          .map((e) => e.task.id)
        const ids = [...new Set([...loaded.tasks.map((t) => t.id), ...held])]
        if (archivedRows.current.stash(hubId, ids, loaded)) recomposeBoards()
      })
      .catch(() => undefined)
      .finally(() => archivedLoads.current.delete(projectId))
    archivedLoads.current.set(projectId, load)
    return load
  })

  // Move task between columns (status/priority)
  const moveTask = useCallback(
    (taskId: string, newColumnId: string, targetIndex: number, groupBy: GroupKey) => {
      if (groupBy === 'due_date') return

      const fieldUpdate =
        groupBy === 'status'
          ? { status: newColumnId as TaskStatus }
          : { priority: parseInt(newColumnId.slice(1), 10) }

      let snapshot: Task[] = []
      let newColumnTaskIds: string[] = []

      setTasks((prevTasks) => {
        snapshot = prevTasks

        const targetColumnTasks = prevTasks.filter((t) => {
          if (t.id === taskId) return false
          if (groupBy === 'status') return t.status === newColumnId
          return t.priority === parseInt(newColumnId.slice(1), 10)
        })

        newColumnTaskIds = [...targetColumnTasks.map((t) => t.id)]
        newColumnTaskIds.splice(targetIndex, 0, taskId)

        return prevTasks.map((t) => {
          if (t.id === taskId) {
            return { ...t, ...fieldUpdate, order: targetIndex }
          }
          const newOrder = newColumnTaskIds.indexOf(t.id)
          if (newOrder >= 0) {
            return { ...t, order: newOrder }
          }
          return t
        })
      })

      const updatePayload =
        groupBy === 'status'
          ? { id: taskId, status: newColumnId as TaskStatus }
          : { id: taskId, priority: parseInt(newColumnId.slice(1), 10) }

      const c = clientForTask(taskId)
      Promise.all([
        c.task.update.mutate(updatePayload),
        c.task.reorder.mutate({ taskIds: newColumnTaskIds })
      ]).catch(() => {
        setTasks(snapshot)
      })
    },
    [clientForTask]
  )

  // Move multiple tasks to another column at targetIndex (cross-column).
  // Inserts ids consecutively at targetIndex preserving their input order.
  const bulkMove = useCallback(
    (taskIds: string[], newColumnId: string, targetIndex: number, groupBy: GroupKey) => {
      if (groupBy === 'due_date' || taskIds.length === 0) return

      const idSet = new Set(taskIds)
      const fieldUpdate =
        groupBy === 'status'
          ? { status: newColumnId as TaskStatus }
          : { priority: parseInt(newColumnId.slice(1), 10) }

      let snapshot: Task[] = []
      let newColumnTaskIds: string[] = []

      setTasks((prevTasks) => {
        snapshot = prevTasks

        const targetColumnTasks = prevTasks.filter((t) => {
          if (idSet.has(t.id)) return false
          if (groupBy === 'status') return t.status === newColumnId
          return t.priority === parseInt(newColumnId.slice(1), 10)
        })

        newColumnTaskIds = [...targetColumnTasks.map((t) => t.id)]
        newColumnTaskIds.splice(targetIndex, 0, ...taskIds)

        return prevTasks.map((t) => {
          if (idSet.has(t.id)) {
            const newOrder = newColumnTaskIds.indexOf(t.id)
            return { ...t, ...fieldUpdate, order: newOrder }
          }
          const newOrder = newColumnTaskIds.indexOf(t.id)
          if (newOrder >= 0) return { ...t, order: newOrder }
          return t
        })
      })

      const updatePayload =
        groupBy === 'status'
          ? { status: newColumnId as TaskStatus }
          : { priority: parseInt(newColumnId.slice(1), 10) }

      const c = clientForTask(taskIds[0])
      Promise.all([
        c.task.updateMany.mutate({ ids: taskIds, updates: updatePayload }),
        c.task.reorder.mutate({ taskIds: newColumnTaskIds })
      ]).catch(() => {
        setTasks(snapshot)
      })
    },
    [clientForTask]
  )

  // Reorder tasks within column
  const reorderTasks = useCallback(
    (taskIds: string[]) => {
      let snapshot: Task[] = []

      setTasks((prevTasks) => {
        snapshot = prevTasks
        return prevTasks.map((t) => {
          const newOrder = taskIds.indexOf(t.id)
          if (newOrder >= 0) {
            return { ...t, order: newOrder }
          }
          return t
        })
      })

      clientForTask(taskIds[0])
        .task.reorder.mutate({ taskIds })
        .catch(() => {
          setTasks(snapshot)
        })
    },
    [clientForTask]
  )

  // Reparent task + reorder its new sibling list. Used by tree drag-into-task.
  const reparentTask = useCallback(
    (taskId: string, newParentId: string | null, newSiblingTaskIds: string[]) => {
      let snapshot: Task[] = []
      setTasks((prevTasks) => {
        snapshot = prevTasks
        return prevTasks.map((t) => {
          if (t.id === taskId) {
            const newOrder = newSiblingTaskIds.indexOf(taskId)
            return { ...t, parent_id: newParentId, order: newOrder >= 0 ? newOrder : t.order }
          }
          const idx = newSiblingTaskIds.indexOf(t.id)
          if (idx >= 0) return { ...t, order: idx }
          return t
        })
      })
      const c = clientForTask(taskId)
      Promise.all([
        c.task.update.mutate({ id: taskId, parentId: newParentId }),
        c.task.reorder.mutate({ taskIds: newSiblingTaskIds })
      ]).catch(() => setTasks(snapshot))
    },
    [clientForTask]
  )

  // Bulk variant — used when dragging a multi-selection in the tree view.
  // All `taskIds` get the same `newParentId`; `newSiblingTaskIds` is the new
  // ordered sibling list under that parent (which contains the moved ids in
  // their target positions plus any pre-existing siblings).
  const bulkReparent = useCallback(
    (taskIds: string[], newParentId: string | null, newSiblingTaskIds: string[]) => {
      if (taskIds.length === 0) return
      const idSet = new Set(taskIds)
      let snapshot: Task[] = []
      setTasks((prevTasks) => {
        snapshot = prevTasks
        return prevTasks.map((t) => {
          if (idSet.has(t.id)) {
            const newOrder = newSiblingTaskIds.indexOf(t.id)
            return { ...t, parent_id: newParentId, order: newOrder >= 0 ? newOrder : t.order }
          }
          const idx = newSiblingTaskIds.indexOf(t.id)
          if (idx >= 0) return { ...t, order: idx }
          return t
        })
      })
      const c = clientForTask(taskIds[0])
      Promise.all([
        c.task.updateMany.mutate({ ids: taskIds, updates: { parentId: newParentId } }),
        c.task.reorder.mutate({ taskIds: newSiblingTaskIds })
      ]).catch(() => setTasks(snapshot))
    },
    [clientForTask]
  )

  // Archive single task
  const archiveTask = useCallback(
    async (taskId: string) => {
      const now = new Date().toISOString()
      setTasks((prev) => prev.map((t) => (t.id === taskId ? { ...t, archived_at: now } : t)))
      await clientForTask(taskId).task.archive.mutate({ id: taskId })
    },
    [clientForTask]
  )

  // Archive multiple tasks — per owning hub; a failed hub's tasks un-archive again.
  const archiveTasks = useCallback(
    async (taskIds: string[]): Promise<string[]> => {
      if (taskIds.length === 0) return []
      const idSet = new Set(taskIds)
      const now = new Date().toISOString()
      const archivedAtBefore = new Map<string, string | null>()
      setTasks((prev) =>
        prev.map((t) => {
          if (!idSet.has(t.id)) return t
          archivedAtBefore.set(t.id, t.archived_at)
          return { ...t, archived_at: now }
        })
      )
      const outcome = await runPerHub(taskIds, ownedTasks(), defaultHubId, clientForHub, (c, ids) =>
        c.task.archiveMany.mutate({ ids })
      )
      if (outcome.failedIds.size > 0) {
        setTasks((prev) =>
          prev.map((t) =>
            outcome.failedIds.has(t.id)
              ? { ...t, archived_at: archivedAtBefore.get(t.id) ?? null }
              : t
          )
        )
        toastBulkFailure('archive', taskIds.length, outcome)
      }
      return taskIds.filter((id) => !outcome.failedIds.has(id))
    },
    [clientForHub, defaultHubId]
  )

  // Delete task
  const deleteTask = useCallback(
    async (taskId: string) => {
      const c = clientForTask(taskId)
      // Throws (already reported) when the task still exists, so it stays on the board.
      settleDeleteTaskResult(await c.task.delete.mutate({ id: taskId }))
      setTasks((prev) => prev.filter((t) => t.id !== taskId))
    },
    [clientForTask]
  )

  // Bulk delete — per owning hub; a failed hub's tasks come back.
  const bulkDelete = useCallback(
    async (taskIds: string[]): Promise<string[]> => {
      if (taskIds.length === 0) return []
      const idSet = new Set(taskIds)
      let removed: Task[] = []
      setTasks((prev) => {
        removed = prev.filter((t) => idSet.has(t.id))
        return prev.filter((t) => !idSet.has(t.id))
      })
      let incomplete = false
      const blockedIds = new Set<string>()
      const outcome = await runPerHub(
        taskIds,
        ownedTasks(),
        defaultHubId,
        clientForHub,
        async (c, ids) => {
          const result = await c.task.deleteMany.mutate({ ids })
          for (const id of result.blockedIds) blockedIds.add(id)
          if (result.erasure?.state === 'incomplete') incomplete = true
          return result
        }
      )
      for (const id of blockedIds) outcome.failedIds.add(id)
      if (blockedIds.size)
        if (outcome.error === undefined)
          outcome.error = new Error('Unlink tasks from their external provider first.')
      if (outcome.failedIds.size > 0) {
        setTasks((prev) => {
          const present = new Set(prev.map((t) => t.id))
          const back = removed.filter((t) => outcome.failedIds.has(t.id) && !present.has(t.id))
          return [...prev, ...back]
        })
        toastBulkFailure('delete', taskIds.length, outcome)
      }
      if (incomplete)
        toast.warning('Some data has not been deleted. Check cleanup status in Settings → Hubs.')
      else if (outcome.failedIds.size < taskIds.length)
        toast.success(`${taskIds.length - outcome.failedIds.size} tasks permanently deleted.`)
      return taskIds.filter((id) => !outcome.failedIds.has(id))
    },
    [clientForHub, defaultHubId]
  )

  // Context menu update (status, priority, project, blocked).
  // Snapshot pattern keeps deps empty so the callback ref stays stable across
  // renders — prevents fanout re-renders in consumers (e.g. useUndoableTaskActions).
  const contextMenuUpdate = useCallback(
    async (taskId: string, updates: Partial<Task>): Promise<boolean> => {
      let previousTasks: Task[] = []
      setTasks((prev) => {
        previousTasks = prev
        return prev.map((t) => (t.id === taskId ? { ...t, ...updates } : t))
      })

      if (updates.is_blocked !== undefined) {
        setBlockedTaskIds((prev) => {
          const next = new Set(prev)
          if (updates.is_blocked) next.add(taskId)
          else next.delete(taskId)
          return next
        })
      }

      try {
        await clientForTask(taskId).task.update.mutate({
          id: taskId,
          ...toUpdateTaskFields(updates)
        })
        return true
      } catch (error) {
        // Never a silent snap-back (nor, through the undo wrapper, a false "Updated").
        toast.error(
          `Couldn't update the task: ${error instanceof Error ? error.message : String(error)}`
        )
        setTasks(previousTasks)
        if (updates.is_blocked !== undefined) {
          setBlockedTaskIds((prev) => {
            const next = new Set(prev)
            if (updates.is_blocked) next.delete(taskId)
            else next.add(taskId)
            return next
          })
        }
        return false
      }
    },
    [clientForTask]
  )

  // Bulk context-menu update (status, priority, project, blocked, ...) — per owning
  // hub. Each hub's batch is all-or-nothing server-side; a failed hub's tasks snap
  // back and the toast says why.
  const bulkContextMenuUpdate = useCallback(
    async (taskIds: string[], updates: Partial<Task>): Promise<string[]> => {
      if (taskIds.length === 0) return []
      const idSet = new Set(taskIds)
      const before = new Map<string, Task>()
      setTasks((prev) =>
        prev.map((t) => {
          if (!idSet.has(t.id)) return t
          before.set(t.id, t)
          return { ...t, ...updates }
        })
      )

      if (updates.is_blocked !== undefined) {
        setBlockedTaskIds((prev) => {
          const next = new Set(prev)
          if (updates.is_blocked) for (const id of taskIds) next.add(id)
          else for (const id of taskIds) next.delete(id)
          return next
        })
      }

      const fields = toUpdateTaskFields(updates)
      const outcome = await runPerHub(taskIds, ownedTasks(), defaultHubId, clientForHub, (c, ids) =>
        c.task.updateMany.mutate({ ids, updates: fields })
      )
      const { failedIds } = outcome
      if (failedIds.size > 0) {
        setTasks((prev) => prev.map((t) => (failedIds.has(t.id) ? (before.get(t.id) ?? t) : t)))
        if (updates.is_blocked !== undefined) {
          setBlockedTaskIds((prev) => {
            const next = new Set(prev)
            if (updates.is_blocked) for (const id of failedIds) next.delete(id)
            else for (const id of failedIds) next.add(id)
            return next
          })
        }
        toastBulkFailure('update', taskIds.length, outcome)
      }
      return taskIds.filter((id) => !failedIds.has(id))
    },
    [clientForHub, defaultHubId]
  )

  // Reorder the pinned group — writes `pin_order = index` for the ordered ids
  // in one bulk IPC. Optimistic with rollback.
  const reorderPinnedTasks = useCallback(
    (taskIds: string[]) => {
      if (taskIds.length === 0) return
      const orderById = new Map(taskIds.map((id, i) => [id, i]))
      let snapshot: Task[] = []
      setTasks((prev) => {
        snapshot = prev
        return prev.map((t) =>
          orderById.has(t.id) ? { ...t, pinned: true, pin_order: orderById.get(t.id) as number } : t
        )
      })
      // Pinned list is tree-global and may span hubs — reorder each hub's slice
      // on its own client (pin_order is per-DB, so a cross-hub order is only
      // meaningful within each hub anyway).
      const byHub = groupIdsByHub(taskIds, ownedTasks(), defaultHubId)
      Promise.all(
        [...byHub].map(([hubId, ids]) =>
          clientForHub(hubId).task.reorderPinned.mutate({ taskIds: ids })
        )
      ).catch(() => setTasks(snapshot))
    },
    [clientForHub, defaultHubId]
  )

  // Pin / unpin tasks in the sidebar tree. Pinning appends after the current
  // pinned list and renumbers it (one bulk IPC); unpinning clears `pinned` /
  // `pin_order` (one bulk IPC). `pinned` / `pin_order` are task-intrinsic cols.
  const setTasksPinned = useCallback(
    (taskIds: string[], pinned: boolean) => {
      if (taskIds.length === 0) return
      const idSet = new Set(taskIds)
      let snapshot: Task[] = []
      let orderedPinnedIds: string[] = []
      setTasks((prev) => {
        snapshot = prev
        if (pinned) {
          const existing = prev
            .filter((t) => t.pinned && !idSet.has(t.id))
            .sort((a, b) => a.pin_order - b.pin_order)
            .map((t) => t.id)
          orderedPinnedIds = [...existing, ...taskIds]
          const orderById = new Map(orderedPinnedIds.map((id, i) => [id, i]))
          return prev.map((t) =>
            orderById.has(t.id)
              ? { ...t, pinned: true, pin_order: orderById.get(t.id) as number }
              : t
          )
        }
        return prev.map((t) => (idSet.has(t.id) ? { ...t, pinned: false, pin_order: 0 } : t))
      })
      // Pin/unpin can span hubs (tree-global) — split by owning hub and issue
      // one write per hub (pin_order is per-DB).
      const writes = pinned
        ? [...groupIdsByHub(orderedPinnedIds, ownedTasks(), defaultHubId)].map(([hubId, ids]) =>
            clientForHub(hubId).task.reorderPinned.mutate({ taskIds: ids })
          )
        : [...groupIdsByHub(taskIds, ownedTasks(), defaultHubId)].map(([hubId, ids]) =>
            clientForHub(hubId).task.updateMany.mutate({
              ids,
              updates: { pinned: false, pinOrder: 0 }
            })
          )
      Promise.all(writes).catch(() => setTasks(snapshot))
    },
    [clientForHub, defaultHubId]
  )

  const setTaskPinned = useCallback(
    (taskId: string, pinned: boolean) => setTasksPinned([taskId], pinned),
    [setTasksPinned]
  )

  // Collapse / expand a task's sub-tasks in the sidebar tree.
  const setTaskCollapsed = useCallback(
    (taskId: string, collapsed: boolean) => {
      let snapshot: Task[] = []
      setTasks((prev) => {
        snapshot = prev
        return prev.map((t) => (t.id === taskId ? { ...t, tree_collapsed: collapsed } : t))
      })
      clientForTask(taskId)
        .task.update.mutate({ id: taskId, treeCollapsed: collapsed })
        .catch(() => setTasks(snapshot))
    },
    [clientForTask]
  )

  // Clear all dependency blockers (used when dragging out of __blocked__ col)
  const clearBlockers = useCallback(
    async (taskId: string) => {
      await clientForTask(taskId).task.setBlockers.mutate({ taskId, blockerTaskIds: [] })
      setBlockedTaskIds((prev) => {
        const next = new Set(prev)
        next.delete(taskId)
        return next
      })
      window.dispatchEvent(new CustomEvent('slayzone:blocked-changed'))
    },
    [clientForTask]
  )

  // Reorder projects
  const reorderProjects = useCallback(
    (projectIds: string[]) => {
      let snapshot: Project[] = []

      setProjects((prev) => {
        snapshot = prev
        const byId = new Map(prev.map((p) => [p.id, p]))
        const reordered = projectIds
          .map((id, index) => {
            const p = byId.get(id)
            return p ? { ...p, sort_order: index } : null
          })
          .filter((p): p is Project => p !== null)
        const seen = new Set(projectIds)
        const rest = prev.filter((p) => !seen.has(p.id))
        return [...reordered, ...rest]
      })

      // Cross-hub reorder is meaningless (sort_order is per-DB) — reject it.
      if (spansHubs(projectIds, ownedProjects())) {
        setProjects(snapshot)
        return
      }
      clientForProject(projectIds[0])
        .projects.reorder.mutate({ projectIds })
        .catch(() => {
          setProjects(snapshot)
        })
    },
    [clientForProject, spansHubs]
  )

  // Update project in state
  const updateProject = useCallback((project: Project) => {
    setProjects((prev) => prev.map((p) => (p.id === project.id ? project : p)))
  }, [])

  // Star/unstar a project — exempts it from the sidebar tree's "hide inactive" collapse
  const setProjectStarred = useCallback(
    (projectId: string, starred: boolean) => {
      let snapshot: Project[] = []
      setProjects((prev) => {
        snapshot = prev
        return prev.map((p) => (p.id === projectId ? { ...p, starred } : p))
      })
      clientForProject(projectId)
        .projects.update.mutate({ id: projectId, starred })
        .catch(() => setProjects(snapshot))
    },
    [clientForProject]
  )

  // Delete project and its tasks
  const deleteProject = useCallback(
    (projectId: string, selectedProjectId: string, setSelectedProjectId: (id: string) => void) => {
      setProjects((prev) => {
        const remaining = prev.filter((p) => p.id !== projectId)
        if (selectedProjectId === projectId) {
          setSelectedProjectId(remaining.length > 0 ? remaining[0].id : '')
        }
        return remaining
      })
      setTasks((prev) => prev.filter((t) => t.project_id !== projectId))
    },
    []
  )

  // ── Project groups ───────────────────────────────────────────────────────
  // On the `projectGroups` tRPC router (vanilla client — stable ref, fire-and-
  // forget, safe in hook deps).
  //
  // Ordering mutations return an authoritative { projects, groups } snapshot
  // for ONE hub (the server re-packs both scopes to contiguous 0..n-1). Under
  // federation we splice only THAT hub's rows back into the merged arrays,
  // keeping other hubs' projects/groups intact. With a single hub this is a
  // wholesale replace — byte-identical to before.
  const runGroupMutation = useCallback(
    (hubId: string, fn: () => Promise<{ projects: Project[]; groups: ProjectGroup[] }>) => {
      let projSnap: Project[] = []
      let groupSnap: ProjectGroup[] = []
      setProjects((p) => {
        projSnap = p
        return p
      })
      setProjectGroups((g) => {
        groupSnap = g
        return g
      })
      fn()
        .then((snap) => {
          // Cache this hub's authoritative slice, then recompose so the merged
          // arrays reflect the new order for this hub while preserving others.
          if (hubId === defaultHubId) {
            defaultGroupsRef.current = snap.groups
          } else {
            extraGroupsRef.current.set(hubId, snap.groups)
            const b = extraBoardsRef.current.get(hubId)
            if (b) extraBoardsRef.current.set(hubId, { ...b, projects: snap.projects })
          }
          // Projects: replace this hub's rows in-place (origin map unchanged —
          // same ids, new sort_order), then recompose groups.
          setProjects((prev) => {
            const others = prev.filter((p) => (ownedProjects().get(p.id) ?? defaultHubId) !== hubId)
            return hubId === defaultHubId
              ? [...snap.projects, ...others]
              : [...others, ...snap.projects]
          })
          recomposeGroups()
        })
        .catch((error) => {
          // Reorders may write several hubs independently. A failed hub must
          // not roll back a different hub's successful mutation.
          const projectHub = (p: Project) => ownedProjects().get(p.id) ?? defaultHubId
          const groupHub = (g: ProjectGroup) => groupHubIdRef.current.get(g.id) ?? defaultHubId
          setProjects((prev) => [
            ...prev.filter((p) => projectHub(p) !== hubId),
            ...projSnap.filter((p) => projectHub(p) === hubId)
          ])
          setProjectGroups((prev) => [
            ...prev.filter((g) => groupHub(g) !== hubId),
            ...groupSnap.filter((g) => groupHub(g) === hubId)
          ])
          toast.error(
            `Couldn't update project order: ${error instanceof Error ? error.message : String(error)}`
          )
        })
    },
    [defaultHubId, recomposeGroups]
  )

  const createProjectGroup = useCallback(
    (name?: string) =>
      // A bare new group has no project → attribute it to the default hub.
      runGroupMutation(defaultHubId, () => trpcClient.projectGroups.create.mutate({ name })),
    [trpcClient, runGroupMutation, defaultHubId]
  )
  const createFolderWithProjects = useCallback(
    (projectIds: string[]) => {
      if (projectIds.length === 0) return
      if (spansHubs(projectIds, ownedProjects())) return // cross-hub folder rejected
      const hubId = ownedProjects().get(projectIds[0]) ?? defaultHubId
      runGroupMutation(hubId, () =>
        clientForProject(projectIds[0]).projectGroups.createFolderWithProjects.mutate({
          projectIds
        })
      )
    },
    [clientForProject, runGroupMutation, spansHubs, defaultHubId]
  )
  const deleteProjectGroup = useCallback(
    (id: string) => {
      const hubId = groupHubIdRef.current.get(id) ?? defaultHubId
      runGroupMutation(hubId, () => clientForGroup(id).projectGroups.delete.mutate({ id }))
    },
    [clientForGroup, runGroupMutation, defaultHubId]
  )
  const reorderTopLevel = useCallback(
    (entries: TopLevelEntryRef[]) => {
      const projectHubs = ownedProjects()
      const groupHubs = groupHubIdRef.current
      const byHub = partitionSidebarOrder(entries, projectHubs, groupHubs, defaultHubId)
      const current = partitionSidebarOrder(
        sidebarTopLevelRefs(projects, projectGroups),
        projectHubs,
        groupHubs,
        defaultHubId
      )
      // Cross-hub placement is view state, so it also works with an offline hub.
      useTabStore
        .getState()
        .setSidebarHubOrder(
          entries.map(
            (entry) =>
              (entry.kind === 'group' ? groupHubs : projectHubs).get(entry.id) ?? defaultHubId
          )
        )
      for (const [hubId, hubEntries] of byHub) {
        const previous = current.get(hubId)
        if (
          previous?.length === hubEntries.length &&
          previous.every((e, i) => e.kind === hubEntries[i].kind && e.id === hubEntries[i].id)
        )
          continue
        runGroupMutation(hubId, () =>
          clientForHub(hubId).projectGroups.reorderTopLevel.mutate({ entries: hubEntries })
        )
      }
    },
    [clientForHub, runGroupMutation, defaultHubId, projects, projectGroups]
  )
  const moveProjectToGroup = useCallback(
    (projectId: string, groupId: string | null, targetIndex: number) => {
      const projHub = ownedProjects().get(projectId) ?? defaultHubId
      // Moving a project into a group that lives on a different hub is invalid.
      if (groupId && (groupHubIdRef.current.get(groupId) ?? defaultHubId) !== projHub) return
      runGroupMutation(projHub, () =>
        clientForProject(projectId).projectGroups.moveProject.mutate({
          projectId,
          groupId,
          targetIndex
        })
      )
    },
    [clientForProject, runGroupMutation, defaultHubId]
  )
  const reorderProjectsInGroup = useCallback(
    (groupId: string, projectIds: string[]) => {
      const hubId = groupHubIdRef.current.get(groupId) ?? defaultHubId
      runGroupMutation(hubId, () =>
        clientForGroup(groupId).projectGroups.reorderProjectsInGroup.mutate({ groupId, projectIds })
      )
    },
    [clientForGroup, runGroupMutation, defaultHubId]
  )

  // Rename / collapse return a single group → optimistic patch (instant toggle).
  const renameProjectGroup = useCallback(
    (id: string, name: string) => {
      let snap: ProjectGroup[] = []
      setProjectGroups((prev) => {
        snap = prev
        return prev.map((g) => (g.id === id ? { ...g, name } : g))
      })
      clientForGroup(id)
        .projectGroups.update.mutate({ id, name })
        .catch(() => setProjectGroups(snap))
    },
    [clientForGroup]
  )
  const setGroupCollapsed = useCallback(
    (id: string, collapsed: boolean) => {
      let snap: ProjectGroup[] = []
      setProjectGroups((prev) => {
        snap = prev
        return prev.map((g) => (g.id === id ? { ...g, collapsed: collapsed ? 1 : 0 } : g))
      })
      clientForGroup(id)
        .projectGroups.update.mutate({ id, collapsed })
        .catch((err) => {
          // Silent rollback hid a real failure mode: the optimistic state stuck
          // on screen looking correct until the next `loadGroups()` (mount /
          // onTasksChanged / refreshData) re-read SQLite and snapped the folder
          // back — e.g. after a sleep-wake WS reconnect. Surface it instead.
          console.error('[projectGroups] collapse write failed', { id, collapsed, err })
          toast(
            `Couldn't save folder ${collapsed ? 'collapse' : 'expand'}: ${err instanceof Error ? err.message : String(err)}`
          )
          setProjectGroups(snap)
        })
    },
    [clientForGroup]
  )

  return {
    tasks,
    projects: sidebarRows.projects,
    projectGroups: sidebarRows.groups,
    tags,
    taskTags,
    blockedTaskIds,
    hubIdByProject,
    hubIdByTask,
    registeredHubIds,
    loadedHubIds,
    boardStatus: boardQ.status,
    boardError: boardQ.error,
    refreshData,
    isRefreshing,
    refreshErrors,
    setTasks,
    setProjects,
    setProjectGroups,
    setTags,
    setTaskTags,
    updateTask,
    recoverTask,
    loadArchived,
    moveTask,
    bulkMove,
    reorderTasks,
    reparentTask,
    bulkReparent,
    archiveTask,
    archiveTasks,
    deleteTask,
    bulkDelete,
    contextMenuUpdate,
    bulkContextMenuUpdate,
    setTaskPinned,
    setTasksPinned,
    setTaskCollapsed,
    reorderPinnedTasks,
    clearBlockers,
    updateProject,
    reorderProjects,
    setProjectStarred,
    deleteProject,
    createProjectGroup,
    createFolderWithProjects,
    renameProjectGroup,
    deleteProjectGroup,
    setGroupCollapsed,
    reorderTopLevel,
    moveProjectToGroup,
    reorderProjectsInGroup
  }
}
