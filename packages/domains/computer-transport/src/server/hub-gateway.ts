/**
 * Hub-side computer gateway. Owns every computer WebSocket that dialed in, speaks
 * the duplex JSON-RPC computer protocol over each, and exposes an addressable
 * request/notify surface keyed by computerId.
 *
 * Authentication is fully injected (`verifyEnrollment` / `verifyApiKey`) so
 * this package never reaches into hub persistence — the hub app decides how
 * join tokens are validated and how credentials are minted/stored.
 *
 * Connection lifecycle:
 *  0. `admitUpgrade(peer)` — before the host completes the WebSocket upgrade: refuse
 *     it cheaply, with no per-socket state, when the flood limits say so (T-26,
 *     {@link ComputerFloodLimits}).
 *  1. `handleConnection(ws)` — socket accepted, unauthenticated. The first
 *     computer request must be `enroll` (join token) or `hello` (api key);
 *     anything else is rejected with `unauthorized`. Sockets that never
 *     authenticate are dropped after `authTimeoutMs`, and one that tries more
 *     than `attemptsPerSocket` times is closed.
 *  2. Authenticated — computer is registered (a reconnect supersedes any stale
 *     socket for the same computerId), heartbeat watchdog armed.
 *  3. Loss — missing heartbeats/traffic for `heartbeatTimeoutMs` terminates
 *     the socket and emits `computer-lost`; a clean close emits
 *     `computer-disconnected`.
 *
 * @module computer/server/hub-gateway
 */

import type { WebSocket } from 'ws'
import { createSuspendClock } from '@slayzone/platform/suspend-clock'
import {
  addressBucket,
  createFixedWindowLimiter,
  createRateLimitAudit
} from '@slayzone/platform/rate-limit'
import { currentPathScope } from '@slayzone/platform/path-scope'
import {
  currentSecurityContext,
  runWithSecurityContext,
  securityEvent,
  type SecurityOutcome
} from '@slayzone/platform/security-log'
import { TypedEventEmitter } from '../shared/events'
import {
  isFrameTooLargeError,
  type FsChangeParams,
  type EnrollParams,
  enrollParamsSchema,
  COMPUTER_PROTOCOL_VERSION,
  ComputerTransportErrorCodes,
  helloParamsSchema,
  heartbeatParamsSchema,
  chatHibernateCheckParamsSchema,
  chatIdlePolicyResultSchema,
  AGENT_NUDGE_NONE,
  AGENT_STOP_ALLOW,
  type ChatHibernateCheck,
  type ChatIdlePolicyResult,
  type ComputerHealth,
  type ProcDataParams,
  type ProcExitParams,
  type PtyDataParams,
  type PtyExitParams,
  type ComputerEventParams,
  ComputerNotificationMethods,
  computerNotificationSchemas,
  ComputerToHubMethods,
  HubToComputerMethods,
  type RequestActor
} from '../shared/frames'
import { DuplexRpc, JSON_RPC_METHOD_NOT_FOUND, type JsonRpcId, RpcError } from '../shared/rpc'
import {
  isArtifactRangeRequest,
  isWsMessageTooLargeError,
  wsDataByteLength,
  wsDataToText
} from '../shared/ws-data'
import { COMPUTER_FRAME_MAX_BYTES } from '../shared/frame-limit'
import { isBareAuthority, isLoopbackPeer } from '@slayzone/platform/hub-addr'
import { auditedHubCall, createReadAuditAggregator } from './hub-audit'
import {
  createRequestOrderer,
  mergePtyWrites,
  ptyWriteMergeKey,
  requestOrderKey,
  type RequestOrderer
} from '../shared/request-order'

/**
 * Writes that may travel as one batch: the same caller, path scope and timeout (one
 * envelope carries one actor) and the same session, spawn and conversation watch.
 */
function batchKey(
  actor: RequestActor,
  timeoutMs: number | undefined,
  params: unknown
): string | null {
  const write = ptyWriteMergeKey(params)
  if (write === null) return null
  return JSON.stringify([
    actor.userId,
    actor.route,
    actor.pathScope ?? null,
    timeoutMs ?? null,
    write
  ])
}

export interface ComputerDescriptor {
  /** Explicitly false while an older host is connected only for maintenance. */
  chatRuntimeReady?: boolean
  /** Live handler's hash-batch support, from this handshake; never persisted tags. */
  aiConfigHashFiles?: boolean
  computerId: string
  name?: string
  platform?: string
  version?: string
  capabilities?: string[]
  protocolVersion?: number
  /** How this session authenticated. */
  authMode: 'enroll' | 'hello'
  /**
   * The computer PROCESS incarnation behind this connection (see `epochField` in
   * shared/frames). Compare across reconnects: unchanged ⇒ the same process
   * still holds its pty sessions and the hub may reattach; changed ⇒ a restart,
   * and everything the old incarnation held is provably gone.
   *
   * `undefined` from a computer too old to report one — which proves NEITHER, so
   * consumers must fall back to the conservative pre-epoch behavior rather than
   * treating absence as a match.
   */
  epoch?: string
  /**
   * v8: the authority clients dial for this computer's direct listener, from the
   * enroll/hello FRAME of this connection (never persisted: a restarted local
   * computer binds a new port). `null` = no direct listener, or an advertised
   * value that was not a bare authority.
   */
  directAddress: string | null
  /** Whether this computer's link to the hub comes from a loopback peer (same machine). */
  peerLoopback: boolean
  /** v8: whether it answers WebRTC offers (`direct.rtcOffer`), from this connection's frame. */
  directRtc: boolean
  /** Whether it enforces a direct grant's absolute `notAfter`, from this connection's
   *  frame. Absent = no. */
  directNotAfter?: boolean
  /** Whether it answers `direct.extend`, from this connection's frame. Absent = no. */
  directExtend?: boolean
  /** Whether it answers chat history in bounded pages, from this connection's frame. Absent = no. */
  chatHistoryPages?: boolean
  /** Whether it answers a task's prompt summaries in one request (FU5). Absent = no. */
  promptSummariesAll?: boolean
  /** Whether it slices a timeline page by rows (`startRow`), from this connection's frame. Absent = no. */
  chatTimelineRowSlices?: boolean
  /** Whether it compacts its chat store on request, from this connection's frame. Absent = no. */
  chatStorageCompaction?: boolean
  chatProcessControls?: boolean
  chatControlInvocations?: boolean
  chatControlLeases?: boolean
  /** Whether it answers the bounded reads (paged/chunked/staged), from this connection's
   *  frame. Absent = no. */
  boundedReads?: boolean
  /** Whether it answers the git panel's batched reads, from this connection's frame. */
  gitPanelReads?: boolean
  /** Whether it applies a session's writes in arrival order: the hub then sends them
   *  without waiting for replies (request-order.ts). Absent/false: an older computer. */
  orderedPtyWrites?: boolean
  /** Whether it applies a `pty.write` batch (`more`). Absent = no. */
  ptyWriteBatches?: boolean
  connectedAt: number
  lastSeenAt: number
  /** Socket survived a hub freeze; waiting for fresh traffic or a liveness probe. */
  recovering?: boolean
}

export type ComputerGatewayEvents = {
  /** New computer enrolled (first contact — credentials were just minted). */
  'computer-enrolled': { computer: ComputerDescriptor }
  /** Computer session authenticated (fires for both enroll and hello). */
  'computer-connected': { computer: ComputerDescriptor }
  /** Authenticated session ended (socket closed or superseded). */
  'computer-disconnected': { computerId: string; reason: string }
  /** Heartbeat watchdog fired — socket was terminated. */
  'computer-lost': { computerId: string; reason: 'heartbeat-timeout' }
  /** Usability changed without a socket reconnect (not a PTY lifecycle event). */
  'computer-liveness': {
    computerId: string
    usable: boolean
    recovering: boolean
  }
  'pty.data': PtyDataParams & { computerId: string }
  'pty.exit': PtyExitParams & { computerId: string }
  /** Child-process stdout/stderr chunk from a routed `proc.spawn` (arrival order,
   *  not sequenced). Demuxed by `createRoutingProcessBackend`. */
  'proc.data': ProcDataParams & { computerId: string }
  /** Routed child process exited. Demuxed by `createRoutingProcessBackend`. */
  'proc.exit': ProcExitParams & { computerId: string }
  event: ComputerEventParams & { computerId: string }
  /** A watched file changed on a computer. Demuxed by `watchId` in the routed
   *  workspace-fs adapters — see `createRemoteFsAdapters`. */
  'fs.change': FsChangeParams & { computerId: string }
  /** Malformed or unexpected frame (never fatal to the gateway). */
  'protocol-error': {
    computerId: string | null
    detail: string
    line?: string
  }
}

