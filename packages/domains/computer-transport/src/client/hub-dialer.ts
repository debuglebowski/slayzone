/**
 * Computer-side hub dialer. Owns the single outbound WebSocket to the hub and
 * the full session lifecycle:
 *
 *  - dial `wss://hub/...` — the hub's front end certificate is verified the normal
 *    way (CA chain + hostname, Node's trust store); nothing is pinned or relaxed
 *  - authenticate: `hello` with stored credentials, falling back to `enroll`
 *    with the join token (credentials are persisted via the injected store)
 *  - heartbeat loop — an unanswered heartbeat tears the socket down
 *  - reconnect with exponential backoff; a rejected join token is fatal
 *  - host wake (sleep/resume): check the socket at once, retry at once, backoff
 *    restarted — nothing else tells a socket idle across a sleep that it died
 *
 * Hub→computer requests are dispatched to `onHubRequest`; `ping` is answered
 * internally. The dialer knows nothing about pty/fs/git semantics.
 *
 * @module computer/client/hub-dialer
 */

import { randomUUID } from 'node:crypto'
import WebSocket from 'ws'
import { TypedEventEmitter } from '../shared/events'
import {
  enrollResultSchema,
  type EnrollResult,
  COMPUTER_PROTOCOL_VERSION,
  type ComputerHealth,
  ComputerTransportErrorCodes,
  helloResultSchema,
  HubToComputerMethods,
  ComputerToHubMethods,
  ComputerNotificationMethods
} from '../shared/frames'
import { COMPUTER_FRAME_MAX_BYTES } from '../shared/frame-limit'
import { wsCompression } from '../shared/ws-compression'
import { DuplexRpc, JSON_RPC_INTERNAL_ERROR, RpcError } from '../shared/rpc'
import { requestOrderKey } from '../shared/request-order'
import { isArtifactRangeRequest, isWsMessageTooLargeError, wsDataToText } from '../shared/ws-data'
import { processSuspendClock, type SuspendClock } from '@slayzone/platform/suspend-clock'
import {
  attemptReachingDelayMs,
  computeBackoffDelayMs,
  isLocalNetworkError,
  type BackoffOptions
} from './backoff'
import type { ComputerCredentialStore } from './credential-store'

export type HubDialerState =
  | 'stopped'
  | 'connecting'
  | 'authenticating'
  | 'connected'
  | 'waiting-retry'

export interface ComputerIdentity {
  /** false: authenticated maintenance bridge, with no chat/new-work admission. */
  chatRuntimeReady?: boolean
  /** Supplied by the host that actually implements the filesystem handler. */
  aiConfigHashFiles?: boolean
  /** Implementing host answers bounded event/replay pages. Absent = legacy whole reads. */
  chatHistoryPages?: boolean
  /** Implementing host accepts `timelinePages`' optional fifth `startRow` argument. */
  chatTimelineRowSlices?: boolean
  /** Implementing host answers `prompt.summaries` with `all: true`. Absent = 500-id batches. */
  promptSummariesAll?: boolean
  /** Implementing runtime owns chat storage compaction. Absent = unavailable. */
  chatStorageCompaction?: boolean
  /** Host implements generation-scoped transient provider/process control ACKs. */
  chatProcessControls?: boolean
  chatControlInvocations?: boolean
  chatControlLeases?: boolean
  /** Host implements the paged git and ranged/staged chat operations. Absent: legacy. */
  boundedReads?: boolean
  /** Host answers the git panel's batched reads (`getGitSummary`, `getBranchGraph`). */
  gitPanelReads?: boolean
  /** Host applies a `pty.write` batch (`more`, request-order.ts). */
  ptyWriteBatches?: boolean
  name: string
  /** `${process.platform}-${process.arch}`. */
  platform: string
  version: string
  capabilities: string[]
  /** Which physical box this computer is on — groups it with its siblings.
   *  Optional: absent means ungrouped, never "same box as someone else". */
  hostId?: string
  /**
   * v8: the authority clients dial for this computer's direct listener, sent on
   * every enroll/hello. Read at send time, so a listener that bound after the
   * dialer was built is still advertised. Absent/null = no direct listener.
   */
  directAddress?: () => string | null
  /** v8: whether this computer answers WebRTC offers; read at send time. Absent = no. */
  directRtc?: () => boolean
}

export type HubDialerEvents = {
  'state-change': { state: HubDialerState }
  connected: { computerId: string; mode: 'enroll' | 'hello' }
  disconnected: { reason: string }
  'reconnect-scheduled': { attempt: number; delayMs: number }
  /**
   * `fatal: true` means the dialer gave up (bad join token, missing creds…).
   *
   * `reason: 'needs-re-enrollment'` is the one an operator can act on: the hub
   * refused this computer's stored api key, so the computer's identity no longer
   * exists as far as the hub is concerned. That is always the result of a human
   * action — storage deleted, one of the two DBs restored without the other, or
   * the computer revoked — so the fix is to enroll it again, not to retry. Callers
   * should surface it rather than string-matching the message.
   */
  error: { error: Error; fatal: boolean; reason?: 'needs-re-enrollment' }
  /** Hub→computer notification (none defined in protocol v1; future-proofing). */
  notification: { method: string; params: unknown }
}

