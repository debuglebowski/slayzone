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
  TaskRefRendererContext,
  ChatArtifactHostContext,
  useTerminalGroupsApi,
  useTerminalGroupMode,
  filterTerminalGroups,
  ChatTaskMoveContext
} from './client'
export type {
  TerminalContainerHandle,
  ChatTaskMove,
  TaskRefRenderer,
  TaskRefRendererProps,
  ChatArtifactCardProps,
  ChatArtifactHost
} from './client'
