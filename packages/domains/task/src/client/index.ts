export { CreateTaskDialog } from './CreateTaskDialog'
export { EditTaskDialog } from './EditTaskDialog'
export { DeleteTaskDialog } from './DeleteTaskDialog'
export {
  runTaskMove,
  type RunTaskMoveOptions,
  type TaskMoveJournal,
  type TaskMoveStepContext,
  type TaskMoveStepRunner,
  type TaskMoveWorkStep
} from './task-move-engine'
export {
  createTaskMoveSteps,
  TASK_MOVE_CHUNK_BYTES,
  type TaskMoveFileEntry,
  type TaskMoveFileRef,
  type TaskMoveRemoteBlockerLink,
  type TaskMoveSourceApi,
  type TaskMoveTargetApi
} from './task-move-steps'
export { DuplicateTaskDialog, type DuplicateTaskDialogProps } from './DuplicateTaskDialog'
export {
  MoveTaskDialog,
  useProjectsOnTaskHub,
  type MoveTaskDialogProps,
  type OtherHubProjects
} from './MoveTaskDialog'
export {
  settleDeleteTaskResult,
  reportDeleteTaskError,
  TaskNotDeletedError,
  type DeleteTaskMutationResult
} from './deleteTaskResult'
export { TaskMetadataSidebar, BlockerStatusIcon } from './TaskMetadataSidebar'
export { BlockerDialog } from './BlockerDialog'
export { TaskStatusMenu } from './TaskStatusMenu'
export { ProcessesPanel } from './ProcessesPanel'
export { ResizeHandle } from './ResizeHandle'
export { usePanelSizes } from './usePanelSizes'
export { usePanelConfig } from './usePanelConfig'
export { TemplatesSettingsTab } from './TemplatesSettingsTab'
export { SnoozeDialog, type SnoozeDialogProps } from './SnoozeDialog'
export { DeclineDialog, DuplicateDialog } from './TriageDialogs'
export { SnoozeMark, useSnoozeDescription } from './SnoozeMark'
export { describeSnooze, formatSnoozeTimeLeft } from './snooze-describe'
export {
  getSnoozePresets,
  formatSnoozeTime,
  formatSnoozeWhen,
  snoozeWakeOn,
  nextSnoozeMorning,
  formatSnoozeAt,
  SNOOZE_WORKDAY,
  type SnoozePreset,
  type SnoozeWorkday
} from '@slayzone/task-contracts/snooze-time'
export { parseSnoozeText, type SnoozeParseOptions } from '@slayzone/task-contracts/snooze-text'
export { TaskProgressPopover } from './TaskProgressPopover'
export { usePanelOwnership } from './usePanelOwnership'
export { PanelOwnerStub } from './PanelOwnerStub'
export {
  refreshTaskScopedQueries,
  useTaskScopedQueriesFreshOnReveal,
  useTaskScopedQueriesFreshOnTasksChanged,
  taskIdOfScopedQuery
} from './taskScopedQueries'
export {
  useTaskPath,
  useTaskWorktreePaths,
  useTaskPathLocation,
  peekTaskPath,
  taskPathQueryKey,
  type TaskPathView,
  type TaskPathSubject
} from './useTaskPath'

export { withBoardDecoding } from './boardQuery'
export { useBoardTasks } from './useBoardTasks'
export { withDefaultPanelLayout } from './layouts/newTaskLayout'

