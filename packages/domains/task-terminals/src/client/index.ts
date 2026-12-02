export { TerminalContainer, filterTerminalGroups } from './TerminalContainer'
export type { TerminalContainerHandle } from './TerminalContainer'
export { TerminalTabBar } from './TerminalTabBar'
export { MODE_ICONS } from './mode-icons'
export type { TerminalTabBarHandle } from './TerminalTabBar'
export { TerminalSplitGroup } from './TerminalSplitGroup'
export { markForceStart, requestAgentStart } from './TerminalStarter'
export { chatsLoadingCount, subscribeChatsLoading } from './chat/chat-loading'
export { resolveIdRef } from './chat/chat-link'
export { ChatTaskMoveContext, type ChatTaskMove } from './chat/task-move-context'
export {
  TaskRefRendererContext,
  type TaskRefRenderer,
  type TaskRefRendererProps
} from './chat/TaskRefs'
export {
  ChatArtifactHostContext,
  type ChatArtifactCardProps,
  type ChatArtifactHost
} from './chat/artifacts/TurnArtifacts'
export { findTaskRefs, splitTaskRefs, type TaskRefMatch } from './chat/task-refs'
export { useTaskTerminals } from './useTaskTerminals'
export {
  useTerminalGroupMode,
  useTerminalGroupsApi,
  type TerminalGroupsApi
} from './useTerminalGroupsApi'
export { CHAT_SUPPORTED_MODES, isChatSupported } from '../shared/chat-modes'
