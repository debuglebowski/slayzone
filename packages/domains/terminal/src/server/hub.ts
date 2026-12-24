/**
 * `@slayzone/terminal/hub`: what the HUB uses of this domain — the routers, the pty
 * coordinator that routes to computers, the lifecycle/state seams and the chat relay
 * wiring. Nothing here runs a process, a shell probe or an in-process agent
 * (lint:server-boundary). The `./server` barrel keeps the local implementations.
 */
export { isHookDrivenMode } from './adapters'
export {
  type AgentLifecycleEventMap,
  setAgentLifecycleEvents
} from './agent-lifecycle-events'
export {
  type AgentLifecycleMounts,
  agentLifecycleRouter
} from './agent-lifecycle-router'
export {
  type AgentTree,
  agentHookSignalOf,
  applyAgentHook,
  applyBackgroundJobHook,
  backgroundServersOf,
  backgroundWorkDetailOf,
  createAgentTree,
  dropBackgroundJobs,
  noteBackgroundJobPorts,
  subagentIdOf,
  waitingOnOf
} from './agent-tree'
export {
  type ChatMounts,
  chatRouter
} from './chat-router'
export {
  getChatDeps,
  setChatDeps
} from './chat-router-deps'
export {
  claudeTranscriptPath,
  claudeTranscriptRetentionMs,
  listClaudeTranscriptIds,
  readClaudeTranscriptMeta
} from './claude-transcripts'
export {
  type PtySessionWindow,
  configurePtyHost
} from './pty-host'
export {
  type PtyMounts,
  ptyRouter
} from './pty-router'
export {
  getPtyDeps,
  setPtyDeps
} from './pty-router-deps'
export { createDbChatDataOps } from './runtime/chat-data-ops'
export {
  defaultConversationRegistry,
  releaseConversation,
  liveConversationSession,
  conversationInOtherTabMessage
} from './runtime/live-conversations'
export {
  locateClaudeTranscripts,
  setClaudeTranscriptLocator
} from './runtime/claude-transcript-locator'
export { setPtyBackend } from './runtime/pty-backend'
export { setExecutionContextProbe } from './runtime/pty-manager'
export { setTerminalCommandProbe, setCcsProfilesProbe } from './runtime/pty-store'
export { CCS_AUTH_LIST_ARGV } from './ccs-agents'
export { createDbPtySpawnLookups } from './runtime/pty-data-ops'
export {
  type AgentStateRecorder,
  type ConversationHealRequest,
  broadcastRespawnRequest,
  findSessionByTaskIdAndMode,
  getBuffer,
  getBufferSince,
  getPtyDirectTarget,
  applyPtyInputFacts,
  getState,
  hasLivePty,
  hasPty,
  killPty,
  killPtysByTaskId,
  hibernatePtyNow,
  listPtys,
  markSessionActiveFromHook,
  noteSessionConversationId,
  notifyGlobalStateListeners,
  onGlobalStateChange,
  onSessionChange,
  probeSessionBackgroundJobs,
  ptyEvents,
  requestEnsureAlive,
  onTaskReachedTerminal as runtimeOnTaskReachedTerminal,
  setConversationHealer,
  setConversationResolver,
  SessionLedgerUnreadableError,
  setIdleCloseConfigGetter,
  setMainTabResolver,
  setAgentStateTabRecorder as setPtyAgentStateTabRecorder,
  setPtyEnricher,
  setRemoteMcpEnvProvider,
  setSessionAwaitingInput,
  setSessionBackgroundJobs,
  setSessionWaitingOn,
  startIdleChecker,
  stopIdleChecker,
  submitPty,
  subscribeToPtyData,
  subscribeToStateChange,
  touchTaskMainSession,
  transitionStateFromHook,
  onPtyInputSubmit,
  writePty
} from './runtime/pty-manager'
export {
  createPtyOps,
  setPtySpawnLookups,
  setUnattachedLaunchResolver
} from './runtime/pty-store'
export type {
  UnattachedLaunch,
  UnattachedLaunchResolver,
  UnattachedReason,
  UnattachedSession
} from './runtime/unattached-sessions'
export { setChatSessionSource, getSessionMode, listSessions } from './runtime/session-registry'
export { beginTerminalShutdown } from './runtime/shutdown'
export { resetTerminalRuntimeForTest } from './runtime/test-reset'
export {
  clearWindowTabCounts,
  createDbWarmPoolDataOps,
  initWarmProcessManager,
  reconcileWarmPool,
  reapOrphanWarms,
  warmCapacityChanged,
  reserveWarmTaskId,
  teardownAllWarm,
  unadoptedWarmAgent,
  warmAgentsByTaskIdPrefix
} from './runtime/warm-process-manager'
export {
  onTaskReachedTerminal,
  setTaskAgentsStopper,
  stopTaskAgents,
  setTaskAgentPauser,
  pauseTaskAgent
} from './task-events'
export {
  isMidReplyState,
  midReplySessionIds,
  type TaskAgentSessionEntry
} from './task-agent-activity'
export {
  type AppUsageMounts,
  appUsageRouter,
  fetchConfiguredProviderUsage
} from './usage-router'
export { setUsageRouterDeps } from './usage-router-deps'
export { createAgentLimitsReader } from './agent-limits-reader'
export {
  clearSessionUserInputMark,
  hasSessionUserInput,
  markSessionUserInput
} from './user-input-tracker'
