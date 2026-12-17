/**
 * The client side of the direct link (docs/direct-link.md): reach terminal and chat
 * data on the computer that holds them, and fall back to the hub relay whenever
 * that is not possible. One manager per hub; desktop and mobile share it.
 *
 * `acquire(target)`:
 *  1. asks the hub for a capability (`computers.issueDirectLink`);
 *  2. probes the computer's plain-HTTP health path;
 *  3. opens (or reuses) ONE socket per computer, presenting the capability;
 *  4. returns a lease, or null — and null always means "use the relay".
 *
 * **A dead computer never costs a failed WebSocket.** Chromium delays every new
 * WebSocket a renderer opens by that renderer's recent failed connects, the hub's
 * socket included (connectPacing.ts). So no direct socket is ever opened, or
 * re-opened by the tRPC client's own reconnect loop, without a fresh successful
 * HTTP probe first. A failure backs off per computer: 60 s, doubling to 10 min,
 * cleared when the computer reconnects to the hub.
 *
 * **Leases renew through the hub** at half their lifetime, so every renewal re-runs
 * the hub's gates. Where the hub can (`direct-link-extend`), a renewal keeps the grant:
 * ONE `extendDirectLinks` call renews every lease on the socket (they then fall due
 * together), and a lease it does not extend is renewed the old way, by a new grant
 * authorized on the socket. A lease is lost, and its holder goes back to the relay and may
 * acquire again, when:
 *  - the socket closes (a local computer restart also moves its port);
 *  - a renewal is refused;
 *  - the computer reconnects to the hub.
 *
 * @module transport/client/direct-link
 */
import { createTRPCClient, createWSClient, wsLink, type TRPCClient } from '@trpc/client'
import { hubUrlFromAddr } from '@slayzone/platform/hub-addr'
import { wireClientTransformer } from '@slayzone/trpc-server/wire'
import type { DirectIssueTarget, DirectRouter } from '../direct/router'
import { hubHasFeature } from './hubCapabilities'
import type { RuntimeClient } from './runtime'
import {
  type DirectRtcConnectAnswer,
  type DirectRtcConnectOptions,
  type DirectRtcPeerFactory,
  openDirectRtcConnection
} from './direct-rtc'

export {
  attachDirectPty,
  DIRECT_BUFFER_PAGE_CHARS,
  readDirectPtyBuffer
} from './direct-pty-read'
export {
  DIRECT_RTC_CONNECT_MS,
  openDirectRtcConnection,
  type DirectRtcConnectAnswer,
  type DirectRtcPeerFactory
} from './direct-rtc'
export {
  createOrderedPtyWriter,
  type OrderedPtyWriter,
  type PtyWriteOrder,
  type PtyWritePath
} from './direct-write-order'
export {
  DIRECT_CALL_DEADLINE_MS,
  DirectDeadlineError,
  directCallFailure,
  raceDirectRead,
  newDirectWriteId,
  withDirectDeadline
} from './direct-call'

export const DIRECT_LINK_PATH = '/direct/v1'
export const DIRECT_LINK_HEALTH_PATH = '/direct/v1/health'

/** The hub's answer (`@slayzone/computers` `DirectLinkIssueResult`, structurally). */
export type DirectIssueResult =
  | {
      available: true
      /** Absent from an older hub: `ws`. */
      transport?: 'ws'
      computerId: string
      address: string
      token: string
      grantId: string
      expiresInMs: number
      protocol: number
    }
  | {
      available: true
      /** No listener this client can dial: a data channel the hub brokers. */
      transport: 'webrtc'
      computerId: string
      token: string
      grantId: string
      expiresInMs: number
      protocol: number
      stunAddresses: string[]
    }
  | { available: false; reason: string }

type Issued = Extract<DirectIssueResult, { available: true }>

/** One grant to renew (`computers.extendDirectLinks`, structurally). */
export interface DirectExtendItem {
  grantId: string
  target: DirectIssueTarget
}

