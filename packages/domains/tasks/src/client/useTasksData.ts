import { useState, useEffect, useCallback, useMemo, useRef } from 'react'
import { useQuery, useQueryClient, type QueryClient } from '@tanstack/react-query'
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
  type TaskChangeKind,
  type TasksChangedEvent
} from '@slayzone/task-contracts'
import {
  acrossHubsTasksChanged,
  withBoardDecoding,
  refreshTaskScopedQueries,
  settleDeleteTaskResult,
  archiveTasks as archiveTasksOnHub
} from '@slayzone/task/client'
import type { Project, ProjectGroup } from '@slayzone/projects-contracts'
import type { Tag } from '@slayzone/tags/shared'
import { useTabStore } from '@slayzone/tabs-state'
import { applySidebarHubOrder } from './sidebar-order'
import { toast, useStableCallback } from '@slayzone/ui'
import { confirmTaskCompletion, isLinkable, type CompletionGate } from '@slayzone/task/client'
import type { GroupKey } from './kanban'
import { useBoardRefresh, type BoardRefreshTarget } from './useBoardRefresh'
import {
  addToEdits,
  applyRowEdits,
  arrangeRows,
  columnAfterDrop,
  columnValueOf,
  overlayRows,
  rankEdits,
  type ColumnValue,
  type RowEdits
} from './optimistic-rows'
import {
  reportBoardDelta,
  reportBoardLoad,
  reportBoardSize,
  type BoardLoadReason
} from './board-load-report'
import { BoardRevisions, deltaPartsOf, deltaRowsOf, readBoardCatchUp } from './board-revisions'
import { holdHubBoard, loadHubBoard, onHubBoardLanded } from './hub-board-cache'
import {
  optimisticPatchOf,
  runBoardTaskAction,
  taskActionOf,
  type BoardTaskAction,
  type TaskEdit
} from './board-task-action'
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

/** `notify.onTasksChanged` input: this client reads `parts` and `kinds`, and tracks the
 *  board revision each event brings it up to (see `TasksChangedEvent`). */
const boardPartsInput = { boardParts: true, revisions: true, changeKinds: true } as const

/**
 * The named tasks whose board row an event may have changed: all of them, unless the
 * event says only things off the card changed (`kinds` without `row` or `tags`: an
 * artifact, a report, a finding, a controller) — then no row is read again.
 */
function boardRowIdsOf(
  taskIds: string[],
  kinds: readonly TaskChangeKind[] | null | undefined
): string[] {
  if (!kinds) return taskIds
  return kinds.includes('row') || kinds.includes('tags') ? taskIds : []
}

/** What a board-patch step of a `tasks-changed` event names. */
type BoardChange = { taskIds: string[]; parts: BoardPart[] }

/** What a patch reads from a catch-up delta instead of loading it itself. */
type GivenPatch = {
  rows: BoardRows | null
  lists: BoardParts
  /** When the delta's read began (a whole board landing after it wins). */
  startedAt: number
}

/** The rows a board answers with (columns or rows), for its size report. */
function rowCountOf(raw: unknown): number {
  const b = raw as { tasks?: unknown[]; taskColumns?: { values?: unknown[] } } | null
  return b?.taskColumns?.values?.length ?? b?.tasks?.length ?? 0
}

/** A hub's whole board, as sent, its size reported to that hub, decoded. */
function fetchHubBoardData(client: TasksTrpcClient): Promise<BoardData> {
  return client.task.loadBoardData.query(CARD_BOARD_INPUT).then((raw) => {
    reportBoardSize(client, 'extra', raw, rowCountOf(raw))
    return decodeBoard(raw) as BoardData
  })
}

function hasTaskIdentity(task: Task | null | undefined): task is Task {
  return !!task && typeof task.id === 'string' && task.id.length > 0
}

/** Sentinel used when no FederationProvider is mounted (e.g. the Chromium fork
 *  renders useTasksData without federation). Matches the local hub id, so every
 *  row is attributed to "the one hub" and all routing falls through to the
 *  ambient client — byte-identical to the pre-federation single-client world. */
const LOCAL_FALLBACK_HUB_ID = 'local'

/** What a completion gate that threw stands for: nothing proceeds, nothing to finish. */
const GATE_FAILED: CompletionGate = { proceed: false, afterComplete: () => Promise.resolve(null) }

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
    taskProgress: updates.task_progress,
    snoozedUntil: updates.snoozed_until,
    isBlocked: updates.is_blocked,
    blockedComment: updates.blocked_comment,
    blockedUntil: updates.blocked_until,
    needsAttention: updates.needs_attention,
    acknowledged: updates.acknowledged
  }
}

/** How a board update runs. */
export interface TaskUpdateOptions {
  /**
   * Undo/redo replaying a change the user already decided: never asks in the Complete
   * dialog (`confirmTaskCompletion`).
   */
  replay?: boolean
  /**
   * A named action's edit: handed the tasks as the hub wrote them (with what it
   * changed along), once it took them — what an undo restores from.
   */
  onWritten?: (tasks: Task[]) => void
}

/** A named action run on the board, per owning hub. */
interface BoardActionOutcome extends PerHubOutcome {
  /** The tasks as their hubs wrote them. */
  written: Task[]
}

