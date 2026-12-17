/**
 * Computer wire contract — zod schemas for every frame exchanged between a hub
 * and its computers over the duplex JSON-RPC channel.
 *
 * Versioning: the contract is versioned via `protocolVersion` carried in the
 * `enroll` and (v3+) `hello` requests. A hub rejects either from a computer
 * speaking a different protocol version with
 * `ComputerTransportErrorCodes.protocolMismatch`, and (v3+) echoes its own
 * version in the result so the computer can refuse an older hub just as clearly.
 *
 * Direction map (v1):
 *  computer → hub requests:      enroll, hello, heartbeat, chat.hibernateCheck,
 *                              chat.idlePolicy, agentHook.stopDecision and
 *                              agentHook.nudgeDecision (retired; older computers)
 *  computer → hub notifications: pty.data, pty.exit, proc.data, proc.exit,
 *                              event, fs.change
 *  hub → computer requests:      pty.spawn, pty.kill, pty.resize, pty.write,
 *                              pty.getBufferSince, git.isGitRepo,
 *                              git.getCurrentBranch, git.createWorktree,
 *                              git.removeWorktree, git.runWorktreeSetupScript,
 *                              git.copyIgnoredFiles, fs.* (see below),
 *                              proc.spawn, proc.kill, ping, computer.shutdown
 *
 * The `fs.` namespace has three groups, kept distinct on purpose:
 *   - raw probes    — fs.pathExists, fs.removeDir
 *   - workspace browse (ABSOLUTE paths, jail-scoped) — fs.listRoots, fs.listDir,
 *     fs.mkdir. Back the desktop's directory picker, which must describe the
 *     computer's disk before a project root exists.
 *   - file editor (ROOT-SCOPED, gitignore-aware) — fs.readDir, fs.readFile,
 *     fs.writeFile, fs.createFile, fs.createDir, fs.rename, fs.delete,
 *     fs.copyIn, fs.copy, fs.gitStatus, fs.searchFiles, fs.listAllFiles,
 *     fs.watchStart, fs.watchStop.
 *
 * `pty.data.seq` is a per-session monotonic sequence number assigned by the
 * computer at emission and preserved end-to-end, so the hub can detect gaps and
 * request replay via `pty.getBufferSince`.
 *
 * @module computer/shared/frames
 */

import { z } from 'zod'
import { textEditSchema, textRevisionSchema } from '@slayzone/file-editor/shared'
import { directAddressSchema } from './direct'
import { FRAME_TOO_LARGE_CODE } from './frame-limit'
import { JSON_RPC_INTERNAL_ERROR, RpcError } from './rpc'

/**
 * Computer process exit code meaning "the hub no longer recognizes this computer".
 *
 * 78 = EX_CONFIG (sysexits.h): a configuration problem a restart cannot fix. A
 * supervisor must NOT respawn on this — the hub has lost this computer's identity
 * (storage deleted, one of its two DBs restored without the other, or the computer
 * revoked) and only an operator enrolling it again resolves it. Lives here so the
 * computer that exits with it and the supervisor that reads it cannot disagree.
 */
export const COMPUTER_EXIT_NEEDS_RE_ENROLLMENT = 78

/**
 * Bump on any breaking change to the frames below.
 *
 * v9: artifacts are read in bounded pieces (`artifact.invoke` method
 * `readBytesRange` → `{ data, size, version }`), so a download of any size never
 * moves a whole file in one frame. A v8 computer lacks it and is refused rather than
 * served by whole-file reads. Both peers upgrade together.
 *
 * v8: direct client ↔ computer link. `enroll` / `hello` carry the computer's
 * advertised direct-listener authority (`directAddress`), and the hub registers,
 * revokes and resets client capabilities with `direct.grant` / `direct.revoke` /
 * `direct.reset` (see ./direct and docs/direct-link.md). Both peers upgrade together.
 *
 * v7: durable provider-tab transitions and verified task-content cleanup proof.
 * Rekeying history requires matching identity/epoch and a persisted restore proof.
 *
 * v6: durable queue admissions and explicit chat runtime readiness. A restricted
 * connector can stop work on an old host without advertising full chat support.
 *
 * v5: computers own chat processes, history, drafts, files and backups. The hub
 * relays normalized events and metadata only. Both peers must upgrade together.
 *
 * v4: the computer owns PTY shell/env and acknowledges kills only after exit.
 * PTY commands and notifications identify the spawn attempt so delayed frames
 * cannot affect a replacement. Both peers must upgrade together.
 *
 * v3 (T-27): every hub → computer request carries the requesting user
 * ({@link requestActorSchema}, an envelope member), `hello` carries
 * `protocolVersion`, and `enroll`/`hello` results echo the hub's version.
 * Refused in BOTH directions, never degraded: a v3 computer will not do work for
 * a hub that cannot say who asked (its local request log would have no actor),
 * and a v3 hub refuses a computer that cannot prove it keeps one. Hub, computer
 * and CLI ship in the same release.
 */
export const COMPUTER_PROTOCOL_VERSION = 9

/** JSON-RPC application error codes used by the computer protocol. */
export const ComputerTransportErrorCodes = {
  /** Command is part of the contract but not implemented by this peer. */
  unimplemented: -32001,
  /** Join token / api key rejected, or method used before authentication. */
  unauthorized: -32002,
  /** Computer and hub speak incompatible protocol versions. */
  protocolMismatch: -32003,
  /** Addressed computer is not connected to this hub. */
  unknownComputer: -32004,
  /**
   * Another live PROCESS (different epoch) already holds this computer id —
   * two processes sharing one credential store. Transient: the refused
   * computer retries, and gets in once the incumbent's connection is gone.
   * Older computers treat any unlisted code as transient too.
   */
  computerInUse: -32005,
  /**
   * The computer refused the request by its own local policy (T-27): a hub-pushed
   * `allowedRoots` change, or a path / spawn cwd outside its `allowedRoots`. Not
   * transient — retrying the same request is refused again. The hub audits it as
   * `denied` and the message says what to do on the device.
   */
  refusedByComputer: -32006,
  /**
   * An agent for a project this computer holds no folder for. Not transient, and
   * not a policy refusal: the user picks the project's folder on this computer
   * (or the hub delivers it), then the same spawn works.
   */
  projectNotPlaced: -32007,
  /**
   * A frame would exceed the receiver's limit (`COMPUTER_FRAME_MAX_BYTES`, ./frame-limit),
   * so it was never sent: the caller's request (refused locally) or the peer's reply
   * (answered with this error instead). Not transient. `data`: `{ method, bytes, limitBytes }`
   * (`bytes: null` = too large to serialize at all).
   */
  frameTooLarge: FRAME_TOO_LARGE_CODE,
  /**
   * `pty.adopt` refused: the session is not running as the named attempt, runs no
   * output detection, runs as another mode or task, or another start of it is in
   * flight. Not transient for that attempt; the message says which.
   */
  sessionNotAdoptable: -32009,
  /**
   * `pty.warmSpawn` refused: this computer's warm pool (`agentResources.warmPoolSize`)
   * already holds or is starting as many warm agents as it allows. Transient: a slot
   * frees when a warm agent is adopted or killed, which the computer's health report
   * (`warmPoolUsed`) shows. Computers from before this code answer
   * {@link LEGACY_WARM_POOL_FULL_MESSAGE} under the generic code instead.
   */
  warmPoolFull: -32010
} as const

/**
 * What a computer from before `warmPoolFull` says when its warm pool is full (under
 * the generic `-32000`). Matched only to recognise such a computer's refusal; never
 * sent any more.
 */
export const LEGACY_WARM_POOL_FULL_MESSAGE = 'This computer\u2019s warm pool is full'

/** The refusal a computer raises when its warm pool has no room for another agent. */
export function warmPoolFullError(size: number): RpcError {
  return new RpcError(
    ComputerTransportErrorCodes.warmPoolFull,
    `This computer\u2019s warm pool is full (${size} warm agent${size === 1 ? '' : 's'} allowed)`
  )
}

/** Is `err` a full-warm-pool refusal, from a current computer or one from before the code? */
export function isWarmPoolFullError(err: unknown): boolean {
  if (!(err instanceof RpcError)) return false
  if (err.code === ComputerTransportErrorCodes.warmPoolFull) return true
  return err.code === JSON_RPC_INTERNAL_ERROR && err.message === LEGACY_WARM_POOL_FULL_MESSAGE
}

/** Is `err` a frame-limit refusal (an `RpcError` with `frameTooLarge`)? */
export function isFrameTooLargeError(err: unknown): err is RpcError {
  return err instanceof RpcError && err.code === ComputerTransportErrorCodes.frameTooLarge
}

/** The error a computer raises when asked to start a project's agent with no folder for it. */
export function projectNotPlacedError(projectId: string): RpcError {
  return new RpcError(
    ComputerTransportErrorCodes.projectNotPlaced,
    `This computer has no folder for project ${projectId}. Pick the project's folder on this computer, then try again.`
  )
}

/**
 * The refusal a computer raises when a start's folder (a task's worktree, its base
 * dir) no longer exists there. Without it Node answers `spawn <cmd> ENOENT`, which
 * reads as a missing binary. `data.path` names the folder.
 */
export function cwdMissingError(path: string): RpcError {
  return new RpcError(
    ComputerTransportErrorCodes.refusedByComputer,
    `working folder ${path} no longer exists on this computer`,
    { reason: ProcRefusalReasons.cwdMissing, path }
  )
}

export function isCwdMissingError(err: unknown): boolean {
  return (
    err instanceof RpcError &&
    err.code === ComputerTransportErrorCodes.refusedByComputer &&
    (err.data as { reason?: unknown } | undefined)?.reason === ProcRefusalReasons.cwdMissing
  )
}

export function isProjectNotPlacedError(err: unknown): boolean {
  return err instanceof RpcError && err.code === ComputerTransportErrorCodes.projectNotPlaced
}

/**
 * Who asked for a hub → computer request (T-27). Carried as the top-level `actor`
 * member of the JSON-RPC request envelope (next to `params`), so it applies to
 * EVERY hub → computer method without touching each params schema, and a params
 * object is never mistaken for it.
 *
 * The hub fills it from the request's security context (the principal the tRPC /
 * REST entry point resolved). `userId: null` = the hub acting on its own behalf
 * (reconnect reconciliation, the desktop's root widening) or a hub without login.
 * The computer writes it to its local request log; it never authorizes anything
 * on the computer.
 *
 * REQUIRED from a v3 hub: a request without it comes from an older hub and is
 * refused with `protocolMismatch` (see {@link COMPUTER_PROTOCOL_VERSION}).
 */
/**
 * The path scope a request runs under (`@slayzone/platform/path-scope`, §9 Phase
 * 7b): the task or project the hub authorized. The computer confines every path it
 * judges while serving the request to that scope's roots in its own store.
 */
const scopeId = z.string().min(1).max(500)
export const wirePathScopeSchema = z.discriminatedUnion('kind', [
  z.object({
    kind: z.literal('task'),
    taskId: scopeId,
    projectId: scopeId.nullable(),
    hostReads: z.boolean().optional()
  }),
  z.object({
    kind: z.literal('project'),
    projectId: scopeId,
    hostReads: z.boolean().optional(),
    /** The hub's `worktree_base_path` template (platform/path-scope `WirePathScope`). */
    worktreeBase: z.string().min(1).max(4096).optional()
  })
])

export const requestActorSchema = z.object({
  userId: z.string().min(1).max(200).nullable(),
  /** `trpc <path>` / `METHOD /path` the request entered the hub through. */
  route: z.string().max(200).nullable(),
  /** The path scope the hub authorized (absent: none — judged by `allowedRoots`). */
  pathScope: wirePathScopeSchema.nullable().optional()
})
export type RequestActor = z.infer<typeof requestActorSchema>

// ---------------------------------------------------------------------------
// computer → hub requests
// ---------------------------------------------------------------------------

export const ComputerToHubMethods = {
  enroll: 'enroll',
  hello: 'hello',
  heartbeat: 'heartbeat',
  /** May the computer hibernate this idle chat now? See {@link chatHibernateCheckParamsSchema}. */
  chatHibernateCheck: 'chat.hibernateCheck',
  /** The hub's idle-close window for its chats. See {@link chatIdlePolicyResultSchema}. */
  chatIdlePolicy: 'chat.idlePolicy',
  /** Retired; older computers still ask. See {@link agentStopDecisionResultSchema}. */
  agentStopDecision: 'agentHook.stopDecision',
  /** Retired; older computers still ask. See {@link agentNudgeDecisionResultSchema}. */
  agentNudgeDecision: 'agentHook.nudgeDecision'
} as const

/**
 * Identifies one computer PROCESS INCARNATION. Minted once at computer startup,
 * unchanged across every reconnect that process makes, and different after any
 * restart.
 *
 * This is what makes "the socket dropped" distinguishable from "the computer
 * died" without guessing: reconnecting with the SAME epoch proves the process
 * that owns the pty sessions never went away, so the hub may reattach to them.
 * A different epoch proves the opposite — everything the old process held is
 * gone, and its sessions can be reaped immediately instead of waiting out a
 * lease.
 *
 * OPTIONAL on the wire: a computer too old to send one leaves the hub unable to
 * prove either, so it falls back to the conservative pre-epoch behavior
 * (finalize on disconnect). Fail closed, never reattach on an unproven identity.
 */
const epochField = z.string().min(1).optional()

/**
 * Which physical box this computer is on — see `computer/host-id.ts`.
 *
 * OPTIONAL on purpose: a computer too old to report one stays UNGROUPED rather
 * than being guessed onto a machine. Grouping is cosmetic, so absent must mean
 * "unknown", never "same as some other box".
 */
const hostIdField = z.string().min(1).optional()

