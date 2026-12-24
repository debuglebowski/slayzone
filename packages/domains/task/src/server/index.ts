// Electron-free task server surface. Consumed by the transport task/template/artifacts
// routers (which must run under plain Node for the standalone @slayzone/hub host)
// and by the Electron host. The task CRUD ops are pure — ops/shared.ts is seamed via
// TaskRuntimeAdapters (no Electron `app`/IPC), so the whole op set is exported here.
// The Electron host injects its runtime adapters at boot via configureTaskRuntimeAdapters.

export { taskEvents, agentSessionsEvents, emitTaskAccessChanged } from './events'
export type { TaskEventMap, AgentSessionsEventMap } from './events'
export {
  agentSessionsRouter,
  type AgentSessionsRouter,
  type AgentSessionsMounts
} from './agent-sessions-router'
// `task.*` tRPC router + the host-injected deps it calls. Composed by `@slayzone/api`;
// the deps are injected by the composition roots (hub, Electron main).
export { taskRouter } from './task-router'
export {
  openTaskPage,
  setTaskPageReads,
  type OpenTaskPageInput,
  type PtyAttachSnapshot,
  type TaskPage,
  type TaskPageMain,
  type TaskPageReads,
  type TaskOpenDetails,
  type PageSection
} from './task-page'
export { reportsRouter, setReportsRouterDeps } from './reports-router'
export {
  agentMessageRouter,
  setAgentMessageRouterDeps,
  type AgentMessageDelivery,
  type AgentMessageTarget,
  type AgentMessageMounts
} from './agent-message-router'
export { findingsRouter, moveFindingToWorktree, setFindingsRouterDeps } from './findings-router'
export type { FindingsRouter, FindingsRouterDeps, FindingsMounts } from './findings-router'
export { listFindings, recordFindings, setFindingsState, FindingError } from './findings'
export { controlsRouter, setControlsRouterDeps } from './controls-router'
export type { ControlsRouter, ControlsMounts } from './controls-router'
export { timelineRouter } from './timeline-router'
export type { TimelineRouter, TimelineMounts } from './timeline-router'
export { readTimeline } from './timeline'
export {
  AGENT_STATE_RETENTION_DAYS,
  agentStateSessionParts,
  closeOpenAgentStates,
  listAgentStates,
  pruneAgentStates,
  recordAgentState,
  stampAgentStateAt
} from './agent-states'
export {
  ControlError,
  controlledBy,
  controllerOf,
  controlledSettles,
  listControls,
  setController
} from './controls'
export type { ControlledSettle, TaskControl } from './controls'
export type { ReportsRouter, ReportsRouterDeps, ReportsMounts } from './reports-router'
export {
  addReport,
  listReports,
  readTaskReports,
  listRecentReports,
  getReport,
  ReportError
} from './reports'
export { taskMovesRouter } from './task-moves-router'
export { anyTaskMoveLocking, lockedProjectIds, lockedTaskIds } from './ops/task-moves'
// For project-scoped jobs (the automation engine) that do not depend on @slayzone/projects.
export { projectMovingSql } from '@slayzone/projects/server'
export {
  setTaskMoveSessionsDelegate,
  type TaskMoveSessionsDelegate
} from './ops/task-move-sessions'
export {
  setTaskDeps,
  getTaskOps,
  setTaskSearchScope,
  setTaskCompletionDeps,
  getTaskCompletionDeps,
  getTaskOnMutation
} from './task-router-deps'
// `task.startMainAgent`'s repo-discovery seam (api wires worktrees' `detectChildRepos`).
export {
  setMainAgentDeps,
  resolveMainAgentLaunch,
  resolveChatAgentLaunch,
  resolveTerminalTabLaunch,
  startMainAgent,
  switchMainAgentMode,
  type SwitchMainAgentModeInput,
  type MainAgentLaunch,
  type MainAgentDeps,
  type StartMainAgentInput,
  type StartMainAgentResult
} from './main-agent'
// The hub's boot restore of the chat agents that ran at shutdown.
export {
  agentRestoreProgress,
  type AgentRestoreProgress,
  restoreRunningChatAgents,
  type AgentRestorePassOptions,
  type AgentRestorePassResult
} from './agent-restore'
export type { TaskRouter, TaskMounts } from './router-mounts'

export {
  artifactWatcherEvents,
  startArtifactWatcher,
  closeArtifactWatcher
} from './artifact-watcher'
export type { ArtifactWatcherEventMap } from './artifact-watcher'

export {
  parseTemplate,
  getTemplateForTask,
  listTemplatesByProject,
  getTemplate,
  createTemplate,
  updateTemplate,
  deleteTemplate,
  setDefaultTemplate
} from './template-store'
export { templateRouter, type TemplateRouter, type TemplateMounts } from './template-router'

// The artifact store (createArtifactStore / parseArtifact / parseFolder) and its
// worker txns live in `task-artifacts/server` + `/db`.
export { artifactsDirOf, artifactTaskDir, artifactFilePathIn } from './artifact-paths'

