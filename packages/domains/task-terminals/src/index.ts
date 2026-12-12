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
  ComposerFolderMove,
  ChatArtifactHostContext,
  useTerminalGroupsApi,
  useTerminalGroupMode,
  filterTerminalGroups,
  ChatTaskMoveContext,
  PaneAutoFocusContext,
  ShowLatestContext,
  AgentHeaderSlotContext
} from './client'
export type {
  TerminalContainerHandle,
  ChatTaskMove,
  ChatArtifactCardProps,
  ChatArtifactHost,
  AgentHeaderItem,
  AgentHeaderPins
} from './client'
