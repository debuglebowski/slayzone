export {
  createHeartbeatPersister,
  flushComputerHeartbeats,
  setComputerHeartbeats,
  withLatestHeartbeat,
  DEFAULT_PERSIST_EVERY_MS,
  type HeartbeatPersister
} from './heartbeats'
export {
  acceptComputerGeneration,
  saveComputerUpgradeStatus,
  getComputerUpgradeStatuses,
  registerComputer,
  registerOrReplaceComputer,
  deterministicLocalComputerId,
  retireStaleLocalComputers,
  getComputer,
  listComputers,
  touchComputerLastSeen,
  setComputerVersion,
  revokeComputer,
  unrevokeComputer,
  deleteComputer,
  replaceComputer,
  setComputerRemovedListener,
  setComputerDisabled,
  renameComputer,
  listDisabledComputerIds,
  isComputerDisabled,
  setTaskComputer,
  setProjectDefaultComputer,
  setComputerOwner,
  resolveTaskComputerId,
  personalWorkspaceUser,
  PERSONAL_TASK_COMPUTER_SQL,
  TASK_COMPUTER_SQL,
  TASK_COMPUTER_EXPR,
  assertTaskMovable,
  TaskFoldersElsewhereError,
  resolveTaskComputerIdOrDefault,
  computerStanding,
  type ComputerStanding,
  type RegisterComputerInput
} from './store'
export {
  JOIN_TOKEN_PREFIX,
  DEFAULT_JOIN_TOKEN_TTL_MS,
  MAX_JOIN_TOKEN_TTL_MS,
  JOIN_TOKEN_TTL_TOO_LONG,
  JoinTokenTtlError,
  isAllowedJoinTokenTtl,
  hashJoinToken,
  decodeJoinToken,
  mintJoinToken,
  verifyJoinToken,
  auditJoinTokenRedeemRefused,
  recordJoinTokenRedeemed,
  type JoinTokenPayload,
  type MintJoinTokenInput,
  type MintedJoinToken,
  type VerifyJoinTokenResult
} from './join-tokens'
// Shared local-computer identity constant — re-exported through the server barrel
// so sidecar composition (which already imports from '@slayzone/computers/server')
// reads it from one place. Single source of truth for the local computer's name.
export { DEFAULT_LOCAL_COMPUTER_NAME } from '../shared'

export {
  setPlacement,
  recordComputerProjectPaths,
  listPlacements,
  getPlacement,
  recordedProjectRoot,
  localProjectRoot,
  deletePlacement,
  deleteProjectPlacements,
  resolveProjectByPath,
  type PlacementRow
} from './project-paths'

export {
  reconcileMachineForComputer,
  pruneAnonymousEmptyMachines,
  renameMachine,
  pickMachineWinner,
  machinesByHostId,
  type MachineRecord
} from './machines'

export {
  assertComputerVisible,
  isComputerVisible,
  isComputerOwnedBy,
  ownsEveryComputerOnHost,
  listVisibleComputerIds,
  visibilityClause,
  claimComputer,
  setComputerVisibility,
  grantComputerAccess,
  revokeComputerAccess,
  type ComputerViewer
} from './visibility'

// The `computers` router, mounted by `@slayzone/api` at `computers`, its host seams
// (the live gateway registry; api's management-access policy) and the join-token
// mint decision it shares with the REST route.
export { computersRouter, type ComputersRouter, type ComputersMounts } from './computers-router'
export {
  setComputersDeps,
  getComputersDeps,
  getComputersDepsOrNull,
  type ComputersDeps,
  type ComputerGateway
} from './computers-deps'
export {
  setComputersRouterDeps,
  getComputersRouterDeps,
  setComputerBindingChangedListener,
  type ComputersRouterDeps,
  type ComputerManagerAccess
} from './computers-router-deps'
export {
  decideJoinTokenMint,
  isJoinTokenRefusedError,
  JoinTokenRefusedError,
  isJoinTokenForbidden,
  JOIN_TOKEN_OWNER_REQUIRED,
  JOIN_TOKEN_OWNER_FORBIDDEN,
  JOIN_TOKEN_OWNER_UNKNOWN,
  JOIN_TOKEN_OWNER_DISABLED,
  JOIN_TOKEN_OWNER_UNSUPPORTED,
  type JoinTokenRefusalCode,
  type JoinTokenAccount,
  type FindJoinTokenAccount,
  type JoinTokenMintDecision
} from './join-token-policy'
export {
  ComputerStateError,
  isComputerStateError,
  computerDisabledError,
  computerHasRunningWorkError,
  computerIsLocalError,
  computerIsConnectedError,
  computerNameReservedError,
  COMPUTER_NAME_RESERVED,
  COMPUTER_DISABLED,
  COMPUTER_HAS_RUNNING_WORK,
  COMPUTER_IS_LOCAL,
  COMPUTER_IS_CONNECTED,
  COMPUTER_REPLACE_REFUSED,
  type ComputerStateCode
} from './computer-state-errors'
export {
  listComputerTakeovers,
  replaceRefusal,
  type ComputerTakeover,
  type TakeoverCandidate
} from './takeovers'
export { notifyComputerBindingChanged } from './computers-router-deps'
export { computerOwnershipGeneration, computerOwnershipChanged } from './ownership-generation'