/** The hub's answer per grant (`@slayzone/computers` `DirectLinkExtendResult`, structurally). */
export type DirectExtendResult =
  | { grantId: string; extended: true; expiresInMs: number }
  | { grantId: string; extended: false; reason: string }

/** The hub cannot extend (it predates `direct-link-extend`): renew by a new grant. */
export class DirectExtendUnsupportedError extends Error {
  constructor() {
    super('this hub cannot extend direct-link grants')
    this.name = 'DirectExtendUnsupportedError'
  }
}

/** Most grants one extend call carries (the hub's `DIRECT_EXTEND_MAX_GRANTS`). */
const EXTEND_BATCH = 100

/** Which transport an answer asks for, and what a socket for it is keyed by. */
function socketAddressOf(issued: Issued): string {
  return issued.transport === 'webrtc' ? 'webrtc' : issued.address
}

/** One socket to one computer. */
export interface DirectConnection {
  client: TRPCClient<DirectRouter>
  /** WebRTC only: the network path the channel took (Diagnostics). */
  route?: 'local' | 'stun'
  /** Called once when the socket is gone for good (the manager never reconnects it). */
  onClose(cb: () => void): void
  close(): void
}

export interface DirectLease {
  readonly computerId: string
  readonly client: TRPCClient<DirectRouter>
  /** Called once when the lease can no longer be used; returns unsubscribe. */
  onLost(cb: (reason: DirectLeaseLostReason) => void): () => void
  release(): void
}

export type DirectLeaseLostReason =
  | 'closed'
  | 'renewal-refused'
  | 'computer-reconnected'
  | 'disposed'

export interface DirectLinkManagerOptions {
  issue(target: DirectIssueTarget): Promise<DirectIssueResult>
  /**
   * Renew live grants in one call, keeping them (no new token). Absent: every renewal
   * is a new grant per lease; throwing ({@link DirectExtendUnsupportedError} from an
   * older hub): this round's are.
   */
  extend?: (grants: DirectExtendItem[]) => Promise<DirectExtendResult[]>
  /**
   * Is the computer's listener at `address` worth a socket now? Default: a plain
   * HTTP `fetch` of its health path with a deadline (mobile, node). The desktop asks
   * its main process, which also checks the document's CSP (`prepareDirectLink`).
   */
  probe?: (address: string) => Promise<boolean>
  /** Default: a tRPC ws client that never reconnects without the probe saying yes. */
  openConnection?: (opts: {
    url: string
    token: string
    probe: () => Promise<boolean>
  }) => DirectConnection
  /**
   * WebRTC (docs/direct-link.md): the peer factory and the hub's broker. Absent: this
   * client asks for WebSocket only, and an answer naming WebRTC is not used.
   */
  rtc?: {
    createPeer: DirectRtcPeerFactory
    connect(grantId: string, sdp: string): Promise<DirectRtcConnectAnswer>
  }
  /** Default: {@link openDirectRtcConnection}. */
  openRtcConnection?: (opts: DirectRtcConnectOptions) => Promise<DirectConnection>
  connectDeadlineMs?: number
  backoffInitialMs?: number
  backoffMaxMs?: number
  /** Keep an unused socket this long, so a tab switch does not reconnect. */
  lingerMs?: number
  log?: (message: string, detail?: Record<string, unknown>) => void
}

/** One computer's direct-link state, for Diagnostics. */
export type DirectLinkComputerStatus =
  | {
      computerId: string
      path: 'direct'
      transport: 'ws' | 'webrtc'
      /** The listener's authority; null over WebRTC. */
      address: string | null
      /** WebRTC: on the local network, or through a NAT (STUN). */
      route?: 'local' | 'stun'
      leases: number
    }
  | {
      computerId: string
      path: 'relay'
      /** Why the last attempt failed: no HTTP answer, no socket in time, refused. */
      /** `rtc`: the WebRTC connect failed (no answer, ICE or DTLS). */
      reason: 'probe' | 'deadline' | 'refused' | 'rtc'
      retryInMs: number
    }

