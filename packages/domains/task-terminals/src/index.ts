// Re-export client components as default export
export {
  TerminalContainer,
  TerminalTabBar,
  TerminalSessionMenu,
  MODE_ICONS,
  ComposerSuggestionBadges,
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
  useTaskTerminalRows,
  useTerminalTabDeletion,
  useTerminalTabFocusRequest,
  beginModeSwitch,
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