export interface HubDialerOptions {
  connectorGeneration?: number
  /** `ws://` or `wss://` hub computer endpoint. */
  url: string
  identity: ComputerIdentity
  credentialStore: ComputerCredentialStore
  /** Required for first contact; reconnects use stored credentials. */
  joinToken?: string
  /**
   * Obtain a FRESH join token. Called only when enrollment is needed and the
   * configured `joinToken` has already been refused — i.e. the one-shot recovery
   * path below.
   *
   * Why this exists: join tokens are SINGLE-USE. If a stored api key ever fails
   * verification (a rebuilt hub-auth DB, a wiped `computers` row, a restored
   * backup), the dialer falls back to enrolling — with a token it already spent.
   * The hub answers "join token rejected: unknown", which is an explicit refusal,
   * so it was treated as fatal and the computer never came back until its process
   * was restarted. With computers as the only execution path, that means nothing
   * can run at all.
   *
   * Return `null` when a token cannot be minted; enrollment then fails as before.
   * Absent → today's behavior exactly (no re-mint, refusal is fatal).
   */
  refreshJoinToken?: () => Promise<string | null>
  /**
   * Handle a hub→computer request; resolve with the result or throw an
   * `RpcError` to control the error code. When omitted, every request is
   * answered with `-32001 unimplemented`.
   *
   * `actor` is the request envelope's raw `actor` member (`undefined` from a pre-v3
   * hub) — see `requestActorSchema`. Validating it is the handler's job.
   */
  onHubRequest?: (
    method: string,
    params: unknown,
    actor: unknown,
    signal?: AbortSignal
  ) => Promise<unknown> | unknown
  /** Default 15s; `0` disables the loop. */
  heartbeatIntervalMs?: number
  computerHealth?: () => ComputerHealth | undefined | Promise<ComputerHealth | undefined>
  /** Reply window for one heartbeat before the socket is torn down. Default 10s. */
  heartbeatTimeoutMs?: number
  /** Default timeout for computer→hub requests. Default 30s. */
  requestTimeoutMs?: number
  backoff?: Partial<BackoffOptions>
  /**
   * Longest wait between attempts while connects fail on THIS side (no DNS, no
   * route — `isLocalNetworkError`). Default 5s. Nothing reaches the hub then, so the
   * `backoff` cap that spares the hub does not apply, and a network that comes back
   * (a laptop waking, a network switch) is noticed within this.
   */
  networkDownMaxDelayMs?: number
  /**
   * How long one connect may take to open the socket (TCP + TLS + upgrade) before it
   * is given up and retried. Default 10s. Without it a connect started while the
   * network was half up waits for the OS to give up (minutes).
   */
  handshakeTimeoutMs?: number
  /**
   * Tells the dialer the host woke from sleep. Default: this process's suspend clock.
   * `null` disables wake handling.
   */
  suspendClock?: Pick<SuspendClock, 'onResume'> | null
  /** Reply window for the heartbeat sent at wake. Default 3s. */
  wakeProbeTimeoutMs?: number
  /**
   * Override this process's epoch (see {@link PROCESS_EPOCH}). Only tests should
   * set it — two dialers in ONE process share the module-level epoch, so
   * simulating a computer RESTART (rather than a reconnect) requires saying so.
   */
  epoch?: string
  /** Injectable randomness for backoff jitter (tests). */
  random?: () => number
  /**
   * Largest frame either way, in UTF-8 bytes (the socket's `maxPayload` and the
   * send-side cap). Default {@link COMPUTER_FRAME_MAX_BYTES}; tests lower it.
   */
  maxFrameBytes?: number
  /**
   * Socket backlog (`bufferedAmount`, bytes) at which live `pty.data` stops, and
   * below which it resumes, checked every `pollMs` while held. Defaults
   * {@link DEFAULT_PTY_DATA_WATERMARKS}. Applies only against a hub that advertises
   * `ptyDataBackpressure`.
   */
  ptyDataWatermarks?: Partial<PtyDataWatermarks>
  log?: (message: string, meta?: Record<string, unknown>) => void
}

export interface PtyDataWatermarks {
  high: number
  low: number
  pollMs: number
}

export const DEFAULT_PTY_DATA_WATERMARKS: PtyDataWatermarks = {
  high: 1024 * 1024,
  low: 256 * 1024,
  pollMs: 16
}

/**
 * This computer PROCESS's epoch — minted once at module load, sent on every
 * enroll/hello. Constant across all of this process's reconnects, different in
 * any restarted process, which is exactly what lets the hub tell "my socket
 * dropped" from "the computer died" and reattach to still-live pty sessions
 * instead of declaring them dead. See `epochField` in shared/frames.
 */
const PROCESS_EPOCH = randomUUID()