export interface DirectLinkManager {
  acquire(target: DirectIssueTarget): Promise<DirectLease | null>
  /** Computers on the direct link, and those backing off to the relay. */
  status(): DirectLinkComputerStatus[]
  /** The computer (re)connected to the hub: its address may have moved. */
  computerConnected(computerId: string): void
  /** Told after `computerConnected`: a good moment for relaying holders to try again. */
  onComputerConnected(cb: (computerId: string) => void): () => void
  dispose(): void
}

const DEFAULTS = {
  connectDeadlineMs: 3_000,
  backoffInitialMs: 60_000,
  backoffMaxMs: 600_000,
  lingerMs: 30_000
}

/** True when an issue call failed because the hub has no such procedure (older hub). */
function isUnsupportedHub(err: unknown): boolean {
  const e = err as { data?: { code?: string }; message?: string } | null
  return e?.data?.code === 'NOT_FOUND' || /No "mutation"-procedure/.test(e?.message ?? '')
}

export async function defaultDirectProbe(address: string, deadlineMs = 3_000): Promise<boolean> {
  const healthUrl = hubUrlFromAddr(address, 'http', DIRECT_LINK_HEALTH_PATH)
  const abort = new AbortController()
  const timer = setTimeout(() => abort.abort(), deadlineMs)
  try {
    // `no-cors`: an opaque answer is still an answer; only a network failure throws.
    await fetch(healthUrl, { mode: 'no-cors', cache: 'no-store', signal: abort.signal })
    return true
  } catch {
    return false
  } finally {
    clearTimeout(timer)
  }
}

/** Never reconnects on its own; every open is probed first. */
/**
 * Client pings on the direct socket. A half-open socket (a NAT dropped the flow, the
 * network changed) brings no FIN; without pings the client would wait on it forever
 * while its sessions are kept off the relay. A missed pong closes the socket, which
 * ends its leases (back to the relay at once).
 */
export const DIRECT_KEEPALIVE = { intervalMs: 10_000, pongTimeoutMs: 5_000 }

export function openDirectConnection(opts: {
  url: string
  token: string
  probe: () => Promise<boolean>
  /** Default {@link DIRECT_KEEPALIVE}. */
  keepAlive?: { intervalMs: number; pongTimeoutMs: number }
}): DirectConnection {
  const closeListeners: Array<() => void> = []
  let closed = false
  const close = (): void => {
    if (closed) return
    closed = true
    wsClient.close()
    for (const cb of closeListeners.splice(0)) cb()
  }
  const wsClient = createWSClient({
    url: async () => {
      if (closed || !(await opts.probe())) throw new Error('direct link not reachable')
      return opts.url
    },
    connectionParams: { token: opts.token },
    // The manager decides when to try again (after a probe and a fresh grant).
    retryDelayMs: () => 2_147_483_647,
    keepAlive: { enabled: true, ...(opts.keepAlive ?? DIRECT_KEEPALIVE) },
    onClose: () => queueMicrotask(close)
  })
  return {
    client: createTRPCClient<DirectRouter>({
      links: [wsLink({ client: wsClient, transformer: wireClientTransformer })]
    }),
    onClose: (cb) => {
      if (closed) cb()
      else closeListeners.push(cb)
    },
    close
  }
}

interface Socket {
  key: string
  computerId: string
  transport: 'ws' | 'webrtc'
  /** The listener's authority, or `webrtc`. */
  address: string
  connection: DirectConnection
  leases: Set<LeaseState>
  linger: ReturnType<typeof setTimeout> | null
}

interface LeaseState {
  target: DirectIssueTarget
  /** The grant this lease holds now (a renewal replaces it). */
  grantId: string
  socket: Socket
  renew: ReturnType<typeof setTimeout> | null
  /** A renewal for it is in flight (by extend or by a new grant). */
  renewing: boolean
  lostListeners: Set<(reason: DirectLeaseLostReason) => void>
  done: boolean
}

