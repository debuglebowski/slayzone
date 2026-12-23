import { withClientApi } from '@slayzone/trpc-server/api-version'
import { createTRPCContext } from '@trpc/tanstack-react-query'
import {
  createTRPCClient,
  createWSClient,
  wsLink,
  type TRPCClient,
  type TRPCLink
} from '@trpc/client'
import type { AnyTRPCRouter } from '@trpc/server'
import { behaviorSubject } from '@trpc/server/observable'
import { wireClientTransformer } from '@slayzone/trpc-server/wire'
import { AUTH_CLOSE_PARAM } from '@slayzone/trpc-server/connection-auth'
import { compactBytesLink } from './compactBytesLink'
import { type ConnectionStateSource, connectDeadlineLink } from './connectDeadlineLink'
import { createHubAuthHold, type HubAuthHold } from './hubAuthHold'
import {
  hubHasFeature,
  hubReadsCompactBytes,
  knownApiIncompatibility,
  knownToLackFeature,
  rememberDescribe
} from './hubCapabilities'
import { hubCompatLink } from './hubCompatLink'
import { createConnectPacer, getHubConnectProbe } from './connectPacing'
import { callStatsLink, countingEncoder, hubCallStatsFor } from './hubCallStats'
import { createWatchedWebSocket, type HandshakeTiming } from './connectHandshake'
import { connectTraceFor } from './connectTrace'
import { type HostResumeSource, watchHostResume } from './hostResume'
import { watchLocalHubUp } from './localHubUp'
import { watchHubSocketClose } from './hubSocketLog'
import { createAwakeTimeouts } from '@slayzone/platform/suspend-clock'
import { HUB_SOCKET_CLOSE } from './socketCloseCodes'
import { createSocketLiveness } from './socketLiveness'
import { getHubSocketProbe, socketIdOf } from './socketStatus'
import { settingsGetManyLink } from './settingsGetManyLink'
import { shareSubscriptionsLink } from './shareSubscriptionsLink'

/**
 * The ONE tRPC client runtime, ROUTER-AGNOSTIC: the React context (one
 * `createTRPCContext`), the boot singleton, the per-hub federation registry. It
 * never names a router type — every value here is typed against `AnyTRPCRouter`
 * and is reached by callers only through a typed VIEW (`./view.ts`):
 * `trpcFor<TRouter>()` / `typedTrpc<TRoutes>()`. A view is the same functions
 * re-typed, so every view shares this one context, one WebSocket per hub, one
 * QueryClient per hub. See README.md ("Typed views").
 */
export const {
  TRPCProvider,
  useTRPC: useRuntimeTRPC,
  useTRPCClient: useRuntimeTRPCClient
} = createTRPCContext<AnyTRPCRouter>()

/** A client of the runtime, before a view types it. */
export type RuntimeClient = TRPCClient<AnyTRPCRouter>
/** A link of the runtime, before a view types it. */
export type RuntimeLink = TRPCLink<AnyTRPCRouter>

export type CreateTrpcClientOpts = {
  url: string
  /**
   * Extra links PREPENDED before the terminating wsLink. A link may short-circuit
   * an operation (resolve it locally) and pass everything else through via
   * `next(op)`. The web shell uses this to react to auth invalidation. Electron
   * callers omit it → identical wsLink-only behavior.
   */
  links?: RuntimeLink[]
  /**
   * Multi-hub auth: bearer token sent as tRPC `connectionParams` on (re)connect.
   * The hub reads it in createContext and verifies it only when it advertises
   * `authRequired` (remote hubs). Omitted / undefined for the local loopback hub
   * → no connectionParams frame → byte-identical to the pre-auth client.
   *
   * A function is read at every connect: `connectionParams` goes once per socket, so
   * a changed token reaches the hub on the next socket (`reconnectNow()`). A socket
   * that read a token which changed before it served is replaced again.
   */
  token?: string | (() => string | undefined)
  /**
   * Hold this hub's calls while it holds no sign-in for this app, and send them once
   * it does (`hubAuthHold.ts`). The socket always sends `connectionParams` (token or
   * not) with {@link AUTH_CLOSE_PARAM}, asking the hub to close a socket whose sign-in
   * it refused instead of refusing every call on it. Federated hubs
   * (`getOrCreateHubClient`); never the boot client.
   */
  signInHold?: boolean
  /** The federation's id for this hub, for the socket close log (`hubSocketLog.ts`). */
  hubId?: string
  /**
   * Override how long an operation may wait for this hub's socket to open
   * before it fails as unreachable (see `connectDeadlineLink`). Tests pass a
   * short one; callers otherwise take the default.
   */
  connectDeadlineMs?: number
  /**
   * Override the per-attempt handshake bounds (see `connectHandshake.ts`). Tests pass
   * short ones; callers otherwise take the defaults.
   */
  handshakeTiming?: HandshakeTiming
  /** Override the keepalive pings ({@link HUB_KEEPALIVE}). Tests pass short ones. */
  keepAlive?: { intervalMs: number; pongTimeoutMs: number }
  /** What tells this client the host woke (or its network came back). Tests pass a manual one. */
  hostResume?: HostResumeSource
}

