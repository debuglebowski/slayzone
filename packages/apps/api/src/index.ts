export { appRouter, type AppRouter } from './router'
export {
  router,
  publicProcedure,
  openProcedure,
  middleware,
  mergeRouters,
  setAuthGate,
  getAuthGate,
  type PrincipalRole,
  type TrpcContext,
  type TrpcServerDeps,
  type TrpcContextFactory
} from '@slayzone/trpc-server'
export {
  SCOPE_POLICY,
  requiredScope,
  isPathAllowed,
  type Scope,
  type PrincipalScope,
  type ProcedureScope
} from '@slayzone/transport/scopes'
export {
  ADMIN_ONLY,
  CONDITIONAL_ADMIN,
  MCP_ADMIN_POLICY,
  REST_ADMIN_POLICY,
  TRPC_ADMIN_POLICY,
  roleAllows,
  type AccessClass
} from './admin-policy'
export { startTrpcServer, stopTrpcServer, type StartTrpcServerOpts } from './ws-server'
export {
  setNotifyEvents,
  getNotifyEvents,
  noteBoardAccessChanged,
  type NotifyEventMap
} from './app-deps'
// The automations domain's bus setter, re-exported for the Electron host, which
// reaches it through its lazy `import('@slayzone/api')` (one registry, the domain's).
export { setAutomationsEvents } from '@slayzone/automations/server'
export { setMenuEvents, getMenuEvents, type HubMenuEventMap } from './app-deps'
export { setAuthEvents, getAuthEvents, type AuthEventMap } from './app-deps'
export {
  requestGithubSignInStart,
  hubGithubSignInConvexUrl,
  parseAuthCallbackUrl,
  type GithubSignInStart
} from './auth-github'
export {
  setAppDeps,
  getAppDeps,
  setBackupOps,
  getBackupOps,
  type AppDeps,
  type BackupOps,
  type FloatingAgentState
} from './app-deps'
export {
  setComputersDeps,
  getComputersDeps,
  getComputersDepsOrNull,
  type ComputersDeps,
  type ComputerGateway
} from './app-deps'
export {
  setHubDescribeDeps,
  getHubDescribeDepsOrNull,
  type HubDescribeDeps
} from './app-deps'
export {
  setMcpConnectionsDeps,
  getMcpConnectionsDepsOrNull,
  type McpConnectionsDeps
} from '@slayzone/content-erasure/router'
export { setHubAdminDeps, getHubAdminDeps, type HubAdminDeps } from './hub-admin-deps'
// The tags router's trigger bus lives with it; re-exported so the hub wires it here.
export { setTaskTriggerBus, getTaskTriggerBus, type TaskTriggerBus } from '@slayzone/tags/server'
// The browser panel's hub side: which client owns a task's live tabs (`slay browser`
// relays to it). The hub composes one relay and wires it here.
export { BrowserRelay, setBrowserRelayRouterDeps } from '@slayzone/task-browser/server'

// Capability bridge — host↔side-car seam (slice 9). The Electron host serves
// `capabilityBridgeRouter`; the side-car forwards its Electron-only `AppDeps`
// calls over it and re-emits host events from the `events` stream.
export {
  capabilityBridgeRouter,
  type CapabilityBridgeRouter,
  type CapabilityEventFrame,
  type CapabilityEventChannel
} from './capability-bridge'

// MCP server + REST API (moved from the Electron main in slice 6 so the
// standalone @slayzone/hub can host them too — capability-slot injected).
// Callers mux the app onto their own listener (hub server + host bridge server).
export {
  createMcpRestApp,
  type McpRestAppHandle
} from './http/mcp-server'
export {
  registerRestApi,
  sendToTaskAgent,
  taskAgentTarget,
  processAgentHook,
  evictAgentTree,
  resetAgentHookStateForTest
} from './http/rest-api'
export {
  bindRestPrincipal,
  restPrincipalOf,
  bindRestComputer,
  restComputerOf
} from './http/rest-api/principal'
export type {
  RestApiDeps,
  RestPrincipal,
  TerminalStateBridge,
  TaskOpsBus,
  PtyAccess,
  ProcessesAccess,
  BrowserAccess
} from './http/rest-api/types'
// Owner checks (T-17): the ONE access function, the tRPC classification and its gate.
export {
  canAccess,
  createAccessScope,
  invalidateAccessCache,
  resolveOwnership,
  resource,
  RESOURCE_KINDS,
  type AccessRequest,
  type AccessScope,
  type OwnedResource,
  type Ownership,
  type ResourceKind,
  requestComputerOf,
  setHubDiskComputer,
  setHubDiskTaskRoots,
  type TaskRoot
} from './access'
export {
  TRPC_OWNER_POLICY,
  isCustomRef,
  type OwnerMark,
  type OwnerRule,
  type Ref as OwnerRef
} from './owner-policy'
export { accessRequestOf, checkOwnership, isNotOwnedError } from './owner-gate'
// Owner checks on REST, MCP and agent hooks (T-18): the classification and the hook rule.
export {
  REST_OWNER_POLICY,
  MCP_OWNER_POLICY,
  type HttpIdRef,
  type HttpOwnerRule
} from './http-owner-policy'
export type { HookReporter } from './http/rest-api/agent-hook-owner'
export type { HookOrigin } from './http/rest-api/agent-hook'
// Computers (T-19): use = the owner (canAccess `computer`), manage = the owner or an
// admin, serve = the work's owner.
export {
  computerOwnerOf,
  computerServes,
  createComputerUseCache,
  filterManagedComputers,
  mayManageComputer,
  mayUseComputer,
  type ComputerManagerRequest,
  type ComputerUseCache
} from './computer-access'