/** First-contact authentication: exchange a join token for credentials. */
export const enrollParamsSchema = z.object({
  chatRuntimeReady: z.boolean().optional(),
  /** Current handler supports `agentConfig.fs` hash batches. Absent = legacy reads. */
  aiConfigHashFiles: z.boolean().optional(),
  /**
   * Whether this computer answers chat history in bounded pages (chat-runtime
   * `getEventPage` / `getReplayPage`). Absent = an older computer: the hub asks it
   * for the whole reads it knows. Additive; no protocol bump.
   */
  chatHistoryPages: z.boolean().optional(),
  /**
   * Whether this computer answers a task's prompt summaries in one request
   * (`prompt.summaries` with `all: true`; FU5). Absent = an older computer: the hub
   * asks it 500 session ids at a time. Additive; no protocol bump.
   */
  promptSummariesAll: z.boolean().optional(),
  /**
   * Whether this computer answers chat-runtime `timelinePages` by row slices from a
   * `startRow` (5th argument). Absent = an older computer: the hub asks it for whole
   * pages (it refuses a 5th argument). Additive; no protocol bump.
   */
  chatTimelineRowSlices: z.boolean().optional(),
  /**
   * Whether this computer compacts its chat store on request (`storage.status` /
   * `storage.compact` / `storage.cancel` chat requests). Absent = an older computer:
   * the hub reports compaction unsupported and asks it nothing. Additive.
   */
  chatStorageCompaction: z.boolean().optional(),
  chatProcessControls: z.boolean().optional(),
  chatControlInvocations: z.boolean().optional(),
  chatControlLeases: z.boolean().optional(),
  /**
   * Whether this computer answers the bounded reads (`@slayzone/platform/bounded-reads`):
   * paged git lists/text, chunked byte reads (`bytes.read`), staged uploads. Absent =
   * an older computer: the hub uses the whole-value ops it knows (the frame limit is
   * the backstop). Additive; no protocol bump.
   */
  boundedReads: z.boolean().optional(),
  /**
   * Whether this computer answers the git panel's batched reads (`getGitSummary`,
   * `getBranchGraph` git ops): each a chain of dependent git reads run here in ONE
   * request. Absent = an older computer: the hub assembles them from the single ops.
   * Additive; no protocol bump.
   */
  gitPanelReads: z.boolean().optional(),
  /**
   * Whether this computer applies a session's `pty.write` requests in the order they
   * arrived, whatever its async checks take (the dialer runs them one after another).
   * The hub then sends a session's writes without waiting for each reply. Absent = an
   * older computer: the hub waits for each reply first. Additive; no protocol bump.
   */
  orderedPtyWrites: z.boolean().optional(),
  /** Whether this computer applies a `pty.write` batch (`more`). Absent = no. */
  ptyWriteBatches: z.boolean().optional(),
  connectorGeneration: z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER).optional(),
  joinToken: z.string().min(1),
  /** Human-readable computer name (e.g. hostname). */
  name: z.string().min(1),
  /** `${process.platform}-${process.arch}`, e.g. `darwin-arm64`. */
  platform: z.string().min(1),
  /** Computer app version. */
  version: z.string().min(1),
  /** Capability tags, e.g. `['pty', 'git']`. */
  capabilities: z.array(z.string()),
  protocolVersion: z.number().int().positive(),
  epoch: epochField,
  hostId: hostIdField,
  /** v8: the direct listener's advertised authority; absent/null = none. */
  directAddress: directAddressSchema.optional(),
  /** v8: whether this computer answers WebRTC offers (`direct.rtcOffer`); absent = no. */
  directRtc: z.boolean().optional(),
  /**
   * Whether this computer enforces a direct grant's absolute `notAfter` (shared/direct.ts)
   * — ending the grant and its connections at that wall-clock time however late the grant
   * arrived. Absent = no: a hub that must bound a grant absolutely (IdP-role deadlines)
   * offers such a computer no direct link (the relay is always correct).
   */
  directNotAfter: z.boolean().optional(),
  /** Whether it answers `direct.extend` (shared/direct.ts). Absent = no: renewals re-send
   *  `direct.grant`. */
  directExtend: z.boolean().optional()
})
export type EnrollParams = z.infer<typeof enrollParamsSchema>

export const enrollResultSchema = z.object({
  computerId: z.string().min(1),
  apiKey: z.string().min(1),
  /** The hub's protocol version (v3+). Absent = an older hub; the computer refuses it. */
  protocolVersion: z.number().int().positive().optional(),
  /**
   * This hub waits for an open seq gap's backfill before it ends a session on
   * `pty.exit`, so the computer may hold live `pty.data` while the socket is backed
   * up (only the newest chunk per session goes once it drains; the hub fills the
   * gap from `pty.getBufferSince`). Absent (a 0.48 hub) = every chunk is sent.
   */
  ptyDataBackpressure: z.boolean().optional()
})
export type EnrollResult = z.infer<typeof enrollResultSchema>

/** Reconnect authentication with previously minted credentials. */
export const helloParamsSchema = z.object({
  chatRuntimeReady: z.boolean().optional(),
  /** Current handler supports hash batches; enrollment tags never prove live support. */
  aiConfigHashFiles: z.boolean().optional(),
  /**
   * Whether this computer answers chat history in bounded pages (chat-runtime
   * `getEventPage` / `getReplayPage`). Absent = an older computer: the hub asks it
   * for the whole reads it knows. Additive; no protocol bump.
   */
  chatHistoryPages: z.boolean().optional(),
  /**
   * Whether this computer answers a task's prompt summaries in one request
   * (`prompt.summaries` with `all: true`; FU5). Absent = an older computer: the hub
   * asks it 500 session ids at a time. Additive; no protocol bump.
   */
  promptSummariesAll: z.boolean().optional(),
  /**
   * Whether this computer answers chat-runtime `timelinePages` by row slices from a
   * `startRow` (5th argument). Absent = an older computer: the hub asks it for whole
   * pages (it refuses a 5th argument). Additive; no protocol bump.
   */
  chatTimelineRowSlices: z.boolean().optional(),
  /**
   * Whether this computer compacts its chat store on request (`storage.status` /
   * `storage.compact` / `storage.cancel` chat requests). Absent = an older computer:
   * the hub reports compaction unsupported and asks it nothing. Additive.
   */
  chatStorageCompaction: z.boolean().optional(),
  chatProcessControls: z.boolean().optional(),
  chatControlInvocations: z.boolean().optional(),
  chatControlLeases: z.boolean().optional(),
  /**
   * Whether this computer answers the bounded reads (`@slayzone/platform/bounded-reads`):
   * paged git lists/text, chunked byte reads (`bytes.read`), staged uploads. Absent =
   * an older computer: the hub uses the whole-value ops it knows (the frame limit is
   * the backstop). Additive; no protocol bump.
   */
  boundedReads: z.boolean().optional(),
  /**
   * Whether this computer answers the git panel's batched reads (`getGitSummary`,
   * `getBranchGraph` git ops): each a chain of dependent git reads run here in ONE
   * request. Absent = an older computer: the hub assembles them from the single ops.
   * Additive; no protocol bump.
   */
  gitPanelReads: z.boolean().optional(),
  /**
   * Whether this computer applies a session's `pty.write` requests in the order they
   * arrived, whatever its async checks take (the dialer runs them one after another).
   * The hub then sends a session's writes without waiting for each reply. Absent = an
   * older computer: the hub waits for each reply first. Additive; no protocol bump.
   */
  orderedPtyWrites: z.boolean().optional(),
  /** Whether this computer applies a `pty.write` batch (`more`). Absent = no. */
  ptyWriteBatches: z.boolean().optional(),
  connectorGeneration: z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER).optional(),
  /** Running release after an upgrade; older computers omit it. */
  version: z.string().min(1).max(100).optional(),
  apiKey: z.string().min(1),
  epoch: epochField,
  hostId: hostIdField,
  /**
   * v3+. Before v3 only `enroll` carried a version, so a computer enrolled long ago
   * reconnected on any protocol. Absent = a pre-v3 computer; a v3 hub refuses it
   * with `protocolMismatch`.
   */
  protocolVersion: z.number().int().positive().optional(),
  /** v8: the direct listener's advertised authority; absent/null = none. */
  directAddress: directAddressSchema.optional(),
  /** v8: whether this computer answers WebRTC offers (`direct.rtcOffer`); absent = no. */
  directRtc: z.boolean().optional(),
  /**
   * Whether this computer enforces a direct grant's absolute `notAfter` (shared/direct.ts)
   * — ending the grant and its connections at that wall-clock time however late the grant
   * arrived. Absent = no: a hub that must bound a grant absolutely (IdP-role deadlines)
   * offers such a computer no direct link (the relay is always correct).
   */
  directNotAfter: z.boolean().optional(),
  /** Whether it answers `direct.extend` (shared/direct.ts). Absent = no: renewals re-send
   *  `direct.grant`. */
  directExtend: z.boolean().optional()
})
export type HelloParams = z.infer<typeof helloParamsSchema>

export const helloResultSchema = z.object({
  computerId: z.string().min(1),
  /** The hub's protocol version (v3+). Absent = an older hub; the computer refuses it. */
  protocolVersion: z.number().int().positive().optional(),
  /** See `enrollResultSchema`. */
  ptyDataBackpressure: z.boolean().optional()
})
export type HelloResult = z.infer<typeof helloResultSchema>

export const computerHealthSchema = z.object({
  sampledAt: z.number().int().nonnegative(),
  memoryTotal: z.number().int().positive(),
  memoryAvailable: z.number().int().nonnegative(),
  memoryPressure: z.number().min(0).max(100).nullable(),
  cpuPercent: z.number().min(0).max(100).nullable(),
  pressure: z.boolean(),
  live: z.number().int().nonnegative(),
  hibernated: z.number().int().nonnegative(),
  queued: z.number().int().nonnegative(),
  warm: z.number().int().nonnegative(),
  cap: z.number().int().positive(),
  /**
   * Whether the computer acts on this report (holds starts, hibernates chats) or
   * only measures it: the desktop app's own computer unless it opts in. Absent
   * from computers before it existed, which all managed memory.
   */
  managed: z.boolean().optional(),
  /**
   * How many warm agents this computer allows (`agentResources.warmPoolSize`), across
   * every hub it serves. `null` = no limit (an unmanaged computer). Absent = a
   * computer from before the report: its limit is unknown until it refuses one.
   */
  warmPoolSize: z.number().int().nonnegative().nullable().optional(),
  /** Warm agents holding or waiting for a pool slot right now, across every hub. */
  warmPoolUsed: z.number().int().nonnegative().optional(),
  oomIsolation: z.boolean()
})
export type ComputerHealth = z.infer<typeof computerHealthSchema>

export function parseComputerHealth(json: string | null | undefined): ComputerHealth | undefined {
  if (!json) return undefined
  try {
    return computerHealthSchema.safeParse(JSON.parse(json)).data
  } catch {
    return undefined
  }
}

/**
 * Why a computer wants to hibernate an idle chat:
 *  - `pressure` — memory pressure or the live-agent cap (the computer's own
 *    `agentResources`); the hub checks ownership and pinned tasks.
 *  - `idle` — the hub's idle-close setting (`chat.idlePolicy`); the hub ALSO
 *    re-checks that the setting is still on, that `idleForMs` is past its current
 *    window, and that nobody engaged with the task inside it.
 * Optional on the wire: a computer from before idle-close sends neither, and is
 * read as `pressure` — the only reason it ever had.
 */
export const chatHibernateReasonSchema = z.enum(['idle', 'pressure'])
export type ChatHibernateReason = z.infer<typeof chatHibernateReasonSchema>

export const chatHibernateCheckParamsSchema = z.object({
  tabId: z.string().min(1).max(512),
  reason: chatHibernateReasonSchema.optional(),
  /** How long the chat has been idle on the computer's clock (a duration, so clock skew cannot matter). */
  idleForMs: z.number().nonnegative().optional()
})

/** What the hub is asked to decide for one `chat.hibernateCheck` (params without the tab). */
export interface ChatHibernateCheck {
  reason: ChatHibernateReason
  idleForMs?: number
}

/**
 * `chat.idlePolicy` (computer → hub, no params): the hub's idle-close window — the
 * user's "Close idle agents" setting — for chats this computer runs for it.
 * `null` = off. The computer asks on its idle sweep, so a changed setting reaches it
 * within one sweep and a reconnect needs no resend. A hub from before idle-close
 * answers method-not-found, which the computer reads as off.
 */
export const chatIdlePolicyResultSchema = z.object({
  idleCloseMs: z.number().int().positive().nullable()
})
export type ChatIdlePolicyResult = z.infer<typeof chatIdlePolicyResultSchema>

/**
 * `agentHook.stopDecision` / `agentHook.nudgeDecision` (computer → hub): RETIRED with
 * report enforcement (the report-before-you-stop gate and the mid-turn report nudge).
 * A computer from before the retirement still asks on an agent's Stop / PostToolUse
 * hook (with `{ hook, turnAgeMs }`), so the hub still answers both, always with
 * nothing to hand the agent: {@link AGENT_STOP_ALLOW} (let it stop) and
 * {@link AGENT_NUDGE_NONE} (no reminder; ask again no sooner than a day later). A
 * current computer never asks. Keep both methods answered while such computers exist.
 */
export const agentStopDecisionResultSchema = z.object({
  output: z.object({ decision: z.literal('block'), reason: z.string().min(1).max(2000) }).nullable()
})
export type AgentStopDecisionResult = z.infer<typeof agentStopDecisionResultSchema>
export const AGENT_STOP_ALLOW: AgentStopDecisionResult = { output: null }

export const agentNudgeDecisionResultSchema = z.object({
  output: z
    .object({
      hookSpecificOutput: z.object({
        hookEventName: z.literal('PostToolUse'),
        additionalContext: z.string().min(1).max(2000)
      })
    })
    .nullable(),
  recheckInMs: z.number().int().nonnegative().max(86_400_000)
})
export type AgentNudgeDecisionResult = z.infer<typeof agentNudgeDecisionResultSchema>
export const AGENT_NUDGE_NONE: AgentNudgeDecisionResult = { output: null, recheckInMs: 86_400_000 }

/** Liveness probe; also lets the computer detect an unresponsive hub. */
export const heartbeatParamsSchema = z.object({
  /** Sender wall-clock ms, for skew diagnostics. */
  ts: z.number().optional(),
  health: computerHealthSchema.optional()
})
export type HeartbeatParams = z.infer<typeof heartbeatParamsSchema>

export const heartbeatResultSchema = z.object({
  ts: z.number()
})
export type HeartbeatResult = z.infer<typeof heartbeatResultSchema>

// ---------------------------------------------------------------------------
// computer → hub notifications
// ---------------------------------------------------------------------------

export const ComputerNotificationMethods = {
  ptyData: 'pty.data',
  ptyExit: 'pty.exit',
  procData: 'proc.data',
  procExit: 'proc.exit',
  event: 'event',
  fsChange: 'fs.change'
} as const

export const ptyDataParamsSchema = z.object({
  sessionId: z.string().min(1),
  spawnId: z.string().min(1).optional(),
  /** Monotonic per-session sequence number, preserved end-to-end. */
  seq: z.number().int().nonnegative(),
  data: z.string()
})
export type PtyDataParams = z.infer<typeof ptyDataParamsSchema>

/**
 * A string a computer reports about its sessions (titles, prompt text, ids, URLs,
 * error text, exit signals) — kept in the hub's state and DB, so bounded. Cut, not
 * rejected: an oversized title must not drop the state signal carrying it.
 */
const bounded = (max: number) => z.string().transform((v) => (v.length > max ? v.slice(0, max) : v))
const boundedNonEmpty = (max: number) =>
  z
    .string()
    .min(1)
    .transform((v) => (v.length > max ? v.slice(0, max) : v))
const SIGNAL_TEXT_MAX = 16 * 1024
const SIGNAL_TITLE_MAX = 1024
const SIGNAL_ID_MAX = 256
const SIGNAL_URL_MAX = 2048
const SIGNAL_URLS_MAX = 32
const EXIT_SIGNAL_MAX = 64
const devServerUrlsSchema = z
  .array(boundedNonEmpty(SIGNAL_URL_MAX))
  .transform((urls) => urls.slice(0, SIGNAL_URLS_MAX))

export const ptyExitParamsSchema = z.object({
  sessionId: z.string().min(1),
  spawnId: z.string().min(1).optional(),
  exitCode: z.number().int().nullable(),
  signal: bounded(EXIT_SIGNAL_MAX).nullable().optional(),
  /**
   * A lifecycle cause the code cannot carry — today `startup-timeout`: the
   * computer killed a session that produced no output within the spawn's
   * `startupTimeoutMs`. Absent on an ordinary exit (and from older computers).
   */
  reason: z.string().min(1).optional()
})
export type PtyExitParams = z.infer<typeof ptyExitParamsSchema>