export interface HubComputerGatewayOptions {
  /**
   * How long a window of read-only audited calls (`gh` reads) runs before its one
   * counted line is written. Default 60 s.
   */
  readAuditWindowMs?: number
  /**
   * THE owner check (G2): asked before EVERY hub→computer request, in the caller's
   * request context — the one door every routed procedure goes through (git, gh, AI
   * config, test scan, turn git, fs, exec, processes, terminals). Throw to refuse:
   * nothing is sent. Absent: no check (a hub without login).
   */
  authorizeRequest?: (computerId: string, method: string) => Promise<void>
  /** Wait for durable reconciliation before normal commands. Control methods can return immediately. */
  beforeRequest?: (computerId: string, method: string, params: unknown) => Promise<void>
  /**
   * Validate a join token and mint credentials for a new computer. Throw (or
   * reject) to refuse — an `RpcError` propagates its code, anything else maps
   * to `unauthorized`. Should be idempotent per (joinToken, name): the socket
   * can drop between minting and delivery, in which case the computer enrolls
   * again and any previously minted credential is never used.
   */
  verifyGeneration?: (computerId: string, generation?: number) => Promise<boolean>
  verifyEnrollment: (params: EnrollParams) => Promise<{ computerId: string; apiKey: string }>
  /** Resolve an api key to a computer identity, or null to refuse. */
  /** `hostId` rides the HELLO frame: a computer that adopted a peer's id while
   *  offline reports it on reconnect, and that is the only moment the hub can
   *  learn it. Absent from an older peer, which stays ungrouped. */
  verifyApiKey: (
    apiKey: string,
    context?: { hostId?: string; version?: string }
  ) => Promise<{
    computerId: string
    name?: string
    platform?: string
    version?: string
    capabilities?: string[]
  } | null>
  /** Drop authenticated computers silent for this long. `0` disables. Default 45s. */
  heartbeatTimeoutMs?: number
  onComputerHealth?: (computerId: string, health: ComputerHealth, receivedAt: number) => void
  /**
   * `chat.hibernateCheck`: may this computer hibernate this idle chat now? `check.reason`
   * is `pressure` (memory / live-agent cap — also what an older computer that sends no
   * reason means) or `idle` (the hub's idle-close setting, with `idleForMs`). Absent or
   * throwing → refused.
   */
  canHibernateChat?: (
    computerId: string,
    tabId: string,
    check: ChatHibernateCheck
  ) => Promise<boolean>
  /**
   * `chat.idlePolicy`: the hub's idle-close window for this computer's chats, `null`
   * when off. Absent or throwing → off.
   */
  chatIdlePolicy?: (computerId: string) => ChatIdlePolicyResult | Promise<ChatIdlePolicyResult>
  /** Drop sockets that never authenticate. Default 10s. */
  authTimeoutMs?: number
  /** Default timeout for hub→computer requests. Default 30s. */
  requestTimeoutMs?: number
  /**
   * Caps on what a client that has not authenticated can hold or retry (T-26). Default
   * {@link DEFAULT_COMPUTER_FLOOD_LIMITS}; `false` = none, for a hub no other machine
   * can reach (the desktop app's, whose only computer is its own).
   */
  floodLimits?: ComputerFloodLimits | false
  log?: (message: string, meta?: Record<string, unknown>) => void
  /** Content-free liveness and slow-request telemetry. Must never affect delivery. */
  diagnostic?: (event: string, payload: Record<string, unknown>) => void
  /**
   * Largest frame either way, in UTF-8 bytes. Default {@link COMPUTER_FRAME_MAX_BYTES}.
   * Holds outbound frames (`DuplexRpc`); the host must give its `/computers` ws server
   * the same `maxPayload` — read it back from {@link HubComputerGateway.maxFrameBytes}.
   * Tests lower it.
   */
  maxFrameBytes?: number
}

/**
 * Flood limits on `/computers` (T-26), all keyed on the client address (an IPv6
 * address as its /64). They touch only sockets that have NOT authenticated: an
 * authenticated computer holds no pending slot and is never counted, and a refused
 * upgrade is a transient failure to the computer, which retries with backoff
 * (`hub-dialer.ts`), so a burst over a cap delays a reconnect rather than losing one.
 */
export interface ComputerFloodLimits {
  /** Unauthenticated sockets one address may hold at once. */
  pendingPerAddress: number
  /** Unauthenticated sockets the hub holds at once, all addresses together. */
  pendingTotal: number
  /** `enroll`/`hello` requests one socket may send before it is closed. */
  attemptsPerSocket: number
  /** Sockets from one address that ended without authenticating, per window, after
   *  which that address's upgrades are refused until the window ends. */
  failedPerAddress: number
  failedWindowMs: number
}

/**
 * Sized for one hub's computers, several of which may share an address (an office
 * NAT, a cloud NAT gateway) and all reconnect at once after a hub restart:
 *   - 16 pending per address, 256 in total: a reconnect authenticates in one round
 *     trip, so a slot is held for milliseconds; past the cap the computer retries in
 *     100 ms, 200 ms, …
 *   - 4 attempts per socket: a computer needs at most 3 (`hello`, then `enroll` when
 *     the hub has forgotten its key, then `enroll` once more with a fresh join token).
 *   - 30 failed sockets per address a minute: a computer that authenticates fails
 *     none, one with a dead credential stops after one or two. With 4 attempts each,
 *     one address gets at most ~120 credential checks a minute.
 */
export const DEFAULT_COMPUTER_FLOOD_LIMITS: ComputerFloodLimits = {
  pendingPerAddress: 16,
  pendingTotal: 256,
  attemptsPerSocket: 4,
  failedPerAddress: 30,
  failedWindowMs: 60_000
}

/** {@link HubComputerGateway.admitUpgrade}'s answer. */
export type ComputerUpgradeAdmission =
  | { ok: true }
  | {
      ok: false
      /** 429: this address is over a limit; 503: the hub is (all addresses together). */
      status: 429 | 503
      retryAfterSec: number
      /** The limit that refused it (the audit line's `detail.limit`). */
      limit: string
    }

/** Where an accepted computer socket came from — for the audit log. */
export interface ComputerPeer {
  /** Client address of the upgrade request: the TCP peer, or the client a trusted front
   *  end forwarded (`clientAddress` in `@slayzone/platform/client-address`, T-22). */
  ip?: string | null
}

export interface HubComputerGateway {
  /** Private CLI tunnel dispatcher; receives identity from the authed socket. */
  setCliRelayHandler(
    handler: ((computerId: string, method: string, params: unknown) => Promise<unknown>) | null
  ): void
  /**
   * Whether to complete a `/computers` upgrade from `peer` (T-26). Call it BEFORE the
   * upgrade, in the same tick as `handleConnection` would follow it: a refusal costs
   * no socket, no RPC state and no timer. Refusals are audited once per limit and
   * address a minute.
   */
  admitUpgrade(peer?: ComputerPeer): ComputerUpgradeAdmission
  /** Adopt an accepted WebSocket (e.g. from a `ws` server `connection` event). */
  handleConnection(ws: WebSocket, peer?: ComputerPeer): void
  /** Send a request to a connected computer. Rejects `unknownComputer` if absent. */
  request<T = unknown>(
    computerId: string,
    method: string,
    params?: unknown,
    timeoutMs?: number,
    signal?: AbortSignal
  ): Promise<T>
  /** Fire-and-forget notification to a connected computer (no-op if absent). */
  notify(computerId: string, method: string, params?: unknown): void
  /**
   * Every computer with an authenticated, open connection. Says nothing about
   * liveness — a computer whose socket is open but which has gone silent still
   * appears here until the heartbeat watchdog reaps it (up to
   * `heartbeatTimeoutMs`). Use {@link listUsableComputers} to decide whether work
   * can actually be dispatched.
   */
  listComputers(): ComputerDescriptor[]
  /**
   * ── The single authority on "can this computer do work right now?" ───────────
   *
   * Authenticated + open + heard from within `heartbeatTimeoutMs`. This is the
   * ONLY question a dispatch decision should ask.
   *
   * It exists because three different signals were being used as proxies for it,
   * and all three lie in a different direction:
   *   - the `computers` DB row — means "was enrolled once". Survives everything,
   *     including a computer that never connected during this boot at all.
   *   - the raw `byComputerId` map (i.e. `listComputers`) — means "socket is open".
   *     Wiped whenever the hub process restarts, and includes a computer that has
   *     stopped responding but not yet been reaped.
   *   - a last-known-computer cache — means "was connected recently". Can name a
   *     computer that is now gone.
   *
   * Anything that must not dispatch into a void (see the no-in-process-fallback
   * work) resolves through here, not through those.
   */
  listUsableComputers(): ComputerDescriptor[]
  /** {@link listUsableComputers} for one computer. */
  isComputerUsable(computerId: string): boolean
  /**
   * The connected computer answered "unknown method" to `method` on this connection
   * (its SlayZone is older than this hub): asking again fails at once until it
   * reconnects. False when not connected or not known.
   */
  lacksMethod(computerId: string, method: string): boolean
  /**
   * The connected computer said in its handshake that an update is pending: its old
   * session host still runs work, and only maintenance methods are served until it is
   * replaced (a new connection). False when not connected.
   */
  isUpdatePending(computerId: string): boolean
  readonly events: TypedEventEmitter<ComputerGatewayEvents>
  /**
   * Drop one computer's connection now and reject its in-flight requests — for a
   * computer whose credential was just revoked (T-12: its owner was disabled), which
   * would otherwise keep working until it next reconnected. False when it is not
   * connected. It may dial back: whether its `hello` is accepted is `verifyApiKey`'s
   * decision, not this one's.
   */
  disconnect(computerId: string, reason: string): boolean
  /** Terminate every connection and reject all in-flight requests. */
  close(): void
  /**
   * The frame limit this gateway holds computers to. The `/computers` ws server MUST
   * be created with `maxPayload` = this, so receive and send sides agree.
   */
  readonly maxFrameBytes: number
}

