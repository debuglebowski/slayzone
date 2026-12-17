import { createSuspenseCache } from '@slayzone/suspense'
import { hubHasFeature, readPrimedOr } from '@slayzone/transport/client'
import { getTrpcClient, getHubClient, type TaskTrpcClient } from './trpc'
import type { Task } from '@slayzone/task-contracts'
import type { Tag } from '@slayzone/tags/shared'
import { placementOn, workComputerId, type Project } from '@slayzone/projects-contracts'
import type { PanelVisibility, PanelSizes } from '@slayzone/task-contracts'
import type { BrowserTabsState } from '@slayzone/task-browser/shared'
import { normalizeOverrides } from './usePanelSizes'
import { firstRealBrowserUrl } from '../shared/browser-tabs'

const DEFAULT_PANEL_VISIBILITY: PanelVisibility = {
  terminal: true,
  browser: false,
  diff: false,
  settings: true,
  editor: false,
  artifacts: false,
  processes: false
}

export interface TaskDetailData {
  task: Task
  project: Project | null
  tags: Tag[]
  taskTagIds: string[]
  /** The task's tags as fetched (seeds the tab's tag query — no refetch on mount). */
  taskTags?: Tag[]
  subTasks: Task[]
  parentTask: Task | null
  projectPathMissing: boolean
  panelVisibility: PanelVisibility
  panelSizes: PanelSizes
  /** A saved or board-derived browser state. Cold opens resolve an inherited URL after mount. */
  browserTabs?: BrowserTabsState
}

/**
 * How long a task-detail fetch may run before it is treated as hung and
 * rejected. Nothing below this bounds a stall AFTER the hub socket is already
 * open (a busy hub or a stalled read) — without it,
 * `fetchTaskDetail`'s promise (and therefore the Suspense cache entry backing
 * the task tab) can sit unsettled forever, which is what leaves a task tab
 * permanently showing the `TaskShell` loading skeleton with no error and no
 * retry. Well above `HUB_CONNECT_DEADLINE_MS` (15s, connectDeadlineLink) so the
 * ordinary "hub not connected yet" case still resolves through its own path
 * first — this is the backstop for everything that path doesn't cover.
 */
export const TASK_DETAIL_FETCH_TIMEOUT_MS = 20_000

/**
 * The task-detail load ran out of time. Not a verdict on the task: it almost
 * always means the hub was too busy to answer in time, so the task pane retries
 * these on its own (see TabPanes' error boundary) rather than parking the tab on
 * a dead-end error screen.
 */
export class TaskDetailTimeoutError extends Error {
  readonly taskId: string
  constructor(taskId: string, ms: number) {
    super(`Loading task ${taskId} timed out after ${String(ms)}ms`)
    this.name = 'TaskDetailTimeoutError'
    this.taskId = taskId
  }
}

/** By name as well as class, so a copy from a second module instance still counts. */
export function isTaskDetailTimeoutError(error: unknown): error is TaskDetailTimeoutError {
  return (
    error instanceof TaskDetailTimeoutError ||
    (error instanceof Error && error.name === 'TaskDetailTimeoutError')
  )
}

function withTimeout<T>(promise: Promise<T>, ms: number, makeError: () => Error): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(makeError()), ms)
    promise.then(
      (value) => {
        clearTimeout(timer)
        resolve(value)
      },
      (error: unknown) => {
        clearTimeout(timer)
        reject(error)
      }
    )
  })
}

/**
 * Multi-hub: resolve the tRPC client for the hub that owns this task. `hubId`
 * comes from the enclosing HubScope (see TaskDetailDataLoader). Absent / default
 * / unknown hub → the boot singleton (default hub), so single-hub is
 * byte-identical. The cache keys this fetcher by (taskId, hubId), so the same
 * task id on two hubs occupies distinct cache slots.
 */
export async function fetchTaskDetail(
  taskId: string,
  hubId?: string
): Promise<TaskDetailData | null> {
  return withTimeout(
    fetchTaskDetailUncapped(taskId, hubId),
    TASK_DETAIL_FETCH_TIMEOUT_MS,
    () => new TaskDetailTimeoutError(taskId, TASK_DETAIL_FETCH_TIMEOUT_MS)
  )
}

async function fetchTaskDetailUncapped(
  taskId: string,
  hubId?: string
): Promise<TaskDetailData | null> {
  const trpc = (hubId ? getHubClient(hubId)?.client : null) ?? getTrpcClient()
  const details = await ((await hubHasFeature(trpc, 'task-open-details'))
    ? taskOrNull(
        // An open's `task.openPage` (taskPage.ts) answers it when one is under way.
        readPrimedOr(trpc, 'task.openDetails', { id: taskId }, () =>
          trpc.task.openDetails.query({ id: taskId })
        )
      )
    : fetchLegacyTaskDetail(trpc, taskId))
  if (!details) return null

  const { task, project } = details
  const folder = placementOn(project, workComputerId(task, project))
  return {
    ...details,
    taskTagIds: details.taskTags.map((tag) => tag.id),
    projectPathMissing: folder?.status === 'missing',
    panelVisibility: resolvePanelVisibility(task),
    panelSizes: normalizeOverrides(task.panel_sizes),
    browserTabs: task.browser_tabs ?? undefined
  }
}