/** Generic computer-side event (agent lifecycle, diagnostics, …). */
export const computerEventParamsSchema = z.object({
  name: z.string().min(1),
  payload: z.unknown().optional()
})
export type ComputerEventParams = z.infer<typeof computerEventParamsSchema>

/**
 * `ComputerEventParams.name` for a relayed agent lifecycle hook. A computer-routed
 * pty posts its hook to the computer's OWN loopback `/api/agent-hook`, and the
 * computer forwards the raw envelope to the hub as a generic `event` with THIS
 * name. Shared wire contract: the computer emits it, the hub matches on it.
 */
export const AGENT_HOOK_EVENT_NAME = 'agent-hook'

/**
 * `ComputerEventParams.name` for agent reports the computer derived from a hook
 * (docs/plans/spaces-and-views.md, phase 1): Claude's TodoWrite becomes todos, its
 * AskUserQuestion an ask (answered when the tool returns). Tool inputs never leave the
 * computer as hooks (`sanitizeAgentHook`); only these reports do. Payload:
 * `{ taskId, agentId, reports }`, each report a `ReportInput` the hub validates.
 */
export const AGENT_REPORTS_EVENT_NAME = 'agent-reports'

/**
 * `ComputerEventParams.name` for task findings the computer derived from a hook
 * (`@slayzone/task-contracts` findings.ts): a PR the agent opened with `gh pr create`.
 * The command and its output never leave the computer; only the finding does. Payload:
 * `{ taskId, findings }`, each a `FindingInput` the hub validates.
 */
export const AGENT_FINDINGS_EVENT_NAME = 'agent-findings'

/**
 * The computer's own statement on a relayed `agent-hook` event's payload: the hook
 * came from a WARM (pre-booted, not yet adopted) agent this computer holds or held,
 * keyed by its `warmId`. The hub may have forgotten that agent — it drops its handle
 * before the kill, and a restart forgets the whole pool — and drops such a hook
 * quietly rather than as a refused access (agent-hook-owner.ts). Set only by the
 * relaying computer, never taken from the agent's envelope.
 */
export const agentHookFromWarmSchema = z.object({ warmId: z.string().min(1).max(200) })
export type AgentHookFromWarm = z.infer<typeof agentHookFromWarmSchema>

/**
 * `ComputerEventParams.name` for what a pty's output SAYS, detected on the computer
 * (`@slayzone/terminal/pty-detection` `PtyOutputDetector`): activity, an honored
 * error, a prompt, the OSC title, first-seen dev-server URLs, a conversation id.
 * Sent only for a session the hub spawned with `detection` and the computer acked
 * (`detection: true`); the hub's state machine mirrors it instead of parsing output.
 * A generic `event` rather than a new notification method, so an older hub (which
 * would drop the connection on an unknown method) is unaffected — it never asks.
 */
export const PTY_SIGNAL_EVENT_NAME = 'pty-signal'

/**
 * `ComputerEventParams.name` for what a stdin write a client sent STRAIGHT to the
 * computer meant (v8, docs/direct-link.md): `analyzePtyInput`'s facts, so the hub
 * applies the same effects it applies to a write it relayed itself — the turn
 * tracker's submitted prompt, the attention mark, a TUI's flip to running. Only
 * writes that submit or press Esc are reported; plain typing is not.
 */
export const PTY_INPUT_EVENT_NAME = 'pty-input'

/**
 * `ComputerEventParams.name` for a chat command a client sent STRAIGHT to the
 * computer (v8, docs/direct-link.md). The hub then does what it does after any chat
 * command it relayed: drain the conversation's metadata, so its records stay current.
 */
export const CHAT_DIRECT_WRITE_EVENT_NAME = 'chat-direct-write'

export const chatDirectWritePayloadSchema = z.object({
  tabId: z.string().min(1),
  conversationId: z.string().min(1),
  epoch: z.number().int().nonnegative(),
  method: z.string().min(1).max(100)
})
export type ChatDirectWritePayload = z.infer<typeof chatDirectWritePayloadSchema>

/**
 * `ComputerEventParams.name` for a stall of the computer's own main thread
 * (`@slayzone/platform/event-loop-stall`), reported once it runs again. A frozen
 * computer misses hub heartbeats and is dropped; on 2026-11-14 such stalls were
 * only inferable from gaps in its request log. Diagnostic only: the hub records it
 * (`computer.event_loop_stall`). A generic `event`, so an older hub ignores it.
 */
export const COMPUTER_EVENT_LOOP_STALL_EVENT_NAME = 'event-loop-stall'

/** Cut, not rejected: an oversized sample must not drop the measurement. */
const cutArray = <T extends z.ZodTypeAny>(item: T, max: number) =>
  z.array(item).transform((items) => items.slice(0, max))
const stallProcessSchema = z.object({
  pid: z.number().int(),
  elapsed: bounded(32),
  /** Executable name only — never arguments (a shell's `-c` carries an agent's prompt). */
  command: bounded(64)
})
const stallTopCpuProcessSchema = z.object({
  pid: z.number().int(),
  cpuPct: z.number(),
  command: bounded(64)
})

/** Payload of {@link COMPUTER_EVENT_LOOP_STALL_EVENT_NAME}: the sampler's `EventLoopStall`,
 *  bounded, with process commands reduced to executable names. */
export const computerEventLoopStallPayloadSchema = z.object({
  startedAt: z.number(),
  durationMs: z.number().nonnegative(),
  mainThreadCpuMs: z.number().nullable(),
  processCpuMs: z.number(),
  gcMs: z.number(),
  machineCpuBusyPct: z.number().nullable(),
  stacks: cutArray(z.object({ atMs: z.number(), frames: cutArray(bounded(512), 20) }), 5),
  children: cutArray(
    z.object({ atMs: z.number(), processes: cutArray(stallProcessSchema, 64) }),
    5
  ),
  topCpu: cutArray(
    z.object({ atMs: z.number(), processes: cutArray(stallTopCpuProcessSchema, 5) }),
    5
  ).optional(),
  /** Earlier reports the computer could not deliver (hub away, outbox full). */
  dropped: z.number().int().nonnegative().optional(),
  // FU5: the detector's verdict and its evidence (platform `event-loop-stall`). Absent
  // from an older computer's reports.
  verdict: z.enum(['busy', 'starved', 'blocked']).optional(),
  loadAvg1: z.number().nonnegative().nullable().optional(),
  cpuCount: z.number().int().positive().optional(),
  majorPageFaults: z.number().int().nonnegative().optional(),
  voluntaryCtxSwitches: z.number().int().nonnegative().optional(),
  involuntaryCtxSwitches: z.number().int().nonnegative().optional()
})
export type ComputerEventLoopStallPayload = z.infer<typeof computerEventLoopStallPayloadSchema>

export const ptyInputPayloadSchema = z.object({
  sessionId: z.string().min(1),
  spawnId: z.string().min(1).optional(),
  /** The submitted line (Enter bytes included), or null when nothing was submitted. */
  submitted: z.string().max(70_000).nullable(),
  esc: z.boolean(),
  statusCommand: z.boolean(),
  /** The write carried ^C / ^D (the user may be ending the agent). Absent = no, or an
   *  older computer. */
  interrupt: z.boolean().optional()
})
export type PtyInputPayload = z.infer<typeof ptyInputPayloadSchema>

/** The hub's terminal theme: what the computer answers OSC colour queries with. */
export const ptyThemeSchema = z.object({
  foreground: z.string().min(1).max(64),
  background: z.string().min(1).max(64),
  cursor: z.string().min(1).max(64),
  /** ANSI palette 0-15 as displayed; absent → xterm defaults. */
  ansi: z.array(z.string().min(1).max(64)).max(16).optional()
})
export type PtyTheme = z.infer<typeof ptyThemeSchema>

/**
 * Run the pty's OUTPUT PIPELINE on the computer: answer timing-critical terminal
 * queries (with `theme`), detect what the output says (`pty-signal`), filter what is
 * buffered and streamed. The hub then neither answers, filters nor parses it.
 */
export const ptyDetectionParamsSchema = z.object({
  /** Terminal mode id (adapter selection, OSC-title policy). */
  mode: z.string().min(1),
  /** Adapter type override (custom modes). */
  type: z.string().min(1).optional(),
  /** User-defined shell-mode activity patterns. */
  patterns: z
    .object({
      working: z.string().nullable().optional(),
      error: z.string().nullable().optional()
    })
    .optional(),
  /** Spawned to resume a conversation: opens the stale-resume error window. */
  resuming: z.boolean(),
  /** The conversation being resumed (stale-resume disk check at exit). */
  resumeConversationId: z.string().min(1).optional(),
  /**
   * What the hub's spawn-time lookup (in ANY project dir — a session can move into a
   * worktree's) found for that transcript; the exit check uses it instead of looking
   * only beside the cwd. `unknown`: it could not tell (defer to the output scan).
   * Absent: not looked up — check this disk beside the cwd, as before.
   */
  resumeTranscript: z.enum(['found', 'missing', 'unknown']).optional(),
  /** Absent: xterm defaults until `pty.setTheme`. */
  theme: ptyThemeSchema.optional()
})
export type PtyDetectionParams = z.infer<typeof ptyDetectionParamsSchema>

const ptySignalErrorSchema = z.object({
  code: boundedNonEmpty(SIGNAL_ID_MAX),
  message: bounded(SIGNAL_TEXT_MAX),
  recoverable: z.boolean()
})

const ptySignalPromptSchema = z.object({
  type: z.enum(['permission', 'question', 'input']),
  text: bounded(SIGNAL_TEXT_MAX),
  position: z.number()
})

/**
 * What a piped session's output has said so far, as of now: the latest activity,
 * title, prompt (cleared by later working activity), every dev-server URL, the
 * conversation id, an error not yet recovered from. In `pty.list`, so a hub that
 * reattaches after a disconnect learns what it missed while away.
 */
export const ptyDetectedSnapshotSchema = z.object({
  activity: z.enum(['working', 'idle', 'unknown']).nullable(),
  title: bounded(SIGNAL_TITLE_MAX).nullable(),
  prompt: ptySignalPromptSchema.nullable(),
  devServerUrls: devServerUrlsSchema,
  conversationId: boundedNonEmpty(SIGNAL_ID_MAX).nullable(),
  error: ptySignalErrorSchema.nullable()
})
export type PtyDetectedSnapshot = z.infer<typeof ptyDetectedSnapshotSchema>

export const ptySignalPayloadSchema = z.object({
  sessionId: z.string().min(1),
  spawnId: z.string().min(1).optional(),
  /** Seq of the output chunk this came from; -1 for a timer-only signal. */
  seq: z.number().int(),
  activity: z.enum(['working', 'idle', 'unknown']).nullable(),
  /** The chunk counts as output for the silence (idle) clock. */
  refreshIdleClock: z.boolean(),
  /**
   * How long BEFORE this signal that output happened — set on a coalesced
   * idle-clock signal sent after its window, so the hub's clock reads the output's
   * time, not the signal's. Absent = now.
   */
  idleClockAgoMs: z.number().int().nonnegative().optional(),
  preview: z.string().max(200),
  error: ptySignalErrorSchema.nullable(),
  /**
   * Sent just before `pty.exit` of a resume that failed: why (the transcript is gone,
   * or the output said so). Recorded as the session's error for the exit overlay;
   * not a state transition. Absent on every other signal.
   */
  exitError: ptySignalErrorSchema.optional(),
  /** The session's first output: it started (sent even when nothing is relayed). */
  firstOutput: z.literal(true).optional(),
  suppressOutput: z.boolean(),
  prompt: ptySignalPromptSchema.nullable(),
  title: bounded(SIGNAL_TITLE_MAX).nullable(),
  devServerUrls: devServerUrlsSchema,
  conversationId: boundedNonEmpty(SIGNAL_ID_MAX).nullable()
})
export type PtySignalPayload = z.infer<typeof ptySignalPayloadSchema>

/**
 * Child-process output chunk (proc.spawn stream).
 *
 * SEQUENCED, like `pty.data`: `seq` is a per-session monotonic counter assigned
 * by the computer at emission, and the hub detects gaps + replays them via
 * `proc.getBufferSince`. This is not symmetry for its own sake — a chat agent's
 * stdout is an NDJSON protocol stream, so a single dropped or reordered chunk
 * desynchronizes the driver's request correlation irrecoverably (a torn line is
 * not recoverable by the reader). `stream` distinguishes stdout from stderr;
 * absent means stdout. Only the stdout stream is buffered/replayable — stderr is
 * diagnostic and delivered in arrival order.
 */
export const procDataParamsSchema = z.object({
  sessionId: z.string().min(1),
  /** Monotonic per-session sequence number for `stdout`. Absent on stderr. */
  seq: z.number().int().nonnegative().optional(),
  data: z.string(),
  stream: z.enum(['stdout', 'stderr']).optional(),
  /** The spawn attempt that produced this output; the hub drops a replaced attempt's. */
  spawnId: z.string().min(1).optional()
})
export type ProcDataParams = z.infer<typeof procDataParamsSchema>

/** Child process exited. Mirrors `pty.exit`. */
export const procExitParamsSchema = z.object({
  sessionId: z.string().min(1),
  exitCode: z.number().int().nullable(),
  signal: bounded(EXIT_SIGNAL_MAX).nullable().optional(),
  reason: z.string().min(1).optional(),
  /** The spawn attempt that exited. */
  spawnId: z.string().min(1).optional(),
  /** Why the process could not run (e.g. the OS refused to start it). */
  error: z.string().optional()
})
export type ProcExitParams = z.infer<typeof procExitParamsSchema>

/**
 * A watched file changed on the computer (file-editor panel).
 *
 * Correlated by `watchId`, which the HUB mints and passes to `fs.watchStart` —
 * not by `rootPath`. Two tasks can watch the same root on the same computer, and a
 * root-keyed stream could not tell their subscriptions apart on unsubscribe.
 * `relPath` is relative to the watched root, matching `FileWatchEvent` in
 * `@slayzone/file-editor/server`, which is what produces these events.
 */
export const fsChangeParamsSchema = z.object({
  watchId: z.string().min(1),
  type: z.enum(['changed', 'deleted']),
  relPath: z.string()
})
export type FsChangeParams = z.infer<typeof fsChangeParamsSchema>

export const computerNotificationSchemas = {
  [ComputerNotificationMethods.ptyData]: ptyDataParamsSchema,
  [ComputerNotificationMethods.ptyExit]: ptyExitParamsSchema,
  [ComputerNotificationMethods.procData]: procDataParamsSchema,
  [ComputerNotificationMethods.procExit]: procExitParamsSchema,
  [ComputerNotificationMethods.event]: computerEventParamsSchema,
  [ComputerNotificationMethods.fsChange]: fsChangeParamsSchema
} as const
export type ComputerNotificationMethod = keyof typeof computerNotificationSchemas

// ---------------------------------------------------------------------------
// hub → computer requests
// ---------------------------------------------------------------------------

