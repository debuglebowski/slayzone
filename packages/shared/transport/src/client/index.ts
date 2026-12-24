// Test seams of the router-agnostic runtime: unit tests of stores that persist
// through tRPC need a stub, or their debounced write fires after the assertions
// and crashes the run on "tRPC client not ready".
export { _resetHubClients, _setTrpcClientSingleton } from './runtime'
// Typed views over the one client runtime — how new code gets a typed client.
// A domain: `typedTrpc<ItsMounts>()`; an app: `trpcFor<AppRouter>()`. See README.md.
export {
  typedTrpc,
  trpcFor,
  trpcBootFor,
  type TrpcView,
  type TrpcBoot,
  type TypedHubWsClient
} from './view'
export { TrpcProvider, makeQueryClient, type TrpcProviderProps } from './provider'
export type { HubSocket, RuntimeLink } from './runtime'
export { hubSignInOf, isHubSignInHeld, subscribeHubClients } from './runtime'
export {
  FAIL_WHILE_SIGNED_OUT,
  signInStateOf,
  type HubAuthHold,
  type HubSignInState
} from './hubAuthHold'
export {
  hubSocketCloses,
  subscribeHubSocketCloses,
  type HubSocketClose
} from './hubSocketLog'
export {
  HUB_SOCKET_CLOSE,
  hubSocketCloseMeaning,
  type HubSocketCloseLabel
} from './socketCloseCodes'
export {
  inProcessLink,
  type InProcessBackend,
  type InProcessProcedure,
  type InProcessSubscription
} from './inProcessLink'
export { setHubConnectProbe, type HubConnectProbe } from './connectPacing'
export { type HostWakeBridge, setHostWakeBridge } from './hostResume'
export { type LocalHubUpBridge, setLocalHubUpBridge } from './localHubUp'
export {
  type HubCallStatsRow,
  type HubCallStatsSnapshot,
  hubCallStats,
  resetHubCallStats
} from './hubCallStats'
export {
  type HubSocketProbe,
  type HubSocketStatusRequest,
  setHubSocketProbe
} from './socketStatus'
export {
  setHubConnectAbortListener,
  type HubConnectAbort,
  type HandshakeAbortReason
} from './connectHandshake'
export {
  getHubConnectTrace,
  getHubConnectTraces,
  type HubConnectAttempt,
  type HubConnectOutcome
} from './connectTrace'
export {
  attachDirectPty,
  readDirectPtyBuffer,
  DIRECT_CALL_DEADLINE_MS,
  directCallFailure,
  raceDirectRead,
  newDirectWriteId,
  withDirectDeadline,
  createOrderedPtyWriter,
  type OrderedPtyWriter,
  type PtyWriteOrder,
  createDirectLinkManager,
  directLinkManagerFor,
  defaultDirectProbe,
  directLinkStatus,
  directUseCounts,
  disposeDirectLinkManagers,
  noteDirectUse,
  type DirectLinkComputerStatus,
  isDirectLinkEnabled,
  setDirectLinkProbe,
  setDirectRtcPeerFactory,
  type DirectLinkHubClient,
  type DirectIssueResult,
  type DirectLease,
  type DirectLeaseLostReason,
  type DirectLinkManager,
  type DirectLinkManagerOptions,
  type DirectRtcPeerFactory
} from './direct-link'
export { readTaskData, type TaskDataReadResult } from './direct-task-data'
export {
  keepDirectLease,
  type DirectLeaseKeeper,
  type DirectLeaseKeeperOptions
} from './direct-lease-keeper'
export { useDirectLease } from './useDirectLease'
export {
  FederationProvider,
  useFederation,
  useFederationOrNull,
  FederatedRoot,
  type FederationProviderProps,
  type ResolvedHub,
  type FederatedRootProps
} from './FederationProvider'
export { HubScope, useHubId, type HubScopeProps } from './HubScope'
export {
  toHubConnection,
  useConnectionState,
  useHubConnection,
  useHubReopen,
  useScopedHubConnection,
  watchReopen,
  type HubConnection
} from './hubConnection'
export {
  hubBadgeColor,
  useHubBadge,
  useHubBadges,
  HUB_UNREACHABLE_GRACE_MS,
  type HubBadge
} from './hubBadge'
export {
  HUB_ISSUE_GRACE_MS,
  isSignedOutDescribe,
  issueOf,
  useHubHealth,
  useHubIssues,
  watchHubHealth,
  watchHubIssue,
  type HubHealth,
  type HubIssue,
  type HubIssueEntry
} from './hubIssues'
export { electronBootstrap, LOCAL_COMPUTER_HUBS_KEY } from './electron-bootstrap'
export {
  clientHostShortcutBackend,
  getClientHost,
  loadClientSettings,
  useClientHostEvent,
  useClientSettings,
  type ClientHost,
  type ClientHostShortcutBackend
} from './client-host'
export {
  hubAllows,
  hubFeatureOrThrow,
  hubHasFeature,
  hubPermitsPush,
  hubPermitsTelemetry,
  hubSupportsToolPreviews,
  knownApiIncompatibility,
  knownToHaveFeature
} from './hubCapabilities'
export { useHubHasFeature } from './useHubHasFeature'
export { incompatibilityMessage } from './hubCompatLink'
export { useHubRegistryStore, seedHubRegistry } from './hubRegistryStore'
export {
  useHubOwnershipStore,
  getClientForHub,
  getHubIdForProject,
  getHubIdForTask,
  useHubIdForProject,
  useHubIdForTask
} from './hubOwnershipStore'
// Subscription hook for the tanstack integration — single import point so
// renderer code gets it from the transport barrel (not @trpc/* directly).
export { useSubscription } from '@trpc/tanstack-react-query'
export {
  noteComputerConnected,
  useComputerConnectGeneration,
  useResubscribeOnComputerConnect
} from './computerConnect'
export { useStableCallback } from './useStableCallback'
// TanStack's query hooks, resting while their pane is off screen (paneQueries.tsx);
// exactly TanStack's outside a pane. Also so consumers (e.g. the Chromium fork) share
// the exact react-query instance the provider uses — avoids a duplicate module with
// its own QueryClient context.
export {
  PaneActiveProvider,
  useInfiniteQuery,
  usePaneActive,
  useQueries,
  useQuery,
  useSuspenseQuery
} from './paneQueries'
export {
  deviceSettingsLink,
  readDeviceSetting,
  type DeviceSettingsLinkOpts,
  type DeviceSettingsStorage
} from './deviceSettingsLink'

export {
  noteDataGeneration,
  useReloadWhenHubDataReplaced,
  watchHubDataGeneration
} from './hubDataGeneration'
export {
  PRIMED_READ_TTL_MS,
  clearPrimedReads,
  primeRead,
  primedQuery,
  primedRead,
  readPrimedOr,
  type PrimedAnswer
} from './primedReads'
