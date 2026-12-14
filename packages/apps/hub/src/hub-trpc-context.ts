/**
 * tRPC connection-context decisions for the hub's `/trpc` listener, factored out
 * of `startServer` so the two security-relevant choices are unit-testable
 * without the full boot (composeServer → better-auth migrations → listeners).
 * Mirrors the `computer-listener.ts` split: the bind/degradation decision lives in
 * its own module for the same reason.
 *
 * Two decisions live here:
 *   - `parseWindowIdFromUrl` — the `?windowId=N` query param → `ctx.windowId`
 *     (required by claimSession + panel-ownership + warm-pool procs; a missing
 *     one throws "windowId required" downstream).
 *   - `resolveConnectionAuth` — check the bearer token from tRPC `connectionParams`,
 *     but ONLY when this hub enforces auth: `none` (nothing presented), `principal`,
 *     `refused` (presented, stands for no account) or `unavailable` (could not be
 *     checked now). Never throws; a socket is accepted in every case and only its gated
 *     calls are refused (trpc-socket-context.ts decides what happens to the socket).
 *     `resolveConnectionPrincipal` is the same check when only "who" matters.
 *
 * @module server/hub-trpc-context
 */
import type { HubRole } from '@slayzone/hub-auth'
import type { HubAuth } from '@slayzone/hub-auth/server'
import { verifySessionResult } from '@slayzone/hub-auth/server'
import type { SlayzoneDb } from '@slayzone/platform'
import type { Scope } from '@slayzone/api'
import { isBreakGlassToken } from './break-glass.js'
import {
  isWebSessionToken,
  resolveWebSessionResult,
  WEB_SESSION_COOKIE_NAME
} from './web-sessions.js'

/**
 * The attributed principal for an authenticated `/trpc` connection.
 *
 * TWO CREDENTIAL CLASSES resolve here, mirroring `verifyRestBearer`'s twin
 * decision for `/api/*` (`rest-auth.ts`):
 *   - `verifySession` (desktop, CLI, a co-located `slay` via the
 *     bootstrap-owner token) → always `['full']`.
 *   - a `szw_`-prefixed token → the `web_sessions` row's OWN `scopes`, never
 *     `full`. Unlike the REST side, tRPC is where a scoped web session
 *     actually DOES its work — `/api/*` refuses it outright (see
 *     `withRestAuth`), so `SCOPE_POLICY`'s per-procedure granularity is the
 *     only place a browser's narrower access is enforced at all.
 *
 * Both classes carry the account's `role` (hub-auth `user.role`), and both refuse a
 * disabled account (`verifySession`, `resolveWebSession`). Nothing enforces the role
 * yet.
 */
export interface ConnectionPrincipal {
  userId: string
  role: HubRole
  orgId?: string | null
  scopes: readonly Scope[]
  /** The credential's session: when it was created (Unix ms) and, for a better-auth
   *  session, its IdP-role activation epoch — what the per-operation check reads. */
  session?: { createdAtMs: number; epoch?: number | null; sessionId?: string }
}

/**
 * Parse `?windowId=N` from a WS upgrade request url. Returns the integer when
 * present and finite, else null (malformed url / absent / non-numeric).
 */
export function parseWindowIdFromUrl(rawUrl: string | undefined): number | null {
  try {
    const u = new URL(rawUrl ?? '/', 'http://localhost')
    const wid = u.searchParams.get('windowId')
    if (wid == null) return null
    const n = Number(wid)
    return Number.isFinite(n) ? n : null
  } catch {
    return null
  }
}

/** What a connecting `/trpc` client presented, per {@link connectionToken}. */
export interface PresentedToken {
  /** The credential to resolve, or null. */
  token: string | null
  /** A web-session cookie was there but not used: the upgrade's Origin was not the hub's page. */
  cookieRefused: boolean
}

/**
 * The credential a `/trpc` connection presents.
 *
 *   1. Its `connectionParams` token — desktop, CLI, a federated hub. Sent in the
 *      connect frame by the client itself, never attached by a browser on its own.
 *   2. Else the web shell's `slayzone_web_session` cookie (T-13: the shell keeps its
 *      session nowhere else) — a `szw_` token only, never a better-auth one (the
 *      scoped class only, as on REST), and only when `cookieOriginAllowed`: the
 *      upgrade's `Origin` is the hub's own page (ws-origin.ts `cookieOriginDecision`).
 *      A browser attaches the cookie to ANY socket a page opens to this host, so a
 *      cross-origin or Origin-less one must never authenticate with it.
 */