export const HubToComputerMethods = {
  workspaceMove: 'workspace.move',
  /** Computer-owned structured chat runtime and history. */
  chatRequest: 'chat.request',
  workspaceChangesBegin: 'workspaceChanges.begin',
  workspaceChangesFinish: 'workspaceChanges.finish',
  workspaceChangesDiscard: 'workspaceChanges.discard',
  ptySpawn: 'pty.spawn',
  ptyKill: 'pty.kill',
  ptyResize: 'pty.resize',
  ptyWrite: 'pty.write',
  /** The hub's terminal theme changed; best-effort (an older computer has no pipeline). */
  ptySetTheme: 'pty.setTheme',
  ptyGetBufferSince: 'pty.getBufferSince',
  /** REPLAY into a fresh terminal (prelude after eviction) — a piped session's
   *  buffer is the only one, so the hub forwards its clients' reads here. */
  ptyGetReplay: 'pty.getReplay',
  ptyClearBuffer: 'pty.clearBuffer',
  /** Start/stop streaming a session's output (someone started/stopped watching it). */
  ptyRelay: 'pty.relay',
  /** Live (non-warm) sessions the computer still holds — drives reattach. */
  ptyList: 'pty.list',
  /** Move a session still waiting for an agent-start slot to the front (tab revealed). */
  ptyPrioritize: 'pty.prioritize',
  /** Which of claude's background jobs still have a live process under a session. */
  ptyBackgroundJobs: 'pty.backgroundJobs',
  /** Doctor's facts about this computer: node-pty install, the shell, agent binaries. */
  ptyDoctor: 'pty.doctor',
  /** Version of one agent CLI as a spawn here would run it — gates version-dependent launch flags. */
  ptyCliVersion: 'pty.cliVersion',
  /** A tab was deleted: forget its terminal's saved output (see computer pty-history). */
  ptyForget: 'pty.forget',
  // warm pool (pre-warmed agents live ON the computer — see server/warm-*)
  ptyWarmSpawn: 'pty.warmSpawn',
  ptyWarmAdopt: 'pty.warmAdopt',
  /**
   * Take over a live session as a new attempt (a restarted hub adopting what its
   * previous run left running) — no process starts or stops. See `ptyAdoptParamsSchema`.
   */
  ptyAdopt: 'pty.adopt',
  ptyWarmKill: 'pty.warmKill',
  ptyWarmList: 'pty.warmList',
  // git ops (routed WorktreeExecAdapters — see server/exec-proxies)
  gitIsGitRepo: 'git.isGitRepo',
  gitGetCurrentBranch: 'git.getCurrentBranch',
  gitCreateWorktree: 'git.createWorktree',
  gitRemoveWorktree: 'git.removeWorktree',
  gitRunWorktreeSetupScript: 'git.runWorktreeSetupScript',
  gitCopyIgnoredFiles: 'git.copyIgnoredFiles',
  /**
   * One git panel op by name (`@slayzone/worktrees` git op contract): the computer
   * validates `input` against the same contract and jails every path it names.
   */
  gitOp: 'git.op',
  /** Watch a checkout for the git panel; changes come back as `git-watch` events. */
  gitWatchStart: 'git.watchStart',
  gitWatchStop: 'git.watchStop',
  /** One agent-turn git op (`@slayzone/agent-turns/turn-git`): snapshot, filter, … */
  gitTurnOp: 'git.turnOp',
  // raw-fs ops (routed pathExists / removeArtifactDir seams)
  slayCheckConfigured: 'slay.checkConfigured',
  slaySetup: 'slay.setup',
  fsPathExists: 'fs.pathExists',
  fsRemoveDir: 'fs.removeDir',
  // workspace browse ops — ABSOLUTE paths inside the computer's allowedRoots, used
  // by the desktop's directory picker before any project/root exists.
  fsListRoots: 'fs.listRoots',
  fsListDir: 'fs.listDir',
  fsMkdir: 'fs.mkdir',
  // file-editor ops — ROOT-SCOPED (rootPath + a path relative to it), gitignore
  // aware. One-to-one with `@slayzone/file-editor/server`, which the computer
  // imports directly rather than reimplementing.
  fsReadDir: 'fs.readDir',
  fsReadFile: 'fs.readFile',
  /** One raw slice of a file (base64) — the hub streams previews from these. */
  fsReadBytes: 'fs.readBytes',
  fsWriteFile: 'fs.writeFile',
  fsCreateFile: 'fs.createFile',
  fsCreateDir: 'fs.createDir',
  fsRename: 'fs.rename',
  fsDelete: 'fs.delete',
  fsCopyIn: 'fs.copyIn',
  fsCopy: 'fs.copy',
  fsGitStatus: 'fs.gitStatus',
  fsSearchFiles: 'fs.searchFiles',
  fsListAllFiles: 'fs.listAllFiles',
  /** Whole-tree git repo discovery — one call, not one per directory. */
  fsDiscoverRepos: 'fs.discoverRepos',
  // file-editor watch lifecycle; changes stream back as `fs.change` notifications.
  fsWatchStart: 'fs.watchStart',
  fsWatchStop: 'fs.watchStop',
  // child-process ops (routed ProcessBackend + routed chat agents)
  procSpawn: 'proc.spawn',
  /** Move a chat agent's spawn still waiting for an agent-start slot to the front. */
  procPrioritize: 'proc.prioritize',
  procKill: 'proc.kill',
  procWrite: 'proc.write',
  procGetBufferSince: 'proc.getBufferSince',
  /** Live child processes the computer still holds — drives reattach. */
  procList: 'proc.list',
  /** cpu/memory + current title of background processes (the processes panel). */
  procStats: 'proc.stats',
  /** One shell command run to completion (automation actions) — see exec.run below. */
  execRun: 'exec.run',
  /** The AI-config ops' filesystem (instructions, skills, MCP) — see below. */
  agentConfigFs: 'agentConfig.fs',
  /** The agents' usage logs on the computer, parsed there from the hub's cursors. */
  usageCollect: 'usage.collect',
  /** The test panel's file scan, in a project folder on the computer. */
  testPanelScan: 'testPanel.scan',
  // project → path mapping. The COMPUTER owns where a project lives on its own
  // disk; the hub knows only which computer. See `project.resolvePath` below.
  projectResolvePath: 'project.resolvePath',
  projectSetPath: 'project.setPath',
  projectRelocate: 'project.relocate',
  /** The `origin` remote of the project's folder on the computer, to clone elsewhere. */
  projectOrigin: 'project.origin',
  /** Clone a repository into a folder on the computer and record it as the project's. */
  projectClone: 'project.clone',
  projectForgetPath: 'project.forgetPath',
  projectList: 'project.list',
  ping: 'ping',
  computerShutdown: 'computer.shutdown',
  /** Edit the computer's own path-jail (Settings → Computers). */
  computerSetAllowedRoots: 'computer.setAllowedRoots',
  /** Run `gh` on the computer (PR panel). One frame, not one per gh subcommand. */
  ghExec: 'gh.exec',
  /**
   * Run an ACCOUNT-LEVEL `gh api …` on the computer: about its GitHub account, not a
   * checkout (the review inbox's search across every repo). No cwd from the hub: it
   * runs in the computer's home folder, and only `gh api` is admitted.
   */
  ghAccount: 'gh.account',
  /**
   * Read the active branch of a Claude Code session file on the computer (a
   * resumed or handed-over conversation's history for the chat timeline). Only
   * that file: the path is built from the cwd and a uuid, nothing else.
   */
  claudeSessionRead: 'claudeSession.read',
  /**
   * Where Claude Code session files are on the computer, wherever the session's
   * folder moved to (EnterWorktree), and which folder to resume each one from.
   */
  claudeSessionLocate: 'claudeSession.locate',
  // direct client ↔ computer link (v8) — see ./direct
  /** Register one client capability (its hash only) before the client gets the token. */
  directGrant: 'direct.grant',
  /** Drop capabilities now (user disabled, computer revoked, task gone, epoch moved). */
  directRevoke: 'direct.revoke',
  /** After every (re)connect: keep only the grants the hub still holds. */
  directReset: 'direct.reset',
  /** Push back the end of live grants (a renewal: same grant, no new token). */
  directExtend: 'direct.extend',
  /** Answer a client's WebRTC offer for a registered grant (remote computers). */
  directRtcOffer: 'direct.rtcOffer'
} as const

/** Reserved method namespaces for future hub → computer exec commands. */
export const RESERVED_HUB_METHOD_PREFIXES = ['pty.', 'fs.', 'git.', 'proc.', 'project.'] as const

/** These requests can wait for memory or a live-agent slot before a process exists. */
export function mayWaitForAgentAdmission(method: string, params: unknown): boolean {
  if (method === HubToComputerMethods.ptyWarmSpawn) return true
  if (!params || typeof params !== 'object') return false
  if (method === HubToComputerMethods.procSpawn || method === HubToComputerMethods.ptySpawn)
    return (
      'admission' in params &&
      (params.admission === 'foreground' || params.admission === 'background')
    )
  if (
    method !== HubToComputerMethods.chatRequest ||
    !('kind' in params) ||
    params.kind !== 'invoke'
  )
    return false
  const value = 'value' in params ? params.value : undefined
  if (!value || typeof value !== 'object') return false
  return (
    'target' in value &&
    value.target === 'ops' &&
    'method' in value &&
    (value.method === 'start' || value.method === 'restart')
  )
}

/**
 * Idempotency key for ONE spawn attempt, minted by the hub.
 *
 * Why it exists: a `pty.spawn` / `proc.spawn` whose reply is lost to a dropped
 * socket has an UNKNOWN outcome — the computer may or may not have started it.
 * The hub settles that on reconnect against the computer's own list, and re-sends
 * the request if the computer holds nothing for it. The key makes that safe: a
 * repeat of the same attempt returns the process already running instead of
 * starting a second agent, and a session id that repeats (an agent tab reuses its
 * id on every restart) is never mistaken for a different attempt's process.
 *
 * Optional on the wire: an older hub sends none and gets the old replace-on-
 * respawn behavior.
 */
const spawnIdField = z.string().min(1).optional()
/** Most writes one `pty.write` batch carries (`more`), and their total characters. */
export const PTY_WRITE_BATCH_MAX_WRITES = 256
export const PTY_WRITE_BATCH_MAX_CHARS = 64 * 1024

/**
 * A session the computer reaped and still remembers (a tombstone), reported by
 * `pty.list` / `proc.list` so an exit that happened while the hub was away is
 * settled with its REAL code instead of a guess. Kept for a bounded window; see
 * the computer's handlers.
 */
export const exitedSessionSchema = z.object({
  sessionId: z.string().min(1),
  spawnId: spawnIdField,
  pid: z.number().int().optional(),
  exitCode: z.number().int().nullable(),
  signal: z.string().nullable(),
  reason: z.string().min(1).optional()
})
export type ExitedSession = z.infer<typeof exitedSessionSchema>

/**
 * Agent-start admission lane for a `pty.spawn`.
 *
 * Why it exists: an agent's first seconds are its most expensive (runtime load,
 * MCP startup, transcript replay on `--resume`). Restoring a workspace used to
 * start every open tab's agent at once, and that contention made each one take
 * ~10x longer to print anything — long enough to trip startup deadlines. With a
 * lane set, the computer starts the spawn through a small admission queue: a few
 * agent starts at a time, `foreground` (the tab the user is looking at) before
 * `background`. The spawn reply — and the startup deadline — wait for the slot.
 *
 * Absent: started at once, exactly as before (plain shells, recovery shells,
 * older hubs).
 */
export const ptySpawnAdmissionSchema = z.enum(['foreground', 'background'])
export type PtySpawnAdmission = z.infer<typeof ptySpawnAdmissionSchema>

export const ptySpawnParamsSchema = z
  .object({
    sessionId: z.string().min(1),
    /** Durable task identity, independent of a pooled session id. */
    taskId: z.string().min(1).optional(),
    spawnId: spawnIdField,
    admission: ptySpawnAdmissionSchema.optional(),
    /**
     * Arm a startup deadline ON THE COMPUTER: no output at all within this many
     * ms of the spawn ⇒ the computer kills it and reports `pty.exit` with
     * `reason: 'startup-timeout'`. The computer owns it because it is the only side
     * that sees the output directly — a hub judging silence across a socket
     * cannot tell "printed nothing" from "printed, not yet read by me". Absent:
     * no deadline here (an older hub runs its own).
     */
    startupTimeoutMs: z.number().int().positive().optional(),
    /**
     * Run output detection ON THE COMPUTER and report it as `pty-signal` events.
     * Absent: no detection here (an older hub parses the output itself).
     */
    detection: ptyDetectionParamsSchema.optional(),
    /**
     * This spawn CONTINUES the session's output: a recovery shell after the agent
     * exited. The computer reuses the reaped attempt's buffer (seq continues), appends
     * `preamble` (the hub's "agent exited" line) and returns the seq it reached, so
     * the session keeps ONE scrollback across the process change. Absent from an
     * older hub; an older computer ignores it and starts fresh.
     */
    /**
     * Stream this session's output to the hub (`pty.data`) — `false`: only while the
     * hub asks (`pty.relay`), because nobody is watching it. Output is buffered and
     * detected either way. Absent (an older hub): always streamed.
     */
    relay: z.boolean().optional(),
    /**
     * A FIRST spawn of this session id by this hub run: if the computer already runs
     * a live session under the id (a previous hub run left it — hub processes restart,
     * computers keep their ptys), take that process over as this attempt instead of
     * replacing it, when it runs detection as `mode`. The reply then carries
     * `adopted`; otherwise (`replacedLive` says why) it is replaced as before. An
     * older computer ignores it and replaces.
     */
    adoptLive: z
      .object({
        mode: z.string().min(1).max(200).optional()
      })
      .optional(),
    carryOutput: z
      .object({
        /** The exited attempt whose buffer continues; absent = it is long gone. */
        fromSpawnId: z.string().min(1).optional(),
        preamble: z.string().max(4096),
        /**
         * The highest seq the hub saw for this session. With no buffer to continue (the
         * tombstone is gone), the new one starts after it: a fresh buffer at 0 was
         * below what the terminal had shown, and its output was dropped (M2).
         */
        afterSeq: z.number().int().min(-1).optional()
      })
      .optional(),
    command: z.string().min(1),
    args: z.array(z.string()).optional(),
    /** New computers resolve their own login shell; command/args remain for older peers. */
    computerShell: z.boolean().optional(),
    computerShellCommand: z.string().optional(),
    /**
     * Absolute cwd. Optional now: when absent the COMPUTER resolves it from
     * `projectId` against its own `project.*` mapping, because the hub cannot —
     * it held one path column naming a directory on a machine it does not own.
     *
     * Still sent, and authoritative when it is, for the two cases where the path
     * is not a hub guess: a worktree the computer itself created, and an explicit
     * `task.base_dir` override.
     */
    cwd: z.string().min(1).optional(),
    /** Lets the computer resolve its own cwd when `cwd` is absent. */
    projectId: z.string().min(1).optional(),
    env: z.record(z.string(), z.string()).optional(),
    cols: z.number().int().positive().optional(),
    rows: z.number().int().positive().optional()
  })
  // Neither one means a spawn with nowhere to run. Refuse at the schema rather
  // than landing an agent in the computer's launch directory, which is the kind of
  // silent wrong-cwd this whole change exists to remove.
  .refine((p) => p.cwd !== undefined || p.projectId !== undefined, {
    message: 'pty.spawn needs either cwd or projectId'
  })
export type PtySpawnParams = z.infer<typeof ptySpawnParamsSchema>

/** Only task/agent identity and validated appearance hints reach a computer PTY. */
export const HUB_PTY_ENV_KEYS = [
  'SLAYZONE_TASK_ID',
  'SLAYZONE_PROJECT_ID',
  'SLAYZONE_AGENT_ID',
  'SLAYZONE_AGENT_HOOK_CONTEXT'
] as const