/**
 * Client pings on the hub socket: a half-open one (NAT dropped the flow,
 * sleep/wake, a network switch) sends no FIN, so without them the app never
 * learns it is dead — its subscriptions never restart and nothing catches up.
 * A hub (tRPC's ws handler) answers every `PING`.
 */
export const HUB_KEEPALIVE = { intervalMs: 15_000, pongTimeoutMs: 10_000 }

/**
 * Reply window for the check made at a wake (see `socketLiveness.ts`). A hub answers
 * a ping in one round trip; a live socket wrongly given up costs one reconnect, a
 * dead one kept costs the keepalive cycle (up to 25s).
 */
export const HUB_WAKE_CHECK_MS = 3_000

/** The keepalive's timers, counted in awake time (one ticker while any is pending). */
const keepAliveTimers = createAwakeTimeouts()

// Vanilla (non-React) client — used by the provider boot and by e2e via
// window.getTrpcVanillaClient(). Shape: client.<router>.<proc>.query/mutate(input).
export function createTrpcWsClient(opts: CreateTrpcClientOpts) {
  // Paces connects while the hub is down (see connectPacing.ts): without an
  // installed probe it only reproduces @trpc/client's own defaults.
  const trace = connectTraceFor(opts.url)
  const pacer = createConnectPacer(opts.url, { trace })
  // Per-procedure calls, latency and response sizes (hubCallStats.ts, Diagnostics).
  const callStats = hubCallStatsFor({ hubId: opts.hubId ?? null, url: opts.url })
  // Check open sockets on wake and on slow calls, judged by what the hub says of each
  // one, without waiting on the browser's closing handshake (see socketLiveness.ts).
  const liveness = createSocketLiveness({
    askSocketStatus: (ws) => {
      const sid = socketIdOf(ws)
      const probe = getHubSocketProbe()
      if (!sid || !probe) return undefined
      // A socket not signed in (yet) is not the asking account's: the hub would not
      // know it, and the hold keeps its calls back anyway.
      if (hold && hold.state() !== 'open') return undefined
      if (self && knownToLackFeature(self, 'trpc-socket-status')) return undefined
      return probe({ wsUrl: opts.url, hubId: opts.hubId ?? null, sid })
    }
  })
  let closing = false
  // Every socket attempt is bounded: one stuck in its handshake is given up instead of
  // parking every operation on this hub (see connectHandshake.ts).
  const WatchedWebSocket = createWatchedWebSocket({
    wsUrl: opts.url,
    probe: getHubConnectProbe,
    trace,
    onOpen: (ws) => {
      liveness.adopt(ws)
      watchHubSocketClose(ws, { hubId: opts.hubId ?? null, url: opts.url })
    },
    onAbort: (reason) => {
      if (reason === 'hedge') pacer.noteHubAnswered()
      else pacer.noteHandshakeTimedOut()
      // Either abort can end a query's handshake while the loop is still sleeping.
      // Only a hedge carries health evidence; both release the same serialized wait.
      wsClient.wakeReconnect()
    },
    ...opts.handshakeTiming
  })
  const readToken = typeof opts.token === 'function' ? opts.token : () => opts.token as string
  // The token the latest socket presented, read at its connect.
  let presentedToken: string | undefined
  const hold: HubAuthHold | null = opts.signInHold
    ? createHubAuthHold({
        // Over the socket serving calls now; every answer is also the one the capability
        // checks read (scopes change with the credential).
        describe: () =>
          (self as unknown as HubDescribeClient).hub.describe.query().then((answer) => {
            if (self) rememberDescribe(self, answer)
            return answer
          })
      })
    : null
  const wsClient = createWSClient({
    ...(WatchedWebSocket ? { WebSocket: WatchedWebSocket } : {}),
    // Every socket names this client's API version (`clientApi`): a hub that no longer
    // serves it refuses with CLIENT_TOO_OLD (`@slayzone/trpc-server/api-version`).
    url: async () => withClientApi(await pacer.url()),
    retryDelayMs: pacer.retryDelayMs,
    // JSON frames as tRPC's default, each received one also counted (hubCallStats.ts).
    experimental_encoder: countingEncoder(callStats),
    onOpen: pacer.onOpen,
    onActive: () => {
      // A token that changed while this socket connected: one more socket carries it.
      if (hold && presentedToken !== readToken())
        wsClient.reconnectNow('token changed while connecting')
      hold?.onActive()
    },
    onClose: (cause) => {
      pacer.onCloseOrError(cause?.code)
      hold?.onClose(cause?.code)
    },
    onError: () => pacer.onCloseOrError(),
    // Every close this client makes says why (socketCloseCodes.ts, Diagnostics).
    closeCodes: {
      replaced: HUB_SOCKET_CLOSE.replaced,
      disposed: HUB_SOCKET_CLOSE.disposed,
      openFailed: HUB_SOCKET_CLOSE.openFailed
    },
    keepAlive: {
      enabled: true,
      ...(opts.keepAlive ?? HUB_KEEPALIVE),
      // Awake time: a renderer frozen or throttled (a hidden window) does not use up the
      // pong window, and a deadline that fires late anyway gets one more.
      timers: keepAliveTimers,
      closeCode: HUB_SOCKET_CLOSE.keepalive.code,
      closeReason: HUB_SOCKET_CLOSE.keepalive.reason
    },
    ...(hold
      ? {
          connectionParams: async () => {
            presentedToken = readToken()
            return {
              ...(presentedToken ? { token: presentedToken } : {}),
              [AUTH_CLOSE_PARAM]: '1'
            }
          }
        }
      : // Only attach connectionParams when a token is present — an absent token
        // keeps the connect frame identical to the untokened (local) path.
        opts.token
        ? { connectionParams: async () => ({ token: readToken() }) }
        : {})
  })
  // The link asks THIS client's hub (`hub.describe`) — the client exists by the time
  // any operation runs, so the late binding never reads null.
  let self: RuntimeClient | null = null
  const client = createTRPCClient<AnyTRPCRouter>({
    links: [
      ...(opts.links ?? []),
      // Calls wait while the hub holds no sign-in for this app (hubAuthHold.ts). After
      // the caller's links: a call they resolve elsewhere never waits on this hub.
      ...(hold ? [hold.link] : []),
      // Nothing but `hub.describe` to a hub known to be API-incompatible, and a missing
      // procedure on an older hub reads "update the hub" (hubCompatLink.ts).
      hubCompatLink({ incompatibility: () => (self ? knownApiIncompatibility(self) : null) }),
      // The `settings.get` reads of one tick as one `settings.getMany`, on a hub that
      // serves it (settingsGetManyLink.ts). After the caller's links: a device key
      // answered on this device never reaches it.
      settingsGetManyLink({
        hubHasGetMany: () =>
          self ? hubHasFeature(self, 'settings-get-many') : Promise.resolve(false)
      }),
      // Bytes in an input go as base64 to a hub that reads it (see compactBytesLink).
      // Before the deadline link: its `hub.describe` question is itself guarded.
      compactBytesLink({
        hubReadsCompactBytes: () => (self ? hubReadsCompactBytes(self) : Promise.resolve(false))
      }),
      // AFTER the caller's links (the fork's mojo link resolves browser ops
      // locally and must not be gated on a WS that isn't part of its path),
      // and immediately BEFORE the terminating wsLink — everything it guards
      // is an operation actually bound for this socket.
      connectDeadlineLink({
        connectionState: wsClient.connectionState,
        deadlineMs: opts.connectDeadlineMs,
        liveness,
        canRetry: () => !closing && (!hold || presentedToken === readToken()),
        hubUrl: opts.url
      }),
      shareSubscriptionsLink(), // one hub-side subscription per path + input
      callStatsLink(callStats), // counts what reaches the hub (shared subscriptions once)
      // superjson plus the compact-bytes transformer: serializes an unmarked value
      // byte-for-byte like plain superjson; responses revived in place, no deep copy
      // (`@slayzone/trpc-server/wire`).
      wsLink({ client: wsClient, transformer: wireClientTransformer })
    ]
  })
  self = client
  if (hold) signInHolds.set(client, hold)
  // A wake or the network returning: a reconnect loop under way tries now, on a
  // restarted schedule. A wake also checks the open socket (the network returning
  // says nothing about it). Without this nothing reacts until the keepalive's next
  // ping or the loop's next tick (measured: 44s after a lid opened, see
  // hostResume.test.ts).
  const stopResumeWatch = (opts.hostResume ?? watchHostResume)((kind) => {
    pacer.noteHostResumed()
    if (kind === 'wake') liveness.check(HUB_WAKE_CHECK_MS)
    wsClient.wakeReconnect()
  })
  // The host restarted this hub and it serves again: connect now, not at the backoff's end.
  const stopHubUpWatch = watchLocalHubUp(opts.url, () => {
    pacer.noteHubUp()
    wsClient.wakeReconnect()
  })
  const closeSocket = wsClient.close.bind(wsClient)
  wsClient.close = () => {
    closing = true
    stopResumeWatch()
    stopHubUpWatch()
    return closeSocket()
  }
  return { wsClient, client }
}