// The layout engine: tab groups, strips, panel frames and drag and drop over a
// layout tree, for any host with its own panel kinds (the task page; a view,
// docs/plans/spaces-and-views.md). Layout ops live in @slayzone/task-contracts.
export { TaskLayoutView } from './layout/TaskLayoutView'
export {
  LayoutHostProvider,
  useLayoutHost,
  hasPanelKind,
  panelKindDef,
  type LayoutHost,
  type LayoutHostPanels,
  type LayoutNewPanel,
  type LayoutPanelKindDef,
  type LayoutPanelOwnership,
  type LayoutPanelProps,
  type LayoutPanelRegistry,
  type LayoutPanelScopeProps,
  type PanelKeepAlive,
  type PanelTabAccessoryProps,
  type PanelTabNames
} from './layout/LayoutHostContext'
export {
  PanelFrame,
  PanelCellContext,
  PanelStripContext,
  type PanelFrameProps
} from './layout/PanelFrame'
export type { LayoutActions } from './layout/LayoutContext'
export { resolveLayoutStrip, type LayoutStrip } from './layout/strip'
export { applyDrop, type DragItem, type DropTarget } from './layout/layoutDnd'
// Views (docs/plans/spaces-and-views.md, phase 2): workspaces of panels across tasks.
export { ViewPage } from './views/ViewPage'
export {
  registerViewPanelHandle,
  viewCommands,
  type ViewCommands,
  type ViewPanelCommand,
  type ViewPanelHandle
} from './views/viewPanelCommands'
export {
  registerViewPanels,
  useDeleteView,
  useViewArtifactFiles,
  type InjectedViewPanels,
  type ViewArtifactFile,
  type ProjectDashboard,
  type ViewProjectControlsProps,
  type ViewTaskAgentProps,
  type ViewTaskPageProps
} from './views/viewInjected'
// A view's settings (Configure view) and the one filter its panels apply.
export {
  useViewContext,
  ViewBoardContext,
  useViewTaskFilter,
  type ViewBoard,
  type ViewPanelContext,
  type ViewRowFilter
} from './views/ViewContext'
export { ConfigureViewDialog, configureView, ViewSettingsForm } from './views/ConfigureViewDialog'
export { ViewsSettingsPage } from './views/ViewsSettingsPage'
export { ViewNotifier } from './views/ViewNotifier'
export { showDesktopNotification, type DesktopNotice } from './views/desktopNotification'
export { VIEW_ICON, VIEW_TASK_FILTER_LABEL } from './views/viewIcons'
export { useHubReports, type HubReport } from './views/hubReports'
export { useBoardReports, type BoardReports } from './views/useBoardReports'
export { acrossHubsTasksChanged } from './views/acrossHubs'
export { TASK_TAB_PLACE, type AgentPlace } from './agentPlace'
export {
  requestTaskPage,
  TaskPageElsewhere,
  useTaskPagePlace,
  type TaskPagePlace
} from './taskPagePlace'
export type { TaskPageEmbed } from './TaskDetailPage'
export {
  TaskActionsMenuItems,
  type TaskActionsMenuItemsProps,
  type TaskMoveTarget
} from './TaskActionsMenuItems'
export { BlockedCommentDialog } from './BlockedCommentDialog'
export {
  confirmTaskCompletion,
  collectSubtaskRows,
  type CompletionGate,
  type TaskStatusChange
} from './completeOpenSubtasks'
export { CompleteTaskDialog } from './CompleteTaskDialog'
export { SuperSlayHost } from './superslay/SuperSlayHost'
export type { SuperSlayTriageActions } from './superslay/SuperSlayTriage'
export { UnfocusHost } from './unfocus/UnfocusHost'
export { SuperSlaySettingsPage } from './superslay/SuperSlaySettingsPage'
export { RestSettingsPage } from './superslay/RestSettingsPage'
export { SuperSlayBoardContext, type SuperSlayBoard } from './superslay/useSuperSlayData'
export {
  closeSuperSlay,
  openSuperSlay,
  toggleSuperSlay,
  useSuperSlay,
  useSuperSlayButton
} from './superslay/superSlayStore'
export {
  acknowledgeTasks,
  setTasksBlocked,
  snoozeTasks,
  archiveTasks,
  unarchiveTasks,
  type BlockedChange,
  type TaskActionOptions as TaskActionCallOptions
} from './taskActions'