export function pickHubPtyEnv(env?: Record<string, string>): Record<string, string> {
  const picked: Record<string, string> = {}
  for (const key of HUB_PTY_ENV_KEYS) {
    if (env?.[key] !== undefined) picked[key] = env[key]
  }
  if (env?.TERM_BACKGROUND === 'dark' || env?.TERM_BACKGROUND === 'light') {
    picked.TERM_BACKGROUND = env.TERM_BACKGROUND
    picked.COLORFGBG = env.TERM_BACKGROUND === 'dark' ? '15;0' : '0;15'
  }
  return picked
}

export const ptySpawnResultSchema = z.object({
  pid: z.number().int(),
  /** The computer armed the requested `startupTimeoutMs`. Absent from a computer
   *  that predates computer-side deadlines — the hub then keeps its own. */
  startupDeadline: z.literal(true).optional(),
  /** The computer runs the requested `detection`. Absent from a computer (or a
   *  retained session host) that predates it — the hub then detects itself. */
  detection: z.literal(true).optional(),
  /** With `carryOutput`: the highest seq already in the continued buffer. */
  seq: z.number().int().optional(),
  /**
   * With `adoptLive`: the computer took the session it was running over as this
   * attempt — no process started. `seq` is its highest seq (output up to it is the
   * session's scrollback, read by replay), `detected` its settled detection.
   */
  adopted: z
    .object({
      seq: z.number().int(),
      detected: ptyDetectedSnapshotSchema.optional()
    })
    .optional(),
  /**
   * With `adoptLive`: a live session under the id was replaced instead of taken over
   * (the attempt it was, and why — e.g. `mode-mismatch`, `no-detection`).
   */
  replacedLive: z
    .object({
      spawnId: z.string().min(1).optional(),
      reason: z.string().min(1).max(64)
    })
    .optional()
})
export type PtySpawnResult = z.infer<typeof ptySpawnResultSchema>

/**
 * Take over a session the computer runs as a new attempt: the restarted hub adopting
 * what its previous run left running. Nothing starts or stops; from here on the
 * process answers to `spawnId` (writes, kills, its output and signals carry it). Only
 * the exact listed attempt (`fromSpawnId`), only one running detection (the hub
 * mirrors signals, it parses nothing), only as `mode` when given. Refused otherwise.
 */
export const ptyAdoptParamsSchema = z.object({
  sessionId: z.string().min(1),
  /** The new attempt key the process answers to from now on. */
  spawnId: z.string().min(1),
  /** The attempt `pty.list` named: a different (or no) process under the id is refused. */
  fromSpawnId: z.string().min(1),
  taskId: z.string().min(1).optional(),
  /** Refused unless the session's detection runs as this mode. */
  mode: z.string().min(1).max(200).optional(),
  /** See `pty.spawn` `relay`. */
  relay: z.boolean().optional()
})
export type PtyAdoptParams = z.infer<typeof ptyAdoptParamsSchema>

export const ptyAdoptResultSchema = z.object({
  pid: z.number().int(),
  /** Its highest seq: everything up to it is scrollback, read by replay. */
  seq: z.number().int(),
  detection: z.literal(true),
  detected: ptyDetectedSnapshotSchema.optional()
})
export type PtyAdoptResult = z.infer<typeof ptyAdoptResultSchema>

export const ptyKillParamsSchema = z.object({
  sessionId: z.string().min(1),
  spawnId: spawnIdField,
  signal: z.string().optional()
})
export type PtyKillParams = z.infer<typeof ptyKillParamsSchema>

export const ptyKillResultSchema = z.object({
  ok: z.literal(true),
  /**
   * Whether the named attempt was running here and is now stopped. False: nothing
   * matched (it exited, or another attempt took the process over). Absent from older
   * computers — the hub then re-lists to find out.
   */
  killed: z.boolean().optional()
})
export type PtyKillResult = z.infer<typeof ptyKillResultSchema>

/**
 * The user is now looking at this session: if its spawn is still waiting for an
 * agent-start slot, start it next. A no-op (`queued: false`) for a session that
 * already started, never existed, or a spawn sent without `admission`.
 */
export const ptyPrioritizeParamsSchema = z.object({
  sessionId: z.string().min(1),
  spawnId: spawnIdField
})
export type PtyPrioritizeParams = z.infer<typeof ptyPrioritizeParamsSchema>

export const ptyPrioritizeResultSchema = z.object({
  ok: z.literal(true),
  queued: z.boolean()
})
export type PtyPrioritizeResult = z.infer<typeof ptyPrioritizeResultSchema>

/**
 * Someone is waiting on this chat agent now (its tab was revealed, or a message was
 * sent): if its `proc.spawn` is still waiting for an agent-start slot, start it next.
 * A no-op (`queued: false`) for a process that already started or never queued.
 */
export const procPrioritizeParamsSchema = z.object({
  sessionId: z.string().min(1)
})
export type ProcPrioritizeParams = z.infer<typeof procPrioritizeParamsSchema>

export const procPrioritizeResultSchema = ptyPrioritizeResultSchema
export type ProcPrioritizeResult = z.infer<typeof procPrioritizeResultSchema>

/**
 * Which of a claude session's background jobs (`Bash` run_in_background /
 * auto-backgrounded, `Monitor`) still have a live process. Claude fires no hook
 * when a job exits on its own, so the hub asks the computer that owns the process
 * tree. `kind` picks how a job is recognised (see computer/background-jobs.ts).
 */
export const ptyBackgroundJobsParamsSchema = z.object({
  sessionId: z.string().min(1),
  spawnId: spawnIdField,
  jobs: z
    .array(
      z.object({
        id: z.string().min(1),
        kind: z.enum(['shell', 'monitor']),
        command: z.string().nullable()
      })
    )
    .max(256)
})
export type PtyBackgroundJobsParams = z.infer<typeof ptyBackgroundJobsParamsSchema>

/** `supported: false` — the computer can't inspect processes on its platform;
 *  the hub then treats every job as finished rather than show one forever.
 *  `alive` is empty for a session the computer no longer holds.
 *  `listening`: job id → TCP ports in LISTEN state under that job's own process
 *  subtree (sorted, deduped), only for alive jobs that have any. Absent from an
 *  older computer = no ports known. */
export const ptyBackgroundJobsResultSchema = z.object({
  ok: z.literal(true),
  supported: z.boolean(),
  alive: z.array(z.string()),
  listening: z.record(z.string(), z.array(z.number().int().min(1).max(65535))).optional()
})
export type PtyBackgroundJobsResult = z.infer<typeof ptyBackgroundJobsResultSchema>

/**
 * Doctor's facts about THIS computer — the machine an agent starts on, so the only
 * one whose disk can answer:
 *  - `problems`: why node-pty can't start ptys here, each with a fix (an install
 *    whose scripts never ran leaves `spawn-helper` non-executable and every spawn
 *    fails with only "posix_spawnp failed." — `@slayzone/platform/node-pty-install`).
 *    Empty: the install is usable.
 *  - `shellExists`: the shell the hub will ask this computer to spawn is here.
 *  - `binaries`: where each agent binary resolves on this computer's PATH (the
 *    login-shell PATH it adopted at boot); `path: null` when it doesn't.
 */
export const ptyDoctorParamsSchema = z
  .object({
    shell: z.string().min(1).max(4096),
    /** Plain command names only (`claude`, `cursor-agent`), never paths or syntax. */
    binaries: z
      .array(
        z
          .string()
          .min(1)
          .max(128)
          .regex(/^[A-Za-z0-9][A-Za-z0-9._+-]*$/)
      )
      .max(16)
  })
  .strict()
export type PtyDoctorParams = z.infer<typeof ptyDoctorParamsSchema>

export const ptyDoctorResultSchema = z.object({
  ok: z.literal(true),
  problems: z.array(z.object({ check: z.string(), detail: z.string(), fix: z.string() })),
  shellExists: z.boolean(),
  binaries: z.array(z.object({ binary: z.string(), path: z.string().nullable() }))
})
export type PtyDoctorResult = z.infer<typeof ptyDoctorResultSchema>

/**
 * `pty.cliVersion` — the version of one agent CLI on this computer, as the binary a
 * spawn here would run (spawn PATH, bin override dir first) reports it via
 * `--version`. The hub gates launch flags a CLI only knows from some release on
 * (codex `--no-daemon`): an older CLI rejects an unknown flag and exits.
 *  - `version`: the first `major.minor[.patch]` in that output; null when the binary
 *    isn't on PATH, fails, or prints no version.
 */
export const ptyCliVersionParamsSchema = z
  .object({
    /** Plain command name only (`codex`), never a path or syntax. */
    binary: z
      .string()
      .min(1)
      .max(128)
      .regex(/^[A-Za-z0-9][A-Za-z0-9._+-]*$/)
  })
  .strict()
export type PtyCliVersionParams = z.infer<typeof ptyCliVersionParamsSchema>

export const ptyCliVersionResultSchema = z.object({
  ok: z.literal(true),
  version: z.string().nullable()
})
export type PtyCliVersionResult = z.infer<typeof ptyCliVersionResultSchema>

/**
 * `pty.forget` — the hub deleted the tab `sessionId` runs in: the computer deletes
 * the output it saved for it (live or not — a tab deleted after a restart has no
 * process). Best-effort; a computer offline then sweeps it by age.
 */
export const ptyForgetParamsSchema = z
  .object({
    sessionId: z.string().min(1).max(512),
    taskId: z.string().min(1).max(128)
  })
  .strict()
export type PtyForgetParams = z.infer<typeof ptyForgetParamsSchema>

export const ptyResizeParamsSchema = z.object({
  sessionId: z.string().min(1),
  spawnId: spawnIdField,
  cols: z.number().int().positive(),
  rows: z.number().int().positive()
})
export type PtyResizeParams = z.infer<typeof ptyResizeParamsSchema>

export const ptyWriteParamsSchema = z.object({
  sessionId: z.string().min(1),
  spawnId: spawnIdField,
  data: z.string(),
  /**
   * A client's id for this write (docs/direct-link.md). The computer applies an id
   * once, whichever path brought it (a direct write that was late is also sent
   * through the hub), and reports its input facts itself (`pty-input`), as for a
   * direct write. Absent (an older client, or the hub's own writes): written as is.
   */
  writeId: z.string().min(1).max(100).optional(),
  /** This write submits the mode's session-id command (`/status`): watch the output
   *  for a conversation id. Ignored for a session without detection. */
  watchConversationId: z.literal(true).optional(),
  /**
   * Writes queued behind this one, applied right after it in order, each with its own
   * id (a batch: `request-order.ts`). Sent only to a computer that reports
   * `ptyWriteBatches`; an older one would drop the field.
   */
  more: z
    .array(z.object({ data: z.string(), writeId: z.string().min(1).max(100).optional() }))
    .max(PTY_WRITE_BATCH_MAX_WRITES)
    .optional()
})
export type PtyWriteParams = z.infer<typeof ptyWriteParamsSchema>

export const ptySetThemeParamsSchema = z.object({ theme: ptyThemeSchema })
export type PtySetThemeParams = z.infer<typeof ptySetThemeParamsSchema>

/** Replay buffered output with `seq > since.seq` (gap recovery on reconnect). */
export const ptyGetBufferSinceParamsSchema = z.object({
  sessionId: z.string().min(1),
  spawnId: spawnIdField,
  /**
   * Exclusive lower bound — frames with `seq > this` are replayed.
   *
   * MAY be -1, meaning "everything, including seq 0". The hub's gap detector
   * starts at `lastSeq = -1` (`exec-proxies.ts`) precisely so seq 0 is not eaten,
   * and it sends that value verbatim when the OPENING chunk is the one that went
   * missing. A `nonnegative()` bound here rejected exactly that request; the
   * rejection was swallowed by the caller's best-effort catch, so the session
   * silently lost its first output instead of recovering it — the very bug
   * starting at -1 exists to prevent. `procGetBufferSinceParamsSchema` already
   * allows it; these two must not drift.
   */
  seq: z.number().int()
})
export type PtyGetBufferSinceParams = z.infer<typeof ptyGetBufferSinceParamsSchema>

export const ptyGetBufferSinceResultSchema = z.object({
  frames: z.array(
    z.object({
      seq: z.number().int().nonnegative(),
      data: z.string()
    })
  )
})
export type PtyGetBufferSinceResult = z.infer<typeof ptyGetBufferSinceResultSchema>

export const ptyGetReplayParamsSchema = z.object({
  sessionId: z.string().min(1),
  spawnId: spawnIdField,
  /** Frames with `seq > afterSeq`; -1 = a cold attach (prelude after eviction). */
  afterSeq: z.number().int()
})
export type PtyGetReplayParams = z.infer<typeof ptyGetReplayParamsSchema>

export const ptyGetReplayResultSchema = z.object({
  chunks: z.array(z.object({ seq: z.number().int().nonnegative(), data: z.string() })),
  prelude: z.string(),
  /** Highest seq assigned; -1 when nothing (or not this attempt). */
  currentSeq: z.number().int()
})
export type PtyGetReplayResult = z.infer<typeof ptyGetReplayResultSchema>

export const ptyClearBufferParamsSchema = z.object({
  sessionId: z.string().min(1),
  spawnId: spawnIdField
})
export const ptyClearBufferResultSchema = z.object({
  /** The seq the cleared buffer had reached; -1 when there was nothing to clear. */
  clearedSeq: z.number().int()
})
export type PtyClearBufferResult = z.infer<typeof ptyClearBufferResultSchema>

export const ptyRelayParamsSchema = z.object({
  sessionId: z.string().min(1),
  spawnId: spawnIdField,
  on: z.boolean()
})
export const ptyRelayResultSchema = z.object({
  /** The highest seq assigned when relaying changed: live frames follow it. */
  seq: z.number().int()
})
export type PtyRelayResult = z.infer<typeof ptyRelayResultSchema>

/**
 * Live (non-warm) sessions the computer still holds. The computer is the AUTHORITY
 * on this — the hub's own registry is only a belief about it, and after a
 * dropped connection the two can disagree in both directions.
 *
 * `seq` is the highest seq the computer has assigned, so the hub can tell whether
 * it missed anything while detached and backfill via `pty.getBufferSince`.
 * Empty on a computer holding nothing, which is a legitimate answer, NOT an error:
 * it means every session really did exit while the hub was away.
 */
export const ptyListResultSchema = z.object({
  sessions: z.array(
    z.object({
      sessionId: z.string().min(1),
      /** The spawn attempt this process belongs to (absent from older computers). */
      spawnId: spawnIdField,
      pid: z.number().int(),
      /** Highest assigned seq; -1 when the session has emitted nothing yet. */
      seq: z.number().int(),
      /** The computer runs output detection for it (absent from older computers). */
      detection: z.literal(true).optional(),
      /** With `detection`: what it has detected so far. */
      detected: ptyDetectedSnapshotSchema.optional(),
      /**
       * With `detection`: the terminal mode it detects as (what the hub spawned or
       * adopted it as). A restarted hub adopts a session only into a tab of that mode.
       * Absent from older computers.
       */
      mode: z.string().min(1).max(200).optional(),
      /** With `detection`: when its process started (ms epoch). Absent from older computers. */
      startedAt: z.number().int().nonnegative().optional(),
      /** A later attempt took this process over (`pty.adopt` / `adoptLive`): no start of its own. */
      adopted: z.literal(true).optional()
    })
  ),
  /** Recently reaped sessions. Absent from older computers, which keep none. */
  exited: z.array(exitedSessionSchema).optional()
})
export type PtyListResult = z.infer<typeof ptyListResultSchema>