export type RuntimeWsClient = ReturnType<typeof createTrpcWsClient>['wsClient']

/** The one procedure the hold asks, typed structurally: transport names no router. */
type HubDescribeClient = { hub: { describe: { query: () => Promise<unknown> } } }

const signInHolds = new WeakMap<object, HubAuthHold>()

/**
 * The sign-in hold of the hub behind `client` (`hubAuthHold.ts`): its state, and
 * whether its calls wait. Null for a client without one (the boot client, an
 * in-process hub).
 */
export function hubSignInOf(client: object): HubAuthHold | null {
  return signInHolds.get(client) ?? null
}

/** Do the calls of the hub behind `client` wait for a sign-in now? */
export function isHubSignInHeld(client: object): boolean {
  const state = signInHolds.get(client)?.state()
  return state !== undefined && state !== 'open'
}

// Module-scope singleton of the SAME client React uses (set by TrpcProvider on
// mount). Lets non-React module-scope code (zustand stores, etc.) call tRPC
// without a hook: `getTrpcClient().router.proc.query(input)`. Throws if accessed
// before the provider has connected — callers running at app boot (before port
// discovery) must guard or stay on the bridge.
let vanillaClientSingleton: RuntimeClient | null = null
let wsClientSingleton: RuntimeWsClient | null = null

