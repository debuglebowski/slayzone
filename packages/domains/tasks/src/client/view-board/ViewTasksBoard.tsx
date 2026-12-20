import { boardTaskUndo } from '@slayzone/task/client/taskUndo'
import { useEffect } from 'react'
import { LayoutList } from 'lucide-react'
import {
  boardNeedsYouContext,
  taskNeedsYouScope,
  taskStage,
  type NeedsYouScope,
  type Task,
  type TaskStage
} from '@slayzone/task-contracts'
import type { Project } from '@slayzone/projects-contracts'
import type { Tag } from '@slayzone/tags/shared'
import { isKnownStatus, isTerminalStatus, resolveColumns } from '@slayzone/workflow'
import { useBoardReports, useNeedsYouRules } from '@slayzone/task/client'
import { useActiveTaskIds } from '@slayzone/terminal'
import { useDialogStore } from '@slayzone/dialogs'
import { cn, SlotPortal, toast } from '@slayzone/ui'
import { KanbanBoard } from '../KanbanBoard'
import { KanbanListView } from '../KanbanListView'
import { applyFilters, type Column, columnToCreateTaskDraft } from '../kanban'
import type { UseTasksDataReturn } from '../useTasksData'
import { useUndoableTaskActions } from '../useUndoableTaskActions'
import { useAssigneeViewer } from '../useAssigneeViewer'
import { getClientForHub } from '../trpc'
import { homeFilterOf, modeConfig, parseViewBoardState, type ViewBoardState } from './boardState'
import { CardExtrasContext, type CardExtras } from './cardExtras'
import {
  controlIndex,
  homeGroups,
  mergeStatusColumns,
  orchestratorGroups,
  projectGroups
} from './groups'
import { TaskMap } from './TaskMap'
import { ViewBoardFilterBar } from './ViewBoardFilterBar'
import { useViewTasks } from './viewTasks'

/**
 * A view's Tasks panel (docs/plans/spaces-and-views.md, phase 2): the Home board — same
 * cards, rows, menus, Filter and Display — over every task the view shows: one
 * project's (its own status columns, as on Home) or every project's on one board. As a
 * List, a Board or a Map; grouped like Home, or by project, or by orchestrator; with
 * the card properties agents' reports feed. Its settings are the panel instance's
 * (`settings.board`), not Home's.
 */
const NO_TAGS: readonly string[] = []

export interface ViewTasksBoardProps {
  /** The app's one board data (never a second load). */
  data: UseTasksDataReturn
  /** The view's projects, or none for every project. */
  projectIds: readonly string[]
  panelId: string
  /** The panel instance's settings, and how to change them. */
  settings: Record<string, unknown>
  onSettings: (patch: Record<string, unknown>) => void
  onOpenTask: (task: Task) => void
  /** The board's keyboard (arrows, pickers) answers: the panel is the one in use. */
  isActive: boolean
  /**
   * The board is the page alone, as the project Home showed it: its Filter and Display
   * go here (the view's title row), with no header row of its own and no inset.
   */
  toolbarSlot?: HTMLElement | null
}

const byName = (a: { name: string }, b: { name: string }): number => a.name.localeCompare(b.name)