export function createDirectLinkManager(options: DirectLinkManagerOptions): DirectLinkManager {
  const cfg = { ...DEFAULTS, ...options }
  const probe = options.probe ?? ((url: string) => defaultDirectProbe(url, cfg.connectDeadlineMs))
  const open = options.openConnection ?? openDirectConnection
  const openRtc_ = options.openRtcConnection ?? openDirectRtcConnection
  const log = options.log ?? (() => undefined)
  const sockets = new Map<string, Socket>()
  const backoff = new Map<
    string,
    { until: number; delay: number; why: 'probe' | 'deadline' | 'refused' | 'rtc' }
  >()
  /** The computer each target was last found on: a blocked one is not asked again. */
  const lastComputer = new Map<string, string>()
  /** Acquires in flight per target: a release must not take the grant they get. */
  const acquiring = new Map<string, number>()
  const targetKey = (t: DirectIssueTarget): string =>
    t.kind === 'pty'
      ? `pty:${t.sessionId}`
      : t.kind === 'chat'
        ? `chat:${t.tabId}`
        : `task:${t.taskId}`
  let hubUnsupported = false
  let disposed = false
  const connectedListeners = new Set<(computerId: string) => void>()

  function blocked(computerId: string): boolean {
    const b = backoff.get(computerId)
    return b !== undefined && Date.now() < b.until
  }

  function fail(computerId: string, why: 'probe' | 'deadline' | 'refused' | 'rtc'): null {
    const prev = backoff.get(computerId)
    const delay = prev ? Math.min(prev.delay * 2, cfg.backoffMaxMs) : cfg.backoffInitialMs
    backoff.set(computerId, { until: Date.now() + delay, delay, why })
    log('direct link unavailable, using the hub relay', { computerId, why, retryInMs: delay })
    return null
  }

  /**
   * The lease leaves its socket. When it was the last holder of its target — no other
   * lease on the socket and no acquire for it still in flight, whose fresh grant
   * would otherwise go — the computer is told to drop the grant it held. By id: a
   * newer grant another holder just authorised is left alone.
   */
  function detach(lease: LeaseState, socketOpen: boolean): void {
    const { socket } = lease
    socket.leases.delete(lease)
    if (!socketOpen) return
    const key = targetKey(lease.target)
    if ([...socket.leases].some((l) => targetKey(l.target) === key)) return
    if ((acquiring.get(key) ?? 0) > 0) return
    const grantId = lease.grantId
    // Best-effort: a grant the computer keeps meanwhile is superseded by the next one
    // on the same target, and ends with its TTL.
    void Promise.resolve()
      .then(() => socket.connection.client.release.mutate({ grantId }))
      .catch(() => undefined)
  }

  function lose(lease: LeaseState, reason: DirectLeaseLostReason, socketOpen = true): void {
    if (lease.done) return
    lease.done = true
    if (lease.renew) clearTimeout(lease.renew)
    detach(lease, socketOpen)
    for (const cb of [...lease.lostListeners]) cb(reason)
    lease.lostListeners.clear()
  }

  function dropSocket(socket: Socket, reason: DirectLeaseLostReason): void {
    if (sockets.get(socket.key) === socket) sockets.delete(socket.key)
    if (socket.linger) clearTimeout(socket.linger)
    for (const lease of [...socket.leases]) lose(lease, reason, false)
    socket.connection.close()
  }

  function scheduleRenewal(lease: LeaseState, expiresInMs: number): void {
    if (lease.renew) clearTimeout(lease.renew)
    lease.renew = setTimeout(
      () => {
        lease.renew = null
        void renewDue(lease)
      },
      Math.max(1_000, Math.floor(expiresInMs / 2))
    )
  }

  /**
   * A lease fell due. With extend: renew it AND every other lease on its socket in one
   * call (early is harmless; they fall due together from then on). Else, or for a
   * lease not extended: a new grant.
   */
  async function renewDue(lease: LeaseState): Promise<void> {
    if (lease.done || lease.renewing) return
    const extend = options.extend
    if (!extend) {
      await renew(lease)
      return
    }
    const batch = [...lease.socket.leases].filter((l) => !l.done && !l.renewing)
    for (const l of batch) {
      l.renewing = true
      if (l.renew) clearTimeout(l.renew)
      l.renew = null
    }
    const answers = new Map<string, DirectExtendResult>()
    try {
      for (let i = 0; i < batch.length; i += EXTEND_BATCH) {
        const chunk = batch.slice(i, i + EXTEND_BATCH)
        for (const r of await extend(
          chunk.map((l) => ({ grantId: l.grantId, target: l.target }))
        )) {
          answers.set(r.grantId, r)
        }
      }
    } catch {
      // Unsupported (an older hub) or failed: each lease renews by a new grant, which
      // re-runs every gate and loses the lease when refused. Asked again next time: a
      // hub upgraded meanwhile (a fresh `hub.describe`) extends from then on.
    }
    for (const l of batch) {
      l.renewing = false
      if (l.done) continue
      const answer = answers.get(l.grantId)
      if (answer?.extended) scheduleRenewal(l, answer.expiresInMs)
      else void renew(l)
    }
  }

  /** Renew by a new grant, authorized on the lease's socket. */
  async function renew(lease: LeaseState): Promise<void> {
    if (lease.done || lease.renewing) return
    lease.renewing = true
    try {
      const next = await options.issue(lease.target).catch(() => null)
      if (lease.done) return
      if (
        !next ||
        !next.available ||
        next.computerId !== lease.socket.computerId ||
        socketAddressOf(next) !== lease.socket.address
      ) {
        lose(lease, 'renewal-refused')
        return
      }
      try {
        await lease.socket.connection.client.authorize.mutate({ token: next.token })
        lease.grantId = next.grantId
        scheduleRenewal(lease, next.expiresInMs)
      } catch {
        lose(lease, 'renewal-refused')
      }
    } finally {
      lease.renewing = false
    }
  }

  function withDeadline<T>(work: Promise<T>): Promise<T | 'timeout'> {
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => resolve('timeout'), cfg.connectDeadlineMs)
      work.then(
        (v) => {
          clearTimeout(timer)
          resolve(v)
        },
        (e: unknown) => {
          clearTimeout(timer)
          reject(e)
        }
      )
    })
  }

  /**
   * Sockets being opened, per computer and address. Every acquire that arrives while
   * one opens waits for it (one probe, one socket): at boot every open tab acquires
   * at once, and a socket each would exceed the listener's per-address limit — a
   * refused upgrade is a failed WebSocket connect, which slows the hub's socket too.
   */
  const opening = new Map<string, Promise<Socket | null>>()

  async function socketFor(issued: Issued): Promise<{ socket: Socket; fresh: boolean } | null> {
    const key = `${issued.computerId}|${socketAddressOf(issued)}`
    const existing = sockets.get(key)
    if (existing) return { socket: existing, fresh: false }
    const pending = opening.get(key)
    if (pending) {
      // Opened with the opener's token: this caller authorizes its own on it.
      const socket = await pending
      return socket ? { socket, fresh: false } : null
    }
    const opened = openSocket(key, issued)
    opening.set(key, opened)
    try {
      const socket = await opened
      return socket ? { socket, fresh: true } : null
    } finally {
      opening.delete(key)
    }
  }

  /** A WebRTC connection, or null (failed: backing off, the holder relays). */
  async function openRtc(issued: Extract<Issued, { transport: 'webrtc' }>) {
    const rtc = options.rtc
    if (!rtc) return null
    return openRtc_({
      createPeer: rtc.createPeer,
      connect: rtc.connect,
      stunAddresses: issued.stunAddresses,
      grantId: issued.grantId,
      token: issued.token
    }).catch((err: unknown) => {
      log('direct link over WebRTC failed', { computerId: issued.computerId, error: String(err) })
      return null
    })
  }

  async function openSocket(key: string, issued: Issued): Promise<Socket | null> {
    let connection: DirectConnection
    if (issued.transport === 'webrtc') {
      const rtc = await openRtc(issued)
      if (!rtc) return fail(issued.computerId, 'rtc')
      connection = rtc
    } else {
      if (!(await probe(issued.address))) return fail(issued.computerId, 'probe')
      const address = issued.address
      connection = open({
        url: hubUrlFromAddr(address, 'ws', DIRECT_LINK_PATH),
        token: issued.token,
        probe: () => probe(address)
      })
    }
    const ready = await withDeadline(connection.client.ping.query()).catch(() => 'failed' as const)
    if (ready === 'timeout' || ready === 'failed') {
      connection.close()
      return fail(issued.computerId, ready === 'timeout' ? 'deadline' : 'refused')
    }
    const socket: Socket = {
      key,
      computerId: issued.computerId,
      transport: issued.transport === 'webrtc' ? 'webrtc' : 'ws',
      address: socketAddressOf(issued),
      connection,
      leases: new Set(),
      linger: null
    }
    connection.onClose(() => dropSocket(socket, 'closed'))
    sockets.set(key, socket)
    backoff.delete(issued.computerId)
    return socket
  }

  /** One acquire: issue, reach the socket, authorize, lease (see `acquire`). */
  async function acquireOnce(target: DirectIssueTarget): Promise<DirectLease | null> {
    const known = lastComputer.get(targetKey(target))
    if (known && blocked(known)) return null
    let issued: DirectIssueResult
    try {
      issued = await options.issue(target)
    } catch (err) {
      if (isUnsupportedHub(err)) hubUnsupported = true
      return null
    }
    if (!issued.available || disposed) return null
    lastComputer.set(targetKey(target), issued.computerId)
    if (issued.transport === 'webrtc' && !options.rtc) return null
    if (
      blocked(issued.computerId) &&
      !sockets.has(`${issued.computerId}|${socketAddressOf(issued)}`)
    ) {
      return null
    }
    const got = await socketFor(issued)
    if (!got) return null
    const { socket } = got
    if (!got.fresh) {
      const ok = await withDeadline(
        socket.connection.client.authorize.mutate({ token: issued.token })
      ).catch(() => 'failed' as const)
      if (ok === 'timeout' || ok === 'failed') return null
    }
    if (socket.linger) {
      clearTimeout(socket.linger)
      socket.linger = null
    }
    const lease: LeaseState = {
      target,
      grantId: issued.grantId,
      socket,
      renew: null,
      renewing: false,
      lostListeners: new Set(),
      done: false
    }
    socket.leases.add(lease)
    scheduleRenewal(lease, issued.expiresInMs)
    return {
      computerId: socket.computerId,
      client: socket.connection.client,
      onLost(cb) {
        if (lease.done) {
          cb('closed')
          return () => undefined
        }
        lease.lostListeners.add(cb)
        return () => lease.lostListeners.delete(cb)
      },
      release() {
        if (lease.done) return
        lease.done = true
        if (lease.renew) clearTimeout(lease.renew)
        detach(lease, true)
        lease.lostListeners.clear()
        if (socket.leases.size === 0 && !socket.linger) {
          socket.linger = setTimeout(() => {
            socket.linger = null
            if (socket.leases.size === 0) dropSocket(socket, 'closed')
          }, cfg.lingerMs)
        }
      }
    }
  }

  return {
    async acquire(target) {
      if (disposed || hubUnsupported) return null
      const key = targetKey(target)
      acquiring.set(key, (acquiring.get(key) ?? 0) + 1)
      try {
        return await acquireOnce(target)
      } finally {
        const n = (acquiring.get(key) ?? 1) - 1
        if (n <= 0) acquiring.delete(key)
        else acquiring.set(key, n)
      }
    },

    status() {
      const out: DirectLinkComputerStatus[] = []
      for (const socket of sockets.values()) {
        out.push({
          computerId: socket.computerId,
          path: 'direct',
          transport: socket.transport,
          address: socket.transport === 'webrtc' ? null : socket.address,
          ...(socket.connection.route ? { route: socket.connection.route } : {}),
          leases: socket.leases.size
        })
      }
      const now = Date.now()
      for (const [computerId, b] of backoff) {
        if (b.until <= now || out.some((o) => o.computerId === computerId)) continue
        out.push({ computerId, path: 'relay', reason: b.why, retryInMs: b.until - now })
      }
      return out
    },

    computerConnected(computerId) {
      backoff.delete(computerId)
      for (const socket of [...sockets.values()]) {
        if (socket.computerId === computerId) dropSocket(socket, 'computer-reconnected')
      }
      for (const cb of [...connectedListeners]) cb(computerId)
    },

    onComputerConnected(cb) {
      connectedListeners.add(cb)
      return () => connectedListeners.delete(cb)
    },

    dispose() {
      disposed = true
      for (const socket of [...sockets.values()]) dropSocket(socket, 'disposed')
    }
  }
}