const DEFAULT_HEARTBEAT_INTERVAL_MS = 15_000
const DEFAULT_HEARTBEAT_TIMEOUT_MS = 10_000
const DEFAULT_NETWORK_DOWN_MAX_DELAY_MS = 5_000
const DEFAULT_HANDSHAKE_TIMEOUT_MS = 10_000
/**
 * The hub answers a heartbeat in one round trip; a socket that was idle across a
 * sleep and stays silent this long is treated as dead. A live socket wrongly given
 * up costs one reconnect; a dead one kept costs the full heartbeat cycle (≤ 25s).
 */
const DEFAULT_WAKE_PROBE_TIMEOUT_MS = 3_000

interface Connection {
  ws: WebSocket
  rpc: DuplexRpc
  heartbeatTimer: ReturnType<typeof setInterval> | null
  heartbeatInFlight: boolean
  authenticated: boolean
  /**
   * Hub requests read before `onAuthenticated` ran: the hub sends as soon as it accepts
   * us, so its first requests can arrive with the hello/enroll reply itself. Handled,
   * in order, once this computer knows its identity; dropped with the connection.
   */
  heldRequests: Array<() => void>
  /** The socket failed on this side (no DNS, no route): see `networkDownMaxDelayMs`. */
  failedLocally: boolean
  /** The hub fills a seq gap before it ends a session: live output may be held. */
  ptyDataBackpressure: boolean
  /** While the socket is backed up: the newest held `pty.data` per session+spawn. */
  heldPtyData: Map<string, { sessionId: string; params: unknown }>
  holdTimer: ReturnType<typeof setInterval> | null
  holdStats: { since: number; peakBytes: number; chunks: number; chars: number }
}

export class HubDialer {
  readonly events: TypedEventEmitter<HubDialerEvents>

  private readonly opts: HubDialerOptions
  private readonly log: (message: string, meta?: Record<string, unknown>) => void

  private stateValue: HubDialerState = 'stopped'
  private current: Connection | null = null
  private retryTimer: ReturnType<typeof setTimeout> | null = null
  private retryAttempt = 0
  private computerIdValue: string | null = null
  private stopping = false
  private fatalStop = false
  /** Fresh token from `refreshJoinToken`, preferred over `opts.joinToken` once set. */
  private currentJoinToken: string | null = null
  /** One re-mint per connection attempt, so a hub that refuses every token cannot
   *  become a mint loop. Reset on each new connection. */
  private triedTokenRefresh = false
  private stopWakeWatch: (() => void) | null = null

  constructor(opts: HubDialerOptions) {
    this.opts = opts
    this.log =
      opts.log ??
      (() => {
        // No logger supplied: the dialer's diagnostics are the embedder's to
        // route, and it must stay usable (tests, the CLI) without one.
      })
    this.events = new TypedEventEmitter<HubDialerEvents>((event, err) => {
      this.log('computer dialer listener threw', { event: String(event), error: String(err) })
    })
    const protocol = new URL(opts.url).protocol
    if (protocol !== 'ws:' && protocol !== 'wss:') {
      throw new Error(`hub url must be ws:// or wss://, got '${opts.url}'`)
    }
  }

  get state(): HubDialerState {
    return this.stateValue
  }

  /** Set once authenticated; survives reconnects. */
  get computerId(): string | null {
    return this.computerIdValue
  }

  /** This process's incarnation id, sent on every enroll/hello. */
  private get epoch(): string {
    return this.opts.epoch ?? PROCESS_EPOCH
  }

  start(): void {
    if (this.stateValue !== 'stopped') return
    this.stopping = false
    this.fatalStop = false
    this.retryAttempt = 0
    const clock =
      this.opts.suspendClock === undefined ? processSuspendClock() : this.opts.suspendClock
    // A fatal error leaves the dialer stopped with its watch in place; start() again
    // must not add a second one.
    this.stopWakeWatch?.()
    this.stopWakeWatch = clock?.onResume(() => this.handleHostResume()) ?? null
    this.connect()
  }

  async stop(): Promise<void> {
    this.stopping = true
    this.stopWakeWatch?.()
    this.stopWakeWatch = null
    if (this.retryTimer) {
      clearTimeout(this.retryTimer)
      this.retryTimer = null
    }
    const conn = this.current
    if (conn) {
      const closed = new Promise<void>((resolve) => conn.ws.once('close', () => resolve()))
      if (conn.ws.readyState === WebSocket.OPEN) {
        conn.ws.close(1000, 'computer-stop')
      } else {
        conn.ws.terminate()
      }
      await closed
    }
    this.setState('stopped')
  }

  /**
   * Fire-and-forget notification to the hub (e.g. `pty.data`). Returns false
   * when not connected — callers relying on delivery must buffer and replay
   * via the seq protocol.
   */
  notify(method: string, params?: unknown): boolean {
    const conn = this.current
    if (!conn?.authenticated || conn.rpc.isDisposed) return false
    if (conn.ptyDataBackpressure) {
      if (method === ComputerNotificationMethods.ptyData && this.holdPtyData(conn, params)) {
        return true
      }
      // The session's newest output first: the hub fills the gap before it ends it.
      if (method === ComputerNotificationMethods.ptyExit) this.releaseHeld(conn, params)
    }
    conn.rpc.notify(method, params)
    return true
  }