export function connectionToken(opts: {
  connectionParamsToken: unknown
  cookies: Record<string, string>
  cookieOriginAllowed: boolean
}): PresentedToken {
  if (typeof opts.connectionParamsToken === 'string' && opts.connectionParamsToken) {
    return { token: opts.connectionParamsToken, cookieRefused: false }
  }
  const cookie = opts.cookies[WEB_SESSION_COOKIE_NAME]
  if (!cookie || !isWebSessionToken(cookie)) return { token: null, cookieRefused: false }
  return opts.cookieOriginAllowed
    ? { token: cookie, cookieRefused: false }
    : { token: null, cookieRefused: true }
}

export interface ResolvePrincipalOptions {
  /** Whether THIS hub enforces auth (derived: `!supervised`, see `server.ts`). */
  hubAuthRequired: boolean
  /** The hub's better-auth instance, or null when computer/auth mode is off. */
  hubAuth: HubAuth | null
  /** The app db — needed to resolve a `szw_` web-session token. Null on a host
   *  with no such table (there is none today; kept optional for symmetry with
   *  `verifyRestBearer`'s signature and any future capability-only caller). */
  db: SlayzoneDb | null
  /** The bearer token from tRPC `connectionParams`, if the client sent one. */
  token: string | null | undefined
}

/**
 * What a connecting client's credential resolved to:
 *   - `none`: nothing to verify — the hub does not enforce auth, or no (non-blank)
 *     credential was presented;
 *   - `principal`: it verified;
 *   - `refused`: it was presented and does not stand for an account (unknown, expired,
 *     revoked, a disabled account, refused by the IdP, a break-glass token, or nothing
 *     here can check it) — the person must sign in again;
 *   - `unavailable`: it could not be checked right now (a store threw, the IdP gate
 *     failed internally) — checking again later may succeed.
 */
export type ConnectionAuth =
  | { kind: 'none' }
  | { kind: 'principal'; principal: ConnectionPrincipal }
  | { kind: 'refused' }
  | { kind: 'unavailable' }

const NONE: ConnectionAuth = { kind: 'none' }
const REFUSED: ConnectionAuth = { kind: 'refused' }
const UNAVAILABLE: ConnectionAuth = { kind: 'unavailable' }

/**
 * Resolve a connecting client's credential ({@link ConnectionAuth}). Never throws.
 *
 * When the hub does NOT enforce auth (local loopback / non-authed remote — the
 * default), this is `none` with no verify call → byte-identical to the
 * trusted-loopback path. When it DOES enforce auth, a present non-blank token is
 * checked by PREFIX first — `szw_` resolves against `web_sessions` (→ its own
 * scopes), anything else against `verifySession` (→ `['full']`). Whatever the
 * outcome the connection is still ACCEPTED at the socket level (the client must reach
 * the open `hub.describe` to discover auth is required); gated procedures then
 * 401/403 via the auth + scope gates, saying which of these it was.
 */
export async function resolveConnectionAuth(
  opts: ResolvePrincipalOptions
): Promise<ConnectionAuth> {
  if (!opts.hubAuthRequired) return NONE
  const token = opts.token
  if (typeof token !== 'string' || !token) return NONE
  // A break-glass session is REST-only (rest-auth.ts `BREAK_GLASS_ROUTES`): the app
  // router is the content surface, so `/trpc` never accepts one.
  if (isBreakGlassToken(token)) return REFUSED

  if (isWebSessionToken(token)) {
    if (!opts.db) return REFUSED
    const web = await resolveWebSessionResult(opts.hubAuth, opts.db, token)
    if (web.ok) return { kind: 'principal', principal: web.principal }
    return web.failure === 'unavailable' ? UNAVAILABLE : REFUSED
  }

  if (!opts.hubAuth) return REFUSED
  const verified = await verifySessionResult(opts.hubAuth, {
    authorization: `Bearer ${token}`
  })
  if (!verified.ok) return verified.failure === 'unavailable' ? UNAVAILABLE : REFUSED
  const ctx = verified.context
  const epoch = ctx.session.idpEpoch
  return {
    kind: 'principal',
    principal: {
      userId: ctx.userId,
      role: ctx.role,
      orgId: ctx.orgId,
      scopes: ['full'],
      session: {
        createdAtMs: new Date(ctx.session.createdAt).getTime(),
        epoch: typeof epoch === 'number' ? epoch : null,
        sessionId: ctx.session.id
      }
    }
  }
}

/**
 * The verified principal for a connecting client, or null — {@link resolveConnectionAuth}
 * when only "who" matters. Fail-closed + fail-quiet: anything but a clean hit is null.
 */
export async function resolveConnectionPrincipal(
  opts: ResolvePrincipalOptions
): Promise<ConnectionPrincipal | null> {
  const auth = await resolveConnectionAuth(opts)
  return auth.kind === 'principal' ? auth.principal : null
}
