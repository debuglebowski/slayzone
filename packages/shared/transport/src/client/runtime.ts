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
import { wireSuperjson } from '@slayzone/trpc-server/wire'
import { compactBytesLink } from './compactBytesLink'
import { type ConnectionStateSource, connectDeadlineLink } from './connectDeadlineLink'
import { hubReadsCompactBytes, knownApiIncompatibility } from './hubCapabilities'
import { hubCompatLink } from './hubCompatLink'
import { createConnectPacer, getHubConnectProbe } from './connectPacing'
import { createWatchedWebSocket, type HandshakeTiming } from './connectHandshake'
import { connectTraceFor } from './connectTrace'
import { type HostResumeSource, watchHostResume } from './hostResume'
import { createSocketLiveness } from './socketLiveness'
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
   */
  token?: string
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

// Vanilla (non-React) client — used by the provider boot and by e2e via
// window.getTrpcVanillaClient(). Shape: client.<router>.<proc>.query/mutate(input).
export function createTrpcWsClient(opts: CreateTrpcClientOpts) {
  // Paces connects while the hub is down (see connectPacing.ts): without an
  // installed probe it only reproduces @trpc/client's own defaults.
  const trace = connectTraceFor(opts.url)
  const pacer = createConnectPacer(opts.url, { trace })
  // Open sockets: checked at a wake, and closed without waiting on the browser's
  // closing handshake (see socketLiveness.ts).
  const liveness = createSocketLiveness()
  // Every socket attempt is bounded: one stuck in its handshake is given up instead of
  // parking every operation on this hub (see connectHandshake.ts).
  const WatchedWebSocket = createWatchedWebSocket({
    wsUrl: opts.url,
    probe: getHubConnectProbe,
    trace,
    onOpen: liveness.adopt,
    onAbort: (reason) => {
      if (reason === 'hedge') pacer.noteHubAnswered()
      else pacer.noteHandshakeTimedOut()
      // Either abort can end a query's handshake while the loop is still sleeping.
      // Only a hedge carries health evidence; both release the same serialized wait.
      wsClient.wakeReconnect()
    },
    ...opts.handshakeTiming
  })
  const wsClient = createWSClient({
    ...(WatchedWebSocket ? { WebSocket: WatchedWebSocket } : {}),
    // Every socket names this client's API version (`clientApi`): a hub that no longer
    // serves it refuses with CLIENT_TOO_OLD (`@slayzone/trpc-server/api-version`).
    url: async () => withClientApi(await pacer.url()),
    retryDelayMs: pacer.retryDelayMs,
    onOpen: pacer.onOpen,
    onClose: pacer.onCloseOrError,
    onError: pacer.onCloseOrError,
    keepAlive: { enabled: true, ...(opts.keepAlive ?? HUB_KEEPALIVE) },
    // Only attach connectionParams when a token is present — an absent token
    // keeps the connect frame identical to the untokened (local) path.
    ...(opts.token ? { connectionParams: async () => ({ token: opts.token as string }) } : {})
  })
  // The link asks THIS client's hub (`hub.describe`) — the client exists by the time
  // any operation runs, so the late binding never reads null.
  let self: RuntimeClient | null = null
  const client = createTRPCClient<AnyTRPCRouter>({
    links: [
      ...(opts.links ?? []),
      // Nothing but `hub.describe` to a hub known to be API-incompatible, and a missing
      // procedure on an older hub reads "update the hub" (hubCompatLink.ts).
      hubCompatLink({ incompatibility: () => (self ? knownApiIncompatibility(self) : null) }),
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
        hubUrl: opts.url
      }),
      shareSubscriptionsLink(), // one hub-side subscription per path + input
      // superjson plus the compact-bytes transformer: serializes an unmarked value
      // byte-for-byte like plain superjson (`@slayzone/trpc-server/wire`).
      wsLink({ client: wsClient, transformer: wireSuperjson })
    ]
  })
  self = client
  // A wake (or the network returning): check the open socket, and a reconnect loop
  // under way tries now, on a restarted schedule. Without this nothing reacts until
  // the keepalive's next ping or the loop's next tick (measured: 44s after a lid
  // opened, see hostResume.test.ts).
  const stopResumeWatch = (opts.hostResume ?? watchHostResume)(() => {
    pacer.noteHostResumed()
    liveness.check(HUB_WAKE_CHECK_MS)
    wsClient.wakeReconnect()
  })
  const closeSocket = wsClient.close.bind(wsClient)
  wsClient.close = () => {
    stopResumeWatch()
    return closeSocket()
  }
  return { wsClient, client }
}

export type RuntimeWsClient = ReturnType<typeof createTrpcWsClient>['wsClient']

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
  /** The token this socket was OPENED with. `connectionParams` is sent once per
   *  connect, so a later token is only reachable by rebuilding — see below. */
  token?: string
  client: RuntimeClient
  wsClient: HubSocket
}

const hubClients = new Map<string, RuntimeHubWsClient>()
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
 * A changed TOKEN is different, and must rebuild: signing in to a hub is only
 * reachable AFTER that hub has been added, and adding it already opened this
 * socket untokened. Returning the cached client there stranded the hub
 * permanently unauthenticated — `HubsSettingsTab.signIn()` pushes the fresh
 * token into the registry precisely so no relaunch is needed, and this cache was
 * quietly discarding it. Latent until client auth became mandatory on every
 * non-supervised hub; before that an untokened socket still worked.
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
  // The default hub is the boot singleton and carries no token — never rebuild
  // it, or every module-scope getTrpcClient() caller would keep a dead socket.
  if (cached && !inProcessLinks.has(opts.id) && (opts.isDefault || cached.token === opts.token))
    return cached
  if (cached) cached.wsClient.close()
  inProcessLinks.delete(opts.id)
  const created = opts.isDefault
    ? initTrpcClient(opts.url, { links: opts.links })
    : createTrpcWsClient({ url: opts.url, links: opts.links, token: opts.token })
  const entry: RuntimeHubWsClient = {
    id: opts.id,
    url: opts.url,
    ...(opts.token ? { token: opts.token } : {}),
    client: created.client,
    wsClient: created.wsClient
  }
  hubClients.set(opts.id, entry)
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
  const entry: RuntimeHubWsClient = {
    id: opts.id,
    url: opts.url,
    client: createTRPCClient<AnyTRPCRouter>({ links: [opts.link] }),
    wsClient: alwaysOpenSocket()
  }
  hubClients.set(opts.id, entry)
  inProcessLinks.set(opts.id, opts.link)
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
  void entry.wsClient.close()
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
}