/** How long `/computers` (and `/trpc`, hub trpc-socket-heartbeat.ts) waits on a silent socket. */
export const DEFAULT_HEARTBEAT_TIMEOUT_MS = 45_000
// Kept at 10 s under the flood limits (T-26): the caps, not the timeout, bound what idle
// sockets can hold (16 per address for at most 10 s, each a strike when it lapses), while
// a shorter one would start failing a slow computer's first frame — a laptop just woken,
// a high-latency link — and every lapse is a strike against its address.
const DEFAULT_AUTH_TIMEOUT_MS = 10_000
const DEFAULT_REQUEST_TIMEOUT_MS = 30_000
/**
 * A keystroke slower than this, hub call to computer reply, is reported
 * (`computer.pty_write_slow`) with where the time went. Well under what a typist
 * notices as lag building up.
 */
export const PTY_WRITE_SLOW_MS = 150
const SLOW_WRITE_KEY = 'pty.write:slow'
/**
 * A session streaming at least this many `pty.data` frames a second is reported
 * (`computer.pty_output_rate`), with the hub's socket backlog to that computer.
 */
export const PTY_OUTPUT_RATE_REPORT_FPS = 100
const OUTPUT_RATE_KEY = 'pty.data:rate'
const OUTPUT_RATE_WINDOW_MS = 1_000
/** At most one slow event per computer and kind per this, under a flood. */
const SLOW_REPORT_INTERVAL_MS = 10_000

/**
 * Largest frame a socket may send before enroll/hello succeeds. A real enroll or hello
 * is well under 4 KiB (a join token or api key, a name, a few capability tags).
 *
 * Why a cap: the socket is anyone's until then, ws accepts a 100 MiB frame by default,
 * and a frame is JSON-parsed then zod-validated. zod <= 4.6.5 allocates one issue per
 * failing array element (GHSA-mrhx-c7xc-m3w5), measured at ~180 bytes of heap per byte
 * of `capabilities: [0, 0, …]`, so a 100 MiB enroll is many GiB: an out-of-memory hub
 * with no credential. 64 KiB bounds that to ~12 MiB per frame. Authenticated computers
 * get the protocol's frame limit (`COMPUTER_FRAME_MAX_BYTES`): pty output, file reads and
 * command output ride their frames. Keep it after the zod bump: an unauthenticated peer
 * has no reason to send more.
 */
export const PRE_AUTH_FRAME_MAX_BYTES = 64 * 1024

interface ComputerConnection {
  ws: WebSocket
  /** TCP peer address, for audit lines. */
  ip: string | null
  /** Flood-limit key of `ip` while this socket holds a pending slot, else null. */
  pendingBucket: string | null
  /** `enroll`/`hello` requests made before authenticating. */
  authAttempts: number
  rpc: DuplexRpc
  descriptor: ComputerDescriptor | null
  heartbeatTimer: ReturnType<typeof setTimeout> | null
  authTimer: ReturnType<typeof setTimeout> | null
  closed: boolean
  lastAliveAwakeMs: number
  observedResumeAt: number
  liveness: 'usable' | 'recovering' | 'stale'
  probe: Promise<unknown> | null
  slowRequests: Map<string, number>
  /** Per session: the current output-rate window (`computer.pty_output_rate`). */
  outputRate: Map<string, { since: number; frames: number; chars: number }>
  /**
   * Methods this connection's computer answered "unknown method" to, with the code it
   * used. Fixed for the connection's life: its connector is bound to one session host,
   * and a replaced host brings a new connector — a new connection. Asked again, they
   * fail at once ({@link ComputerUpdatePendingError}) instead of a round trip per poll.
   */
  lackedMethods: Map<string, number>
  /** Keyed requests in the order they were made (a session's writes, request-order.ts). */
  order: RequestOrderer
  /** Why the socket is closing, when the gateway knows better than "it closed". */
  closeReason: string | null
  /** When it authenticated (wall clock), for how long a dropped connection had lasted. */
  connectedAt: number | null
  /** The WebSocket close frame's code and text, as the peer (or ws) gave them. */
  closeCode: number | null
  closeText: string | null
}

/**
 * The computer does not know a method the hub asked for: a standalone computer's old
 * session host survived its update (it is replaced only once nothing runs on it),
 * and dispatches to its older handler table. Not a malfunction — an update still
 * pending — so it says that, and keeps the JSON-RPC code for callers that check it.
 */
export class ComputerUpdatePendingError extends RpcError {
  constructor(
    readonly method: string,
    code: number,
    readonly computerVersion?: string
  ) {
    super(
      code,
      `This computer's SlayZone${computerVersion ? ` (${computerVersion})` : ''} is older than ` +
        `this hub and cannot do this yet (${method}). It updates once the work running on it ` +
        'finishes — stop its agents and processes, or restart the computer.'
    )
    this.name = 'ComputerUpdatePendingError'
  }
}

/**
 * A computer's answer to a method it does not have: its dispatcher's
 * `-32001 unimplemented: <method>` (every release), or JSON-RPC's own -32601. Other
 * -32001 answers (a handler declining an op) are not this.
 */
function isUnknownMethodAnswer(err: unknown, method: string): err is RpcError {
  if (!(err instanceof RpcError)) return false
  if (err.code === JSON_RPC_METHOD_NOT_FOUND) return true
  return (
    err.code === ComputerTransportErrorCodes.unimplemented &&
    err.message === `unimplemented: ${method}`
  )
}