  /**
   * Backpressure for live terminal output. Above the high mark nothing more is
   * queued on a socket that cannot drain: each session's chunks are dropped but the
   * newest, which goes once the backlog is under the low mark. Its seq is past the
   * dropped ones, so the hub sees the gap and backfills it from the computer's
   * buffer (`pty.getBufferSince`). Replies (write acks included) are never held.
   */
  private holdPtyData(conn: Connection, params: unknown): boolean {
    const chunk = params as { sessionId?: unknown; spawnId?: unknown; data?: unknown }
    if (typeof chunk?.sessionId !== 'string') return false
    const marks = this.watermarks
    if (conn.holdTimer === null) {
      const backlog = conn.ws.bufferedAmount
      if (backlog <= marks.high) return false
      conn.holdStats = { since: Date.now(), peakBytes: backlog, chunks: 0, chars: 0 }
      this.log('computer dialer paused live terminal output (socket backed up)', {
        bufferedAmount: backlog,
        highBytes: marks.high
      })
      // The headless computer must resume output when the socket drains, even with no visible UI.
      // eslint-disable-next-line no-restricted-syntax
      conn.holdTimer = setInterval(() => this.pollHeld(conn), marks.pollMs)
      conn.holdTimer.unref?.()
    }
    const key = `${chunk.sessionId}\0${typeof chunk.spawnId === 'string' ? chunk.spawnId : ''}`
    conn.heldPtyData.set(key, { sessionId: chunk.sessionId, params })
    conn.holdStats.chunks += 1
    if (typeof chunk.data === 'string') conn.holdStats.chars += chunk.data.length
    return true
  }

  private pollHeld(conn: Connection): void {
    if (this.current !== conn || conn.rpc.isDisposed) {
      this.stopHolding(conn)
      return
    }
    const backlog = conn.ws.bufferedAmount
    conn.holdStats.peakBytes = Math.max(conn.holdStats.peakBytes, backlog)
    if (backlog > this.watermarks.low) return
    const held = [...conn.heldPtyData.values()]
    const stats = conn.holdStats
    this.stopHolding(conn)
    for (const { params } of held) conn.rpc.notify(ComputerNotificationMethods.ptyData, params)
    this.log('computer dialer resumed live terminal output', {
      bufferedAmount: backlog,
      pausedMs: Date.now() - stats.since,
      peakBufferedAmount: stats.peakBytes,
      sessions: new Set(held.map((h) => h.sessionId)).size,
      heldChunks: stats.chunks,
      heldChars: stats.chars
    })
  }

  private releaseHeld(conn: Connection, params: unknown): void {
    const sessionId = (params as { sessionId?: unknown } | undefined)?.sessionId
    if (conn.heldPtyData.size === 0 || typeof sessionId !== 'string') return
    for (const [key, held] of conn.heldPtyData) {
      if (held.sessionId !== sessionId) continue
      conn.heldPtyData.delete(key)
      conn.rpc.notify(ComputerNotificationMethods.ptyData, held.params)
    }
  }

  private stopHolding(conn: Connection): void {
    if (conn.holdTimer) clearInterval(conn.holdTimer)
    conn.holdTimer = null
    conn.heldPtyData.clear()
  }

  private get watermarks(): PtyDataWatermarks {
    return { ...DEFAULT_PTY_DATA_WATERMARKS, ...this.opts.ptyDataWatermarks }
  }

  /** Computer→hub request. Rejects when not connected. */
  request<T = unknown>(method: string, params?: unknown, timeoutMs?: number): Promise<T> {
    const conn = this.current
    if (!conn?.authenticated || conn.rpc.isDisposed) {
      return Promise.reject(new Error('computer dialer is not connected to the hub'))
    }
    return conn.rpc.request<T>(method, params, timeoutMs)
  }

  // -------------------------------------------------------------------------

  private setState(state: HubDialerState): void {
    if (this.stateValue === state) return
    this.stateValue = state
    this.events.emit('state-change', { state })
  }

