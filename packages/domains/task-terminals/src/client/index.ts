export { TerminalContainer, filterTerminalGroups } from './TerminalContainer'
export type { TerminalContainerHandle } from './TerminalContainer'
export type { AgentHeaderItem, AgentHeaderPins } from './agent-header'
export { TerminalTabBar } from './TerminalTabBar'
export { MODE_ICONS } from './mode-icons'
export { ComposerSuggestionBadges } from './chat/composer-suggestions/ComposerSuggestionBadges'
export type { TerminalTabBarHandle } from './TerminalTabBar'
export { TerminalSplitGroup } from './TerminalSplitGroup'
export { markForceStart, requestAgentStart } from './TerminalStarter'
export { chatsLoadingCount, subscribeChatsLoading } from './chat/chat-loading'
export { resolveIdRef } from './chat/chat-link'
export { ComposerFolderMove } from './chat/ComposerFolderMove'
export { ChatTaskMoveContext, type ChatTaskMove } from './chat/task-move-context'
export {
  ChatArtifactHostContext,
  type ChatArtifactCardProps,
  type ChatArtifactHost
} from './chat/artifacts/TurnArtifacts'
export { useTaskTerminals } from './useTaskTerminals'
export { PaneAutoFocusContext } from './pane-auto-focus'
// Panes shown at their latest on every show (Slay Mode).
export { ShowLatestContext } from '@slayzone/terminal/client'
export { AgentHeaderSlotContext } from './agent-header-slot'
export {
  useTerminalGroupMode,
  useTaskTerminalRows,
  useTerminalTabDeletion,
  useTerminalTabFocusRequest,
  useTerminalGroupsApi,
  type TerminalGroupsApi
} from './useTerminalGroupsApi'
export { CHAT_SUPPORTED_MODES, isChatSupported } from '../shared/chat-modes'
// A chat composer's files, for another composer of a task's agent (Slay Mode's message window).
export {
  useChatAttachments,
  type PendingAttachment,
  type UseChatAttachmentsResult
} from './chat/attachments/useChatAttachments'
export { LargeFileConfirmation } from './chat/attachments/LargeFileConfirmation'
export { AttachmentChip } from './chat/attachments/AttachmentChip'
export { UserMessageAttachments } from './chat/UserMessageAttachments'

export { TerminalSessionMenu } from './TerminalTabBar'

export { beginModeSwitch } from './mode-switch'