// ---------------------------------------------------------------------------
// One manager per hub, shared by every consumer in this client
// ---------------------------------------------------------------------------

/** The slice of a hub's tRPC client the registry uses. */
export interface DirectLinkHubClient {
  computers: {
    issueDirectLink: {
      mutate(input: {
        target: DirectIssueTarget
        transports?: Array<'ws' | 'webrtc'>
      }): Promise<DirectIssueResult>
    }
    /** Absent from an older hub's router; used only when `hub.describe` names `direct-link-extend`. */
    extendDirectLinks?: {
      mutate(input: { grants: DirectExtendItem[] }): Promise<DirectExtendResult[]>
    }
    /** Absent on an older hub: no WebRTC. */
    directRtcConnect?: {
      mutate(input: { grantId: string; sdp: string }): Promise<DirectRtcConnectAnswer>
    }
    onStatusChange: {
      subscribe(
        input: undefined,
        opts: {
          onData: (change: { computerId: string; connected: boolean; usable?: boolean }) => void
        }
      ): { unsubscribe(): void }
    }
  }
}

/**
 * A manager's `extend` for one hub: `computers.extendDirectLinks`, only once the hub
 * says it has it (`hub.describe` `direct-link-extend`); otherwise it throws
 * {@link DirectExtendUnsupportedError} and the manager renews by new grants, as before.
 */