export function ViewTasksBoard({
  data,
  projectIds: viewProjectIds,
  panelId,
  settings,
  onSettings,
  onOpenTask,
  isActive,
  toolbarSlot = null
}: ViewTasksBoardProps): React.JSX.Element {
  const state = parseViewBoardState(settings.board)
  const setState = (next: ViewBoardState): void => onSettings({ board: next })
  const vc = modeConfig(state)

  // ── The view's tasks: the one place they are chosen ──
  const viewTasks = useViewTasks(data.tasks, viewProjectIds)
  // The view's one project, when it picked exactly one: the board is that project's.
  const scope = viewProjectIds.length === 1 ? viewProjectIds[0] : null
  const projectIds = new Set(viewTasks.map((t) => t.project_id))
  // The board's projects: the view's one, or every project with a task here.
  const projects: Project[] = scope
    ? data.projects.filter((p) => p.id === scope)
    : data.projects.filter((p) => projectIds.has(p.id))
  const projectById = new Map(data.projects.map((p) => [p.id, p]))
  const multiProject = !scope && projects.length > 1
  const pickedProjects = state.projectIds.filter((id) => projectIds.has(id))
  const boardTasks = pickedProjects.length
    ? viewTasks.filter((t) => pickedProjects.includes(t.project_id))
    : viewTasks

  // One project: its own columns, as on Home. Several: their statuses merged.
  const columns = scope
    ? resolveColumns(projects[0]?.columns_config)
    : mergeStatusColumns(projects.map((p) => p.columns_config))

  // Tags: one project's, or every project's with one pill per name (a name picks the
  // tag of that name in every project).
  const scopeTags: Tag[] = data.tags.filter((t) =>
    scope ? t.project_id === scope : projectIds.has(t.project_id)
  )
  const tagPills: Tag[] = []
  for (const t of scopeTags) if (!tagPills.some((x) => x.name === t.name)) tagPills.push(t)
  tagPills.sort(byName)
  const pickedNames = new Set(
    scopeTags.filter((t) => state.tagIds.includes(t.id)).map((t) => t.name)
  )
  const filter = {
    ...homeFilterOf(state),
    tagIds: scopeTags.filter((t) => pickedNames.has(t.name)).map((t) => t.id)
  }
  const viewer = useAssigneeViewer()
  const displayTasks = applyFilters(boardTasks, filter, data.taskTags, columns, viewer)

  // Show archived: the board holds the view's projects' archived tasks beside it (every
  // project's for a view of all: one whose tasks are all archived has none shown yet).
  const showArchived = vc.showArchived
  const projectKey = (viewProjectIds.length ? viewProjectIds : data.projects.map((p) => p.id)).join(
    '|'
  )
  const { loadArchived } = data
  useEffect(() => {
    if (!showArchived || !projectKey) return
    for (const id of projectKey.split('|')) void loadArchived(id)
  }, [loadArchived, projectKey, showArchived])

  // ── Reports and orchestration: read only for what is shown ──
  const cp = state.cardProperties
  const isMap = state.viewMode === 'map'
  const byOrchestrator = vc.groupBy === 'orchestrator'
  const reports = useBoardReports({
    digest: cp.note || cp.progress,
    controls: cp.orchestrator || byOrchestrator || isMap
  })
  const index = controlIndex(reports.controls)
  const taskById = new Map(data.tasks.map((t) => [t.id, t]))
  const titleOf = (id: string): string | undefined => taskById.get(id)?.title
  const controlledCount = new Map<string, number>()
  for (const [id, kids] of index.controlled) controlledCount.set(id, kids.length)

  const extras: CardExtras = {
    show: {
      project: cp.project && multiProject && vc.groupBy !== 'project',
      note: cp.note,
      progress: cp.progress,
      orchestrator: cp.orchestrator && !byOrchestrator
    },
    digest: reports.digest,
    projectOf: (id) => projectById.get(id),
    controllerOf: index.controllerOf,
    controlledCount,
    titleOf
  }

  // ── Groups the board makes itself ──
  const groups: Column[] | undefined =
    vc.groupBy === 'project'
      ? projectGroups(displayTasks, projects.slice().sort(byName), vc.sortBy)
      : byOrchestrator
        ? orchestratorGroups(displayTasks, boardTasks, index, titleOf, vc.sortBy)
        : undefined

  // ── Moves: Home's, kept to what a task's own project allows ──
  const actions = useUndoableTaskActions(
    {
      tasks: data.tasks,
      updateTask: data.updateTask,
      setTasks: data.setTasks,
      archiveTask: data.archiveTask,
      archiveTasks: data.archiveTasks,
      deleteTask: data.deleteTask,
      bulkDelete: data.bulkDelete,
      contextMenuUpdate: data.contextMenuUpdate,
      bulkContextMenuUpdate: data.bulkContextMenuUpdate
    },
    boardTaskUndo
  )
  const homeGroupBy = filter[filter.viewMode].groupBy
  /** A status column only the task's project has: say so, move nothing. */
  const statusRefused = (taskIds: string[], status: string): boolean => {
    if (homeGroupBy !== 'status') return false
    const refused = taskIds
      .map((id) => taskById.get(id))
      .find((t) => t && !isKnownStatus(status, projectById.get(t.project_id)?.columns_config))
    if (!refused) return false
    const label = columns.find((c) => c.id === status)?.label ?? status
    toast(`${projectById.get(refused.project_id)?.name ?? 'Its project'} has no ${label} status`)
    return true
  }
  const moveTask = (taskId: string, columnId: string, index: number): void => {
    if (!statusRefused([taskId], columnId)) data.moveTask(taskId, columnId, index, homeGroupBy)
  }
  const bulkMove = (taskIds: string[], columnId: string, index: number): void => {
    if (!statusRefused(taskIds, columnId)) data.bulkMove(taskIds, columnId, index, homeGroupBy)
  }
  // A manual order is each project's own: a column across projects reorders each
  // project's tasks among themselves, never another project's.
  const reorderTasks = (taskIds: string[]): void => {
    const perProject = new Map<string, string[]>()
    for (const id of taskIds) {
      const p = taskById.get(id)?.project_id
      if (!p) continue
      const list = perProject.get(p)
      if (list) list.push(id)
      else perProject.set(p, [id])
    }
    for (const ids of perProject.values()) data.reorderTasks(ids)
  }
  const setTaskTags = (taskId: string, tagIds: string[]): void => {
    void getClientForHub(data.hubIdByTask.get(taskId))
      .tags.setForTask.mutate({ taskId, tagIds })
      .then(() =>
        data.setTaskTags((prev) => {
          const next = new Map(prev)
          next.set(taskId, tagIds)
          return next
        })
      )
  }
  // A grouping a drop cannot change does not drag. A column's + creates a task in the
  // view's project (a project's group: in that project); an orchestrator's has none.
  const ownGrouping = groups !== undefined
  const createTask = byOrchestrator
    ? null
    : (column: Column): void =>
        useDialogStore.getState().openCreateTask({
          ...columnToCreateTaskDraft(column, homeGroupBy),
          projectId: vc.groupBy === 'project' ? column.id : (scope ?? undefined)
        })
  const activeTaskIds = useActiveTaskIds()

  const isDone = (t: Task): boolean =>
    isTerminalStatus(t.status, projectById.get(t.project_id)?.columns_config)
  const stageOf = (t: Task): TaskStage =>
    taskStage(t.status, projectById.get(t.project_id)?.columns_config, isDone(t))
  // What the Needs you rules say of each task (the map's Needs you).
  const needsYou = useNeedsYouRules()
  const needsYouCtx = boardNeedsYouContext(
    needsYou,
    (projectId) => projectById.get(projectId)?.columns_config,
    (taskId) => data.taskTags.get(taskId) ?? NO_TAGS
  )
  const scopeOf = (t: Task): NeedsYouScope => taskNeedsYouScope(t, needsYouCtx)

  const shared = {
    tasks: displayTasks,
    columns,
    viewConfig: filter[filter.viewMode],
    onTaskMove: moveTask,
    onTaskReorder: reorderTasks,
    onTaskClick: (task: Task) => onOpenTask(task),
    cardProperties: filter.cardProperties,
    blockedTaskIds: data.blockedTaskIds,
    allProjects: data.projects,
    onUpdateTask: actions.contextMenuUpdate,
    onArchiveTask: actions.archiveTask,
    onDeleteTask: actions.deleteTask,
    tags: scopeTags,
    taskTags: data.taskTags,
    onTaskTagsChange: setTaskTags,
    groups,
    disableDrag: ownGrouping,
    onCreateTask: createTask
  }

  const filterBar = (
    <ViewBoardFilterBar
      state={state}
      onChange={setState}
      tags={tagPills}
      projects={multiProject ? projects : []}
      columns={columns}
      projectId={scope}
      idPrefix={`view-display-${panelId}`}
    />
  )

  return (
    <div className="flex h-full min-h-0 flex-col" data-view-board-mode={state.viewMode}>
      {toolbarSlot ? (
        <SlotPortal slot={toolbarSlot}>{filterBar}</SlotPortal>
      ) : (
        <div
          data-panel-header
          className="flex h-10 shrink-0 items-center gap-1.5 border-b border-border px-3 text-xs font-medium text-muted-foreground"
        >
          <LayoutList className="size-3.5 shrink-0" />
          <span className="truncate">Tasks</span>
          <div className="ml-auto flex items-center">{filterBar}</div>
        </div>
      )}
      <CardExtrasContext value={extras}>
        <div className={cn('min-h-0 flex-1', !toolbarSlot && 'p-3')}>
          {isMap ? (
            <TaskMap
              tasks={displayTasks}
              taskById={taskById}
              byOrchestrator={byOrchestrator}
              groups={
                groups ??
                homeGroups(displayTasks, homeGroupBy, vc.sortBy, columns, activeTaskIds, {
                  blockedTaskIds: data.blockedTaskIds,
                  viewConfig: filter[filter.viewMode]
                })
              }
              showEmpty={vc.showEmptyColumns}
              index={index}
              projectColor={(id) => projectById.get(id)?.color}
              isDone={isDone}
              stageOf={stageOf}
              scopeOf={scopeOf}
              blockedTaskIds={data.blockedTaskIds}
              onOpenTask={onOpenTask}
            />
          ) : state.viewMode === 'list' ? (
            <KanbanListView {...shared} />
          ) : (
            <KanbanBoard
              {...shared}
              isActive={isActive}
              onTaskBulkMove={bulkMove}
              onBulkUpdateTasks={actions.bulkContextMenuUpdate}
              onClearBlockers={data.clearBlockers}
              onBulkDeleteTasks={actions.bulkDelete}
              onArchiveAllTasks={actions.archiveTasks}
              selectionResetKey={viewProjectIds.join('|') || 'all'}
              // Alone, its columns sit on the page as panels do; in a card, a step above it.
              columnSurface={toolbarSlot ? 'panel' : 'raised'}
            />
          )}
        </div>
      </CardExtrasContext>
    </div>
  )
}