// Pure task ops + conversation ledger. The Electron host injects runtime adapters
// at boot via configureTaskRuntimeAdapters (kill PTYs, data root, diagnostics…).
export {
  archiveTaskOp,
  archiveManyTasksOp,
  archiveTaskIfIdleOp,
  archiveTasksOp,
  acknowledgeTasksOp,
  backToTodoTasksOp,
  setTasksBlockedOp,
  snoozeTasksOp,
  type SetTasksBlockedInput,
  type ArchiveTasksDeps,
  createTaskOp,
  type CreateActor,
  triageTaskOp,
  TRIAGE_TASK_NOT_FOUND,
  createImportedTaskOp,
  insertTaskRow,
  type TaskRowData,
  deleteTaskOp,
  getTaskOp,
  restoreTaskOp,
  unarchiveTaskOp,
  updateTaskOp,
  completeTasksOp,
  updateOrCompleteTaskOp,
  updateOrCompleteManyTasksOp,
  CompletionRefusedError,
  CompleteTaskNotFoundError,
  type CompleteTasksInput,
  type CompleteTasksDeps,
  type CompleteTasksResult,
  inspectCompletionLinksOp,
  applyLinkedPrsOp,
  removeCompletedWorktreeOp,
  LinkedPrFailedError,
  type CompletionLinksAdapter,
  type LinkedTaskRef,
  type WorktreeRemoval,
  writeBlockerLinks,
  getBlockerWaitsOp,
  setBlockerStateOp,
  setBlockerWaitsOp,
  type BlockerLinkInput,
  isTaskBlocked,
  settleBlockAttention,
  createTaskWorktreeOp,
  TaskWorktreeError,
  moveTasksToProjectOp,
  setTaskSessionLedger,
  taskSessionLedger,
  SessionsOfflineError,
  listTaskSessions,
  setTaskSessionPromptReader,
  legacyCodexChatPromptSummaries,
  isHonoredConversation,
  deleteSession,
  relinquishSession,
  resetConversation,
  switchConversation,
  whyTaskAgentsEnded,
  type TaskAgentsEndedReason
} from './ops'
// Layout changes from outside the task view (`/api/tasks/:id/layout`, `/panels`).
export {
  attachTerminalTabToLayout,
  changeTaskLayoutOp,
  readTaskLayoutOp,
  readTaskLayoutSettings,
  TaskLayoutChangeError,
  type TaskLayoutChange,
  type TaskLayoutChangeResult,
  type TaskLayoutSettings,
  type TaskLayoutView
} from './ops/task-layout'
export type {
  CreateImportedTaskInput,
  CreateTaskWorktreeInput,
  CreateTaskWorktreeResult,
  LedgerSessionRow,
  SessionLedgerClient,
  TaskSessionSummary
} from './ops'
export {
  configureTaskRuntimeAdapters,
  getRuntimeAdapters,
  updateTask,
  setChatSettingsDelegate,
  type ChatSettingsDelegate,
  setTaskPathsDelegate,
  getTaskPathsDelegate,
  notifyTaskPaths,
  readTaskPaths,
  type TaskPathsDelegate,
  type TaskPathChange,
  type TaskPathPatch,
  type TaskPathRelease,
  InvalidTaskUpdateError,
  TaskFoldersUnavailableError,
  ProjectNotFoundError,
  resolveDefaultAgentId,
  setAgentLimitsReader,
  type AgentLimitsReader
} from './ops/shared'
// The in-process implementations (`defaultWorktreeExecAdapters`,
// `defaultWorktreePolicyAdapters`) live in `worktrees/server`.
export type {
  WorktreeComputerState,
  WorktreeExecAdapters,
  WorktreePolicyAdapters
} from './ops/shared'
export type {
  OpDeps,
  TaskRuntimeAdapters,
  DiagnosticEventPayload,
  DiagnosticLevel
} from './ops/shared'
export { taskOps } from './task-ops-bundle'
export type { TaskOps } from './task-ops-bundle'
export {
  handleAttentionTransition,
  handleBlockerTransition,
  taskStageOfRow,
  type AttentionGate
} from './attention'
export { needsYouScopeOf, needsYouScopesOf } from './needs-you-scopes'
export { createAgentFacts, type AgentFacts, type BlockerEdge } from './agent-facts'
export { createSnoozeWaker, MAX_TIMER_MS, type SnoozeWaker } from './snooze-wake'
export { setSnoozeAgentFacts, type SnoozeAgentFactsReader } from './snooze-condition'
// Conversation self-heal + resolver. Registered by BOTH composition roots (the
// Electron main process and the slice-9 sidecar that owns the pty runtime) so
// the healer/resolver seams `createPty` calls are never left null. Both only
// forward to the agent's computer (its session ledger decides, robustness plan §9).
export { registerConversationHealer, registerConversationResolver } from './conversation-healer'

export { requestTaskMoveRunner } from './ops/task-moves'
export { copySnapshotRoot } from './copy-snapshot-files'

export * as taskMoveOps from './ops/task-moves'
export { createComputerMoves, setComputerMoves } from './computer-move'
export type { ComputerMoveHost } from './computer-move'
export { stageComputerMoveSessions, taskMoveSessionsOrNull } from './ops/task-move-sessions'
export { emitTaskMovesChanged, onTaskMovesChanged } from './task-moves-events'
