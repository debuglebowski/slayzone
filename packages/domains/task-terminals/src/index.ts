// Re-export client components as default export
export {
  TerminalContainer,
  TerminalTabBar,
  MODE_ICONS,
  useTaskTerminals,
  isChatSupported,
  CHAT_SUPPORTED_MODES,
  markForceStart,
  requestAgentStart,
  chatsLoadingCount,
  subscribeChatsLoading,
  resolveIdRef,
  useTerminalGroupsApi,
  useTerminalGroupMode,
  filterTerminalGroups,
  ChatTaskMoveContext
} from './client'
export type { TerminalContainerHandle, ChatTaskMove } from './client'