export function _setTrpcClientSingleton(client: RuntimeClient | null): void {
  vanillaClientSingleton = client
}

/**
 * Idempotently create + register the singleton tRPC client. Call this once at
 * boot (before React mounts / before any module-scope getTrpcClient() use), and
 * again inside TrpcProvider — the second call reuses the first, so there is one
 * WS connection shared by React and non-React callers.
 *
 * `opts.token` is the same bearer `createTrpcWsClient`/`getOrCreateHubClient`
 * already accept — omitted by every existing caller (desktop's default hub is
 * always loopback-trusted; the fork's standalone sidecar has auth off), so
 * this is additive and byte-identical for them. The web shell is the first
 * caller that MUST supply one: its hub enforces auth unconditionally
 * (`hubAuthRequired = !supervised`), so its boot sequence pre-initializes this
 * singleton with the scoped session token BEFORE `renderer-app`'s `mountApp()`
 * makes its own (now cache-hit, since this call already won) `initTrpcClient`
 * call.
 */
export function initTrpcClient(
  url: string,
  opts?: { links?: RuntimeLink[]; token?: string }
): {
  client: RuntimeClient
  wsClient: RuntimeWsClient
} {
  if (!vanillaClientSingleton || !wsClientSingleton) {
    // First call wins (boot, before React mounts) — it decides the link stack;
    // TrpcProvider's later initTrpcClient(url) reuses this same singleton.
    const created = createTrpcWsClient({ url, links: opts?.links, token: opts?.token })
    vanillaClientSingleton = created.client
    wsClientSingleton = created.wsClient
  }
  return { client: vanillaClientSingleton, wsClient: wsClientSingleton }
}