// ---------------------------------------------------------------------------
// hub → computer requests: warm pool
//
// A pre-warmed agent is an ORDINARY pty session on the computer, keyed by a
// `warmId` instead of a real `sessionId`. Adoption REKEYS that entry rather than
// spawning anything: the process, its pid and — critically — its RingBuffer and
// assigned seqs all carry over untouched, so `pty.getBufferSince` stays coherent
// across the adopt boundary. Replaying a seed into a fresh buffer instead would
// restart seq numbering under a stream the hub is already tracking.
//
// The computer owns the process; the hub owns the POLICY (which projects deserve a
// warm agent) and the `agent_sessions` rows. That split is why there is no
// "warm state" frame — the hub already knows what it asked for.
// ---------------------------------------------------------------------------

export const ptyWarmSpawnParamsSchema = z.object({
  /** Placeholder session key; becomes a real `sessionId` at adopt. */
  warmId: z.string().min(1),
  /**
   * The project the warm agent is pre-started for: its cwd must lie inside that
   * project's own folder on the computer (§9 Phase 7c).
   */
  projectId: z.string().min(1),
  command: z.string().min(1),
  args: z.array(z.string()).optional(),
  computerShell: z.boolean().optional(),
  cwd: z.string().min(1),
  env: z.record(z.string(), z.string()).optional(),
  cols: z.number().int().positive().optional(),
  rows: z.number().int().positive().optional(),
  /**
   * Written to the shell's stdin right after spawn, to `exec` the agent inside
   * it (the pre-boot). Optional: omitted ⇒ a bare warm shell, and the caller
   * execs at adopt instead.
   */
  postSpawnCommand: z.string().optional()
})
export type PtyWarmSpawnParams = z.infer<typeof ptyWarmSpawnParamsSchema>

export const ptyWarmSpawnResultSchema = z.object({
  pid: z.number().int()
})
export type PtyWarmSpawnResult = z.infer<typeof ptyWarmSpawnResultSchema>

/** Promote a warm session to a real one. Rekeys in place — no respawn. */
export const ptyWarmAdoptParamsSchema = z.object({
  warmId: z.string().min(1),
  taskId: z.string().min(1).optional(),
  sessionId: z.string().min(1),
  /** Start output detection for the adopted session (see `pty.spawn`). */
  detection: ptyDetectionParamsSchema.optional(),
  /** See `pty.spawn` `relay`. */
  relay: z.boolean().optional()
})
export type PtyWarmAdoptParams = z.infer<typeof ptyWarmAdoptParamsSchema>

export const ptyWarmAdoptResultSchema = z.object({
  pid: z.number().int(),
  /**
   * Everything the warm process emitted before adoption, and the seq it stopped
   * at. The hub seeds its own buffer with `data` and resumes gap detection from
   * `seq`, so the first post-adopt frame is contiguous with the pre-adopt ones.
   */
  data: z.string(),
  seq: z.number().int(),
  /** The computer runs the requested `detection` from here on. */
  detection: z.literal(true).optional(),
  /** With `detection`: what the warm output (the seed) said. */
  detected: ptyDetectedSnapshotSchema.optional()
})
export type PtyWarmAdoptResult = z.infer<typeof ptyWarmAdoptResultSchema>

export const ptyWarmKillParamsSchema = z.object({
  warmId: z.string().min(1)
})
export type PtyWarmKillParams = z.infer<typeof ptyWarmKillParamsSchema>

/**
 * Every warm session this computer still holds.
 *
 * Load-bearing on reconnect: warm agents are the computer's processes, so unlike
 * the old hub-local pool they SURVIVE a hub restart — and an unclaimed pre-booted
 * agent is a billable process with no owner. The hub reconciles against this list
 * when a computer (re)connects and kills what it no longer wants.
 */
export const ptyWarmListResultSchema = z.object({
  warms: z.array(
    z.object({
      warmId: z.string().min(1),
      cwd: z.string(),
      pid: z.number().int(),
      startedAt: z.number()
    })
  )
})
export type PtyWarmListResult = z.infer<typeof ptyWarmListResultSchema>

export const pingParamsSchema = z.object({
  ts: z.number().optional()
})
export type PingParams = z.infer<typeof pingParamsSchema>

export const pingResultSchema = z.object({
  ts: z.number()
})
export type PingResult = z.infer<typeof pingResultSchema>

/**
 * Replace the computer's `allowedRoots` path-jail, persisting to its
 * `computer.config.json` and applying without a restart.
 *
 * T-27: REFUSED (`refusedByComputer`) by every computer except the desktop app's
 * own supervised one dialing its loopback hub. Folder limits are a decision of
 * the device's user, made on the device (`slay computer roots`, or
 * `computer.config.json`), never pushed by a hub. The desktop's local computer
 * keeps accepting it because there the hub IS the local app (login off,
 * loopback, same user).
 *
 * Not a privilege grant: a hub that can `pty.spawn` already runs arbitrary
 * commands on the computer, so the jail is a safety rail against a mistaken path,
 * not a security boundary against the hub.
 */
export const computerSetAllowedRootsParamsSchema = z.object({
  /** Absolute paths. Replaces the current set wholesale. */
  roots: z.array(z.string().min(1))
})
export type ComputerSetAllowedRootsParams = z.infer<typeof computerSetAllowedRootsParamsSchema>

export const computerSetAllowedRootsResultSchema = z.object({
  /** The set actually applied, realpath-resolved and de-duplicated. */
  roots: z.array(z.string()),
  /** Requested roots that were dropped, with the reason (absent dir, relative). */
  rejected: z.array(z.object({ path: z.string(), reason: z.string() }))
})
export type ComputerSetAllowedRootsResult = z.infer<typeof computerSetAllowedRootsResultSchema>

// ---------------------------------------------------------------------------
// hub → computer requests: project → path mapping
//
// `projects.path` used to live on the hub: ONE column naming a directory the hub
// cannot see, on a machine it does not own. Two computers laying the same project
// out differently made the hub necessarily wrong about one of them, and a Windows
// computer does not even agree on the separator.
//
// So the hub knows WHAT a project is (id, name) and each computer knows WHERE it
// put that project. Every path is one the user pointed at: nothing here creates
// a checkout, so there is no second kind to distinguish.
// ---------------------------------------------------------------------------

export const projectResolvePathParamsSchema = z.object({
  projectId: z.string().min(1)
})
export type ProjectResolvePathParams = z.infer<typeof projectResolvePathParamsSchema>

/**
 * `path: null` = this computer has no checkout of that project.
 *
 * A real, actionable state — not an error. It is the honest answer the single
 * hub-side column could never give: it always had *a* path, even for a machine
 * that had never seen the project.
 */
export const projectResolvePathResultSchema = z.object({
  path: z.string().nullable(),
  /** False when the recorded path has since vanished from disk. */
  exists: z.boolean().optional()
})
export type ProjectResolvePathResult = z.infer<typeof projectResolvePathResultSchema>

export const projectSetPathParamsSchema = z.object({
  projectId: z.string().min(1),
  /** Absolute path ON THE COMPUTER. Must resolve inside `allowedRoots`. */
  path: z.string().min(1)
})
export type ProjectSetPathParams = z.infer<typeof projectSetPathParamsSchema>

export const projectRelocateParamsSchema = projectSetPathParamsSchema.extend({
  sourcePath: z.string(),
  mode: z.enum(['move', 'update']).default('move')
})
export type ProjectRelocateParams = z.infer<typeof projectRelocateParamsSchema>

export const projectOriginParamsSchema = z.object({ projectId: z.string().min(1) })
export const projectOriginResultSchema = z.object({ url: z.string().nullable() })
export type ProjectOriginResult = z.infer<typeof projectOriginResultSchema>

export const projectCloneParamsSchema = projectSetPathParamsSchema.extend({
  /** Clone source: a URL or path git accepts, never an option or `ext::` command. */
  url: z
    .string()
    .min(1)
    .max(4000)
    .refine((u) => !u.startsWith('-') && !u.includes('\0') && !/^ext::/i.test(u))
})
export type ProjectCloneParams = z.infer<typeof projectCloneParamsSchema>

export const projectSetPathResultSchema = z.object({
  /** The realpath-resolved path actually recorded. */
  path: z.string()
})
export type ProjectSetPathResult = z.infer<typeof projectSetPathResultSchema>

export const projectForgetPathParamsSchema = z.object({
  projectId: z.string().min(1)
})
export type ProjectForgetPathParams = z.infer<typeof projectForgetPathParamsSchema>

export const projectListParamsSchema = z.object({})
export type ProjectListParams = z.infer<typeof projectListParamsSchema>

export const projectListResultSchema = z.object({
  projects: z.array(
    z.object({
      projectId: z.string(),
      path: z.string(),
      exists: z.boolean()
    })
  )
})
export type ProjectListResult = z.infer<typeof projectListResultSchema>

/**
 * Run `gh` where the git work happens.
 *
 * ONE generic frame rather than one per subcommand. The hub already has a single
 * `spawnGh` chokepoint with eleven typed functions above it (`listOpenPrs`,
 * `createPr`, `getPrComments`, …); routing the chokepoint keeps that typing and
 * its parsing on the hub while the process runs on the computer. Eleven frames
 * would be eleven chances for the schema drift this contract has already paid
 * for four times.
 *
 * Why route it at all: `gh` authenticates as whoever owns the machine it runs on.
 * On the hub the PR panel spoke as the HUB while the agent pushed as the COMPUTER —
 * two identities for one repo, and only one of them had credentials.
 *
 * `args` is argv, never a shell string: a PR title or comment body is arbitrary
 * user text, and handing it to a shell would make quoting a security boundary.
 */
export const ghExecParamsSchema = z.object({
  args: z.array(z.string()),
  /** Repo directory. Passes the computer's allowedRoots jail. */
  cwd: z.string().min(1),
  timeoutMs: z.number().int().positive().optional(),
  /** Written to gh's stdin — used for a PR body, which can be long. */
  stdin: z.string().optional()
})
export type GhExecParams = z.infer<typeof ghExecParamsSchema>

/**
 * `gh.account`: an account-level `gh api …` (argv; the first word must be `api`). No
 * cwd — the computer runs it in its own home folder, outside every checkout, so no
 * repo command can be aimed at a folder through it. Answers {@link ghExecResultSchema}.
 */
export const ghAccountParamsSchema = z.object({
  args: z
    .array(z.string())
    .min(2)
    .refine((a) => a[0] === 'api', { message: 'gh.account runs only `gh api`' }),
  timeoutMs: z.number().int().positive().optional()
})
export type GhAccountParams = z.infer<typeof ghAccountParamsSchema>

export const ghExecResultSchema = z.object({
  /** Null when the process was killed by a signal or never started. */
  status: z.number().int().nullable(),
  stdout: z.string(),
  stderr: z.string()
})
export type GhExecResult = z.infer<typeof ghExecResultSchema>

/**
 * `claudeSession.read`: the newest records of a Claude Code conversation's
 * active branch (user / assistant / compaction records; the CLI's bookkeeping
 * records left out), oldest first. The cwd resolves as a spawn's does: `cwd`
 * when the hub knows it (a worktree, a base dir), else the project's checkout on
 * this computer.
 */
export const claudeSessionReadParamsSchema = z.object({
  cwd: z.string().min(1).optional(),
  projectId: z.string().min(1).optional(),
  sessionId: z.string().uuid(),
  /** Newest records to return at most. */
  maxRecords: z.number().int().positive().max(5000),
  /** Their total JSON size at most (large tool results are shortened first). */
  maxBytes: z
    .number()
    .int()
    .positive()
    .max(16 * 1024 * 1024)
})
export type ClaudeSessionReadParams = z.infer<typeof claudeSessionReadParamsSchema>

export const claudeSessionReadResultSchema = z.object({
  /** False: no session file for that id in that cwd's project dir. */
  found: z.boolean(),
  records: z.array(z.record(z.string(), z.unknown())),
  /** Older records of the branch that were not sent (the caps). */
  omitted: z.number().int().nonnegative()
})
export type ClaudeSessionReadResult = z.infer<typeof claudeSessionReadResultSchema>

/**
 * `claudeSession.locate`: for each session id, is its session file on this
 * computer (in any project dir — a session that used EnterWorktree keeps its file
 * under the worktree's), and which folder `claude --resume` should start in. The
 * hint folder resolves as a spawn's does (`cwd`, else the project's checkout);
 * neither is fine — ids are still found.
 */
export const claudeSessionLocateParamsSchema = z.object({
  cwd: z.string().min(1).optional(),
  projectId: z.string().min(1).optional(),
  sessionIds: z.array(z.string().min(1)).min(1).max(500)
})
export type ClaudeSessionLocateParams = z.infer<typeof claudeSessionLocateParamsSchema>

export const claudeSessionLocateResultSchema = z.object({
  /** One per requested id, in request order. */
  sessions: z.array(
    z.object({
      sessionId: z.string(),
      found: z.boolean(),
      /** A different folder to resume from (inside the jail), or null = the hint folder. */
      resumeCwd: z.string().nullable()
    })
  )
})
export type ClaudeSessionLocateResult = z.infer<typeof claudeSessionLocateResultSchema>

export const computerShutdownParamsSchema = z.object({
  reason: z.string().optional(),
  /** Grace period before the computer may hard-exit. */
  deadlineMs: z.number().int().nonnegative().optional()
})
export type ComputerShutdownParams = z.infer<typeof computerShutdownParamsSchema>

// ---------------------------------------------------------------------------
// hub → computer requests: git ops
//
// Param/result shapes mirror the task-domain `WorktreeExecAdapters` seam
// (narrowed to the arguments task ops actually pass); the hub-side routing
// adapters in `server/exec-proxies` forward each seam method to these frames.
// ---------------------------------------------------------------------------

/**
 * `git.op`: run one op of the git panel's shared contract on the computer. `op` and
 * `input` are validated THERE against `@slayzone/worktrees`' `gitOpsContract` (this
 * package cannot import it — it would cycle), so here they are opaque. `mutates` is
 * the hub's own declaration, read only by its audit log (writes are audited, the
 * panel's constant reads are not); the computer ignores it.
 */
export const gitOpParamsSchema = z.object({
  op: z.string().min(1),
  input: z.unknown(),
  mutates: z.boolean().optional()
})
export type GitOpParams = z.infer<typeof gitOpParamsSchema>
/** The op's own result, JSON as is; `null` for an op with no answer. */
export const gitOpResultSchema = z.object({ result: z.unknown() })
export type GitOpResult = z.infer<typeof gitOpResultSchema>

/**
 * `git.watchStart`: watch the checkout at `worktreePath` (its index, refs and tracked
 * files) for the git panel. `watchId` is HUB-minted and echoed on every report, so
 * two hubs' or two panels' watches of one checkout never cross.
 */
export const gitWatchStartParamsSchema = z.object({
  watchId: z.string().min(1),
  worktreePath: z.string().min(1)
})
export type GitWatchStartParams = z.infer<typeof gitWatchStartParamsSchema>
export const gitWatchStopParamsSchema = z.object({ watchId: z.string().min(1) })
export type GitWatchStopParams = z.infer<typeof gitWatchStopParamsSchema>

