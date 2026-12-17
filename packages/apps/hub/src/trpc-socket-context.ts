/**
 * The `/trpc` socket context (one per WebSocket connection, applyWSSHandler's
 * `createContext`): the window id, the verified principal — and, on an authenticated
 * socket, `principalLive`, the synchronous per-operation check the tRPC liveness gate
 * runs before every operation and every subscription output (trpc-server `livenessGate`).
 *
 * WHY PER OPERATION. A socket resolves its principal once, when it opens. Revoking in
 * THIS process closes it (trpc-connections.ts `closeUser`), but a change made elsewhere —
 * another hub process activating the IdP-role mode or changing its config, revoking the
 * account, its evidence expiring while a refresh is still pending — would otherwise only
 * be seen at the next periodic sweep or deadline timer, and a socket opened with the mode
 * off has no deadline at all. `principalLive` reads PERSISTED state (hub-auth
 * `idpSessionLiveNow`: mode, epoch, config identity, disabled, grant watermark, evidence
 * age) synchronously, never waiting on the issuer; when it fails, that operation or
 * output is refused and the socket is closed — the client reconnects and the async gate
 * re-proves or refuses it.
 *
 * A CREDENTIAL THAT DOES NOT VERIFY (`@slayzone/trpc-server/connection-auth`). The socket
 * is still accepted (`hub.describe` answers it: `auth`), and every gated call is refused
 * saying why (`connectionAuth` → the auth gate's `appCode`):
 *   - refused (gone): a client that sent `authClose` has its socket closed with 4401 right
 *     after the first refused call — it holds its calls until signed in again. Older apps
 *     reconnect at once after any close and re-send what was refused, so theirs stays open.
 *   - unavailable (not checked yet): tracked (trpc-connections.ts `trackPending`) and
 *     checked again on a backoff; once it verifies the client is asked to reconnect
 *     (tRPC's own `reconnect` message: every tRPC 11 client moves to a new socket without
 *     dropping anything) and the new socket is signed in; once it is found gone it is
 *     refused, as above.
 *
 * Every socket of a hub that requires login is one `hub.trpc.socket.closed` line when it
 * closes (code, reason, how long it was open, its credential's state).
 *
 * Login off (the desktop app's hub): no principal, no check — unchanged.
 *
 * @module hub/trpc-socket-context
 */
import type { IncomingMessage } from 'node:http'
import {
  captureGrant,
  type HubAuth,
  idpSessionLiveNow,
  type SessionBinding
} from '@slayzone/hub-auth/server'
import type { SlayzoneDb } from '@slayzone/platform'
import { clientAddress } from '@slayzone/platform/client-address'
import { routeOf, securityEvent } from '@slayzone/platform/security-log'
import type { WebSocket } from 'ws'
import { AUTH_CLOSE_PARAM, type ConnectionAuthState } from '@slayzone/trpc-server/connection-auth'
import {
  type ConnectionAuth,
  type ConnectionPrincipal,
  connectionToken,
  parseWindowIdFromUrl,
  resolveConnectionAuth
} from './hub-trpc-context.js'
import { parseCookieHeader } from './rest-auth.js'
import { SESSION_ENDED_CLOSE_CODE, type TrpcConnectionRegistry } from './trpc-connections.js'

export interface HubTrpcContextDeps<Extra extends Record<string, unknown>> {
  /** Whether THIS hub enforces auth; off = no principal is ever resolved. */
  hubAuthRequired: boolean
  hubAuth: HubAuth | null
  db: SlayzoneDb
  connections: Pick<TrpcConnectionRegistry, 'track' | 'trackPending'>
  /** Is this upgrade from the hub's own page (cookie credential allowed)? */
  isCookieOriginAllowed: (req: IncomingMessage) => boolean
  /** Per-window socket tracking (warm-window-sockets.ts); absent in tests. */
  trackWindow?: (windowId: number, socket: WebSocket) => void
  /** Whatever else the app's procedures read from the context. */
  extra: Extra
}

/** How long after a refusal the socket is closed (the refusal frame goes out first). */
export const CLOSE_AFTER_REFUSAL_MS = 100

/** tRPC's own "reconnect" request (what `broadcastReconnectNotification` sends), JSON-encoded. */
const RECONNECT_FRAME = JSON.stringify({ id: null, method: 'reconnect' })

/** Close a socket with 4401, ignoring one already closing. */
function closeSessionEnded(socket: WebSocket | undefined, reason: string): void {
  try {
    socket?.close(SESSION_ENDED_CLOSE_CODE, reason)
  } catch {
    // Already closing.
  }
}