export function hubDirectExtend(
  client: DirectLinkHubClient
): (grants: DirectExtendItem[]) => Promise<DirectExtendResult[]> {
  return async (grants) => {
    const extend = client.computers.extendDirectLinks
    // The registry's client is the hub's runtime client, which serves `hub.describe`.
    if (
      !extend ||
      !(await hubHasFeature(client as unknown as RuntimeClient, 'direct-link-extend'))
    ) {
      throw new DirectExtendUnsupportedError()
    }
    return extend.mutate({ grants })
  }
}

/** Probe an address one hub issued (`hubId`: the manager's hub key). */
export type DirectLinkProbe = (address: string, hubId: string) => Promise<boolean>

let installedProbe: DirectLinkProbe | null = null
let installedRtcFactory: DirectRtcPeerFactory | null = null

/**
 * Install (or clear) the process-wide WebRTC peer factory: with one, this client
 * asks hubs for WebRTC direct links to computers it cannot dial (docs/direct-link.md).
 * The desktop renderer installs its RTCPeerConnection, mobile react-native-webrtc's.
 * Takes effect for managers created afterwards.
 */
export function setDirectRtcPeerFactory(factory: DirectRtcPeerFactory | null): void {
  installedRtcFactory = factory
}

/**
 * Install (or clear) the process-wide direct-link probe — which also ENABLES the
 * direct link in this client: a host that installs none (the web shell, the
 * Chromium fork) stays on the hub relay. The desktop installs one that asks its
 * main process (CSP check + an HTTP probe that never touches the renderer's
 * WebSocket stack); mobile installs `defaultDirectProbe` (a plain fetch).
 */
