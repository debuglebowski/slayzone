export * from './types'
export * from './terminal-state-labels'
export * from './background-work'
export * from './dev-server'
export * from './strip-underline'
export * from './osc'
export * from './agent-events'
export * from './api-retry'
export {
  HOOK_SUPPORTED_AGENT_IDS,
  mapEventType,
  type AgentLifecycleEvent,
  type AgentLifecycleEventType
} from './agent-event-handler'
export * from './chat-mode'
export * from './chat-launch'
export * from './chat-mode-catalog'
export * from './chat-model'
export * from './chat-model-catalog'
export * from './chat-effort'
export * from './chat-collaboration'
export * from './chat-fast-mode'
export * from './chat-capabilities'
export * from './chat-turn-status'
export * from './chat-provider'
export * from './chat-conversation'
export * from './chat-cli-commands'
export * from './chat-attachments'
export * from './chat-blobs'
export * from './chat-tool-details'
export * from './chat-tab-state'
export * from './chat-synthetic-prompts'
export * from './key-sequences'
export * from './ansi'
export * from './link-regex'
export * from './loop-controller'
export * from './auto-start'
export * from './spawn-conversation-ids'
export type { ConversationOrigin } from './conversation-origin'
export * from './bg-shell-helpers'
export * from './chat-thread'
export * from './chat-pinned-message'
export * from './chat-side-question'
export * from './composer-suggestions'
export * from './workspace-changes'

/**
 * Session ids are `<taskId>:<…>`, except the project-wide agent panel's, which has
 * no task: `__global-agent-panel:<projectId>:<n>`.
 */
export const GLOBAL_AGENT_PANEL_SESSION_OWNER = '__global-agent-panel'

export function globalAgentPanelSessionId(projectId: string, index: number): string {
  return `${GLOBAL_AGENT_PANEL_SESSION_OWNER}:${projectId}:${index}`
}

export {
  resolveAgentHook,
  sanitizeAgentHook,
  stampWarmHookContext,
  agentHookPrompt,
  type ResolvedAgentHook,
  type HookAgentId
} from './agent-hook'
export {
  AGENT_HOOK_OUTPUT_CONTENT_TYPE,
  AGENT_REPORT_ENFORCEMENT_SETTING,
  DEFAULT_AGENT_REPORT_ENFORCEMENT,
  REPORT_NUDGE_INTERVAL_MS,
  REPORT_NUDGE_TEXT,
  STOP_REPORT_REASON,
  createAgentTurnClock,
  isGatedNudge,
  isGatedStop,
  parseAgentReportEnforcement,
  reportNudgeOutput,
  stopReportBlock,
  type AgentReportNudge,
  type AgentStopBlock,
  type AgentTurnClock
} from './agent-stop-gate'

export type {
  ComputerChatBackup,
  ComputerChatArchive,
  ComputerChatBackupPolicy,
  ComputerChatStorageJobKind,
  ComputerChatStoragePhase,
  ComputerChatStorageResult,
  ComputerChatStorageJob,
  ComputerChatStorageState,
  ComputerChatStorageStatus,
  ArchivedChatConversation,
  ArchivedChatPage,
  ArchivedChatRecordPage,
  ArchivedArtifactVersion,
  ArchivedArtifactOriginal,
  ChatComputerOps,
  ChatAvailability,
  ChatUnavailableReason
} from './computer-chat'
export {
  CHAT_UNAVAILABLE_TITLE,
  chatAvailabilityMessage,
  chatComputerCanStart,
  chatUnavailableDetail,
  chatUnavailableMessage
} from './computer-chat'
export * from './chat-command-schemas'
export * from './chat-saved-summary'
export * from './chat-history-pages'
export * from './session-blocker'
export * from './real-turns'