export function getTrpcClient(): RuntimeClient {
  if (!vanillaClientSingleton) {
    throw new Error('tRPC client not ready — getTrpcClient() called before initTrpcClient()')
  }
  return vanillaClientSingleton
}

// ---------------------------------------------------------------------------
// Multi-hub federation: a keyed registry of per-hub WS clients.
//
// The client can connect to several full-data hubs at once (see FederationProvider
// / HubScope). Each hub gets its OWN WS connection here; the React layer pairs
// each with its own QueryClient so cross-hub cache keys can never collide.
//
// The DEFAULT (local) hub's entry reuses the boot singleton above, so the huge
// existing surface — module-scope getTrpcClient() callers + the pre-React
// prefetch in main.tsx — stays on exactly one WS shared with the React tree.
// With a single hub this registry holds one entry === today's singleton, so the
// whole thing is byte-identical until a second hub is added.
// ---------------------------------------------------------------------------

/**
 * What the federation reads of a hub's socket: its state stream and closing it. A
 * hub's socket is a real `RuntimeWsClient`, except an in-process hub's, which has
 * none (`getOrCreateInProcessHubClient`).
 */
export type HubSocket = {
  connectionState: ConnectionStateSource
  close: () => unknown
}

export type RuntimeHubWsClient = {
  id: string
  url: string
  /** The token this hub's sockets present: read at every connect (see below). */
  token?: string
  client: RuntimeClient
  wsClient: HubSocket
}

const hubClients = new Map<string, RuntimeHubWsClient>()
/** Gives a federated hub's sockets a new token (see `getOrCreateHubClient`). */
const tokenSetters = new Map<string, (token: string | undefined) => void>()
const hubClientListeners = new Set<() => void>()

/** A hub client was created, replaced or closed. */
function hubClientsChanged(): void {
  for (const listener of [...hubClientListeners]) {
    try {
      listener()
    } catch {
      // One listener's failure must not keep the others from hearing it.
    }
  }
}

/**
 * Hear every change of the hub client registry: a hub's client created, replaced (a
 * new client object for its id) or closed. Not a token change — that keeps the client
 * (see `getOrCreateHubClient`). For work that follows each hub's client (open-tabs
 * sync) without polling `listHubClients()`. Returns the stop function.
 */
export function subscribeHubClients(onChange: () => void): () => void {
  hubClientListeners.add(onChange)
  return () => hubClientListeners.delete(onChange)
}
/** The link each in-process hub's client was built over (a new link rebuilds it). */
const inProcessLinks = new Map<string, RuntimeLink>()

/**
 * Idempotently get/create the WS client for a hub id. The default hub routes
 * through `initTrpcClient` so its client IS the boot singleton (module-scope
 * getTrpcClient() coherence); non-default hubs get a fresh dedicated WS.
 *
 * A cached entry is returned as-is even if `url` differs — a hub's url only
 * changes via a relaunch-gated config edit today, so live re-pointing is out of
 * scope (Phase 5 handles add/remove through a fresh boot).
 *
 * A changed TOKEN reaches the hub on a new socket of the SAME client: signing in to
 * a hub is only reachable AFTER that hub has been added, and adding it already opened
 * a socket untokened (`connectionParams` goes once per socket). The socket reads the
 * token at every connect and `reconnectNow()` opens the next one at once; the current
 * one serves until it is open, and every query, mutation and subscription moves to
 * it. The client is kept, so nothing on it ends — rebuilding it completed every
 * subscription (open-tabs sync, the pollers) and dropped its describe answers.
 * Calls the hub would refuse meanwhile wait (`signInHold`, hubAuthHold.ts).
 */