export function createHubComputerGateway(options: HubComputerGatewayOptions): HubComputerGateway {
  const claimedGenerations = new Map<string, number>()
  // Run after every awaited credential/storage check, immediately before attach.
  const claimGeneration = (id: string, generation?: number): boolean => {
    const previous = claimedGenerations.get(id) ?? 0
    if ((generation ?? 0) < previous) return false
    if (generation !== undefined) claimedGenerations.set(id, generation)
    return true
  }

  const heartbeatTimeoutMs = options.heartbeatTimeoutMs ?? DEFAULT_HEARTBEAT_TIMEOUT_MS
  const authTimeoutMs = options.authTimeoutMs ?? DEFAULT_AUTH_TIMEOUT_MS
  const requestTimeoutMs = options.requestTimeoutMs ?? DEFAULT_REQUEST_TIMEOUT_MS
  const maxFrameBytes = options.maxFrameBytes ?? COMPUTER_FRAME_MAX_BYTES
  const clock = createSuspendClock()
  // Read-only audited calls: one line per user + computer per window (hub-audit.ts).
  const readAudit = createReadAuditAggregator({
    windowMs: options.readAuditWindowMs ?? 60_000,
    emit: securityEvent
  })
  const diagnostic = (event: string, payload: Record<string, unknown>): void => {
    try {
      options.diagnostic?.(event, payload)
    } catch {
      // Observability must never fail a request or a liveness transition.
    }
  }
  const log =
    options.log ??
    (() => {
      // Logging is opt-in — a host that passes no sink discards gateway diagnostics.
    })

  /** Each computer's last disconnect, until it reconnects: the reconnect line's downtime. */
  const lastDisconnect = new Map<string, { at: number; reason: string }>()

  const events = new TypedEventEmitter<ComputerGatewayEvents>((event, err) => {
    log('computer gateway listener threw', { event: String(event), error: String(err) })
  })
  const byComputerId = new Map<string, ComputerConnection>()
  const connections = new Set<ComputerConnection>()
  let closed = false

  // ── Flood limits (T-26) ─────────────────────────────────────────────────────
  const limits =
    options.floodLimits === false ? null : (options.floodLimits ?? DEFAULT_COMPUTER_FLOOD_LIMITS)
  const pendingByBucket = new Map<string, number>()
  let pendingTotal = 0
  const failedSockets = createFixedWindowLimiter()
  const auditRefusal = createRateLimitAudit()
  const failedRule = limits
    ? { max: limits.failedPerAddress, windowMs: limits.failedWindowMs }
    : null

  /** Over a limit? Read-only: nothing is counted here. */
  function overLimit(ip: string | null): ComputerUpgradeAdmission {
    if (!limits) return { ok: true }
    const bucket = addressBucket(ip)
    const failed = failedSockets.check(bucket, failedRule!)
    if (!failed.allowed) {
      return {
        ok: false,
        status: 429,
        retryAfterSec: failed.retryAfterSec,
        limit: 'computers.failed_per_address'
      }
    }
    if ((pendingByBucket.get(bucket) ?? 0) >= limits.pendingPerAddress) {
      return { ok: false, status: 429, retryAfterSec: 1, limit: 'computers.pending_per_address' }
    }
    if (pendingTotal >= limits.pendingTotal) {
      return { ok: false, status: 503, retryAfterSec: 1, limit: 'computers.pending_total' }
    }
    return { ok: true }
  }

  function auditLimit(ip: string | null, limit: string, retryAfterSec?: number): void {
    if (!limits) return
    const max =
      limit === 'computers.failed_per_address'
        ? limits.failedPerAddress
        : limit === 'computers.pending_per_address'
          ? limits.pendingPerAddress
          : limit === 'computers.pending_total'
            ? limits.pendingTotal
            : limits.attemptsPerSocket
    auditRefusal({
      limit,
      address: ip,
      route: 'WS /computers',
      max,
      ...(limit === 'computers.failed_per_address'
        ? { windowSec: Math.round(limits.failedWindowMs / 1000) }
        : {}),
      ...(retryAfterSec === undefined ? {} : { retryAfterSec })
    })
  }

  function admitUpgrade(peer?: ComputerPeer): ComputerUpgradeAdmission {
    if (closed) return { ok: false, status: 503, retryAfterSec: 1, limit: 'computers.closed' }
    const ip = peer?.ip ?? null
    const verdict = overLimit(ip)
    if (!verdict.ok) auditLimit(ip, verdict.limit, verdict.retryAfterSec)
    return verdict
  }

  /** Release `conn`'s pending slot (it authenticated, or it ended). Idempotent. */
  function releasePending(conn: ComputerConnection): void {
    const bucket = conn.pendingBucket
    if (bucket === null) return
    conn.pendingBucket = null
    pendingTotal -= 1
    const left = (pendingByBucket.get(bucket) ?? 1) - 1
    if (left > 0) pendingByBucket.set(bucket, left)
    else pendingByBucket.delete(bucket)
  }

  /** Frames/s per session: a session past {@link PTY_OUTPUT_RATE_REPORT_FPS} is reported. */
  function countOutput(conn: ComputerConnection, chunk: PtyDataParams): void {
    const now = Date.now()
    let window = conn.outputRate.get(chunk.sessionId)
    if (window && now - window.since >= OUTPUT_RATE_WINDOW_MS) {
      const elapsed = now - window.since
      const framesPerSec = Math.round((window.frames * 1_000) / elapsed)
      const last = conn.slowRequests.get(OUTPUT_RATE_KEY) ?? 0
      if (framesPerSec >= PTY_OUTPUT_RATE_REPORT_FPS && now - last >= SLOW_REPORT_INTERVAL_MS) {
        conn.slowRequests.set(OUTPUT_RATE_KEY, now)
        diagnostic('computer.pty_output_rate', {
          computerId: conn.descriptor?.computerId ?? null,
          sessionId: chunk.sessionId,
          framesPerSec,
          charsPerSec: Math.round((window.chars * 1_000) / elapsed),
          hubToComputerBufferedAmount: conn.ws.bufferedAmount
        })
      }
      window = undefined
    }
    if (!window) {
      window = { since: now, frames: 0, chars: 0 }
      conn.outputRate.set(chunk.sessionId, window)
    }
    window.frames += 1
    window.chars += chunk.data.length
  }

  function protocolError(conn: ComputerConnection, detail: string, line?: string): void {
    events.emit('protocol-error', {
      computerId: conn.descriptor?.computerId ?? null,
      detail,
      ...(line === undefined ? {} : { line })
    })
  }

  /**
   * Audit line for an enroll or hello attempt (T-03). Never the join token or the
   * api key — a reason code and, on success, who enrolled. A computer is not a user,
   * so there is no request context to inherit: every field is explicit.
   */
  function auditAuth(
    conn: ComputerConnection,
    event: 'computer.enroll' | 'computer.hello',
    outcome: SecurityOutcome,
    computerId: string | null,
    detail: Record<string, unknown>
  ): void {
    securityEvent({
      event,
      outcome,
      actor: computerId,
      ip: conn.ip,
      targetKind: 'computer',
      targetId: computerId,
      route: 'WS /computers',
      detail
    })
  }

  /** Error code for an audit line: a JSON-RPC code, or the error's class. */
  const errorCode = (err: unknown): number | string =>
    err instanceof RpcError ? err.code : err instanceof Error ? err.name : 'error'

  /**
   * Lazy watchdog: instead of re-arming a timer per inbound frame (ruinous
   * under a pty.data flood), the timer fires on schedule and checks how stale
   * `lastSeenAt` actually is — re-arming itself for the remainder when the
   * computer has been heard from.
   *
   * It also refuses to judge a window this process did not witness — see the
   * shared suspension-aware clock below.
   */
  function armHeartbeatWatchdog(
    conn: ComputerConnection,
    delayMs: number = heartbeatTimeoutMs
  ): void {
    if (heartbeatTimeoutMs <= 0 || conn.closed) return
    conn.heartbeatTimer = setTimeout(() => {
      refreshLiveness(conn)
      const idleMs = clock.awakeNow() - conn.lastAliveAwakeMs
      if (idleMs < heartbeatTimeoutMs) {
        armHeartbeatWatchdog(conn, heartbeatTimeoutMs - idleMs)
        return
      }
      const computerId = conn.descriptor?.computerId
      if (computerId) {
        events.emit('computer-lost', { computerId, reason: 'heartbeat-timeout' })
      }
      teardown(conn, 'heartbeat-timeout')
      conn.ws.terminate()
    }, delayMs)
    conn.heartbeatTimer.unref?.()
  }

  /**
   * Backs {@link HubComputerGateway.listUsableComputers}: authenticated, open, and
   * heard from within the heartbeat window.
   *
   * The staleness check is deliberately independent of the watchdog rather than
   * trusting it. The watchdog reaps on a timer, so between a computer going silent
   * and its timer firing there is a window (up to `heartbeatTimeoutMs`) where the
   * connection is still in `byComputerId` — dispatching into that window is exactly
   * the failure this predicate exists to prevent. Computing staleness on read
   * closes it without making the watchdog more aggressive (which would tear down
   * healthy computers on a slow link).
   *
   * `heartbeatTimeoutMs <= 0` disables the watchdog entirely (tests), so treat any
   * authenticated open connection as usable in that mode.
   */
  function isUsable(
    conn: ComputerConnection
  ): conn is ComputerConnection & { descriptor: ComputerDescriptor } {
    if (conn.closed || conn.descriptor === null) return false
    if (heartbeatTimeoutMs <= 0) return true
    refreshLiveness(conn)
    return conn.liveness === 'usable'
  }

  function setLiveness(
    conn: ComputerConnection,
    next: ComputerConnection['liveness'],
    reason: string
  ): void {
    if (!conn.descriptor || conn.closed || conn.liveness === next) return
    conn.liveness = next
    conn.descriptor.recovering = next === 'recovering'
    const change = {
      computerId: conn.descriptor.computerId,
      usable: next === 'usable',
      recovering: next === 'recovering'
    }
    diagnostic('computer.liveness', {
      ...change,
      reason,
      ageMs: Math.max(0, Date.now() - conn.descriptor.lastSeenAt),
      pendingRequests: conn.rpc.pendingCount
    })
    events.emit('computer-liveness', change)
  }

  /** Re-check silence using time this hub could observe, then confirm after a freeze. */
  function refreshLiveness(conn: ComputerConnection): void {
    if (conn.closed || !conn.descriptor || heartbeatTimeoutMs <= 0) return
    const now = clock.awakeNow()
    const resumedAt = clock.lastResumeAt()
    if (resumedAt > conn.observedResumeAt) {
      conn.observedResumeAt = resumedAt
      // Short stalls inside the heartbeat window do not make a fresh peer
      // unavailable or trigger reconnect refetches. Expired wall-time silence
      // needs confirmation and one fresh window the hub can actually observe.
      if (Date.now() - conn.descriptor.lastSeenAt >= heartbeatTimeoutMs) {
        conn.lastAliveAwakeMs = now
        setLiveness(conn, 'recovering', 'hub-resumed')
      }
      if (conn.liveness === 'recovering' && !conn.probe) {
        conn.probe = Promise.resolve()
          .then(() => {
            if (conn.closed) return
            return conn.rpc.request(
              HubToComputerMethods.ping,
              {},
              Math.min(10_000, heartbeatTimeoutMs)
            )
          })
          .catch(() => {
            // The watchdog still reaps a computer silent for the fresh window.
          })
          .finally(() => {
            conn.probe = null
          })
      }
    }
    if (now - conn.lastAliveAwakeMs >= heartbeatTimeoutMs)
      setLiveness(conn, 'stale', 'heartbeat-window-expired')
  }

  /** Requests, notifications AND correlated replies prove liveness. */
  function markAlive(conn: ComputerConnection): void {
    if (!conn.descriptor || conn.closed) return
    const resumedAt = clock.lastResumeAt()
    // Detect recovery even if traffic was processed before the watchdog/read.
    if (
      heartbeatTimeoutMs > 0 &&
      resumedAt > conn.observedResumeAt &&
      Date.now() - conn.descriptor.lastSeenAt >= heartbeatTimeoutMs
    )
      setLiveness(conn, 'recovering', 'hub-resumed')
    conn.lastAliveAwakeMs = clock.awakeNow()
    conn.observedResumeAt = resumedAt
    conn.descriptor.lastSeenAt = Date.now()
    setLiveness(conn, 'usable', 'peer-answered')
  }

  function teardown(conn: ComputerConnection, reason: string): void {
    if (conn.closed) return
    conn.closed = true
    // A socket that held a pending slot and ends without authenticating is a strike
    // against its address — timed out, closed, or closed for too many attempts. Not
    // when the hub itself is shutting down.
    if (conn.pendingBucket !== null && conn.descriptor === null && reason !== 'gateway-closed') {
      failedSockets.hit(conn.pendingBucket, failedRule!)
    }
    releasePending(conn)
    if (conn.heartbeatTimer) clearTimeout(conn.heartbeatTimer)
    if (conn.authTimer) clearTimeout(conn.authTimer)
    const pendingRequests = conn.rpc.pendingCount
    conn.rpc.dispose(reason)
    connections.delete(conn)
    const computerId = conn.descriptor?.computerId
    if (computerId && byComputerId.get(computerId) === conn) {
      byComputerId.delete(computerId)
      // Every disconnect, with what is known about why. Before, the hub logged only
      // the reconnect: a computer that "went down" left no record here of how
      // (heartbeat timeout, its own stop, a network close) or how long it had been up.
      const now = Date.now()
      const detail = {
        computerId,
        name: conn.descriptor?.name,
        version: conn.descriptor?.version,
        reason,
        closeCode: conn.closeCode,
        closeText: conn.closeText,
        connectedMs: conn.connectedAt === null ? null : now - conn.connectedAt,
        lastHeardMsAgo: conn.descriptor ? Math.max(0, now - conn.descriptor.lastSeenAt) : null,
        pendingRequests
      }
      lastDisconnect.set(computerId, { at: now, reason })
      log('computer disconnected', detail)
      diagnostic('computer.disconnected', detail)
      events.emit('computer-disconnected', { computerId, reason })
    }
  }

  function register(conn: ComputerConnection, descriptor: ComputerDescriptor): void {
    const stale = byComputerId.get(descriptor.computerId)
    if (stale && stale !== conn) {
      teardown(stale, 'superseded-by-reconnect')
      stale.ws.terminate()
    }
    conn.descriptor = descriptor
    conn.connectedAt = Date.now()
    conn.lastAliveAwakeMs = clock.awakeNow()
    conn.observedResumeAt = clock.lastResumeAt()
    byComputerId.set(descriptor.computerId, conn)
    releasePending(conn)
    if (conn.authTimer) {
      clearTimeout(conn.authTimer)
      conn.authTimer = null
    }
    if (conn.heartbeatTimer) clearTimeout(conn.heartbeatTimer)
    armHeartbeatWatchdog(conn)
  }

  async function handleEnroll(
    conn: ComputerConnection,
    params: unknown,
    id: JsonRpcId
  ): Promise<void> {
    const parsed = enrollParamsSchema.safeParse(params)
    if (!parsed.success) {
      conn.rpc.respondError(
        id,
        ComputerTransportErrorCodes.unauthorized,
        'malformed enroll request'
      )
      protocolError(conn, `malformed enroll params: ${parsed.error.message}`)
      auditAuth(conn, 'computer.enroll', 'failure', null, { reason: 'malformed' })
      conn.ws.close(1008, 'malformed enroll')
      return
    }
    if (parsed.data.protocolVersion !== COMPUTER_PROTOCOL_VERSION) {
      conn.rpc.respondError(
        id,
        ComputerTransportErrorCodes.protocolMismatch,
        `hub speaks computer protocol v${COMPUTER_PROTOCOL_VERSION}, computer sent v${parsed.data.protocolVersion}`
      )
      auditAuth(conn, 'computer.enroll', 'failure', null, {
        reason: 'protocol_mismatch',
        protocolVersion: parsed.data.protocolVersion
      })
      conn.ws.close(1008, 'protocol mismatch')
      return
    }
    let minted: { computerId: string; apiKey: string }
    try {
      // In this socket's context, so the join-token redeem line it writes carries the
      // peer address.
      minted = await runWithSecurityContext(
        { actor: null, ip: conn.ip, route: 'WS /computers' },
        () => options.verifyEnrollment(parsed.data)
      )
    } catch (err) {
      const code = err instanceof RpcError ? err.code : ComputerTransportErrorCodes.unauthorized
      const message = err instanceof Error ? err.message : 'enrollment rejected'
      conn.rpc.respondError(id, code, message)
      auditAuth(conn, 'computer.enroll', 'failure', null, { reason: 'rejected', code })
      // Keep the socket open: the auth timeout reaps it if the computer has no
      // other way in, and a well-behaved computer disconnects on its own.
      return
    }
    if (conn.closed) return
    const verifiedGeneration =
      !options.verifyGeneration ||
      (await options.verifyGeneration(minted.computerId, parsed.data.connectorGeneration))
    if (conn.closed) return
    if (
      !verifiedGeneration ||
      !claimGeneration(minted.computerId, parsed.data.connectorGeneration)
    ) {
      conn.rpc.respondError(
        id,
        ComputerTransportErrorCodes.computerInUse,
        'stale connector generation'
      )
      conn.ws.close(1008)
      return
    }
    const descriptor: ComputerDescriptor = {
      computerId: minted.computerId,
      ...(parsed.data.chatRuntimeReady !== undefined
        ? { chatRuntimeReady: parsed.data.chatRuntimeReady }
        : {}),
      name: parsed.data.name,
      platform: parsed.data.platform,
      version: parsed.data.version,
      capabilities: parsed.data.capabilities,
      aiConfigHashFiles: parsed.data.aiConfigHashFiles === true,
      protocolVersion: parsed.data.protocolVersion,
      authMode: 'enroll',
      ...(parsed.data.epoch ? { epoch: parsed.data.epoch } : {}),
      directAddress: advertisedDirectAddress(conn, parsed.data.directAddress),
      peerLoopback: isLoopbackPeer(conn.ip),
      directRtc: parsed.data.directRtc === true,
      directNotAfter: parsed.data.directNotAfter === true,
      directExtend: parsed.data.directExtend === true,
      chatHistoryPages: parsed.data.chatHistoryPages === true,
      promptSummariesAll: parsed.data.promptSummariesAll === true,
      chatTimelineRowSlices: parsed.data.chatTimelineRowSlices === true,
      chatStorageCompaction: parsed.data.chatStorageCompaction === true,
      chatProcessControls: parsed.data.chatProcessControls === true,
      chatControlInvocations: parsed.data.chatControlInvocations === true,
      chatControlLeases: parsed.data.chatControlLeases === true,
      boundedReads: parsed.data.boundedReads === true,
      gitPanelReads: parsed.data.gitPanelReads === true,
      orderedPtyWrites: parsed.data.orderedPtyWrites === true,
      ptyWriteBatches: parsed.data.ptyWriteBatches === true,
      connectedAt: Date.now(),
      lastSeenAt: Date.now()
    }
    register(conn, descriptor)
    conn.rpc.respond(id, {
      computerId: minted.computerId,
      apiKey: minted.apiKey,
      protocolVersion: COMPUTER_PROTOCOL_VERSION,
      // exec-proxies waits for an open gap before ending a session (`exitAfterOutput`).
      ptyDataBackpressure: true
    })
    events.emit('computer-enrolled', { computer: { ...descriptor } })
    events.emit('computer-connected', { computer: { ...descriptor } })
    auditAuth(conn, 'computer.enroll', 'success', minted.computerId, {
      name: descriptor.name,
      platform: descriptor.platform,
      version: descriptor.version
    })
    log('computer computer enrolled', { computerId: minted.computerId, name: descriptor.name })
  }

  /**
   * The advertised direct-listener authority, or null. Authority only (env rule 5):
   * a scheme, path or userinfo is refused here so no client ever dials a value the
   * scheme rule did not derive. A bad value costs the direct path, never the link.
   */
  function advertisedDirectAddress(
    conn: ComputerConnection,
    raw: string | null | undefined
  ): string | null {
    if (raw == null) return null
    if (isBareAuthority(raw)) return raw
    protocolError(conn, 'directAddress is not a bare authority; direct link disabled')
    return null
  }

  async function handleHello(
    conn: ComputerConnection,
    params: unknown,
    id: JsonRpcId
  ): Promise<void> {
    const parsed = helloParamsSchema.safeParse(params)
    if (!parsed.success) {
      conn.rpc.respondError(id, ComputerTransportErrorCodes.unauthorized, 'malformed hello request')
      auditAuth(conn, 'computer.hello', 'failure', null, { reason: 'malformed' })
      conn.ws.close(1008, 'malformed hello')
      return
    }
    // v3 (T-27): a reconnect proves its protocol too. Before, only enroll did, so a
    // computer enrolled long ago kept reconnecting across breaking changes — and a
    // pre-v3 computer keeps no local request log, which is the point of v3.
    if (parsed.data.protocolVersion !== COMPUTER_PROTOCOL_VERSION) {
      const sent = parsed.data.protocolVersion ?? '<3 (none sent)'
      conn.rpc.respondError(
        id,
        ComputerTransportErrorCodes.protocolMismatch,
        `hub speaks computer protocol v${COMPUTER_PROTOCOL_VERSION}, computer sent v${sent} — upgrade this computer to the hub's release`
      )
      auditAuth(conn, 'computer.hello', 'failure', null, {
        reason: 'protocol_mismatch',
        protocolVersion: parsed.data.protocolVersion ?? null
      })
      // Valid shape, wrong version: not a flood strike (see computer_in_use below).
      releasePending(conn)
      conn.ws.close(1008, 'protocol mismatch')
      return
    }
    let identity: Awaited<ReturnType<HubComputerGatewayOptions['verifyApiKey']>>
    try {
      identity = await options.verifyApiKey(parsed.data.apiKey, {
        hostId: parsed.data.hostId,
        version: parsed.data.version
      })
    } catch (err) {
      conn.rpc.respondError(
        id,
        err instanceof RpcError ? err.code : ComputerTransportErrorCodes.unauthorized,
        err instanceof Error ? err.message : 'authentication failed'
      )
      auditAuth(conn, 'computer.hello', 'failure', null, {
        reason: 'error',
        code: errorCode(err)
      })
      return
    }
    if (conn.closed) return
    if (!identity) {
      // Keep the socket open so the computer can fall back to `enroll` on the
      // same connection; the auth timeout reaps sessions that never succeed.
      conn.rpc.respondError(id, ComputerTransportErrorCodes.unauthorized, 'unknown api key')
      // Unknown, revoked, or minted for another computer — `verifyApiKey` does not say.
      auditAuth(conn, 'computer.hello', 'failure', null, { reason: 'unknown_key' })
      return
    }
    // A different PROCESS claiming an id whose connection is still live is not a
    // reconnect — it is two computers sharing one credential store (e.g. an
    // orphaned app's computer and the next app's). Letting each supersede the
    // other disposed every session on every takeover. The incumbent keeps the
    // id; the newcomer's dialer retries and gets in once the incumbent is gone
    // (closed, or reaped by the heartbeat watchdog). Same epoch ⇒ the same
    // process over a fresh socket (half-open old one) ⇒ supersede as before. A
    // missing epoch on either side proves nothing ⇒ supersede as before.
    const incumbent = byComputerId.get(identity.computerId)
    const newEpoch = parsed.data.epoch
    if (
      incumbent &&
      incumbent !== conn &&
      isUsable(incumbent) &&
      incumbent.descriptor.epoch !== undefined &&
      newEpoch !== undefined &&
      incumbent.descriptor.epoch !== newEpoch
    ) {
      conn.rpc.respondError(
        id,
        ComputerTransportErrorCodes.computerInUse,
        'another live process is already connected as this computer'
      )
      auditAuth(conn, 'computer.hello', 'failure', identity.computerId, {
        reason: 'computer_in_use'
      })
      log('computer hello refused — another live process holds this computer id', {
        computerId: identity.computerId,
        incumbentEpoch: incumbent.descriptor.epoch,
        refusedEpoch: newEpoch
      })
      // Its credentials were valid — not a flood strike. Without this, a local
      // computer waiting out an incumbent would rate-limit its own address and
      // stay locked out after the incumbent left.
      releasePending(conn)
      conn.ws.close(1008, 'computer in use')
      return
    }
    const verifiedGeneration =
      !options.verifyGeneration ||
      (await options.verifyGeneration(identity.computerId, parsed.data.connectorGeneration))
    if (conn.closed) return
    if (
      !verifiedGeneration ||
      !claimGeneration(identity.computerId, parsed.data.connectorGeneration)
    ) {
      conn.rpc.respondError(
        id,
        ComputerTransportErrorCodes.computerInUse,
        'stale connector generation'
      )
      conn.ws.close(1008)
      return
    }
    const descriptor: ComputerDescriptor = {
      computerId: identity.computerId,
      ...(parsed.data.chatRuntimeReady !== undefined
        ? { chatRuntimeReady: parsed.data.chatRuntimeReady }
        : {}),
      name: identity.name,
      platform: identity.platform,
      version: parsed.data.version ?? identity.version,
      capabilities: identity.capabilities,
      aiConfigHashFiles: parsed.data.aiConfigHashFiles === true,
      authMode: 'hello',
      // From the hello FRAME, not from persistence: the epoch is a property of
      // the live process, and a stored one would survive the restart it exists
      // to detect.
      ...(parsed.data.epoch ? { epoch: parsed.data.epoch } : {}),
      directAddress: advertisedDirectAddress(conn, parsed.data.directAddress),
      peerLoopback: isLoopbackPeer(conn.ip),
      directRtc: parsed.data.directRtc === true,
      directNotAfter: parsed.data.directNotAfter === true,
      directExtend: parsed.data.directExtend === true,
      chatHistoryPages: parsed.data.chatHistoryPages === true,
      promptSummariesAll: parsed.data.promptSummariesAll === true,
      chatTimelineRowSlices: parsed.data.chatTimelineRowSlices === true,
      chatStorageCompaction: parsed.data.chatStorageCompaction === true,
      chatProcessControls: parsed.data.chatProcessControls === true,
      chatControlInvocations: parsed.data.chatControlInvocations === true,
      chatControlLeases: parsed.data.chatControlLeases === true,
      boundedReads: parsed.data.boundedReads === true,
      gitPanelReads: parsed.data.gitPanelReads === true,
      orderedPtyWrites: parsed.data.orderedPtyWrites === true,
      ptyWriteBatches: parsed.data.ptyWriteBatches === true,
      connectedAt: Date.now(),
      lastSeenAt: Date.now()
    }
    register(conn, descriptor)
    conn.rpc.respond(id, {
      computerId: identity.computerId,
      protocolVersion: COMPUTER_PROTOCOL_VERSION,
      // exec-proxies waits for an open gap before ending a session (`exitAfterOutput`).
      ptyDataBackpressure: true
    })
    events.emit('computer-connected', { computer: { ...descriptor } })
    // With how long it was gone and why it went: the outage, in one line.
    const gone = lastDisconnect.get(identity.computerId)
    lastDisconnect.delete(identity.computerId)
    log('computer computer reconnected', {
      computerId: identity.computerId,
      name: descriptor.name,
      version: descriptor.version,
      ...(gone ? { downMs: Date.now() - gone.at, disconnectReason: gone.reason } : {})
    })
  }

  const deliveredEvents = new Map<string, Set<string>>()
  function handleComputerRequest(
    conn: ComputerConnection,
    method: string,
    params: unknown,
    id: JsonRpcId
  ): void {
    if (conn.descriptor && method === 'computer.event') {
      const event = params as { id?: unknown; params?: unknown }
      if (
        !event ||
        typeof event.id !== 'string' ||
        event.id.length > 128 ||
        !computerNotificationSchemas[ComputerNotificationMethods.event].safeParse(event.params)
          .success
      ) {
        conn.rpc.respondError(id, -32602, 'invalid event delivery')
        return
      }
      const computerId = conn.descriptor.computerId
      let ids = deliveredEvents.get(computerId)
      if (!ids) {
        ids = new Set()
        deliveredEvents.set(computerId, ids)
      }
      if (!ids.has(event.id)) {
        ids.add(event.id)
        if (ids.size > 10000) ids.delete(ids.values().next().value!)
        handleComputerNotification(conn, ComputerNotificationMethods.event, event.params)
      }
      conn.rpc.respond(id, { ok: true })
      return
    }
    if (!conn.descriptor) {
      const isAuth = method === ComputerToHubMethods.enroll || method === ComputerToHubMethods.hello
      if (isAuth && limits && ++conn.authAttempts > limits.attemptsPerSocket) {
        conn.rpc.respondError(
          id,
          ComputerTransportErrorCodes.unauthorized,
          'too many authentication attempts on one connection'
        )
        auditLimit(conn.ip, 'computers.attempts_per_socket')
        conn.ws.close(1008, 'too many authentication attempts')
        return
      }
      if (method === ComputerToHubMethods.enroll) {
        void handleEnroll(conn, params, id)
      } else if (method === ComputerToHubMethods.hello) {
        void handleHello(conn, params, id)
      } else {
        conn.rpc.respondError(
          id,
          ComputerTransportErrorCodes.unauthorized,
          'authenticate with enroll or hello first'
        )
        protocolError(conn, `request '${method}' before authentication`)
      }
      return
    }
    markAlive(conn)
    if (method.startsWith('cli.v1.') && cliRelayHandler) {
      void cliRelayHandler(conn.descriptor.computerId, method, params).then(
        (result) => conn.rpc.respond(id, result),
        () =>
          conn.rpc.respondError(
            id,
            JSON_RPC_METHOD_NOT_FOUND,
            'CLI relay request refused or closed'
          )
      )
      return
    }
    switch (method) {
      case ComputerToHubMethods.heartbeat: {
        const parsed = heartbeatParamsSchema.safeParse(params ?? {})
        if (!parsed.success) {
          conn.rpc.respondError(id, JSON_RPC_METHOD_NOT_FOUND, 'malformed heartbeat')
          protocolError(conn, 'malformed heartbeat params')
          return
        }
        const now = Date.now()
        conn.rpc.respond(id, { ts: now })
        if (parsed.data.health)
          options.onComputerHealth?.(conn.descriptor.computerId, parsed.data.health, now)
        return
      }
      case ComputerToHubMethods.chatHibernateCheck: {
        const parsed = chatHibernateCheckParamsSchema.safeParse(params)
        if (!parsed.success || !options.canHibernateChat) {
          conn.rpc.respond(id, { allowed: false })
          return
        }
        const { tabId, reason, idleForMs } = parsed.data
        const check: ChatHibernateCheck =
          reason === 'idle'
            ? { reason, ...(idleForMs !== undefined ? { idleForMs } : {}) }
            : { reason: 'pressure' }
        void options.canHibernateChat(conn.descriptor.computerId, tabId, check).then(
          (allowed) => conn.rpc.respond(id, { allowed }),
          () => conn.rpc.respond(id, { allowed: false })
        )
        return
      }
      case ComputerToHubMethods.chatIdlePolicy: {
        const off: ChatIdlePolicyResult = { idleCloseMs: null }
        const policy = options.chatIdlePolicy
        const computerId = conn.descriptor.computerId
        if (!policy) {
          conn.rpc.respond(id, off)
          return
        }
        void Promise.resolve()
          .then(() => policy(computerId))
          .then(
            (result) => {
              const parsed = chatIdlePolicyResultSchema.safeParse(result)
              conn.rpc.respond(id, parsed.success ? parsed.data : off)
            },
            () => conn.rpc.respond(id, off)
          )
        return
      }
      // Retired report enforcement: an older computer still asks; never block, never nudge.
      case ComputerToHubMethods.agentStopDecision:
        conn.rpc.respond(id, AGENT_STOP_ALLOW)
        return
      case ComputerToHubMethods.agentNudgeDecision:
        conn.rpc.respond(id, AGENT_NUDGE_NONE)
        return
      case ComputerToHubMethods.enroll:
      case ComputerToHubMethods.hello:
        conn.rpc.respondError(
          id,
          ComputerTransportErrorCodes.unauthorized,
          'session already authenticated'
        )
        return
      default:
        conn.rpc.respondError(id, JSON_RPC_METHOD_NOT_FOUND, `method not found: ${method}`)
    }
  }

  function handleComputerNotification(
    conn: ComputerConnection,
    method: string,
    params: unknown
  ): void {
    if (!conn.descriptor) {
      protocolError(conn, `notification '${method}' before authentication`)
      return
    }
    const schema = computerNotificationSchemas[method as keyof typeof computerNotificationSchemas]
    if (!schema) {
      protocolError(conn, `unknown notification method: ${method}`)
      return
    }
    const parsed = schema.safeParse(params)
    if (!parsed.success) {
      protocolError(conn, `malformed '${method}' notification: ${parsed.error.message}`)
      return
    }
    markAlive(conn)
    const computerId = conn.descriptor.computerId
    switch (method) {
      case ComputerNotificationMethods.ptyData:
        countOutput(conn, parsed.data as PtyDataParams)
        events.emit('pty.data', { computerId, ...(parsed.data as PtyDataParams) })
        return
      case ComputerNotificationMethods.ptyExit:
        conn.outputRate.delete((parsed.data as PtyExitParams).sessionId)
        events.emit('pty.exit', { computerId, ...(parsed.data as PtyExitParams) })
        return
      case ComputerNotificationMethods.procData:
        events.emit('proc.data', { computerId, ...(parsed.data as ProcDataParams) })
        return
      case ComputerNotificationMethods.procExit:
        events.emit('proc.exit', { computerId, ...(parsed.data as ProcExitParams) })
        return
      case ComputerNotificationMethods.event:
        events.emit('event', { computerId, ...(parsed.data as ComputerEventParams) })
        return
      case ComputerNotificationMethods.fsChange:
        events.emit('fs.change', { computerId, ...(parsed.data as FsChangeParams) })
        return
    }
  }

  function handleConnection(ws: WebSocket, peer?: ComputerPeer): void {
    if (closed) {
      ws.terminate()
      return
    }
    const ip = peer?.ip ?? null
    // Re-checked here for a host that adopts sockets without `admitUpgrade` first; in
    // the hub it was asked in the same tick, so this agrees with it.
    const admission = overLimit(ip)
    if (!admission.ok) {
      auditLimit(ip, admission.limit, admission.retryAfterSec)
      ws.terminate()
      return
    }
    const conn: ComputerConnection = {
      ws,
      ip,
      pendingBucket: null,
      authAttempts: 0,
      rpc: null as unknown as DuplexRpc,
      descriptor: null,
      heartbeatTimer: null,
      authTimer: null,
      closed: false,
      lastAliveAwakeMs: 0,
      observedResumeAt: 0,
      liveness: 'usable',
      probe: null,
      slowRequests: new Map(),
      outputRate: new Map(),
      lackedMethods: new Map(),
      order: createRequestOrderer(),
      closeReason: null,
      connectedAt: null,
      closeCode: null,
      closeText: null
    }
    conn.rpc = new DuplexRpc({
      label: 'computer-hub',
      defaultRequestTimeoutMs: requestTimeoutMs,
      maxFrameBytes,
      // Refused before sending; the connection stays up (see ../shared/frame-limit).
      onFrameTooLarge: (info) =>
        diagnostic('computer.frame_too_large', {
          computerId: conn.descriptor?.computerId ?? null,
          direction: 'outbound',
          ...info
        }),
      write: (line) => {
        ws.send(line)
      },
      onPeerRequest: (method, params, id) => handleComputerRequest(conn, method, params, id),
      onNotification: (method, params) => handleComputerNotification(conn, method, params),
      onPeerResponse: () => markAlive(conn),
      onParseError: (line, err) => protocolError(conn, `unparseable frame: ${String(err)}`, line)
    })
    connections.add(conn)
    if (limits) {
      const bucket = addressBucket(ip)
      conn.pendingBucket = bucket
      pendingByBucket.set(bucket, (pendingByBucket.get(bucket) ?? 0) + 1)
      pendingTotal += 1
    }

    if (authTimeoutMs > 0) {
      conn.authTimer = setTimeout(() => {
        if (!conn.descriptor) {
          protocolError(conn, 'authentication timeout')
          teardown(conn, 'auth-timeout')
          ws.terminate()
        }
      }, authTimeoutMs)
      conn.authTimer.unref?.()
    }

    ws.on('message', (data, binary) => {
      if (!conn.descriptor && wsDataByteLength(data) > PRE_AUTH_FRAME_MAX_BYTES) {
        // Dropped unparsed: see PRE_AUTH_FRAME_MAX_BYTES. 1009 = message too big.
        protocolError(conn, `unauthenticated frame over ${PRE_AUTH_FRAME_MAX_BYTES} bytes`)
        ws.close(1009, 'frame too large before authentication')
        return
      }
      // The capped binary header length starts with NUL. Older peers can still
      // send a JSON document in a binary WebSocket message.
      if (binary && Buffer.isBuffer(data) && data[0] === 0) {
        if (conn.descriptor) conn.rpc.handleBinaryReply(data)
        return
      }
      for (const line of wsDataToText(data).split('\n')) {
        if (line.trim().length > 0) conn.rpc.handleLine(line)
      }
    })
    ws.on('close', (code?: number, reason?: Buffer) => {
      // Recorded for the disconnect line only — never in the way of the teardown (a
      // socket-like peer may close with no code or reason at all).
      conn.closeCode = typeof code === 'number' ? code : null
      conn.closeText = Buffer.isBuffer(reason)
        ? reason.toString('utf8').slice(0, 200) || null
        : null
      teardown(conn, conn.closeReason ?? 'socket-closed')
    })
    ws.on('error', (err) => {
      if (isWsMessageTooLargeError(err)) {
        // The computer sent a frame over the limit (it should have refused it itself).
        // ws must close the socket (1009) and exposes no size: say what we do know —
        // the limit, and which requests it was answering — instead of a bare close.
        conn.closeReason = 'frame-too-large'
        const pendingMethods = conn.rpc.pendingMethods()
        diagnostic('computer.frame_too_large', {
          computerId: conn.descriptor?.computerId ?? null,
          direction: 'inbound',
          limitBytes: maxFrameBytes,
          pendingMethods
        })
        protocolError(
          conn,
          `frame over the ${maxFrameBytes}-byte limit (in flight: ${pendingMethods.join(', ') || 'none'}); connection closed`
        )
        return
      }
      log('computer computer socket error', {
        computerId: conn.descriptor?.computerId,
        error: String(err)
      })
    })
  }

  function getConnection(computerId: string): ComputerConnection | null {
    return byComputerId.get(computerId) ?? null
  }

  let cliRelayHandler:
    | ((computerId: string, method: string, params: unknown) => Promise<unknown>)
    | null = null
  return {
    setCliRelayHandler(handler) {
      cliRelayHandler = handler
    },
    events,
    maxFrameBytes,
    admitUpgrade,
    handleConnection,
    request<T = unknown>(
      computerId: string,
      method: string,
      params?: unknown,
      timeoutMs?: number,
      // Only the caller's own work passes its signal (an upload, a range read). Never an
      // ambient default: hub work a caller merely started must outlive it.
      signal?: AbortSignal
    ): Promise<T> {
      // The privileged ones are audited here, the single door (see hub-audit.ts). Actor,
      // ip and route come from the caller's request context, captured by the promise
      // chain this call starts.
      const audited = auditedHubCall(method, params)
      const audit = (outcome: SecurityOutcome, err?: unknown): void => {
        if (!audited) return
        if (audited.aggregate && outcome === 'success') {
          const ctx = currentSecurityContext()
          readAudit.add({
            event: audited.event,
            actor: ctx?.actor ?? null,
            ip: ctx?.ip ?? null,
            computerId,
            command:
              typeof audited.detail.subcommand === 'string' ? audited.detail.subcommand : null
          })
          return
        }
        securityEvent({
          event: audited.event,
          // The computer's own policy said no (T-27): a refusal, not a malfunction.
          outcome:
            outcome === 'failure' &&
            err instanceof RpcError &&
            err.code === ComputerTransportErrorCodes.refusedByComputer
              ? 'denied'
              : outcome,
          targetKind: 'computer',
          targetId: computerId,
          detail: err === undefined ? audited.detail : { ...audited.detail, code: errorCode(err) }
        })
      }
      const conn = getConnection(computerId)
      if (!conn) {
        const err = new RpcError(
          ComputerTransportErrorCodes.unknownComputer,
          `computer '${computerId}' is not connected`
        )
        audit('failure', err)
        return Promise.reject(err)
      }
      const lackedCode = conn.lackedMethods.get(method)
      if (lackedCode !== undefined) {
        const err = new ComputerUpdatePendingError(method, lackedCode, conn.descriptor?.version)
        audit('failure', err)
        return Promise.reject(err)
      }
      // Who asked, for the computer's local request log (T-27). Same context the
      // audit line above reads; none = the hub acting on its own behalf.
      const ctx = currentSecurityContext()
      // The path scope the router authorized rides beside the actor: the computer
      // confines every path of this request to it (platform/path-scope).
      const pathScope = currentPathScope()
      const actor: RequestActor = {
        userId: ctx?.actor ? ctx.actor.slice(0, 200) : null,
        route: ctx?.route ? ctx.route.slice(0, 200) : null,
        ...(pathScope ? { pathScope } : {})
      }
      const binary = isArtifactRangeRequest(method, params)
      const wireParams = binary ? { ...params, binaryReply: true } : params
      const send = (sentParams: unknown = wireParams) => {
        if (getConnection(computerId) !== conn || conn.closed)
          throw new Error('Computer connection changed before command delivery')
        return conn.rpc.request<T>(method, sentParams, timeoutMs, actor, signal, binary)
      }
      const { authorizeRequest, beforeRequest } = options
      const startedAt = Date.now()
      const pendingAtStart = conn.rpc.pendingCount
      // A session's writes keep the order they were made in, whatever the checks take
      // (request-order.ts): queued now, sent once theirs passed and those ahead went.
      const orderKey = requestOrderKey(method, params)
      // Where a write's time goes (`computer.pty_write_slow`): its checks, its wait
      // behind the writes ahead, its round trip. 0 = not reached (merged into another).
      const timing = orderKey ? { gatesDoneAt: 0, sentAt: 0 } : null
      const gates = () =>
        Promise.resolve()
          .then(() => authorizeRequest?.(computerId, method))
          .then(() => beforeRequest?.(computerId, method, params))
          .then(() => {
            if (timing) timing.gatesDoneAt = Date.now()
          })
      const timedSend = (sentParams?: unknown) => {
        if (timing) timing.sentAt = Date.now()
        return send(sentParams)
      }
      const sent = (
        orderKey
          ? conn.order.enqueue<T>(orderKey, {
              params: wireParams,
              pipelined: conn.descriptor?.orderedPtyWrites === true,
              gates,
              send: timedSend,
              ...(conn.descriptor?.ptyWriteBatches === true && !audited && !signal && !binary
                ? {
                    mergeKey: batchKey(actor, timeoutMs, params),
                    merge: mergePtyWrites
                  }
                : {})
            })
          : authorizeRequest || beforeRequest
            ? gates().then(() => send())
            : conn.rpc.request<T>(method, wireParams, timeoutMs, actor, signal, binary)
      )
        .catch((err: unknown) => {
          if (isFrameTooLargeError(err) && (err.data as { frame?: unknown })?.frame === 'reply') {
            const data = err.data as { bytes?: unknown; limitBytes?: unknown }
            diagnostic('computer.reply_too_large', {
              computerId,
              method,
              bytes: data.bytes ?? null,
              limitBytes: data.limitBytes ?? null
            })
          }
          if (isUnknownMethodAnswer(err, method)) {
            conn.lackedMethods.set(method, err.code)
            throw new ComputerUpdatePendingError(method, err.code, conn.descriptor?.version)
          }
          throw err
        })
        .finally(() => {
          const endedAt = Date.now()
          const durationMs = endedAt - startedAt
          if (timing && durationMs >= PTY_WRITE_SLOW_MS) {
            const last = conn.slowRequests.get(SLOW_WRITE_KEY) ?? 0
            if (endedAt - last >= SLOW_REPORT_INTERVAL_MS) {
              conn.slowRequests.set(SLOW_WRITE_KEY, endedAt)
              const sentAt = timing.sentAt || null
              diagnostic('computer.pty_write_slow', {
                computerId,
                durationMs,
                gatesMs: timing.gatesDoneAt ? timing.gatesDoneAt - startedAt : null,
                queuedMs: timing.gatesDoneAt && sentAt ? sentAt - timing.gatesDoneAt : null,
                replyMs: sentAt ? endedAt - sentAt : null,
                merged: sentAt === null,
                pendingAtStart,
                pendingRequests: conn.rpc.pendingCount,
                queuedRequests: conn.order.size()
              })
            }
          }
          if (durationMs < 1_000) return
          // At most one slow event per computer/method per ten seconds under a flood.
          const last = conn.slowRequests.get(method) ?? 0
          if (Date.now() - last < SLOW_REPORT_INTERVAL_MS) return
          conn.slowRequests.set(method, Date.now())
          diagnostic('computer.request_slow', {
            computerId,
            method,
            durationMs,
            pendingAtStart,
            pendingRequests: conn.rpc.pendingCount
          })
        })
      if (!audited) {
        // An unaudited method (a read, a probe) still leaves a line when the computer
        // REFUSES it by its own policy (T-27) — a jail refusal is worth seeing.
        return sent.catch((err: unknown) => {
          if (
            err instanceof RpcError &&
            err.code === ComputerTransportErrorCodes.refusedByComputer
          ) {
            securityEvent({
              event: 'computer.refused',
              outcome: 'denied',
              targetKind: 'computer',
              targetId: computerId,
              detail: { method, code: err.code }
            })
          }
          throw err
        })
      }
      return sent.then(
        (result) => {
          audit('success')
          return result
        },
        (err: unknown) => {
          audit('failure', err)
          throw err
        }
      )
    },
    notify(computerId: string, method: string, params?: unknown): void {
      getConnection(computerId)?.rpc.notify(method, params)
    },
    listComputers(): ComputerDescriptor[] {
      for (const conn of byComputerId.values()) refreshLiveness(conn)
      return [...byComputerId.values()]
        .filter(
          (conn): conn is ComputerConnection & { descriptor: ComputerDescriptor } =>
            conn.descriptor !== null
        )
        .map((conn) => ({ ...conn.descriptor }))
    },
    listUsableComputers(): ComputerDescriptor[] {
      return [...byComputerId.values()].filter(isUsable).map((conn) => ({ ...conn.descriptor }))
    },
    isComputerUsable(computerId: string): boolean {
      const conn = byComputerId.get(computerId)
      return conn !== undefined && isUsable(conn)
    },
    lacksMethod(computerId: string, method: string): boolean {
      return byComputerId.get(computerId)?.lackedMethods.has(method) ?? false
    },
    isUpdatePending(computerId: string): boolean {
      return byComputerId.get(computerId)?.descriptor?.chatRuntimeReady === false
    },
    disconnect(computerId: string, reason: string): boolean {
      const conn = byComputerId.get(computerId)
      if (!conn) return false
      teardown(conn, reason)
      // 1008 = policy violation. A close reason is capped at 123 bytes.
      conn.ws.close(1008, reason.slice(0, 120))
      return true
    },
    close(): void {
      closed = true
      clock.dispose()
      readAudit.flush()
      for (const conn of [...connections]) {
        teardown(conn, 'gateway-closed')
        conn.ws.terminate()
      }
      events.removeAllListeners()
    }
  }
}