  private connect(): void {
    this.retryTimer = null
    // Per-connection guard: a fresh attempt may legitimately need to re-mint again
    // (e.g. the hub was rebuilt between attempts), but within ONE attempt only once.
    this.triedTokenRefresh = false
    this.setState('connecting')
    // No TLS options: a wss:// hub is verified with Node's defaults (CA chain +
    // hostname). There is deliberately no pin and no way to skip verification.
    const maxFrameBytes = this.opts.maxFrameBytes ?? COMPUTER_FRAME_MAX_BYTES
    const ws = new WebSocket(this.opts.url, {
      maxPayload: maxFrameBytes,
      perMessageDeflate: wsCompression,
      handshakeTimeout: this.opts.handshakeTimeoutMs ?? DEFAULT_HANDSHAKE_TIMEOUT_MS
    })
    const conn: Connection = {
      ws,
      rpc: null as unknown as DuplexRpc,
      heartbeatTimer: null,
      heartbeatInFlight: false,
      failedLocally: false,
      authenticated: false,
      heldRequests: [],
      ptyDataBackpressure: false,
      heldPtyData: new Map(),
      holdTimer: null,
      holdStats: { since: 0, peakBytes: 0, chunks: 0, chars: 0 }
    }
    conn.rpc = new DuplexRpc({
      label: 'computer-computer',
      defaultRequestTimeoutMs: this.opts.requestTimeoutMs,
      maxFrameBytes,
      // Refused before sending, so the hub never closes the socket over it.
      onFrameTooLarge: (info) =>
        this.log('computer dialer refused a frame over the frame limit', { ...info }),
      write: (line) => {
        ws.send(line)
      },
      writeBinary: (packet) => ws.send(packet),
      onPeerRequest: (method, params, id, actor, signal) =>
        this.handleHubRequest(conn, method, params, id, actor, signal),
      onNotification: (method, params) => this.events.emit('notification', { method, params }),
      onParseError: (line, err) => {
        this.log('computer dialer received malformed frame', { error: String(err), line })
      }
    })
    this.current = conn

    ws.on('open', () => {
      if (this.current === conn && !this.stopping) void this.authenticate(conn)
    })
    ws.on('message', (data) => {
      for (const line of wsDataToText(data).split('\n')) {
        if (line.trim().length > 0) conn.rpc.handleLine(line)
      }
    })
    ws.on('error', (err) => {
      if (this.current !== conn) return
      if (isWsMessageTooLargeError(err)) {
        // ws closes 1009 and exposes no size; the limit and in-flight requests are
        // what we know (the hub should have refused the frame itself).
        this.log('hub frame exceeded the frame limit; connection closed', {
          limitBytes: maxFrameBytes,
          pendingMethods: conn.rpc.pendingMethods()
        })
      }
      if (isLocalNetworkError(err)) conn.failedLocally = true
      this.log('computer dialer socket error', { error: String(err) })
      this.events.emit('error', {
        error: err instanceof Error ? err : new Error(String(err)),
        fatal: false
      })
    })
    ws.on('close', (code, reasonBuf) => {
      this.handleClose(conn, code, reasonBuf.toString())
    })
  }

  /** One `enroll` round-trip with the given token. Throws on any failure. */
  private async enroll(conn: Connection, joinToken: string): Promise<EnrollResult> {
    const raw = await conn.rpc.request(ComputerToHubMethods.enroll, {
      joinToken,
      name: this.opts.identity.name,
      platform: this.opts.identity.platform,
      version: this.opts.identity.version,
      capabilities: this.opts.identity.capabilities,
      aiConfigHashFiles: this.opts.identity.aiConfigHashFiles === true,
      protocolVersion: COMPUTER_PROTOCOL_VERSION,
      ...(this.opts.identity.chatRuntimeReady !== undefined
        ? { chatRuntimeReady: this.opts.identity.chatRuntimeReady }
        : {}),
      connectorGeneration: this.opts.connectorGeneration,
      epoch: this.epoch,
      ...(this.opts.identity.hostId ? { hostId: this.opts.identity.hostId } : {}),
      directAddress: this.opts.identity.directAddress?.() ?? null,
      directRtc: this.opts.identity.directRtc?.() ?? false,
      // The grant registry of this release enforces `notAfter` (apps/computer grants.ts)
      // and answers `direct.extend` (apps/computer direct/handlers.ts).
      directNotAfter: true,
      directExtend: true,
      // A compatible connector can be newer than its busy retained session host.
      // Only that runtime's identity proves which chat requests it implements.
      chatHistoryPages: this.opts.identity.chatHistoryPages === true,
      chatTimelineRowSlices: this.opts.identity.chatTimelineRowSlices === true,
      promptSummariesAll: this.opts.identity.promptSummariesAll === true,
      // ...and compacts its chat store on request.
      chatStorageCompaction: this.opts.identity.chatStorageCompaction === true,
      chatProcessControls: this.opts.identity.chatProcessControls === true,
      chatControlInvocations: this.opts.identity.chatControlInvocations === true,
      chatControlLeases: this.opts.identity.chatControlLeases === true,
      // The runtime host may predate this connector's paged/chunked operations.
      boundedReads: this.opts.identity.boundedReads === true,
      gitPanelReads: this.opts.identity.gitPanelReads === true,
      // This dialer runs a session's writes one after another (`handleHubRequest`).
      orderedPtyWrites: true,
      ptyWriteBatches: this.opts.identity.ptyWriteBatches === true
    })
    return enrollResultSchema.parse(raw)
  }

  /**
   * v3 (T-27): refuse a hub that does not echo our protocol version. Only a hub
   * older than v3 omits it, and such a hub sends no actor with its requests, so
   * nothing it asked for could be logged against a user. Fatal, like an enroll
   * mismatch: retrying the same hub cannot fix it; upgrading it does.
   */
  private hubSpeaksOurProtocol(conn: Connection, hubVersion: number | undefined): boolean {
    if (hubVersion === COMPUTER_PROTOCOL_VERSION) return true
    this.fatal(
      new Error(
        `hub speaks computer protocol ${hubVersion === undefined ? 'older than v3' : `v${hubVersion}`}, ` +
          `this computer speaks v${COMPUTER_PROTOCOL_VERSION} — upgrade the hub and this computer ` +
          `to the same SlayZone release`
      ),
      conn
    )
    return false
  }