/**
 * `ComputerEventParams.name` for a git watch report — the generic `event`
 * notification, no dedicated method. `changed`: a debounced change (`refsChanged`:
 * a ref moved); `failed`: the watch tore down (the panel falls back to polling).
 */
export const GIT_WATCH_EVENT = 'git-watch'
export const gitWatchEventSchema = z.object({
  watchId: z.string().min(1),
  kind: z.enum(['changed', 'failed']),
  refsChanged: z.boolean().optional()
})
export type GitWatchEvent = z.infer<typeof gitWatchEventSchema>

/**
 * `git.turnOp`: one op of `@slayzone/agent-turns`' turn-git contract, validated on
 * the computer against it (this package cannot import it), repo jailed there.
 * Answers `{ result }` like `git.op`.
 */
export const gitTurnOpParamsSchema = z.object({ op: z.string().min(1), input: z.unknown() })
export type GitTurnOpParams = z.infer<typeof gitTurnOpParamsSchema>

/**
 * `exec.run`: run `command` through the computer's shell to completion and answer
 * its output. `cwd` (absolute, jailed) wins; else `projectId`'s folder on that
 * computer; else its first allowed root. `timeoutMs` ends the whole process tree.
 */
export const execRunParamsSchema = z
  .object({
    /** A shell command line (`/bin/sh -c`, `cmd /c` on Windows). */
    command: z.string().min(1).optional(),
    /**
     * Or a program and its args, run with NO shell: the computer resolves `file` on
     * its PATH, else under its home (`homeFallbacks`, home-relative) — so the hub
     * builds no shell line (its quoting and `$HOME` are POSIX; the computer's may
     * not be).
     */
    argv: z
      .object({
        file: z.string().min(1),
        args: z.array(z.string()),
        /** Written to the program's stdin (a multi-line prompt: never on a cmd line). */
        stdin: z.string().optional(),
        homeFallbacks: z.array(z.string().min(1)).max(8).optional()
      })
      .optional(),
    cwd: z.string().min(1).optional(),
    projectId: z.string().min(1).optional(),
    timeoutMs: z.number().int().positive()
  })
  .refine((p) => (p.command === undefined) !== (p.argv === undefined), {
    message: 'exec.run takes exactly one of command or argv'
  })
export type ExecRunParams = z.infer<typeof execRunParamsSchema>
export const execRunResultSchema = z.object({
  stdout: z.string(),
  stderr: z.string(),
  status: z.number().int().nullable(),
  timedOut: z.boolean()
})
export type ExecRunResult = z.infer<typeof execRunResultSchema>

/**
 * `agentConfig.fs`: one call of `@slayzone/ai-config`'s `AiConfigFs` seam on the
 * computer — a project's provider files (inside allowedRoots) or its own provider
 * dirs under its home (`~/.claude`, …). Paths are absolute ON THE COMPUTER (built
 * from its `homedir` answer and its project folders). Answers `{ result }`.
 */
const agentConfigPath = z.string().min(1)
export const agentConfigFsParamsSchema = z.discriminatedUnion('op', [
  z.object({ op: z.literal('hashFiles'), paths: z.array(agentConfigPath).min(1).max(128) }),
  z.object({ op: z.literal('homedir') }),
  z.object({ op: z.literal('exists'), path: agentConfigPath }),
  z.object({ op: z.literal('readFile'), path: agentConfigPath }),
  z.object({ op: z.literal('writeFile'), path: agentConfigPath, content: z.string() }),
  z.object({ op: z.literal('mkdir'), path: agentConfigPath }),
  z.object({ op: z.literal('unlink'), path: agentConfigPath }),
  z.object({ op: z.literal('rmdir'), path: agentConfigPath }),
  z.object({ op: z.literal('rename'), path: agentConfigPath, to: agentConfigPath }),
  z.object({ op: z.literal('stat'), path: agentConfigPath }),
  z.object({ op: z.literal('readdir'), path: agentConfigPath })
])
export type AgentConfigFsParams = z.infer<typeof agentConfigFsParamsSchema>
export const agentConfigFsResultSchema = z.object({ result: z.unknown() })

/**
 * `usage.collect`: this computer's agent usage logs, parsed from the read offsets it
 * keeps itself (robustness plan §9, P0; hub v209 — the hub keeps none). Answers each
 * changed file's new records (`@slayzone/usage-analytics/collect` collector.ts).
 *
 * Paged: the first reply carries `next` when more follows, and the hub asks for it
 * (`page`) — no single message nears the WebSocket's 100 MiB limit, which a whole
 * backlog (81 MiB measured) can pass. A file split across pages is
 * `complete: false` on all but its last chunk.
 *
 * Every reply with records carries a `receipt`; the hub sends it back as `ack` once
 * it stored that page (with the next `page` request, or alone after the last). Only
 * then do that page's files' cursors move here: a lost reply is parsed again, and
 * deterministic record ids keep the hub from counting it twice.
 *
 * `seed` (first request only): the hub's former cursors for this computer, handed
 * over once (v209). A cursor this computer keeps wins.
 */
const usageCollectPageSchema = z.object({
  token: z.string().min(1).max(64),
  index: z.number().int().nonnegative()
})
const usageCursorsSchema = z.record(
  z.string(),
  z.object({ offset: z.number().int().nonnegative(), modifiedMs: z.number() })
)
export const usageCollectParamsSchema = z.object({
  page: usageCollectPageSchema.optional(),
  ack: usageCollectPageSchema.optional(),
  seed: usageCursorsSchema.optional()
})
export type UsageCollectParams = z.infer<typeof usageCollectParamsSchema>
export const usageCollectResultSchema = z.object({
  results: z.array(
    z.object({
      sourceFile: z.string(),
      fileMtimeMs: z.number(),
      endOffset: z.number().int().nonnegative(),
      /** false: more of this file's records follow on a later page. */
      complete: z.boolean().optional(),
      // UsageRecord rows (`@slayzone/usage-analytics/shared`): opaque here.
      records: z.array(z.record(z.string(), z.unknown()))
    })
  ),
  next: usageCollectPageSchema.optional(),
  receipt: usageCollectPageSchema.optional()
})
export type UsageCollectResult = z.infer<typeof usageCollectResultSchema>

/**
 * `testPanel.scan`: match the files under `projectPath` (jailed) against the
 * project's test categories (`@slayzone/test-panel`'s scanner). Answers its
 * `ScanResult` ({ matches: [{ path, categoryId }], totalScanned }).
 */
export const testPanelScanParamsSchema = z.object({
  projectPath: z.string().min(1),
  categories: z.array(z.object({ id: z.string(), pattern: z.string() }))
})
export type TestPanelScanParams = z.infer<typeof testPanelScanParamsSchema>
export const testPanelScanResultSchema = z.object({
  matches: z.array(z.object({ path: z.string(), categoryId: z.string() })),
  totalScanned: z.number().int().nonnegative()
})

export const gitIsGitRepoParamsSchema = z.object({
  path: z.string().min(1)
})
export type GitIsGitRepoParams = z.infer<typeof gitIsGitRepoParamsSchema>

export const gitIsGitRepoResultSchema = z.object({
  isGitRepo: z.boolean()
})
export type GitIsGitRepoResult = z.infer<typeof gitIsGitRepoResultSchema>

export const gitGetCurrentBranchParamsSchema = z.object({
  repoPath: z.string().min(1)
})
export type GitGetCurrentBranchParams = z.infer<typeof gitGetCurrentBranchParamsSchema>

export const gitGetCurrentBranchResultSchema = z.object({
  branch: z.string().nullable()
})
export type GitGetCurrentBranchResult = z.infer<typeof gitGetCurrentBranchResultSchema>

export const gitCreateWorktreeParamsSchema = z.object({
  repoPath: z.string().min(1),
  worktreePath: z.string().min(1),
  branch: z.string().min(1),
  sourceBranch: z.string().optional()
})
export type GitCreateWorktreeParams = z.infer<typeof gitCreateWorktreeParamsSchema>

export const gitRemoveWorktreeParamsSchema = z.object({
  projectPath: z.string().min(1),
  worktreePath: z.string().min(1),
  /** Also force-delete the worktree's branch (`git branch -D`). OFF unless asked: the
   *  hub's archive / delete / purge paths remove only the worktree, and unmerged,
   *  unpushed commits on the branch would otherwise be left dangling. */
  deleteBranch: z.boolean().optional()
})
export type GitRemoveWorktreeParams = z.infer<typeof gitRemoveWorktreeParamsSchema>

export const gitRemoveWorktreeResultSchema = z.object({
  branchDeleted: z.boolean().optional(),
  branchError: z.string().optional()
})
export type GitRemoveWorktreeResult = z.infer<typeof gitRemoveWorktreeResultSchema>

export const gitRunWorktreeSetupScriptParamsSchema = z.object({
  worktreePath: z.string().min(1),
  repoPath: z.string().min(1),
  sourceBranch: z.string().nullable().optional()
})
export type GitRunWorktreeSetupScriptParams = z.infer<typeof gitRunWorktreeSetupScriptParamsSchema>

export const gitRunWorktreeSetupScriptResultSchema = z.object({
  ran: z.boolean(),
  success: z.boolean().optional(),
  /** The output — its last 1 MiB when longer (`outputTruncated`); all of it streamed as
   *  `git.worktreeSetupData` events. Older computers send it whole. */
  output: z.string().optional(),
  outputBytes: z.number().int().nonnegative().optional(),
  outputTruncated: z.literal(true).optional()
})
export type GitRunWorktreeSetupScriptResult = z.infer<typeof gitRunWorktreeSetupScriptResultSchema>

export const gitCopyIgnoredFilesParamsSchema = z.object({
  repoPath: z.string().min(1),
  worktreePath: z.string().min(1),
  behavior: z.enum(['all', 'custom']),
  customPaths: z.array(z.string())
})
export type GitCopyIgnoredFilesParams = z.infer<typeof gitCopyIgnoredFilesParamsSchema>

// ---------------------------------------------------------------------------
// hub → computer requests: raw-fs ops
// ---------------------------------------------------------------------------

export const fsPathExistsParamsSchema = z.object({
  path: z.string().min(1)
})
export type FsPathExistsParams = z.infer<typeof fsPathExistsParamsSchema>

export const fsPathExistsResultSchema = z.object({
  exists: z.boolean()
})
export type FsPathExistsResult = z.infer<typeof fsPathExistsResultSchema>

export const fsRemoveDirParamsSchema = z.object({
  path: z.string().min(1)
})
export type FsRemoveDirParams = z.infer<typeof fsRemoveDirParamsSchema>

// ---------------------------------------------------------------------------
// hub → computer requests: workspace browse ops
//
// ABSOLUTE paths, scoped to the computer's `allowedRoots`. These back the desktop's
// directory picker, which has to answer "what is on the machine that will run the
// agent" BEFORE a project (and therefore a root) exists — so unlike the editor ops
// below they take no rootPath and return no relative paths.
// ---------------------------------------------------------------------------

/** No params: a computer's browsable roots are its configured path-jail. */
export const fsListRootsParamsSchema = z.object({})
export type FsListRootsParams = z.infer<typeof fsListRootsParamsSchema>

export const fsListRootsResultSchema = z.object({
  /** The computer's `allowedRoots`, realpath-resolved. Empty = fs access refused. */
  roots: z.array(z.string()),
  /** The computer user's home dir, for a sensible default expansion. */
  home: z.string().nullable(),
  /** `process.platform` — lets the client render paths in the computer's idiom. */
  platform: z.string(),
  /** Path separator on the computer, so the client never assumes POSIX. */
  sep: z.string()
})
export type FsListRootsResult = z.infer<typeof fsListRootsResultSchema>

export const fsListDirEntrySchema = z.object({
  name: z.string(),
  /** ABSOLUTE path on the computer. */
  path: z.string(),
  type: z.enum(['directory', 'file']),
  isSymlink: z.boolean().optional(),
  /** Directory contains a `.git` entry — surfaced so the picker can mark repos. */
  isGitRepo: z.boolean().optional()
})
export type FsListDirEntry = z.infer<typeof fsListDirEntrySchema>

export const fsListDirParamsSchema = z.object({
  /** Absolute dir to list. Must resolve inside an allowed root. */
  path: z.string().min(1),
  /** Omit files. The picker selects directories, so it passes true. */
  dirsOnly: z.boolean().optional(),
  /** Include dotfiles/dirs. Default false — a picker showing `.cache` is noise. */
  includeHidden: z.boolean().optional()
})
export type FsListDirParams = z.infer<typeof fsListDirParamsSchema>

export const fsListDirResultSchema = z.object({
  /** The realpath-resolved directory actually listed. */
  path: z.string(),
  /** Parent dir, or null when `path` IS an allowed root (nothing above it). */
  parent: z.string().nullable(),
  entries: z.array(fsListDirEntrySchema)
})
export type FsListDirResult = z.infer<typeof fsListDirResultSchema>

export const fsMkdirParamsSchema = z.object({
  /** Absolute path to create, recursively. Must land inside an allowed root. */
  path: z.string().min(1)
})
export type FsMkdirParams = z.infer<typeof fsMkdirParamsSchema>

export const fsMkdirResultSchema = z.object({
  /** The created directory, realpath-resolved. */
  path: z.string()
})
export type FsMkdirResult = z.infer<typeof fsMkdirResultSchema>

// ---------------------------------------------------------------------------
// hub → computer requests: file-editor ops
//
// ROOT-SCOPED: every path is relative to `rootPath`, gitignore is honoured, and
// the shapes are one-to-one with `@slayzone/file-editor/server`. The computer
// imports that module directly, so these schemas describe ITS types — the
// compile-time assertions in `computer/src/handlers/fs.ts` pin the two together.
//
// `rootPath` still passes the allowedRoots jail on the computer; `assertWithinRoot`
// inside file-editor then contains the relative part. Two independent guards,
// deliberately: the jail bounds the machine, the root bounds the workspace.
// ---------------------------------------------------------------------------

/** Mirrors `DirEntry` from `@slayzone/file-editor/shared`. */
export const fsDirEntrySchema = z.object({
  name: z.string(),
  /** Path RELATIVE to `rootPath`. */
  path: z.string(),
  type: z.enum(['file', 'directory']),
  ignored: z.boolean().optional(),
  isSymlink: z.boolean().optional()
})

export const fsReadDirParamsSchema = z.object({
  rootPath: z.string().min(1),
  dirPath: z.string()
})
export type FsReadDirParams = z.infer<typeof fsReadDirParamsSchema>

export const fsReadDirResultSchema = z.object({
  entries: z.array(fsDirEntrySchema)
})
export type FsReadDirResult = z.infer<typeof fsReadDirResultSchema>

export const fsReadFileParamsSchema = z.object({
  rootPath: z.string().min(1),
  filePath: z.string().min(1),
  force: z.boolean().optional(),
  revision: z.union([z.literal('initial'), textRevisionSchema]).optional()
})
export type FsReadFileParams = z.infer<typeof fsReadFileParamsSchema>

/** Mirrors `ReadFileResult`. `content: null` + `tooLarge` = refused by size. */
export const fsReadFileResultSchema = z.object({
  content: z.string().nullable(),
  tooLarge: z.boolean().optional(),
  sizeBytes: z.number().optional(),
  revision: textRevisionSchema.optional(),
  unchanged: z.literal(true).optional()
})
export type FsReadFileResult = z.infer<typeof fsReadFileResultSchema>