export function setDirectLinkProbe(probe: DirectLinkProbe | null): void {
  installedProbe = probe
}

/** Whether this client uses direct links at all (a probe is installed). */
export function isDirectLinkEnabled(): boolean {
  return installedProbe !== null
}

const managers = new Map<string, { manager: DirectLinkManager; stop: () => void }>()

/** The direct-link manager for one hub (created on first use). */
export function directLinkManagerFor(
  hubId: string,
  client: DirectLinkHubClient
): DirectLinkManager {
  const existing = managers.get(hubId)
  if (existing) return existing.manager
  const createPeer = installedRtcFactory
  const rtcConnect = client.computers.directRtcConnect
  const rtc =
    createPeer && rtcConnect
      ? {
          createPeer,
          connect: (grantId: string, sdp: string) => rtcConnect.mutate({ grantId, sdp })
        }
      : null
  const manager = createDirectLinkManager({
    // Tell the hub what this client can use; it answers WebRTC only to one that can.
    issue: (target) =>
      client.computers.issueDirectLink.mutate({
        target,
        transports: rtc ? ['ws', 'webrtc'] : ['ws']
      }),
    // A renewal keeps the grant where the hub can (one call for every lease on a socket).
    extend: hubDirectExtend(client),
    // The hub id lets the desktop's main process ask THIS hub whether it issued the
    // address before the renderer's CSP may name it (direct-link-gate.ts).
    probe: (address) => (installedProbe ? installedProbe(address, hubId) : Promise.resolve(false)),
    ...(rtc ? { rtc } : {})
  })
  // A computer that (re)connects may have moved its port: drop sockets to the old
  // address and clear its backoff, so holders re-acquire at once.
  let sub: { unsubscribe(): void } | null = null
  try {
    sub = client.computers.onStatusChange.subscribe(undefined, {
      onData: (change) => {
        if (change.connected && change.usable !== false)
          manager.computerConnected(change.computerId)
      }
    })
  } catch {
    // An older hub without the subscription: holders still re-acquire on close.
  }
  managers.set(hubId, { manager, stop: () => sub?.unsubscribe() })
  return manager
}