/** The `createContext` the hub hands applyWSSHandler. */
export function createHubTrpcContext<Extra extends Record<string, unknown>>(
  deps: HubTrpcContextDeps<Extra>
) {
  const { hubAuthRequired, hubAuth, db } = deps
  return async ({
    req,
    res,
    info
  }: {
    req: IncomingMessage
    res?: WebSocket
    info?: { connectionParams?: Record<string, string | undefined> | null }
  }) => {
    // windowId (?windowId=N) → ctx.windowId (claimSession, panel ownership, warm pool).
    const windowId = parseWindowIdFromUrl(req.url)
    if (windowId != null && res) deps.trackWindow?.(windowId, res)
    // The credential: the connectionParams token, else the web shell's session cookie
    // from the hub's own page only (T-13, `connectionToken`). Login off: neither is read.
    const presented = hubAuthRequired
      ? connectionToken({
          connectionParamsToken: info?.connectionParams?.token,
          cookies: parseCookieHeader(req.headers),
          cookieOriginAllowed: deps.isCookieOriginAllowed(req)
        })
      : null
    if (presented?.cookieRefused) {
      securityEvent({
        event: 'authz.denied',
        outcome: 'denied',
        actor: null,
        ip: clientAddress(req),
        route: routeOf(req.method, req.url),
        detail: { reason: 'cookie_origin', origin: req.headers.origin ?? null }
      })
    }
    const resolve = (): Promise<ConnectionAuth> =>
      resolveConnectionAuth({ hubAuthRequired, hubAuth, db, token: presented?.token })
    const auth = await resolve()
    const principal: ConnectionPrincipal | null = auth.kind === 'principal' ? auth.principal : null
    // The client holds its calls after a 4401 instead of reconnecting and re-sending them
    // (connection-auth.ts); without it a refused socket is left open, as it always was.
    const closeOnRefusal = info?.connectionParams?.[AUTH_CLOSE_PARAM] === '1'
    // T-12: tracked by its account — revoking the account closes it, its credential is
    // re-resolved periodically, and (IdP-role mode) it closes at its evidence deadline.
    if (principal && res) {
      deps.connections.track(res, principal.userId, async () => {
        const again = await resolve()
        return again.kind === 'principal' ? again.principal.userId : null
      })
    }
    // Per-operation, synchronous, from persisted state (see the module note), bound to
    // what this socket was authorized with: its credential, the role its context carries
    // (a demotion anywhere ends a cached admin socket), the grant it was opened under.
    const binding: SessionBinding | null =
      principal && hubAuth
        ? {
            ...(principal.session ?? { createdAtMs: 0 }),
            role: principal.role,
            grantedAt: captureGrant(hubAuth, principal.userId)
          }
        : null
    let ended = false
    const principalLive =
      principal && hubAuth && binding
        ? (): boolean => {
            if (ended) return false
            const live = idpSessionLiveNow(hubAuth, principal.userId, binding)
            if (!live) {
              // From now on every check of this socket fails at once; the close follows
              // shortly, so the refusal (UNAUTHORIZED) reaches the client first.
              ended = true
              const t = setTimeout(() => {
                try {
                  res?.close(SESSION_ENDED_CLOSE_CODE, 'session no longer valid')
                } catch {
                  // Already closing.
                }
              }, CLOSE_AFTER_REFUSAL_MS)
              t.unref?.()
            }
            return live
          }
        : undefined
    // Why there is no principal although a credential was presented: read by the auth
    // gate (its refusal's `appCode`) and `hub.describe`; a pending socket's changes.
    const ctx: {
      db: SlayzoneDb
      req: IncomingMessage
      windowId: number | null
      principal: ConnectionPrincipal | null
      principalLive?: () => boolean
      connectionAuth?: 'refused' | 'unavailable'
      onAuthRefused?: () => void
      outboundBytes?: () => number
    } & Extra = {
      db,
      req,
      windowId,
      principal,
      ...(principalLive ? { principalLive } : {}),
      ...(res ? { outboundBytes: () => res.bufferedAmount } : {}),
      ...deps.extra
    }
    let closing = false
    const refuse = (): void => {
      ctx.connectionAuth = 'refused'
      if (!closeOnRefusal) return
      // The first refused call closes the socket — after its refusal is on its way.
      ctx.onAuthRefused = () => {
        if (closing) return
        closing = true
        const t = setTimeout(() => closeSessionEnded(res, 'signed out'), CLOSE_AFTER_REFUSAL_MS)
        t.unref?.()
      }
    }
    if (auth.kind === 'refused') refuse()
    if (auth.kind === 'unavailable') {
      ctx.connectionAuth = 'unavailable'
      if (res) {
        deps.connections.trackPending(res, {
          recheck: async () => (await resolve()).kind as 'principal' | 'refused' | 'unavailable',
          // Verifies now: this socket's context cannot change its account, so the client
          // moves to a new socket, which is signed in.
          onProven: () => res.send(RECONNECT_FRAME),
          onRefused: () => {
            refuse()
            // A client that asked holds its calls; nothing more is coming on this socket.
            if (closeOnRefusal) closeSessionEnded(res, 'signed out')
          }
        })
      }
    }
    if (hubAuthRequired && res) logCloseOf(res, ctx, windowId)
    return ctx
  }
}

/** What a socket's credential is, as `hub.describe` says it. */
function authStateOf(ctx: {
  principal: unknown
  connectionAuth?: 'refused' | 'unavailable'
}): ConnectionAuthState {
  if (ctx.principal) return 'signed-in'
  if (ctx.connectionAuth === 'refused') return 'refused'
  if (ctx.connectionAuth === 'unavailable') return 'pending'
  return 'none'
}

/** One `hub.trpc.socket.closed` line when the socket closes (see the module note). */
function logCloseOf(
  socket: WebSocket,
  ctx: {
    principal: ConnectionPrincipal | null
    connectionAuth?: 'refused' | 'unavailable'
    req: IncomingMessage
  },
  windowId: number | null
): void {
  const openedAt = Date.now()
  socket.once('close', (code: number, reason: Buffer) => {
    securityEvent({
      event: 'hub.trpc.socket.closed',
      outcome: 'success',
      level: 'info',
      actor: ctx.principal?.userId ?? null,
      ip: clientAddress(ctx.req),
      route: routeOf(ctx.req.method, ctx.req.url),
      detail: {
        code,
        reason: reason.toString('utf8').slice(0, 120),
        durationMs: Date.now() - openedAt,
        auth: authStateOf(ctx),
        windowId
      }
    })
  })
}
