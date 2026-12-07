import { createContext, Suspense, use, useEffect, useEffectEvent, type ReactNode } from 'react'
import { ViewTasksBoard } from '@slayzone/tasks/client'
import { ProjectViewControls, ProjectViewGate, ProjectViewPanel } from '@slayzone/home/client'
import {
  PanelFrame,
  registerViewPanels,
  useLayoutHost,
  useOpenInInbox,
  useViewContext,
  useViewTaskFilter,
  type TaskPageEmbed,
  type ViewProjectControlsProps,
  type ViewTaskAgentProps,
  type ViewTaskPageProps
} from '@slayzone/task/client'
import type { LayoutPanelProps, ProjectDashboard } from '@slayzone/task/client'
import { isTaskDetailTimeoutError, taskDetailCache } from '@slayzone/task/client/taskDetailCache'
import { resolveIdRef } from '@slayzone/task-terminals'
import { viewArtifactPanels } from '@slayzone/task-artifacts/view-panels'
import { ReviewsPanel } from '@slayzone/worktrees/client/reviews'
import { TriagePanel, useTriageAction } from '@slayzone/tasks/triage'
import { legacyDashboards, useTabStore } from '@slayzone/tabs-state'
import type { ProjectViewPanelKind, Task, TaskLayout } from '@slayzone/task-contracts'
import type { Project } from '@slayzone/projects-contracts'
import type { UseTasksDataReturn } from '@slayzone/tasks/hooks'
import { getHubIdForProject, HubScope } from '@slayzone/transport/client'
import { Skeleton, useStableCallback } from '@slayzone/ui'
import { ErrorBoundary } from '@/components/ErrorBoundary'
import { TaskDetailDataLoader } from './lazy'
import { getClientForHub, useTRPCClient } from '../trpc'

/**
 * The view panels built above task (docs/plans/spaces-and-views.md, phase 2), handed to
 * the task package once at boot like `taskPanels`. Tasks is the Home board across the
 * view's tasks (its project's, or every project's), on the app's one board data (never
 * a second load), with its Filter and Display kept in the panel's own settings.
 * Pull requests is the review inbox (worktrees'), on the same board data. Triage is
 * tasks' triage list, on it too.
 * Artifacts / Artifact are the view's own files (task-artifacts' view panels). Editor,
 * Git, Processes and Automations are the view's project's own (home's), in its hub.
 */
export const BoardDataContext = createContext<UseTasksDataReturn | null>(null)

/**
 * The selected project's folder check (useProjectPathGuard), for the dashboard of that
 * project: a missing folder shows there as on its Home. Other projects are not probed.
 */
export interface ViewProjectPath {
  projectId: string
  missing: boolean
  refused: boolean
  fix: () => void
}
export const ViewProjectPathContext = createContext<ViewProjectPath | null>(null)

function ViewTasksPanel({
  panelId,
  instance,
  projectIds
}: LayoutPanelProps & { projectIds: string[] }): React.JSX.Element {
  const board = use(BoardDataContext)
  const { isActive, panels } = useLayoutHost()
  const { toolbarSlot } = useViewContext()
  const openInInbox = useOpenInInbox(panelId)
  // The view's projects and task filters (Configure view) narrow the board to its tasks.
  const inView = useViewTaskFilter()
  const data = board && {
    ...board,
    tasks: board.tasks.filter((t) => inView(t.id, { projectId: t.project_id }))
  }
  return (
    <PanelFrame
      kind="tasks"
      panelId={panelId}
      testId="view-tasks-panel"
      className="flex flex-col overflow-hidden"
      // The board alone is the page, as the project Home showed it: no card around it.
      // Beside other panels it is one of them, in its card.
      chrome={panels.multipleVisiblePanels}
    >
      {data && (
        <ViewTasksBoard
          data={data}
          projectIds={projectIds}
          panelId={panelId}
          settings={instance.settings}
          onSettings={(patch) => panels.updateInstanceSettings(panelId, patch)}
          onOpenTask={(task) => useTabStore.getState().openTask(task.id)}
          onOpenAsk={openInInbox}
          isActive={
            !!isActive && (!panels.multipleVisiblePanels || panels.focusedPanel === panelId)
          }
          // Alone, its Filter and Display sit in the title row, as on the project Home.
          toolbarSlot={panels.multipleVisiblePanels ? null : toolbarSlot}
        />
      )}
    </PanelFrame>
  )
}

/**
 * The Pull requests panel (review inbox): my PRs across GitHub, mapped to every hub's
 * projects and tasks (the app's one board data).
 */
function ViewPrsPanel({
  panelId,
  instance,
  projectIds
}: LayoutPanelProps & { projectIds: string[] }): React.JSX.Element {
  const board = use(BoardDataContext)
  return (
    <ReviewsPanel
      panelId={panelId}
      instance={instance}
      projectIds={projectIds}
      projects={board?.projects ?? NO_PROJECTS}
      tasks={board?.tasks ?? NO_TASKS}
      onOpenTask={(taskId) => useTabStore.getState().openTask(taskId)}
    />
  )
}
/**
 * The Triage panel: new tasks in triage across every hub's projects (the app's one
 * board data); an action goes to the task's own hub and its answer onto the board.
 */