  private async authenticate(conn: Connection): Promise<void> {
    this.setState('authenticating')
    try {
      const stored = await this.opts.credentialStore.load()
      if (stored) {
        try {
          const raw = await conn.rpc.request(ComputerToHubMethods.hello, {
            apiKey: stored.apiKey,
            version: this.opts.identity.version,
            aiConfigHashFiles: this.opts.identity.aiConfigHashFiles === true,
            epoch: this.epoch,
            protocolVersion: COMPUTER_PROTOCOL_VERSION,
            ...(this.opts.identity.chatRuntimeReady !== undefined
              ? { chatRuntimeReady: this.opts.identity.chatRuntimeReady }
              : {}),
            connectorGeneration: this.opts.connectorGeneration,
            // Reconnect is the ONLY moment the hub can learn that this computer
            // adopted a peer's host id while it was offline.
            ...(this.opts.identity.hostId ? { hostId: this.opts.identity.hostId } : {}),
            directAddress: this.opts.identity.directAddress?.() ?? null,
            directRtc: this.opts.identity.directRtc?.() ?? false,
            directNotAfter: true,
            directExtend: true,
            chatHistoryPages: this.opts.identity.chatHistoryPages === true,
            promptSummariesAll: this.opts.identity.promptSummariesAll === true,
            chatTimelineRowSlices: this.opts.identity.chatTimelineRowSlices === true,
            chatStorageCompaction: this.opts.identity.chatStorageCompaction === true,
            chatProcessControls: this.opts.identity.chatProcessControls === true,
            chatControlInvocations: this.opts.identity.chatControlInvocations === true,
            chatControlLeases: this.opts.identity.chatControlLeases === true,
            boundedReads: this.opts.identity.boundedReads === true,
            gitPanelReads: this.opts.identity.gitPanelReads === true,
            orderedPtyWrites: true,
            ptyWriteBatches: this.opts.identity.ptyWriteBatches === true
          })
          const result = helloResultSchema.parse(raw)
          if (!this.hubSpeaksOurProtocol(conn, result.protocolVersion)) return
          conn.ptyDataBackpressure = result.ptyDataBackpressure === true
          this.onAuthenticated(conn, result.computerId, 'hello')
          return
        } catch (err) {
          // Only an explicit credential rejection means the stored key is
          // dead. Transient hub-side RpcErrors and socket failures both go to
          // the reconnect path (rethrow → outer catch → backoff).
          if (
            err instanceof RpcError &&
            err.code === ComputerTransportErrorCodes.protocolMismatch
          ) {
            this.fatal(new Error(`hub refused reconnect: ${err.message}`), conn)
            return
          }
          if (!(err instanceof RpcError) || err.code !== ComputerTransportErrorCodes.unauthorized)
            throw err
          if (!this.opts.joinToken) {
            this.fatal(
              new Error(
                `This computer needs to be enrolled again: the hub rejected its stored ` +
                  `credentials, so the hub no longer recognizes this computer. ` +
                  `Enroll it from Settings → Computers (or \`slay computer enroll\`). (${err.message})`
              ),
              conn,
              'needs-re-enrollment'
            )
            return
          }
          this.log('computer dialer hello rejected — hub does not recognize this computer', {
            code: err.code
          })
        }
      }
      if (!this.opts.joinToken) {
        this.fatal(new Error('no stored credentials and no join token configured'), conn)
        return
      }
      let result
      try {
        result = await this.enroll(conn, this.currentJoinToken ?? this.opts.joinToken)
      } catch (err) {
        // An explicit refusal cannot succeed on retry with the SAME inputs. A
        // protocol mismatch is unfixable, so it stays fatal. An `unauthorized`
        // refusal usually means the token was already spent — which a FRESH token
        // does fix, so try to mint one and enroll once more before giving up.
        // Without this, one bad api-key verification retired the computer for the
        // lifetime of its process.
        const explicitlyRefused =
          err instanceof RpcError &&
          (err.code === ComputerTransportErrorCodes.unauthorized ||
            err.code === ComputerTransportErrorCodes.protocolMismatch)
        if (!explicitlyRefused) throw err

        const retriable =
          err instanceof RpcError &&
          err.code === ComputerTransportErrorCodes.unauthorized &&
          this.opts.refreshJoinToken !== undefined &&
          !this.triedTokenRefresh
        if (!retriable) {
          const isAuth =
            err instanceof RpcError && err.code === ComputerTransportErrorCodes.unauthorized
          this.fatal(
            new Error(
              isAuth
                ? `This computer needs to be enrolled again: the hub refused its join token ` +
                    `(a join token is single-use). Enroll it from Settings → Computers ` +
                    `(or \`slay computer enroll\`). (${err instanceof Error ? err.message : String(err)})`
                : `hub rejected enrollment (${(err as RpcError).code}): ${err instanceof Error ? err.message : String(err)}`
            ),
            conn,
            isAuth ? 'needs-re-enrollment' : undefined
          )
          return
        }

        // One attempt only, per connection, so a hub that refuses every token
        // cannot become a mint loop.
        this.triedTokenRefresh = true
        this.log('computer dialer enrollment refused — minting a fresh join token')
        let fresh: string | null = null
        try {
          fresh = await this.opts.refreshJoinToken!()
        } catch (mintErr) {
          this.log('computer dialer join-token mint failed', { error: String(mintErr) })
        }
        if (!fresh) {
          this.fatal(
            new Error(
              `hub rejected enrollment and no fresh join token could be minted: ${err instanceof Error ? err.message : String(err)}`
            ),
            conn
          )
          return
        }
        this.currentJoinToken = fresh
        try {
          result = await this.enroll(conn, fresh)
        } catch (retryErr) {
          if (
            retryErr instanceof RpcError &&
            (retryErr.code === ComputerTransportErrorCodes.unauthorized ||
              retryErr.code === ComputerTransportErrorCodes.protocolMismatch)
          ) {
            this.fatal(
              new Error(
                `hub rejected enrollment with a fresh token (${retryErr.code}): ${retryErr.message}`
              ),
              conn
            )
            return
          }
          throw retryErr
        }
      }
      if (!this.hubSpeaksOurProtocol(conn, result.protocolVersion)) return
      try {
        await this.opts.credentialStore.save({
          computerId: result.computerId,
          apiKey: result.apiKey
        })
      } catch (err) {
        // Persistence failure must not burn the freshly minted credentials
        // (join tokens may be single-use): keep the session, surface the
        // problem, and rely on re-enroll only if the process restarts.
        const error = new Error(
          `failed to persist computer credentials: ${err instanceof Error ? err.message : String(err)}`
        )
        this.log('computer dialer credential save failed', { error: error.message })
        this.events.emit('error', { error, fatal: false })
      }
      conn.ptyDataBackpressure = result.ptyDataBackpressure === true
      this.onAuthenticated(conn, result.computerId, 'enroll')
    } catch (err) {
      if (this.current !== conn || this.stopping) return
      // Socket-level failure mid-auth — let the close handler drive the retry.
      this.log('computer dialer authentication interrupted', { error: String(err) })
      conn.ws.terminate()
    }
  }