/** What a row put into the board's mirror (`updateTask`) is. */
export interface UpdateTaskOptions {
  /**
   * An optimistic row, built before its write lands: its changes stay as local edits
   * until the server's row carries them. Default (absent): the server's own row, a
   * write's answer — the server's later rows win over it.
   */
  pending?: boolean
}

export interface UseTasksDataReturn {
  // Data
  tasks: Task[]
  projects: Project[]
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
  setTags: React.Dispatch<React.SetStateAction<Tag[]>>
  setTaskTags: React.Dispatch<React.SetStateAction<Map<string, string[]>>>

  // Task handlers
  updateTask: (task: Task | null | undefined, opts?: UpdateTaskOptions) => void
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
  /**
   * Answers whether the hub took the update (on failure: rolled back, toasted). A
   * named action (`{ action }`) runs through its shared client function
   * (`board-task-action.ts`); plain fields through `task.update`.
   */
  contextMenuUpdate: (taskId: string, edit: TaskEdit, opts?: TaskUpdateOptions) => Promise<boolean>
  bulkContextMenuUpdate: (
    taskIds: string[],
    edit: TaskEdit,
    opts?: TaskUpdateOptions
  ) => Promise<string[]>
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
}

const NOTHING_AFTER = async (): Promise<void> => undefined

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
  // the selected project's hub from. The old hub-wide folders (groups) never
  // leave this hook: they are only read to import them into the Projects blocks.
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

  // Each hub's board lives once, in that hub's QueryClient under the board query's key
  // (`hub-board-cache.ts`): the default hub's through `boardQ`, each extra hub's loaded
  // and patched below — and read there by every reader in that hub's scope.
  // The revision each hub's board is up to (`board-revisions.ts`).
  const boardRevisions = useRef(new BoardRevisions())
  const defaultGroupsRef = useRef<ProjectGroup[]>([])
  const defaultGroupsLoadedRef = useRef(false)
  // Hubs whose old hub-wide folders have arrived (`importHubProjectGroups` waits for them).
  const [groupsLoadedHubIds, setGroupsLoadedHubIds] = useState<ReadonlySet<string>>(new Set())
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
  const boardOptions = trpc.task.loadBoardData.queryOptions(CARD_BOARD_INPUT, {
    staleTime: Infinity,
    refetchOnWindowFocus: false
  })
  const fetchDefaultBoard = boardOptions.queryFn
  const boardQ = useQuery(
    withBoardDecoding({
      ...boardOptions,
      // Its size as sent, reported to the hub (`board.full_load_size`).
      queryFn: fetchDefaultBoard
        ? async (ctx: Parameters<typeof fetchDefaultBoard>[0]) => {
            const raw = await fetchDefaultBoard(ctx)
            reportBoardSize(trpcClient, 'default', raw, rowCountOf(raw))
            return raw
          }
        : undefined
    })
  )

  // Rebuild the merged task/project/tag arrays + origin maps from the default
  // board (boardQ) plus every extra hub's board. With no extra hubs this is
  // exactly `setX(boardQ.data.x)` — byte-identical to the pre-federation seed.
  // An extra hub's board: in that hub's QueryClient (null: not loaded, or no such hub).
  const extraBoardOf = useStableCallback(
    (hubId: string): BoardData | null =>
      fed
        ?.resolve(hubId)
        ?.queryClient.getQueryData<BoardData>(trpc.task.loadBoardData.queryKey(CARD_BOARD_INPUT)) ??
      null
  )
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
    for (const hub of extraHubs) {
      const d = extraBoardOf(hub.id)
      if (!d) continue
      absorb(hub.id, d)
      loaded.add(hub.id)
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
    setHubIdByGroup(byHub)
    setProjectGroups(all)
    const loaded = new Set(extraGroupsRef.current.keys())
    if (defaultGroupsLoadedRef.current) loaded.add(defaultHubId)
    setGroupsLoadedHubIds((prev) =>
      prev.size === loaded.size && [...loaded].every((id) => prev.has(id)) ? prev : loaded
    )
  }, [defaultHubId])

  // Boot timing: mark the board-load start once on mount (the query auto-fires
  // here). Paired with the end/dataReady marks below. `app.bootMark` has no
  // tRPC router, so it stays on the IPC bridge.
  useEffect(() => {
    performance.mark('sz:loadBoardData:start')
    electronBootstrap.bootMark('loadBoardData start')
    reportBoardLoad(trpcClient, 'default', 'boot')
  }, [trpcClient])

  // The hub's old project groups (folders before each Projects block had its own),
  // read via the `projectGroups` tRPC router into `projectGroups` state: the sidebar
  // order ranks with them, and they are imported once. The `__slayzone_refreshData` bridge
  // and the onTasksChanged subscription both re-run this loader alongside the
  // board query. Vanilla client (stable ref) — fire-and-forget, no hook deps churn.
  const loadGroups = useCallback(() => {
    return trpcClient.projectGroups.list.query().then((groups) => {
      defaultGroupsRef.current = groups as ProjectGroup[]
      defaultGroupsLoadedRef.current = true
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
    // A whole board: up to its own revision.
    boardRevisions.current.landed(defaultHubId, boardQ.data)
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
    // Forget hubs removed from the registry before reloading.
    for (const id of [...extraGroupsRef.current.keys()]) {
      if (!liveHubIds.has(id)) {
        extraGroupsRef.current.delete(id)
        boardRevisions.current.forget(id)
      }
    }
    const boardKey = trpc.task.loadBoardData.queryKey(CARD_BOARD_INPUT)
    const failedHubIds = new Set<string>()
    const loadGroupsOf = (hubId: string, client: TasksTrpcClient): Promise<void> =>
      client.projectGroups.list.query().then((groups) => {
        if (cancelled) return
        extraGroupsRef.current.set(hubId, groups as ProjectGroup[])
        recomposeGroups()
      })
    const loadHub = (
      hubId: string,
      client: TasksTrpcClient,
      qc: QueryClient,
      reason: BoardLoadReason
    ): void => {
      // Recorded on the hub that answers, so each hub counts its own whole loads.
      reportBoardLoad(client, 'extra', reason)
      failedHubIds.delete(hubId)
      const fail = (): void => {
        failedHubIds.add(hubId)
      }
      void loadHubBoard(qc, boardKey, () => fetchHubBoardData(client)).catch(fail)
      void loadGroupsOf(hubId, client).catch(fail)
    }
    /** A whole board landed in a hub's cache (a load of this hook's, or a reader's):
     *  up to its own revision; re-read the archived rows held beside it, recompose. */
    const landed = (hubId: string, client: TasksTrpcClient, data: unknown): void => {
      if (cancelled || !data) return
      const board = data as BoardData
      boardRevisions.current.landed(hubId, board)
      void refreshArchivedRows(hubId, client, board).then(() => {
        if (!cancelled) recomposeBoards()
      })
    }
    /** Patch what an event (or a catch-up delta, `given`) names into a hub's board;
     *  anything it cannot vouch for reloads the hub instead. Answers whether the board
     *  now holds what was named (so its revision may advance). */
    const patchHub = async (
      hubId: string,
      client: TasksTrpcClient,
      qc: QueryClient,
      change: BoardChange,
      given?: GivenPatch
    ): Promise<boolean> => {
      const reload = (why: string): false => {
        loadHub(hubId, client, qc, `patch-fallback:${why}`)
        return false
      }
      const fetching = (): boolean => qc.isFetching({ queryKey: boardKey, exact: true }) > 0
      if (!qc.getQueryData(boardKey)) return reload('no-board')
      if (fetching()) return reload('loading')
      const startedAt = given?.startedAt ?? Date.now()
      if (change.parts.includes('projectGroups')) await loadGroupsOf(hubId, client)
      const lists = given ? given.lists : await loadBoardParts(client, change.parts)
      const rows = given
        ? change.taskIds.length === 0
          ? null
          : given.rows
        : change.taskIds.length === 0
          ? null
          : change.taskIds.length > MAX_PATCH_ROWS
            ? undefined
            : ((await client.task.loadBoardRows.query({
                ids: change.taskIds,
                ...CARD_ROWS_INPUT
              })) as BoardRows)
      if (rows === undefined) return reload('too-many-rows')
      if (cancelled) return false
      if (fetching()) return reload('loading')
      // A whole board landed meanwhile (patches run one at a time, so nothing else
      // writes it): at least as new as this patch, which is dropped.
      if ((qc.getQueryState(boardKey)?.dataUpdatedAt ?? 0) > startedAt) return false
      const before = qc.getQueryData<BoardData>(boardKey)
      if (!before) return reload('no-board')
      const withLists = withBoardParts(before, lists)
      // A board without archived tasks patches a now-archived row out; the row is held
      // outside it instead (`ArchivedRows`), for the tab or view that shows it.
      if (rows && before.archivedExcluded) archivedRows.current.stash(hubId, change.taskIds, rows)
      const boardRows = rows && before.archivedExcluded ? liveRowsOf(rows) : rows
      const next = boardRows ? patchBoardRows(withLists, change.taskIds, boardRows) : withLists
      if (!next) return reload('unplaceable')
      qc.setQueryData(boardKey, next)
      recomposeBoards()
      return true
    }
    for (const hub of extraHubs) {
      const resolved = fed.resolve(hub.id)
      if (!resolved) continue
      const client = tasksClientOf(resolved.ws)
      const qc = resolved.queryClient
      holdHubBoard(qc, boardKey)
      unsubs.push(onHubBoardLanded(qc, boardKey, (data) => landed(hub.id, client, data)))
      // One patch (or catch-up) at a time per hub, so an older one never lands over a
      // newer one.
      let patchChain: Promise<void> = Promise.resolve()
      const queue = (work: () => Promise<void>): void => {
        patchChain = patchChain
          .then(work)
          .catch(() => loadHub(hub.id, client, qc, 'patch-fallback:error'))
      }
      /** After a dropped socket: what changed meanwhile (a delta), or the whole board. */
      const catchUp = async (): Promise<void> => {
        const held =
          qc.getQueryData(boardKey) && !failedHubIds.has(hub.id)
            ? boardRevisions.current.held(hub.id)
            : null
        const startedAt = Date.now()
        const out = await readBoardCatchUp(client, held)
        if (cancelled) return
        if ('full' in out) {
          loadHub(hub.id, client, qc, out.full)
          void refreshTaskScopedQueries(qc, null)
          return
        }
        const delta = out.delta
        const ok = await patchHub(
          hub.id,
          client,
          qc,
          { taskIds: delta.taskIds, parts: delta.parts },
          { rows: deltaRowsOf(delta), lists: deltaPartsOf(delta), startedAt }
        )
        if (ok) boardRevisions.current.landed(hub.id, delta)
        reportBoardDelta(client, 'extra', delta)
        if (delta.taskIds.length > 0 || delta.parts.length > 0) {
          acrossHubsTasksChanged({ hubId: hub.id, taskIds: delta.taskIds, kinds: null })
          void refreshTaskScopedQueries(qc, delta.parts.length > 0 ? null : delta.taskIds)
        }
      }
      // The cache may hold this hub's board already (this effect ran before): show it.
      if (qc.getQueryData(boardKey)) landed(hub.id, client, qc.getQueryData(boardKey))
      loadHub(hub.id, client, qc, 'boot')
      unsubs.push(
        watchReopen(resolved.ws.wsClient.connectionState, (dropped) => {
          if (dropped) queue(catchUp)
          else if (failedHubIds.has(hub.id)) loadHub(hub.id, client, qc, 'boot')
        })
      )
      try {
        const sub = client.notify.onTasksChanged.subscribe(boardPartsInput, {
          onData: (event: TasksChangedEvent | undefined) => {
            const taskIds = event?.taskIds ?? null
            const parts = event?.parts ?? []
            // What of the named tasks changed (an older hub says nothing: anything).
            const kinds = event?.kinds ?? null
            acrossHubsTasksChanged({ hubId: hub.id, taskIds, kinds })
            if (taskIds === null) loadHub(hub.id, client, qc, 'unscoped-event')
            else {
              const rowIds = boardRowIdsOf(taskIds, kinds)
              queue(async () => {
                const ok =
                  rowIds.length === 0 && parts.length === 0
                    ? true
                    : await patchHub(hub.id, client, qc, { taskIds: rowIds, parts })
                if (ok) boardRevisions.current.advance(hub.id, event?.revision)
              })
            }
            // That hub's task tabs read their per-task queries from its own
            // QueryClient — refresh them there (scoped, hidden tabs deferred), only
            // those showing what changed. A changed list (tags, projects) can show in
            // any of them.
            void refreshTaskScopedQueries(qc, parts.length > 0 ? null : taskIds, kinds)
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
  }, [fed, extraHubs, recomposeBoards, recomposeGroups, refreshArchivedRows, trpc])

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
    for (const hub of extraHubs) {
      const resolved = fed?.resolve(hub.id)
      if (resolved) reportBoardLoad(tasksClientOf(resolved.ws), 'extra', 'refresh')
    }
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
        requests:
          client && resolved
            ? [
                () =>
                  loadHubBoard(
                    resolved.queryClient,
                    trpc.task.loadBoardData.queryKey(CARD_BOARD_INPUT),
                    () => fetchHubBoardData(client)
                  ).then(() => recomposeBoards()),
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
  // Rows `updateTask` took from the server (a write's answer), and when: a patch whose
  // rows were read after that holds them as no pending edit (`patchMirrorTasks`).
  const serverRowsAtRef = useRef(new WeakMap<Task, number>())
  const patchBoardFor = useStableCallback(
    async (
      taskIds: string[],
      given?: { rows: BoardRows; startedAt: number },
      kinds?: readonly TaskChangeKind[] | null
    ): Promise<boolean> => {
      const boardFilter = trpc.task.loadBoardData.queryFilter()
      const boardKey = trpc.task.loadBoardData.queryKey(CARD_BOARD_INPUT)
      const before = queryClient.getQueryData<BoardData>(boardKey)
      const reload = (why: string): Promise<void> => {
        reportBoardLoad(trpcClient, 'default', `patch-fallback:${why}`)
        return queryClient.invalidateQueries(boardFilter)
      }
      const refreshTabs = (after: readonly Task[]): Promise<void> =>
        refreshTaskScopedQueries(
          queryClient,
          [...taskIds, ...parentIdsOf(taskIds, before?.tasks, after)],
          kinds
        )
      // A delta's rows come along (the hub capped them); an event's are read here.
      const tooMany = !given && taskIds.length > MAX_PATCH_ROWS
      if (!before || tooMany || queryClient.isFetching(boardFilter) > 0) {
        const why = !before ? 'no-board' : tooMany ? 'too-many-rows' : 'fetching'
        await Promise.all([reload(why), refreshTabs([])])
        return false
      }
      const startedAt = given?.startedAt ?? Date.now()
      const rows = given
        ? given.rows
        : await trpcClient.task.loadBoardRows
            .query({ ids: taskIds, ...CARD_ROWS_INPUT })
            .catch(() => null)
      if (!rows) {
        await Promise.all([reload('rows-failed'), refreshTabs([])])
        return false
      }
      const state = queryClient.getQueryState(boardKey)
      const fetchedSince = !state || state.dataUpdatedAt > startedAt
      // A whole board landed (or is landing) meanwhile: as new as this patch, which is
      // dropped; that board brings its own revision.
      let placed = false
      if (!fetchedSince && queryClient.isFetching(boardFilter) === 0) {
        const current = queryClient.getQueryData<BoardData>(boardKey)
        // A board without archived tasks patches a now-archived row out; the row is held
        // outside it (`ArchivedRows`) for the tab or view that shows it. Any change to
        // what is held rebuilds the task list from board + held rows.
        const excluded = !!current?.archivedExcluded
        const heldChanged =
          excluded &&
          archivedRows.current.stash(defaultHubId, taskIds, rows as unknown as BoardRows)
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
          const settled = (row: Task): boolean => {
            const at = serverRowsAtRef.current.get(row)
            return at !== undefined && at <= startedAt
          }
          setTasks((prev) => patchMirrorTasks(prev, taskIds, current, next, settled))
          setTaskTags((prev) => patchMirrorTaskTags(prev, taskIds, current, next))
          setBlockedTaskIds((prev) => patchMirrorBlocked(prev, taskIds, current, next))
        } else {
          void reload('unplaceable')
        }
        placed = !!(current && next)
      }
      await refreshTabs((rows as unknown as BoardRows).tasks)
      return placed
    }
  )
  // An event naming board lists (`parts`: tag definitions, projects, groups) reloads
  // those lists alone and swaps them into the board; the task rows stay as they are.
  // Same race rule as a row patch: a full board fetch overlapping it wins.
  const patchBoardPartsFor = useStableCallback(
    async (
      parts: BoardPart[],
      given?: { lists: BoardParts; startedAt: number }
    ): Promise<boolean> => {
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
        return true
      }
      if (!queryClient.getQueryData(boardKey) || queryClient.isFetching(boardFilter) > 0) {
        await Promise.all([
          reload(queryClient.getQueryData(boardKey) ? 'fetching' : 'no-board'),
          groups,
          tabs
        ])
        return false
      }
      const startedAt = given?.startedAt ?? Date.now()
      const lists = given ? given.lists : await loadBoardParts(trpcClient, parts).catch(() => null)
      const state = queryClient.getQueryState(boardKey)
      const fetchedSince = !state || state.dataUpdatedAt > startedAt
      const current = queryClient.getQueryData<BoardData>(boardKey)
      let placed = false
      if (!lists) await reload('lists-failed')
      else if (current && !fetchedSince && queryClient.isFetching(boardFilter) === 0) {
        queryClient.setQueryData<BoardData>(boardKey, withBoardParts(current, lists))
        placed = true
      }
      await Promise.all([groups, tabs])
      return placed
    }
  )
  const reloadEverything = useStableCallback((reason: BoardLoadReason) => {
    reportBoardLoad(trpcClient, 'default', reason)
    void queryClient
      .invalidateQueries(trpc.task.loadBoardData.queryFilter())
      .then(afterFullBoardReload)
    void loadGroups()
    void refreshTaskScopedQueries(queryClient, null)
  })
  const handleTasksChanged = useStableCallback((event: TasksChangedEvent | undefined) => {
    // Hubs that predate the payload send nothing: unknown scope.
    const taskIds = event?.taskIds ?? null
    // What of the named tasks changed; an older hub says nothing (anything may have).
    const kinds = event?.kinds ?? null
    // Views' reads across hubs (questions, reports, links): an agent may have reported.
    acrossHubsTasksChanged({ hubId: defaultHubId, taskIds, kinds })
    if (!taskIds) {
      reloadEverything('unscoped-event')
      return
    }
    const parts = event?.parts ?? []
    const revision = event?.revision
    // The board holds what the event named only once every step placed it; then (and
    // only then) it is up to the event's revision.
    boardPatchChainRef.current = boardPatchChainRef.current
      .then(async () => {
        const listsOk = parts.length > 0 ? await patchBoardPartsFor(parts) : true
        // Only rows the event may have changed are read again; the tabs' queries
        // showing what changed refresh either way.
        const rowIds = boardRowIdsOf(taskIds, kinds)
        if (rowIds.length === 0 && taskIds.length > 0)
          await refreshTaskScopedQueries(queryClient, taskIds, kinds)
        const rowsOk = rowIds.length > 0 ? await patchBoardFor(rowIds, undefined, kinds) : true
        if (listsOk && rowsOk) boardRevisions.current.advance(defaultHubId, revision)
      })
      .catch(() => undefined)
  })
  /** After a dropped socket: patch in what the board missed meanwhile (a delta), or
   *  reload it whole (an older hub, no board yet, or the hub cannot say). */
  const catchUpBoard = useStableCallback(async (): Promise<void> => {
    const board = queryClient.getQueryData(trpc.task.loadBoardData.queryKey(CARD_BOARD_INPUT))
    const held = board ? boardRevisions.current.held(defaultHubId) : null
    const startedAt = Date.now()
    const out = await readBoardCatchUp(trpcClient, held)
    if ('full' in out) {
      reloadEverything(out.full)
      return
    }
    const delta = out.delta
    const listsOk =
      delta.parts.length > 0
        ? await patchBoardPartsFor(delta.parts, { lists: deltaPartsOf(delta), startedAt })
        : true
    const rowsOk =
      delta.taskIds.length > 0
        ? await patchBoardFor(delta.taskIds, { rows: deltaRowsOf(delta), startedAt })
        : true
    if (listsOk && rowsOk) boardRevisions.current.landed(defaultHubId, delta)
    reportBoardDelta(trpcClient, 'default', delta)
    if (delta.taskIds.length > 0 || delta.parts.length > 0)
      acrossHubsTasksChanged({ hubId: defaultHubId, taskIds: delta.taskIds, kinds: null })
  })
  useSubscription(
    trpc.notify.onTasksChanged.subscriptionOptions(boardPartsInput, {
      onData: handleTasksChanged
    })
  )
  // A dropped socket missed every push sent while it was down: when it reopens the
  // board catches up (it has no focus refetch to do so), after any patch under way.
  useEffect(() => {
    const ws = fed?.resolve(defaultHubId)?.ws
    if (!ws) return
    return watchReopen(ws.wsClient.connectionState, (dropped) => {
      if (!dropped) return
      boardPatchChainRef.current = boardPatchChainRef.current
        .then(catchUpBoard)
        .catch(() => reloadEverything('reconnect:delta-failed'))
    })
  }, [fed, defaultHubId, catchUpBoard, reloadEverything])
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
  const updateTask = useCallback((task: Task | null | undefined, opts?: UpdateTaskOptions) => {
    if (!hasTaskIdentity(task)) return
    if (!opts?.pending) serverRowsAtRef.current.set(task, Date.now())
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
      : extraBoardOf(hubId)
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

  // Before a user moves tasks to `status`: completing one with open subtasks goes
  // through the user's default (the Complete dialog asks which subtasks too, or
  // cancels). Any other status passes straight through. Reads the tasks as they are
  // before the move.
  const gateCompletion = useStableCallback(
    (taskIds: string[], status: string): Promise<CompletionGate> =>
      confirmTaskCompletion(
        taskIds.flatMap((id) => {
          const t = tasks.find((x) => x.id === id)
          if (!t) return []
          return [
            {
              taskId: t.id,
              status,
              title: t.title,
              columns: projects.find((p) => p.id === t.project_id)?.columns_config,
              pinned: t.pinned,
              pinOrder: t.pin_order,
              linkable: isLinkable(t)
            }
          ]
        })
      )
  )

  // ── Board drags ───────────────────────────────────────────────────────────
  // Every drag below shows its result at once (`overlayRows`) and writes it to the
  // hub that owns the first dragged task. A write that fails, or a completion the
  // user cancels, lays the replaced values back.

  /**
   * Drop `ids` (consecutively, in that order) into a status or priority column at
   * `index`. The column is the first task's project's: its tasks are renumbered
   * around the drop. `writeValue` persists the column's status / priority.
   */
  const dropIntoColumn = useStableCallback(
    async (
      ids: string[],
      columnId: string,
      index: number,
      groupBy: GroupKey,
      writeValue: (client: TasksTrpcClient, value: ColumnValue) => Promise<unknown>
    ): Promise<void> => {
      const value = columnValueOf(groupBy, columnId)
      if (value === null || ids.length === 0) return
      const lead = tasks.find((t) => t.id === ids[0])
      if (!lead) return
      const column = columnAfterDrop(tasks, lead.project_id, value, ids, index)
      const edits = rankEdits<Task>(column, 'order')
      addToEdits<Task>(edits, ids, value)
      const undo = overlayRows(setTasks, edits)
      // Completing a task with open subtasks asks first (reads the board before this drop).
      // A gate that fails to answer counts as a cancel: the drop is taken back.
      const status = 'status' in value ? value.status : null
      const gate =
        status === null
          ? null
          : await Promise.resolve()
              .then(() => gateCompletion(ids, status))
              .catch((): CompletionGate => GATE_FAILED)
      if (gate && !gate.proceed) {
        undo()
        return
      }
      const client = clientForTask(lead.id)
      const saved = await Promise.all([
        writeValue(client, value),
        client.task.reorder.mutate({ taskIds: column })
      ]).then(
        () => true,
        () => false
      )
      if (!saved) undo()
      else if (gate) void gate.afterComplete()
    }
  )

  const moveTask = useStableCallback(
    (taskId: string, newColumnId: string, targetIndex: number, groupBy: GroupKey) => {
      void dropIntoColumn([taskId], newColumnId, targetIndex, groupBy, (client, value) =>
        client.task.update.mutate({ id: taskId, ...value })
      )
    }
  )

  const bulkMove = useStableCallback(
    (taskIds: string[], newColumnId: string, targetIndex: number, groupBy: GroupKey) => {
      void dropIntoColumn(taskIds, newColumnId, targetIndex, groupBy, (client, value) =>
        client.task.updateMany.mutate({ ids: taskIds, updates: value })
      )
    }
  )

  // Manual order inside one column: each listed task takes its list position.
  const reorderTasks = useStableCallback((taskIds: string[]) => {
    if (taskIds.length === 0) return
    const undo = overlayRows(setTasks, rankEdits<Task>(taskIds, 'order'))
    clientForTask(taskIds[0]).task.reorder.mutate({ taskIds }).catch(undo)
  })

  /**
   * Hang `ids` under `parentId` (null: top level) and number the new sibling list.
   * A moved task missing from `siblings` keeps its order. `writeParent` persists the
   * parent; the sibling order is written once it landed.
   */
  const moveUnderParent = useStableCallback(
    (
      ids: string[],
      parentId: string | null,
      siblings: string[],
      writeParent: (client: TasksTrpcClient) => Promise<unknown>
    ) => {
      const edits = rankEdits<Task>(siblings, 'order')
      addToEdits<Task>(edits, ids, { parent_id: parentId })
      const undo = overlayRows(setTasks, edits)
      const client = clientForTask(ids[0])
      writeParent(client)
        .then(() =>
          siblings.length > 0 ? client.task.reorder.mutate({ taskIds: siblings }) : undefined
        )
        .catch(undo)
    }
  )

  const reparentTask = useStableCallback(
    (taskId: string, newParentId: string | null, newSiblingTaskIds: string[]) => {
      moveUnderParent([taskId], newParentId, newSiblingTaskIds, (client) =>
        client.task.update.mutate({ id: taskId, parentId: newParentId })
      )
    }
  )

  // A tree multi-selection dropped under one parent.
  const bulkReparent = useStableCallback(
    (taskIds: string[], newParentId: string | null, newSiblingTaskIds: string[]) => {
      if (taskIds.length === 0) return
      moveUnderParent(taskIds, newParentId, newSiblingTaskIds, (client) =>
        client.task.updateMany.mutate({ ids: taskIds, updates: { parentId: newParentId } })
      )
    }
  )

  // Archive single task (`archiveTasks` of @slayzone/task/client: the hub stops its
  // agents, closes its tab, archives its subtasks). A failure snaps it back, and throws.
  const archiveTask = useCallback(async (taskId: string) => {
    const now = new Date().toISOString()
    let archivedAtBefore: string | null = null
    setTasks((prev) =>
      prev.map((t) => {
        if (t.id !== taskId) return t
        archivedAtBefore = t.archived_at
        return { ...t, archived_at: now }
      })
    )
    await archiveTasksOnHub([taskId]).catch((error: unknown) => {
      setTasks((prev) =>
        prev.map((t) => (t.id === taskId ? { ...t, archived_at: archivedAtBefore } : t))
      )
      throw error
    })
  }, [])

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
      // Per hub, so one hub's failure snaps back only its own tasks.
      const outcome = await runPerHub(
        taskIds,
        ownedTasks(),
        defaultHubId,
        clientForHub,
        (_c, ids) => archiveTasksOnHub(ids)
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

  /**
   * A named action (Acknowledge, Blocked, Snooze) on `ids`, through its one shared
   * client function, per owning hub: the board's guess first, then the rows as each
   * hub wrote them; a failed hub's tasks snap back.
   */
  const runTaskAction = useCallback(
    async (ids: string[], action: BoardTaskAction): Promise<BoardActionOutcome> => {
      const idSet = new Set(ids)
      const patch = optimisticPatchOf(action)
      const before = new Map<string, Task>()
      setTasks((prev) =>
        prev.map((t) => {
          if (!idSet.has(t.id)) return t
          before.set(t.id, t)
          return { ...t, ...patch }
        })
      )
      const markBlocked = (taskIds: Iterable<string>, blocked: boolean): void =>
        setBlockedTaskIds((prev) => {
          const next = new Set(prev)
          for (const id of taskIds) {
            if (blocked) next.add(id)
            else next.delete(id)
          }
          return next
        })
      const blocked = action.kind === 'blocked' ? action.blocked : null
      if (blocked !== null) markBlocked(ids, blocked)

      const written: Task[] = []
      const outcome = await runPerHub(ids, ownedTasks(), defaultHubId, clientForHub, (_c, hubIds) =>
        runBoardTaskAction(hubIds, action).then((tasks) => {
          written.push(...tasks)
        })
      )
      for (const task of written) updateTask(task)
      const { failedIds } = outcome
      if (failedIds.size > 0) {
        setTasks((prev) => prev.map((t) => (failedIds.has(t.id) ? (before.get(t.id) ?? t) : t)))
        if (blocked !== null) markBlocked(failedIds, !blocked)
      }
      return { ...outcome, written }
    },
    [clientForHub, defaultHubId, updateTask]
  )

  // Context menu update (status, priority, project, blocked).
  // Snapshot pattern keeps deps empty so the callback ref stays stable across
  // renders — prevents fanout re-renders in consumers (e.g. useUndoableTaskActions).
  //
  // A status change asks first when it completes a task with open subtasks (the
  // Complete dialog); a cancel changes nothing and returns false. Undo/redo replay a
  // decision already made: `replay` skips the dialog.
  const contextMenuUpdate = useCallback(
    async (taskId: string, edit: TaskEdit, opts?: TaskUpdateOptions): Promise<boolean> => {
      const action = taskActionOf(edit)
      if (action) {
        const outcome = await runTaskAction([taskId], action)
        if (outcome.failedIds.size > 0) {
          const { error } = outcome
          toast.error(
            `Couldn't update the task: ${error instanceof Error ? error.message : String(error)}`
          )
          return false
        }
        opts?.onWritten?.(outcome.written)
        return true
      }
      const updates = edit as Partial<Task>
      const gate =
        updates.status && !opts?.replay ? await gateCompletion([taskId], updates.status) : null
      if (gate && !gate.proceed) return false
      // Read outside the try below: the compiler can't keep a conditional inside one.
      const afterComplete = gate ? gate.afterComplete : NOTHING_AFTER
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
        void afterComplete()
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
    [clientForTask, gateCompletion, runTaskAction]
  )

  // Bulk context-menu update (status, priority, project, blocked, ...) — per owning
  // hub. Each hub's batch is all-or-nothing server-side; a failed hub's tasks snap
  // back and the toast says why.
  const bulkContextMenuUpdate = useCallback(
    async (taskIds: string[], edit: TaskEdit, opts?: TaskUpdateOptions): Promise<string[]> => {
      if (taskIds.length === 0) return []
      const action = taskActionOf(edit)
      if (action) {
        const outcome = await runTaskAction(taskIds, action)
        toastBulkFailure('update', taskIds.length, outcome)
        opts?.onWritten?.(outcome.written)
        return taskIds.filter((id) => !outcome.failedIds.has(id))
      }
      const updates = edit as Partial<Task>
      const gate =
        updates.status && !opts?.replay ? await gateCompletion(taskIds, updates.status) : null
      if (gate && !gate.proceed) return []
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
      // A subtask under a task whose write failed stays as it is.
      if (failedIds.size === 0) void gate?.afterComplete()
      return taskIds.filter((id) => !failedIds.has(id))
    },
    [clientForHub, defaultHubId, gateCompletion, runTaskAction]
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

  /**
   * Sidebar drag: the listed projects lead, ranked by list position; the rest keep
   * their order behind them. `sort_order` belongs to one hub's database, so a list
   * that mixes hubs is refused and the sidebar keeps the order it had.
   */
  const reorderProjects = useStableCallback((projectIds: string[]) => {
    if (projectIds.length === 0 || spansHubs(projectIds, ownedProjects())) return
    const ranks = rankEdits<Project>(projectIds, 'sort_order')
    const replaced: RowEdits<Project> = new Map()
    let orderBefore: string[] = []
    setProjects((rows) => {
      orderBefore = rows.map((p) => p.id)
      return applyRowEdits(arrangeRows(rows, projectIds), ranks, replaced)
    })
    clientForProject(projectIds[0])
      .projects.reorder.mutate({ projectIds })
      .catch(() => setProjects((rows) => applyRowEdits(arrangeRows(rows, orderBefore), replaced)))
  })

  // Update project in state
  const updateProject = useCallback((project: Project) => {
    setProjects((prev) => prev.map((p) => (p.id === project.id ? project : p)))
  }, [])

  // Starred projects stay visible when the sidebar tree hides inactive ones.
  const setProjectStarred = useStableCallback((projectId: string, starred: boolean) => {
    const undo = overlayRows<Project>(setProjects, new Map([[projectId, { starred }]]))
    clientForProject(projectId).projects.update.mutate({ id: projectId, starred }).catch(undo)
  })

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

  // Folders were hub-wide rows before each Projects block had its own: every block takes
  // a hub's in once (the hub keeps them for older releases). Waits for the saved view
  // state and for the hub's folders and board, so the order and members are known.
  const tabsLoaded = useTabStore((s) => s.isLoaded)
  const importedGroupHubs = useTabStore((s) => s.importedProjectGroupHubs)
  useEffect(() => {
    if (!tabsLoaded) return
    const ready = [...groupsLoadedHubIds].filter(
      (id) => loadedHubIds.has(id) && !importedGroupHubs.includes(id)
    )
    if (ready.length === 0) return
    const readySet = new Set(ready)
    const hubOfProject = (id: string) => hubIdByProject.get(id) ?? defaultHubId
    const groups = sidebarRows.groups.filter((g) =>
      readySet.has(hubIdByGroup.get(g.id) ?? defaultHubId)
    )
    const sorted = [...sidebarRows.projects].sort(
      (a, b) => (a.sort_order ?? 0) - (b.sort_order ?? 0)
    )
    useTabStore.getState().importHubProjectGroups(
      ready,
      {
        groups,
        projects: sorted.filter((p) => readySet.has(hubOfProject(p.id))),
        groupRanks: new Map(groups.map((g) => [g.id, g.sort_order ?? 0]))
      },
      sorted.map((p) => p.id)
    )
  }, [
    tabsLoaded,
    importedGroupHubs,
    groupsLoadedHubIds,
    loadedHubIds,
    sidebarRows,
    hubIdByProject,
    hubIdByGroup,
    defaultHubId
  ])

  return {
    tasks,
    projects: sidebarRows.projects,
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
    deleteProject
  }
}
