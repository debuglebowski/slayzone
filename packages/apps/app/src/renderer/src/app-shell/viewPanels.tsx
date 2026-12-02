import { createContext, Suspense, use } from 'react'
import { ViewTasksBoard } from '@slayzone/tasks/client'
import { ProjectViewPanel } from '@slayzone/home/client'
import {
  PanelFrame,
  registerViewPanels,
  useLayoutHost,
  useOpenInInbox,
  useViewTaskFilter,
  type TaskPageEmbed,
  type ViewTaskAgentProps
} from '@slayzone/task/client'
import type { LayoutPanelProps } from '@slayzone/task/client'
import { isTaskDetailTimeoutError, taskDetailCache } from '@slayzone/task/client/taskDetailCache'
import { resolveIdRef } from '@slayzone/task-terminals'
import { viewArtifactPanels } from '@slayzone/task-artifacts/view-panels'
import { useTabStore } from '@slayzone/tabs-state'
import type { ProjectViewPanelKind, Task } from '@slayzone/task-contracts'
import type { UseTasksDataReturn } from '@slayzone/tasks/hooks'
import { HubScope } from '@slayzone/transport/client'
import { Skeleton, useStableCallback } from '@slayzone/ui'
import { ErrorBoundary } from '@/components/ErrorBoundary'
import { TaskDetailDataLoader } from './lazy'

/**
 * The view panels built above task (docs/plans/spaces-and-views.md, phase 2), handed to
 * the task package once at boot like `taskPanels`. Tasks is the Home board across the
 * view's tasks (its project's, or every project's), on the app's one board data (never
 * a second load), with its Filter and Display kept in the panel's own settings.
 * Artifacts / Artifact are the view's own files (task-artifacts' view panels). Editor,
 * Git, Processes and Automations are the view's project's own (home's), in its hub.
 */
export const BoardDataContext = createContext<UseTasksDataReturn | null>(null)

function ViewTasksPanel({
  panelId,
  instance,
  projectId
}: LayoutPanelProps & { projectId: string | null }): React.JSX.Element {
  const board = use(BoardDataContext)
  const { isActive, panels } = useLayoutHost()
  const openInInbox = useOpenInInbox(panelId)
  // The view's project and Show (Configure view) narrow the board to its tasks.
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
    >
      {data && (
        <ViewTasksBoard
          data={data}
          scope={projectId}
          panelId={panelId}
          settings={instance.settings}
          onSettings={(patch) => panels.updateInstanceSettings(panelId, patch)}
          onOpenTask={(task) => useTabStore.getState().openTask(task.id)}
          onOpenAsk={openInInbox}
          isActive={
            !!isActive && (!panels.multipleVisiblePanels || panels.focusedPanel === panelId)
          }
        />
      )}
    </PanelFrame>
  )
}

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

const noop = (): void => undefined

/**
 * A task's agent in a view (phase 4: the Orchestrator panel, the chat beside an Inbox
 * question): the task's own page hosted outside its tab (`embed`), in the task's hub,
 * loaded like a task pane. It shows the agent alone; what its chat opens opens the task.
 */
function ViewTaskAgent({
  taskId,
  place,
  isActive,
  isResizing
}: ViewTaskAgentProps): React.JSX.Element {
  const data = use(BoardDataContext)
  const task = data?.tasks.find((t) => t.id === taskId) ?? null
  const project = (task && data?.projects.find((p) => p.id === task.project_id)) ?? null
  const hubId = data?.hubIdByTask.get(taskId) ?? null
  const embed: TaskPageEmbed = { place }
  // Stable: the page is memoized, and the board changes all the time.
  const openTaskRef = useStableCallback((ref: string): void => {
    const ids = (data?.tasks ?? []).map((t) => t.id)
    useTabStore.getState().openTask(resolveIdRef(ref, ids) ?? ref)
  })
  const onTaskUpdated = useStableCallback((updated: Task): void => data?.updateTask(updated))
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
          isActive={isActive}
          hasShortcutFocus={false}
          embed={embed}
          isSidePanelResizing={isResizing}
          onBack={noop}
          onCloseTab={noop}
          onTaskUpdated={onTaskUpdated}
          onNavigateToTask={openTaskRef}
        />
      </Suspense>
    </ErrorBoundary>
  )
  // A task of another hub loads from (and talks to) its own hub.
  return hubId ? <HubScope hubId={hubId}>{page}</HubScope> : page
}

registerViewPanels({
  tasks: ViewTasksPanel,
  ...viewArtifactPanels,
  taskAgent: ViewTaskAgent,
  project: ViewProjectPanel
})