  private onAuthenticated(conn: Connection, computerId: string, mode: 'enroll' | 'hello'): void {
    if (this.current !== conn || this.stopping) return
    conn.authenticated = true
    this.computerIdValue = computerId
    this.retryAttempt = 0
    this.setState('connected')
    this.startHeartbeat(conn)
    this.events.emit('connected', { computerId, mode })
    this.log('computer dialer connected', { computerId, mode })
    for (const run of conn.heldRequests.splice(0)) run()
  }

  private startHeartbeat(conn: Connection): void {
    const intervalMs = this.opts.heartbeatIntervalMs ?? DEFAULT_HEARTBEAT_INTERVAL_MS
    if (intervalMs <= 0) return
    const timeoutMs = this.opts.heartbeatTimeoutMs ?? DEFAULT_HEARTBEAT_TIMEOUT_MS
    // `useVisibleInterval` is a React hook and this is a plain transport class,
    // so it is not callable here. The intent is also inverted: a heartbeat that
    // paused while the window is hidden would let the hub time the connection
    // out precisely when nobody is watching. This must run regardless.
    const tick = () => {
      if (conn.heartbeatInFlight || conn.rpc.isDisposed) return
      conn.heartbeatInFlight = true
      void this.sendHeartbeat(conn, timeoutMs)
        .then(() => {
          conn.heartbeatInFlight = false
        })
        .catch((err: unknown) => {
          conn.heartbeatInFlight = false
          if (this.current !== conn || conn.rpc.isDisposed) return
          this.log('computer dialer heartbeat failed, dropping connection', { error: String(err) })
          conn.ws.terminate()
        })
    }
    // eslint-disable-next-line no-restricted-syntax
    conn.heartbeatTimer = setInterval(tick, intervalMs)
    conn.heartbeatTimer.unref?.()
    if (this.opts.computerHealth) tick()
  }

  private async sendHeartbeat(conn: Connection, timeoutMs: number): Promise<void> {
    let health: ComputerHealth | undefined
    try {
      health = await this.opts.computerHealth?.()
    } catch {
      // A slow or replaced session host cannot interrupt connector liveness.
    }
    if (conn.rpc.isDisposed) return
    await conn.rpc.request(ComputerToHubMethods.heartbeat, { ts: Date.now(), health }, timeoutMs)
  }

  /**
   * The host woke from sleep. Whatever the connection was doing began before the
   * sleep: a socket idle across it may be dead with nothing having said so (the hub
   * gave up on it long ago), a connect in flight was made on the network the host
   * had then, and a scheduled retry may be up to the backoff cap away. So: check,
   * redo, or retry now — with the backoff restarted, since its count measured an
   * outage that may well be over.
   */
  private handleHostResume(): void {
    if (this.stopping || this.fatalStop || this.stateValue === 'stopped') return
    this.retryAttempt = 0
    const conn = this.current
    this.log('computer dialer: host resumed', { state: this.stateValue })
    if (this.stateValue === 'waiting-retry') {
      if (this.retryTimer) clearTimeout(this.retryTimer)
      this.connect()
      return
    }
    if (!conn) return
    if (!conn.authenticated) {
      // `handleClose` schedules the retry: attempt 1, the first (shortest) step.
      conn.ws.terminate()
      return
    }
    const timeoutMs = this.opts.wakeProbeTimeoutMs ?? DEFAULT_WAKE_PROBE_TIMEOUT_MS
    void this.sendHeartbeat(conn, timeoutMs).catch((err: unknown) => {
      if (this.current !== conn || conn.rpc.isDisposed) return
      this.log('computer dialer: no answer after wake, dropping connection', {
        error: String(err)
      })
      conn.ws.terminate()
    })
  }