export function getOrCreateHubClient(opts: {
  id: string
  url: string
  isDefault?: boolean
  links?: RuntimeLink[]
  /** Bearer token for a remote (authed) hub. Omitted for the local hub. */
  token?: string
}): RuntimeHubWsClient {
  const cached = hubClients.get(opts.id)
  if (cached && !inProcessLinks.has(opts.id)) {
    // The default hub is the boot singleton and carries no token — never touch
    // it, or every module-scope getTrpcClient() caller would keep a dead socket.
    if (opts.isDefault || cached.token === opts.token) return cached
    const setToken = tokenSetters.get(opts.id)
    if (setToken) {
      setToken(opts.token)
      return cached
    }
  }
  if (cached) cached.wsClient.close()
  inProcessLinks.delete(opts.id)
  tokenSetters.delete(opts.id)
  if (opts.isDefault) {
    const created = initTrpcClient(opts.url, { links: opts.links })
    const entry: RuntimeHubWsClient = {
      id: opts.id,
      url: opts.url,
      client: created.client,
      wsClient: created.wsClient
    }
    hubClients.set(opts.id, entry)
    hubClientsChanged()
    return entry
  }
  let token = opts.token
  const created = createTrpcWsClient({
    url: opts.url,
    links: opts.links,
    token: () => token,
    signInHold: true,
    hubId: opts.id
  })
  const entry: RuntimeHubWsClient = {
    id: opts.id,
    url: opts.url,
    ...(token ? { token } : {}),
    client: created.client,
    wsClient: created.wsClient
  }
  tokenSetters.set(opts.id, (next) => {
    token = next
    if (next) entry.token = next
    else delete entry.token
    created.wsClient.reconnectNow('token changed')
  })
  hubClients.set(opts.id, entry)
  hubClientsChanged()
  return entry
}

/**
 * A socket that is always open: an in-process hub is reachable for as long as it
 * exists. Closing it does nothing (there is no connection to end).
 */
function alwaysOpenSocket(): HubSocket {
  return {
    connectionState: behaviorSubject<ReturnType<ConnectionStateSource['get']>>({
      type: 'state',
      state: 'pending',
      error: null
    }),
    close: () => undefined
  }
}

/**
 * Idempotently get/create the client of a hub served IN THIS PROCESS: every operation
 * is resolved by `link` (a terminating link, e.g. `inProcessLink(backend)`), no
 * socket opens, and its connection reads open from the start. The mobile app's demo
 * hub is one. The same `link` returns the cached client; another one (a new instance
 * of the hub) replaces it. `closeHubClient` forgets it like any hub.
 */
export function getOrCreateInProcessHubClient(opts: {
  id: string
  url: string
  link: RuntimeLink
}): RuntimeHubWsClient {
  const cached = hubClients.get(opts.id)
  if (cached && inProcessLinks.get(opts.id) === opts.link) return cached
  if (cached) cached.wsClient.close()
  tokenSetters.delete(opts.id)
  const entry: RuntimeHubWsClient = {
    id: opts.id,
    url: opts.url,
    client: createTRPCClient<AnyTRPCRouter>({ links: [opts.link] }),
    wsClient: alwaysOpenSocket()
  }
  hubClients.set(opts.id, entry)
  inProcessLinks.set(opts.id, opts.link)
  hubClientsChanged()
  return entry
}

export function getHubClient(id: string): RuntimeHubWsClient | null {
  return hubClients.get(id) ?? null
}

/**
 * Close a hub's socket and forget it — the hub left the federation (signed out). Its
 * socket would otherwise keep reconnecting with a bearer the user just gave up, and a
 * later sign-in must open a fresh one. True when a socket was closed.
 *
 * Never the default hub: its client is the boot singleton every module-scope
 * `getTrpcClient()` caller holds (same rule as `getOrCreateHubClient`).
 */
export function closeHubClient(id: string): boolean {
  const entry = hubClients.get(id)
  if (!entry || entry.wsClient === wsClientSingleton) return false
  hubClients.delete(id)
  inProcessLinks.delete(id)
  tokenSetters.delete(id)
  void entry.wsClient.close()
  hubClientsChanged()
  return true
}

/**
 * The socket behind a client this runtime made (the boot singleton or a hub's), or
 * null for any other. Lets code that holds only a client follow its connection, e.g.
 * to resend state a hub forgets when its socket drops.
 */
export function socketOf(client: unknown): HubSocket | null {
  if (client != null && client === vanillaClientSingleton) return wsClientSingleton
  for (const entry of hubClients.values()) if (entry.client === client) return entry.wsClient
  return null
}

/** Every hub client created so far (default + any federated remotes). Used by
 *  cross-hub fan-out (e.g. the terminal-state reconcile unions all hubs' live
 *  session lists). Order is insertion order (default hub first). */
export function listHubClients(): RuntimeHubWsClient[] {
  return [...hubClients.values()]
}

/** Test-only: drop all registered hub clients (does not touch the singleton). */
export function _resetHubClients(): void {
  hubClients.clear()
  inProcessLinks.clear()
  tokenSetters.clear()
}