const directUses = { pty: new Set<string>(), chat: new Set<string>() }

/** A terminal session or chat tab went onto (true) or off (false) the direct link. */
export function noteDirectUse(kind: 'pty' | 'chat', id: string, linked: boolean): void {
  if (linked) directUses[kind].add(id)
  else directUses[kind].delete(id)
}

/** How many terminals and chats are on the direct link now (Diagnostics). */
export function directUseCounts(): { terminals: number; chats: number } {
  return { terminals: directUses.pty.size, chats: directUses.chat.size }
}

/** Every hub's direct-link state (Diagnostics). */
export function directLinkStatus(): Array<{
  hubId: string
  computers: DirectLinkComputerStatus[]
}> {
  return [...managers].map(([hubId, { manager }]) => ({ hubId, computers: manager.status() }))
}

if (typeof window !== 'undefined') {
  // Diagnostics and e2e: which computers are direct, over which transport.
  ;(window as unknown as { __slayzone_directLinks?: () => unknown }).__slayzone_directLinks =
    directLinkStatus
}

/** Test seam / hub removal. */
export function disposeDirectLinkManagers(): void {
  for (const { manager, stop } of managers.values()) {
    stop()
    manager.dispose()
  }
  managers.clear()
}

export {
  keepDirectLease,
  type DirectLeaseKeeper,
  type DirectLeaseKeeperOptions
} from './direct-lease-keeper'
