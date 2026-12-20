export {
  configureTaskRuntimeAdapters,
  getRuntimeAdapters,
  cleanupTaskFull,
  cleanupTaskImmediate,
  updateTask,
  InvalidTaskUpdateError,
  TaskFoldersUnavailableError,
  ProjectNotFoundError,
  parseTask,
  parseTasks,
  getProjectColumns,
  getEnabledModeDefaults,
  getModeDefaultFlags,
  maybeAutoCreateWorktree,
  createTaskWorktreeOp,
  TaskWorktreeError,
  readTaskPaths,
  safeJsonParse
} from './shared.js'
export type {
  CreateTaskWorktreeInput,
  CreateTaskWorktreeResult,
  OpDeps,
  TaskRuntimeAdapters,
  DiagnosticEventPayload,
  DiagnosticLevel,
  AgentFlagsRow
} from './shared.js'

export { whyTaskAgentsEnded, type TaskAgentsEndedReason } from './agents-ended.js'
export { getAllTasksOp } from './get-all.js'
export { getByProjectOp, getDeletedTasksOp } from './get-by-project.js'
export { getSiblingBrowserUrlOp } from './get-sibling-browser-url.js'
export { getTaskOp } from './get.js'
export { createTaskOp, type CreateActor } from './create.js'
export { triageTaskOp, TRIAGE_TASK_NOT_FOUND } from './triage.js'
export { createImportedTaskOp, type CreateImportedTaskInput } from './create-imported.js'
export { insertTaskRow, type TaskRowData } from './insert.js'
export { getSubTasksOp } from './get-subtasks.js'
export { updateTaskOp } from './update.js'
export {
  completeTasksOp,
  updateOrCompleteTaskOp,
  updateOrCompleteManyTasksOp,
  CompletionRefusedError,
  CompleteTaskNotFoundError,
  type CompleteTasksInput,
  type CompleteTasksDeps,
  type CompleteTasksResult
} from './complete.js'
export {
  inspectCompletionLinksOp,
  applyLinkedPrsOp,
  removeCompletedWorktreeOp,
  LinkedPrFailedError,
  type CompletionLinksAdapter,
  type LinkedTaskRef,
  type WorktreeRemoval
} from './complete-links.js'
export { deleteTaskOp, type DeleteTaskResult } from './delete.js'
export { restoreTaskOp } from './restore.js'
export { archiveTaskOp } from './archive.js'
export {
  archiveManyTasksOp,
  archiveTaskIfIdleOp,
  archiveTasksOp,
  type ArchiveTasksDeps
} from './archive-many.js'
export {
  acknowledgeTasksOp,
  backToTodoTasksOp,
  setTasksBlockedOp,
  snoozeTasksOp,
  type SetTasksBlockedInput
} from './task-actions.js'
export { updateManyTasksOp, type UpdateManyTasksInput } from './update-many.js'
export {
  moveTasksToProject,
  moveTasksToProjectOp,
  moveTasksToProjectRequestOp,
  previewMoveToProjectOp,
  type MoveOutcome,
  type MoveOptions
} from './move-to-project.js'
export { duplicateTaskOp, TASK_NOT_FOUND } from './duplicate.js'
export { deleteManyTasksOp, type DeleteManyTasksResult } from './delete-many.js'
export { unarchiveTaskOp } from './unarchive.js'
export { reorderTasksOp, reorderPinnedTasksOp } from './reorder.js'
export { setBrowserTabLockedOp } from './set-browser-tab-locked.js'
export { getBlockersOp } from './deps-get-blockers.js'
export { getAllBlockedTaskIdsOp } from './deps-get-all-blocked-ids.js'
export { getBlockingOp } from './deps-get-blocking.js'
export { addBlockerOp } from './deps-add-blocker.js'
export { removeBlockerOp } from './deps-remove-blocker.js'
export { setBlockersOp } from './deps-set-blockers.js'
export {
  writeBlockerLinks,
  getBlockerWaitsOp,
  setBlockerStateOp,
  setBlockerWaitsOp,
  type BlockerLinkInput
} from './deps-blocker-waits.js'
export { isTaskBlocked, settleBlockAttention } from './block-attention.js'
export {
  boardAsColumns,
  loadArchivedRowsOp,
  loadBoardChangesOp,
  loadBoardDataOp,
  loadBoardRowsOp,
  BOARD_CHANGES_MAX_ROWS,
  type BoardChanges,
  type BoardChangesFullReason,
  type BoardChangesInput,
  type BoardData,
  type BoardDelta,
  type BoardRevision,
  type BoardRows
} from './load-board-data.js'
export {
  searchTasksOp,
  SEARCH_TASKS_MAX_LIMIT,
  type SearchTasksInput,
  type SearchTasksResult
} from './search.js'
export { resetConversation, switchConversation } from './task-conversations.js'
// The session ledger lives on the computer running a task's agents (robustness
// plan §9, P0): the hub reads it through the wired client and keeps only the
// user's intent (resets, deletions).
export {
  setTaskSessionLedger,
  taskSessionLedger,
  SessionsOfflineError,
  listTaskSessions,
  setTaskSessionPromptReader,
  legacyCodexChatPromptSummaries,
  isHonoredConversation,
  deleteSession,
  relinquishSession
} from './agent-sessions.js'
export type {
  LedgerSessionRow,
  SessionLedgerClient,
  TaskSessionSummary
} from './agent-sessions.js'