function ViewTriagePanel({
  panelId,
  projectIds
}: LayoutPanelProps & { projectIds: string[] }): React.JSX.Element {
  const board = use(BoardDataContext)
  const onTriage = useTriageAction({
    hubIdOf: (taskId) => board?.hubIdByTask.get(taskId) ?? null,
    updateTask: (task) => board?.updateTask(task)
  })
  return (
    <TriagePanel
      panelId={panelId}
      projectIds={projectIds}
      projects={board?.projects ?? NO_PROJECTS}
      tasks={board?.tasks ?? NO_TASKS}
      onTriage={onTriage}
      onOpenTask={(taskId) => useTabStore.getState().openTask(taskId)}
    />
  )
}
const NO_PROJECTS: Project[] = []
const NO_TASKS: Task[] = []

/** The view's project's Editor, Git, Processes or Automations, in the project's own hub. */
function ViewProjectPanel({
  panelId,
  kind,
  projectId
}: LayoutPanelProps & { kind: ProjectViewPanelKind; projectId: string }): React.JSX.Element {
  const board = use(BoardDataContext)
  const project = board?.projects.find((p) => p.id === projectId) ?? null
  const hubId = board?.hubIdByProject.get(projectId) ?? null
  const panel = (
    <ProjectViewPanel
      panelId={panelId}
      kind={kind}
      project={project}
      projects={board?.projects ?? []}
      tasks={board?.tasks.filter((t) => t.project_id === projectId) ?? []}
      onOpenTask={(task) => useTabStore.getState().openTask(task.id)}
      updateProject={(p) => board?.updateProject(p)}
      updateTask={(t) => board?.updateTask(t)}
    />
  )
  return hubId ? <HubScope hubId={hubId}>{panel}</HubScope> : panel
}

/** A project dashboard's Home controls in its title row (lock). */
function ViewProjectControls({ projectId }: ViewProjectControlsProps): React.JSX.Element | null {
  const board = use(BoardDataContext)
  const project = board?.projects.find((p) => p.id === projectId)
  if (!board || !project) return null
  const hubId = board.hubIdByProject.get(projectId) ?? null
  const controls = <ProjectViewControls project={project} onUpdateProject={board.updateProject} />
  return hubId ? <HubScope hubId={hubId}>{controls}</HubScope> : controls
}

/** A project dashboard behind its project's lock screen or missing folder, as on Home. */
function ViewProjectGate({
  projectId,
  header,
  children
}: {
  projectId: string
  header: ReactNode
  children: ReactNode
}): React.JSX.Element {
  const board = use(BoardDataContext)
  const path = use(ViewProjectPathContext)
  const project = board?.projects.find((p) => p.id === projectId) ?? null
  const pathOf = path?.projectId === projectId ? path : null
  return (
    <ProjectViewGate
      project={project}
      header={header}
      pathMissing={pathOf?.missing ?? false}
      pathRefused={pathOf?.refused ?? false}
      onFixPath={pathOf?.fix ?? noop}
      refreshErrors={board?.refreshErrors ?? []}
      onUpdateProject={(p) => board?.updateProject(p)}
    >
      {children}
    </ProjectViewGate>
  )
}

const noop = (): void => undefined

/**
 * What the composing app does to a task the page asks about (archive, delete, pin, keep a
 * temporary one): the same handlers its tab gets, undo included. A view's Portal hands
 * them to the task's page.
 */
export interface TaskPageActions {
  onArchiveTask: (taskId: string) => Promise<void>
  onDeleteTask: (taskId: string) => Promise<void>
  onSetTaskPinned: (taskId: string, pinned: boolean) => void
  onConvertTask: (task: Task, title?: string) => Promise<Task | void>
}
export const TaskPageActionsContext = createContext<TaskPageActions | null>(null)

/**
 * A task's page in a view, in the task's hub, loaded like a task pane: its agent alone
 * (phase 4: the Orchestrator panel, the chat beside an Inbox question; what its chat
 * opens opens the task), or its whole page (the Portal panel).
 */