/**
 * Largest slice one `fs.readBytes` returns: 256 KiB raw, ~342 KiB base64 per frame.
 * Mirrors file-editor's `WORKSPACE_READ_BYTES_MAX_CHUNK` (this package cannot import
 * it); `exec-proxies.test.ts` pins the two equal.
 */
export const FS_READ_BYTES_MAX_CHUNK = 256 * 1024

/**
 * `fs.readBytes`: `length` bytes at `offset` of `filePath` (RELATIVE to `rootPath`),
 * read through one fd — never the whole file. Same jail as `fs.readFile`. A computer
 * older than this frame answers "method not found", which the gateway turns into
 * `ComputerUpdatePendingError` (hub-gateway.ts).
 */
export const fsReadBytesParamsSchema = z.object({
  rootPath: z.string().min(1),
  filePath: z.string().min(1),
  offset: z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER),
  length: z.number().int().min(1).max(FS_READ_BYTES_MAX_CHUNK)
})
export type FsReadBytesParams = z.infer<typeof fsReadBytesParamsSchema>

export const fsReadBytesResultSchema = z.object({
  /** The slice, base64. Empty at/after the end of the file. */
  data: z.string(),
  /** Size of the WHOLE file — a caller detects a file that changed between slices. */
  size: z.number().int().nonnegative(),
  mtimeMs: z.number(),
  /** The slice reaches the end of the file. */
  eof: z.boolean()
})
export type FsReadBytesResult = z.infer<typeof fsReadBytesResultSchema>

/**
 * `data` of an `fs.*` error that is the filesystem's own answer (`ENOENT`, `EISDIR`,
 * …) rather than a refusal, so the hub can tell "no such file" from a fault without
 * parsing the message. Set by `fs.readBytes`.
 */
export const fsErrnoErrorDataSchema = z.object({ errno: z.string().min(1).max(32) })
export type FsErrnoErrorData = z.infer<typeof fsErrnoErrorDataSchema>

const fsWriteTarget = {
  rootPath: z.string().min(1),
  filePath: z.string().min(1)
}
export const fsWriteFileParamsSchema = z.union([
  z.object({ ...fsWriteTarget, content: z.string() }),
  z.object({ ...fsWriteTarget, edit: textEditSchema })
])
export type FsWriteFileParams = z.infer<typeof fsWriteFileParamsSchema>

export const fsWriteFileResultSchema = z.object({
  ok: z.literal(true),
  revision: textRevisionSchema.optional()
})

export const fsCreateFileParamsSchema = z.object({
  rootPath: z.string().min(1),
  filePath: z.string().min(1)
})
export type FsCreateFileParams = z.infer<typeof fsCreateFileParamsSchema>

export const fsCreateDirParamsSchema = z.object({
  rootPath: z.string().min(1),
  dirPath: z.string().min(1)
})
export type FsCreateDirParams = z.infer<typeof fsCreateDirParamsSchema>

export const fsRenameParamsSchema = z.object({
  rootPath: z.string().min(1),
  oldPath: z.string().min(1),
  newPath: z.string().min(1)
})
export type FsRenameParams = z.infer<typeof fsRenameParamsSchema>

export const fsDeleteParamsSchema = z.object({
  rootPath: z.string().min(1),
  targetPath: z.string().min(1)
})
export type FsDeleteParams = z.infer<typeof fsDeleteParamsSchema>

export const fsCopyInParamsSchema = z.object({
  rootPath: z.string().min(1),
  /** Absolute source ON THE COMPUTER. Also jailed — it is a second machine path. */
  absoluteSrc: z.string().min(1),
  targetDir: z.string().optional()
})
export type FsCopyInParams = z.infer<typeof fsCopyInParamsSchema>

export const fsCopyInResultSchema = z.object({
  /** Path of the copy, relative to `rootPath`. */
  path: z.string()
})
export type FsCopyInResult = z.infer<typeof fsCopyInResultSchema>

export const fsCopyParamsSchema = z.object({
  rootPath: z.string().min(1),
  srcPath: z.string().min(1),
  destPath: z.string().min(1)
})
export type FsCopyParams = z.infer<typeof fsCopyParamsSchema>

export const fsGitStatusParamsSchema = z.object({
  rootPath: z.string().min(1)
})
export type FsGitStatusParams = z.infer<typeof fsGitStatusParamsSchema>

/** Mirrors `GitStatusMap`. */
export const fsGitStatusResultSchema = z.object({
  files: z.record(
    z.string(),
    z.enum(['modified', 'staged', 'untracked', 'added', 'deleted', 'renamed', 'conflicted'])
  ),
  isGitRepo: z.boolean()
})
export type FsGitStatusResult = z.infer<typeof fsGitStatusResultSchema>

/**
 * Transport-layer caps on the two whole-tree reads.
 *
 * These used to be in-process calls where returning 200k paths cost an array;
 * over the wire it is a single frame the hub must buffer, parse, and forward to
 * every subscribed client. Capping HERE rather than per-caller means one number
 * governs the wire, and `truncated` makes the cut visible instead of silently
 * presenting a partial tree as complete.
 */
export const FS_MAX_LIST_ALL_FILES = 50_000
export const FS_MAX_SEARCH_RESULTS = 2_000

export const fsListAllFilesParamsSchema = z.object({
  rootPath: z.string().min(1)
})
export type FsListAllFilesParams = z.infer<typeof fsListAllFilesParamsSchema>

export const fsListAllFilesResultSchema = z.object({
  /** Paths relative to `rootPath`, capped at {@link FS_MAX_LIST_ALL_FILES}. */
  files: z.array(z.string()),
  truncated: z.boolean()
})
export type FsListAllFilesResult = z.infer<typeof fsListAllFilesResultSchema>

export const fsSearchFilesParamsSchema = z.object({
  rootPath: z.string().min(1),
  query: z.string(),
  options: z
    .object({
      matchCase: z.boolean().optional(),
      regex: z.boolean().optional(),
      maxResults: z.number().int().positive().optional()
    })
    .optional()
})
export type FsSearchFilesParams = z.infer<typeof fsSearchFilesParamsSchema>

/** Mirrors `FileSearchResult[]`, capped at {@link FS_MAX_SEARCH_RESULTS}. */
export const fsSearchFilesResultSchema = z.object({
  results: z.array(
    z.object({
      path: z.string(),
      matches: z.array(z.object({ line: z.number(), col: z.number(), lineText: z.string() }))
    })
  ),
  truncated: z.boolean()
})
export type FsSearchFilesResult = z.infer<typeof fsSearchFilesResultSchema>

export const fsDiscoverReposParamsSchema = z.object({
  rootPath: z.string().min(1),
  maxDepth: z.number().int().positive().optional()
})
export type FsDiscoverReposParams = z.infer<typeof fsDiscoverReposParamsSchema>

/** Mirrors `DiscoveredRepo[]` from `@slayzone/file-editor/server`. */
export const fsDiscoverReposResultSchema = z.object({
  repos: z.array(
    z.object({
      path: z.string(),
      name: z.string(),
      kind: z.enum(['project-root', 'child-repo', 'submodule']),
      parentPath: z.string().nullable(),
      hasGitmodules: z.boolean()
    })
  )
})
export type FsDiscoverReposResult = z.infer<typeof fsDiscoverReposResultSchema>

export const fsWatchStartParamsSchema = z.object({
  /** HUB-minted correlation id, echoed on every `fs.change` for this watch. */
  watchId: z.string().min(1),
  rootPath: z.string().min(1)
})
export type FsWatchStartParams = z.infer<typeof fsWatchStartParamsSchema>

export const fsWatchStopParamsSchema = z.object({
  watchId: z.string().min(1)
})
export type FsWatchStopParams = z.infer<typeof fsWatchStopParamsSchema>

/** Shared by the write/lifecycle fs ops that return nothing meaningful. */
export const fsOkResultSchema = z.object({ ok: z.literal(true) })
export type FsOkResult = z.infer<typeof fsOkResultSchema>

// ---------------------------------------------------------------------------
// hub → computer requests: child-process ops
// ---------------------------------------------------------------------------

export const procSpawnParamsSchema = z.object({
  sessionId: z.string().min(1),
  taskId: z.string().min(1).optional(),
  /** Idempotency key — see `pty.spawn`. */
  spawnId: spawnIdField,
  /** Resolve cwd from this project when `cwd` is absent. See `pty.spawn`. */
  projectId: z.string().min(1).optional(),
  command: z.string().min(1),
  args: z.array(z.string()).optional(),
  /**
   * Run `command` through the COMPUTER's own login shell (its `$SHELL`) instead of
   * spawning it as a literal file+argv. Set by the process domain, whose
   * `command` is a shell string (`pnpm dev`); NOT set for an agent spawn, which
   * passes a resolved binary + argv that a shell would re-parse (splitting any
   * arg containing spaces).
   *
   * The shell is resolved computer-side deliberately: the hub's `$SHELL` is a path
   * that need not exist on the computer's machine.
   */
  shell: z.boolean().optional(),
  cwd: z.string().min(1).optional(),
  /**
   * `cwd` is a folder the USER chose for this background process (the process
   * domain's stored working folder — a sibling repo such as `~/backend`, a legacy
   * row's folder): a declared root of this spawn (B3), judged by the computer's
   * machine bound only (allowed roots, no link out of them, never its own state),
   * not confined to its task's / project's folders. Absent: the cwd is judged
   * against those folders, as for every other spawn.
   */
  declaredCwd: z.boolean().optional(),
  env: z.record(z.string(), z.string()).optional(),
  /** Agent-start admission lane (chat agents), as for `pty.spawn`. Absent: start at once. */
  admission: ptySpawnAdmissionSchema.optional(),
  /**
   * When the process exits on its own, sweep its process group (SIGTERM, then
   * SIGKILL): a `pnpm dev` shell can exit leaving its real server running, holding
   * the port. Set by the process domain; never for an agent. Absent: left alone.
   */
  reapGroupOnExit: z.boolean().optional(),
  /**
   * A GLOBAL background process (the process domain's row with no task and no
   * project): the hub declares it, and the computer starts it as before §9 Phase 7c —
   * its `cwd` judged by the machine bound, none = the first allowed root. Ignored
   * when the spawn names a task or a project (those start inside that scope's own
   * folders). Absent on a spawn naming neither: refused (an unscoped spawn is a bug,
   * not a global process).
   */
  global: z.boolean().optional()
})
export type ProcSpawnParams = z.infer<typeof procSpawnParamsSchema>

export const procSpawnResultSchema = z.object({
  /** `null` when the OS never assigned one (immediate spawn failure). The computer
   *  reports `child.pid ?? null`, so a non-nullable int here rejected that reply —
   *  the hub then treated a legitimately-failed spawn as a protocol error. */
  pid: z.number().int().nullable()
})
export type ProcSpawnResult = z.infer<typeof procSpawnResultSchema>

export const procKillParamsSchema = z.object({
  sessionId: z.string().min(1),
  signal: z.string().optional(),
  /** Only kill this attempt: a kill meant for a replaced process must not hit its successor. */
  spawnId: spawnIdField
})
export type ProcKillParams = z.infer<typeof procKillParamsSchema>

/** Write to a routed child's stdin. Mirrors `pty.write`; this is what makes the
 *  channel duplex, and it is what a JSON-RPC/NDJSON chat agent requires. */
export const procWriteParamsSchema = z.object({
  sessionId: z.string().min(1),
  data: z.string(),
  /** Only write to this attempt; a replaced process is refused (`stale-spawn`). */
  spawnId: spawnIdField,
  /**
   * Idempotency key: a write the hub retries (its reply was lost) is written once.
   * The reply is sent only after the bytes reached the process's stdin, and a
   * write that cannot be delivered (unknown session, replaced attempt, broken pipe)
   * is refused rather than acked — so `{ok:true}` means delivered.
   */
  writeId: z.string().min(1).max(200).optional()
})
export type ProcWriteParams = z.infer<typeof procWriteParamsSchema>

/**
 * `delivered`: the bytes reached the process (a computer older than confirmed
 * writes omits it — and acks even writes it dropped). `duplicate`: this
 * `writeId` was already written; nothing was written again.
 */
export const procWriteResultSchema = z.object({
  ok: z.literal(true),
  delivered: z.literal(true).optional(),
  duplicate: z.boolean().optional()
})
export type ProcWriteResult = z.infer<typeof procWriteResultSchema>

/** Machine-readable `data.reason` on a `refusedByComputer` `proc.*` refusal. */
export const ProcRefusalReasons = {
  /** `proc.spawn`: the command is not on the computer's PATH. `data.binary` names it. */
  binaryNotFound: 'binary-not-found',
  /**
   * `proc.spawn`: the working folder (a task's worktree, its base dir) no longer
   * exists here. `data.path` names it. Node would report it as `spawn <cmd> ENOENT`.
   */
  cwdMissing: 'cwd-missing',
  /** `proc.write`: no process under this session id. */
  unknownSession: 'unknown-session',
  /** `proc.write`: the session now runs a different spawn attempt. */
  staleSpawn: 'stale-spawn',
  /** `proc.write`: the process's stdin is closed or broken. */
  stdinClosed: 'stdin-closed'
} as const

/** Replay buffered stdout with `seq > since.seq` (gap recovery). Mirrors
 *  `pty.getBufferSince`. */
export const procGetBufferSinceParamsSchema = z.object({
  sessionId: z.string().min(1),
  seq: z.number().int()
})
export type ProcGetBufferSinceParams = z.infer<typeof procGetBufferSinceParamsSchema>

export const procGetBufferSinceResultSchema = z.object({
  frames: z.array(
    z.object({
      seq: z.number().int().nonnegative(),
      data: z.string()
    })
  )
})
export type ProcGetBufferSinceResult = z.infer<typeof procGetBufferSinceResultSchema>

/**
 * Live child processes the computer still holds. The `proc.list` twin of
 * {@link ptyListResultSchema} — same role in reattach, and the two must not
 * drift.
 */
export const procStatsParamsSchema = z.object({
  sessionIds: z.array(z.string().min(1)).max(1000)
})
export const procStatsResultSchema = z.object({
  /** Live sessions only (an unknown or exited id is absent). */
  stats: z.record(
    z.string(),
    z.object({
      /** % of one core, the shell and its children. */
      cpu: z.number(),
      /** Kilobytes, the shell and its children. */
      rss: z.number(),
      /** What the leader runs now (`ps -o comm`). */
      title: z.string().nullable()
    })
  )
})
export type ProcStatsResult = z.infer<typeof procStatsResultSchema>

export const procListResultSchema = z.object({
  sessions: z.array(
    z.object({
      sessionId: z.string().min(1),
      spawnId: spawnIdField,
      pid: z.number().int().optional(),
      /** Highest assigned seq; -1 when nothing has been emitted yet. */
      seq: z.number().int()
    })
  ),
  /** Recently reaped processes — see {@link ptyListResultSchema}. */
  exited: z.array(exitedSessionSchema).optional()
})
export type ProcListResult = z.infer<typeof procListResultSchema>

// Machine-local Slay CLI setup.
export const slayParamsSchema = z.object({
  projectPath: z.string().min(1),
  projectId: z.string().optional()
})
export const slayCheckResultSchema = z.object({ configured: z.boolean() })
export const slaySetupResultSchema = z.object({ ok: z.boolean(), error: z.string().optional() })