  private handleHubRequest(
    conn: Connection,
    method: string,
    params: unknown,
    id: string | number,
    actor: unknown,
    signal: AbortSignal
  ): void {
    if (method === HubToComputerMethods.ping) {
      conn.rpc.respond(id, { ts: Date.now() })
      return
    }
    if (!conn.authenticated) {
      conn.heldRequests.push(() => this.handleHubRequest(conn, method, params, id, actor, signal))
      return
    }
    const handler = this.opts.onHubRequest
    if (!handler) {
      conn.rpc.respondError(
        id,
        ComputerTransportErrorCodes.unimplemented,
        `unimplemented: ${method}`
      )
      return
    }
    // A session's writes are applied in the order they arrived: the hub sends them
    // without waiting for replies (request-order.ts), and the handler's own awaits
    // (activation, path jail) could otherwise reorder them.
    const orderKey = requestOrderKey(method, params)
    const run = () => handler(method, params, actor, signal)
    const ordered = orderKey ? this.inOrder(orderKey, run) : null
    void (async () => {
      try {
        const result = await (ordered ?? run())
        if (
          isArtifactRangeRequest(method, params) &&
          params.binaryReply === true &&
          result &&
          typeof result === 'object' &&
          'data' in result &&
          typeof result.data === 'string'
        ) {
          const { data, ...metadata } = result
          if (conn.rpc.respondBinary(id, metadata, Buffer.from(data, 'base64'))) return
        }
        conn.rpc.respond(id, result ?? null)
      } catch (err) {
        if (err instanceof RpcError) {
          conn.rpc.respondError(id, err.code, err.message, err.data)
        } else {
          conn.rpc.respondError(
            id,
            JSON_RPC_INTERNAL_ERROR,
            err instanceof Error ? err.message : String(err)
          )
        }
      }
    })()
  }

  /** The tail of each key's handlers (`requestOrderKey`); dropped once settled. */
  private readonly orderTails = new Map<string, Promise<unknown>>()

  private inOrder(key: string, run: () => unknown): Promise<unknown> {
    const ahead = this.orderTails.get(key)
    const ran = ahead ? ahead.then(run, run) : Promise.resolve().then(run)
    const tail = ran.then(
      () => undefined,
      () => undefined
    )
    this.orderTails.set(key, tail)
    void tail.then(() => {
      if (this.orderTails.get(key) === tail) this.orderTails.delete(key)
    })
    return ran
  }

  private handleClose(conn: Connection, code: number, reason: string): void {
    if (this.current !== conn) return
    this.current = null
    if (conn.heartbeatTimer) clearInterval(conn.heartbeatTimer)
    // Held output is in the computer's buffer: the hub replays it on reattach.
    this.stopHolding(conn)
    conn.heldRequests = []
    conn.rpc.dispose('socket closed')
    const detail = reason.trim().length > 0 ? reason : `socket closed (${code})`
    this.events.emit('disconnected', { reason: detail })
    if (this.stopping || this.fatalStop) {
      this.setState('stopped')
      return
    }
    this.scheduleReconnect(conn.failedLocally)
  }

  private scheduleReconnect(failedLocally: boolean): void {
    this.retryAttempt += 1
    let delayMs = computeBackoffDelayMs(this.retryAttempt, this.opts.backoff, this.opts.random)
    if (failedLocally) {
      const boundMs = this.opts.networkDownMaxDelayMs ?? DEFAULT_NETWORK_DOWN_MAX_DELAY_MS
      this.retryAttempt = Math.min(
        this.retryAttempt,
        attemptReachingDelayMs(boundMs, this.opts.backoff)
      )
      delayMs = Math.min(delayMs, boundMs)
    }
    this.setState('waiting-retry')
    this.events.emit('reconnect-scheduled', { attempt: this.retryAttempt, delayMs })
    this.retryTimer = setTimeout(() => {
      if (!this.stopping && !this.fatalStop) this.connect()
    }, delayMs)
    this.retryTimer.unref?.()
  }

  private fatal(error: Error, conn: Connection, reason?: 'needs-re-enrollment'): void {
    // A stale authenticate() racing a reconnect must not kill the live
    // session that replaced it.
    if (this.current !== conn) return
    if (this.fatalStop) return
    this.fatalStop = true
    this.events.emit('error', { error, fatal: true, ...(reason ? { reason } : {}) })
    this.log('computer dialer fatal error', { error: error.message })
    conn.ws.terminate()
  }
}