function ViewTaskPageHost({
  taskId,
  isActive,
  isResizing,
  embed,
  onClose
}: Omit<ViewTaskAgentProps, 'place'> & {
  embed: TaskPageEmbed
  onClose?: () => void
}): React.JSX.Element {
  const data = use(BoardDataContext)
  const actions = use(TaskPageActionsContext)
  const task = data?.tasks.find((t) => t.id === taskId) ?? null
  const project = (task && data?.projects.find((p) => p.id === task.project_id)) ?? null
  const hubId = data?.hubIdByTask.get(taskId) ?? null
  // Stable: the page is memoized, and the board changes all the time.
  const openTaskRef = useStableCallback((ref: string): void => {
    const ids = (data?.tasks ?? []).map((t) => t.id)
    useTabStore.getState().openTask(resolveIdRef(ref, ids) ?? ref)
  })
  const onTaskUpdated = useStableCallback((updated: Task): void => data?.updateTask(updated))
  const close = useStableCallback((): void => onClose?.())
  const whole = embed.shows === 'page'
  const page = (
    <ErrorBoundary
      autoRetry={isTaskDetailTimeoutError}
      onReset={() => taskDetailCache.invalidate('taskDetail', taskId, hubId ?? undefined)}
    >
      <Suspense fallback={<Skeleton className="m-3 h-24" />}>
        <TaskDetailDataLoader
          taskId={taskId}
          task={task}
          project={project}
          showProjectName={(data?.projects.length ?? 0) > 1}
          isActive={isActive}
          hasShortcutFocus={false}
          embed={embed}
          isSidePanelResizing={isResizing}
          onBack={noop}
          onCloseTab={close}
          onTaskUpdated={onTaskUpdated}
          onNavigateToTask={openTaskRef}
          {...(whole && actions
            ? {
                onArchiveTask: actions.onArchiveTask,
                onDeleteTask: actions.onDeleteTask,
                onSetTaskPinned: actions.onSetTaskPinned,
                onConvertTask: actions.onConvertTask
              }
            : {})}
        />
      </Suspense>
    </ErrorBoundary>
  )
  // A task of another hub loads from (and talks to) its own hub.
  return hubId ? <HubScope hubId={hubId}>{page}</HubScope> : page
}

function ViewTaskAgent({ place, ...props }: ViewTaskAgentProps): React.JSX.Element {
  return <ViewTaskPageHost {...props} embed={{ place }} />
}

function ViewTaskPage({
  place,
  titleAccessory,
  onClose,
  ...props
}: ViewTaskPageProps): React.JSX.Element {
  return (
    <ViewTaskPageHost
      {...props}
      embed={{ place, shows: 'page', titleAccessory }}
      onClose={onClose}
    />
  )
}

/**
 * Save a project's dashboard layout (null: start afresh) on the project's own hub.
 * Resolves whether the hub kept it (false: no right to edit the project, the hub away,
 * or a hub too old to keep dashboards); then the layout stays this window's.
 */
function saveDashboard(
  client: ReturnType<typeof useTRPCClient>,
  board: UseTasksDataReturn,
  projectId: string,
  layout: TaskLayout | null
): Promise<boolean> {
  return getClientForHub(getHubIdForProject(projectId), client)
    .projects.update.mutate({ id: projectId, dashboardConfig: layout ? { layout } : null })
    .then((updated) => {
      board.updateProject(updated as Project)
      return layout === null || (updated as Project).dashboard_config != null
    })
    .catch(() => false)
}

/** A project's dashboard (its 🏠): on the project, shared by its members. */
function useProjectDashboard(projectId: string): ProjectDashboard | null {
  const board = use(BoardDataContext)
  const client = useTRPCClient()
  const project = board?.projects.find((p) => p.id === projectId) ?? null
  const save = useStableCallback((layout: TaskLayout | null) => {
    if (board) void saveDashboard(client, board, projectId, layout)
  })
  return project
    ? { name: project.name, layout: project.dashboard_config?.layout ?? null, save }
    : null
}

/**
 * Once every hub's projects are in: the dashboards saved as views (before dashboards
 * moved to their projects) go to their projects. A project that has one keeps it; a
 * view never customized leaves nothing to keep (the preset seeds it). A view whose
 * project did not take its layout (an older hub, no right to edit) stays a view.
 */
export function useMoveDashboardsToProjects(board: UseTasksDataReturn): void {
  const client = useTRPCClient()
  const storeLoaded = useTabStore((s) => s.isLoaded)
  const moved = useTabStore((s) => s.dashboardsMoved)
  const boardLoaded =
    board.registeredHubIds.size > 0 &&
    [...board.registeredHubIds].every((hubId) => board.loadedHubIds.has(hubId))
  const move = useEffectEvent(() => {
    const byId = new Map(board.projects.map((p) => [p.id, p]))
    const legacy = legacyDashboards(useTabStore.getState().views).filter((d) =>
      byId.has(d.projectId)
    )
    void Promise.all(
      legacy.map(async (d) => {
        const kept =
          !d.layout ||
          byId.get(d.projectId)?.dashboard_config != null ||
          (await saveDashboard(client, board, d.projectId, d.layout))
        return kept ? [d] : []
      })
    ).then((done) => useTabStore.getState().finishDashboardMove(done.flat()))
  })
  const ready = storeLoaded && !moved && boardLoaded
  useEffect(() => {
    if (ready) move()
  }, [ready])
}

registerViewPanels({
  tasks: ViewTasksPanel,
  prs: ViewPrsPanel,
  triage: ViewTriagePanel,
  ...viewArtifactPanels,
  taskAgent: ViewTaskAgent,
  taskPage: ViewTaskPage,
  project: ViewProjectPanel,
  projectControls: ViewProjectControls,
  projectGate: ViewProjectGate,
  useProjectDashboard
})