/** Hubs that predate task.openDetails still serve the same page data. */
async function fetchLegacyTaskDetail(client: TaskTrpcClient, id: string) {
  const task = await taskOrNull(client.task.get.query({ id }))
  if (!task) return null

  const [allTags, taskTags, projects, subTasks, parentTask] = await Promise.all([
    client.tags.list.query().catch(() => [] as Tag[]),
    client.tags.getForTask.query({ taskId: id }).catch(() => [] as Tag[]),
    client.projects.list.query().catch(() => [] as Project[]),
    client.task.getSubTasks.query({ parentId: id }).catch(() => [] as Task[]),
    task.parent_id ? taskOrNull(client.task.get.query({ id: task.parent_id })) : null
  ])
  return {
    task,
    project: projects.find((project) => project.id === task.project_id) ?? null,
    tags: allTags.filter((tag) => tag.project_id === task.project_id),
    taskTags,
    subTasks,
    parentTask
  }
}

/** Scoped hubs use NOT_FOUND for inaccessible tasks as well as missing ones. */
async function taskOrNull<T>(request: Promise<T>): Promise<T | null> {
  try {
    return await request
  } catch (error) {
    if (
      typeof error === 'object' &&
      error !== null &&
      'data' in error &&
      typeof error.data === 'object' &&
      error.data !== null &&
      'code' in error.data &&
      error.data.code === 'NOT_FOUND'
    ) {
      return null
    }
    throw error
  }
}

function resolvePanelVisibility(task: Task): PanelVisibility {
  return {
    ...DEFAULT_PANEL_VISIBILITY,
    ...(task.panel_visibility ?? {}),
    ...(task.is_temporary ? { settings: false } : {})
  }
}

/**
 * The first real browser URL among the project's other live tasks. The hub
 * answers it directly (`task.getSiblingBrowserUrl`); a hub that predates that
 * procedure is asked for the whole project instead, the way every load used to
 * — megabytes per tab on a big project, so only as the fallback.
 */
export async function loadSiblingBrowserTabs(
  client: TaskTrpcClient,
  projectId: string,
  taskId: string
): Promise<BrowserTabsState> {
  const readUrl = async (): Promise<string | null> => {
    try {
      return (await client.task.getSiblingBrowserUrl.query({ projectId, excludeTaskId: taskId }))
        .url
    } catch {
      return firstSiblingBrowserUrl(taskId, await client.task.getByProject.query({ projectId }))
    }
  }
  const url = await withTimeout(readUrl(), 5_000, () => new Error('Browser URL unavailable')).catch(
    () => null
  )
  return browserTabsAt(url)
}

/** Board-order scan of `projectTasks` (the caller restricts them to one project). */
function firstSiblingBrowserUrl(taskId: string, projectTasks: readonly Task[]): string | null {
  for (const t of projectTasks) {
    if (t.id === taskId || t.archived_at) continue
    const url = firstRealBrowserUrl(t.browser_tabs)
    if (url) return url
  }
  return null
}

/** One tab on `url`, or a blank new tab. */
function browserTabsAt(url: string | null): BrowserTabsState {
  const firstUrl = url ?? 'about:blank'
  return {
    tabs: [
      { id: 'default', url: firstUrl, title: firstUrl === 'about:blank' ? 'New Tab' : firstUrl }
    ],
    activeTabId: 'default'
  }
}

export interface TaskDetailSnapshotInput {
  /** Every task the caller holds (any project, any hub) — filtered here. */
  tasks: readonly Task[]
  projects: readonly Project[]
  /** Every tag the caller holds — filtered to the task's project here. */
  tags: readonly Tag[]
  taskTagIds: readonly string[]
  /**
   * The caller's latest answer for this task's project, or `false` when it has
   * none — the same "not known to be missing" `fetchTaskDetail` uses for an
   * unreachable computer. TaskDetailPage re-probes on mount either way.
   */
  projectPathMissing: boolean
}

/**
 * `fetchTaskDetail`'s result, built from board state the renderer already holds
 * (same rows: `task.loadBoardData` selects what `task.get` does). Feed it to
 * `taskDetailCache.prime` so opening a known task renders at once instead of
 * fetching the task detail from the hub. Returns null when `taskId` is not in `tasks`.
 *
 * `taskTags` is left out on purpose: without it the tab's tag query fetches
 * fresh (it never refetches once seeded), while `taskTagIds` fills the gap.
 */
export function buildTaskDetailSnapshot(
  taskId: string,
  input: TaskDetailSnapshotInput
): TaskDetailData | null {
  const task = input.tasks.find((t) => t.id === taskId)
  if (!task) return null
  const projectTasks = input.tasks.filter((t) => t.project_id === task.project_id)
  return {
    task,
    project: input.projects.find((p) => p.id === task.project_id) ?? null,
    tags: input.tags.filter((t) => t.project_id === task.project_id),
    taskTagIds: [...input.taskTagIds],
    subTasks: projectTasks.filter((t) => t.parent_id === task.id && !t.archived_at),
    parentTask: task.parent_id ? (projectTasks.find((t) => t.id === task.parent_id) ?? null) : null,
    projectPathMissing: input.projectPathMissing,
    panelVisibility: resolvePanelVisibility(task),
    panelSizes: normalizeOverrides(task.panel_sizes),
    browserTabs: task.browser_tabs ?? browserTabsAt(firstSiblingBrowserUrl(task.id, projectTasks))
  }
}

export const taskDetailCache = createSuspenseCache({
  taskDetail: fetchTaskDetail
})
