/**
 * Bearer gate for the hub's HTTP surface (`/api/*` + `/mcp`) — the HTTP-side twin
 * of `hub-trpc-context.ts`.
 *
 * WHY THIS EXISTS: `setAuthGate` gates the tRPC router, but the SAME muxed
 * listener also serves the entire REST surface the `slay` CLI drives (tasks,
 * artifacts, pty write/submit, browser eval, automations) plus the `/mcp` tool
 * endpoint, and `createMcpRestApp` mounts nothing but `express.json()`. On a hub
 * that requires login (`SLAYZONE_HUB_REQUIRE_LOGIN=1`) that listener is the one
 * clients reach through the front end, so those routes were reachable
 * unauthenticated — while the CLI was already sending an
 * `Authorization: Bearer` header (from `SLAYZONE_HUB_TOKEN` or `cli-hub-target.json`) that
 * no one verified. This module makes that header load-bearing.
 *
 * Shape mirrors `hub-trpc-context.ts` deliberately: the security-relevant
 * decisions are PURE functions here, unit-tested without the full `startServer`
 * boot (composeServer → better-auth migrations → two listeners). `server.ts`
 * keeps only the wiring.
 *
 * INERT WHEN LOGIN IS NOT REQUIRED: `hubAuthRequired` is the same flag the tRPC
 * gate uses (the `REQUIRE_LOGIN` switch). The desktop app's hub and any other hub
 * with login off leave it false → every request short-circuits to `allow` with no
 * verify call, byte-identical to the trusted-loopback path. Boot rule B1 is what
 * keeps such a hub from being reachable off-box.
 *
 * @module server/rest-auth
 */
import type { IncomingHttpHeaders, IncomingMessage, ServerResponse } from 'node:http'
import type { HubAuth } from '@slayzone/hub-auth/server'
import {
  APP_SIGN_IN_CONFIRM_PATH,
  APP_SIGN_IN_PATH,
  APP_SIGN_IN_TOKEN_PATH,
  ENTRA_PROVIDER_ID,
  looksLikeMcpAccessToken,
  mcpOAuthChallenge,
  MCP_OAUTH_HTTP_ROUTES,
  verifyMcpAccessToken,
  OIDC_PROVIDER_ID,
  PASSWORD_AUTH_ENDPOINTS,
  verifySession,
  WEB_SIGN_IN_PATH
} from '@slayzone/hub-auth/server'
import {
  assertHubPasswordEnabled,
  type HubPasswordEvent,
  HubSwitchedOffError,
  isHubSwitchedOffError
} from '@slayzone/platform/hub-switch-refusal'
import type { SlayzoneDb } from '@slayzone/platform'
import {
  peerAddress,
  routeOf,
  runWithSecurityContext,
  securityEvent
} from '@slayzone/platform/security-log'
import { bindRestPrincipal, type RestPrincipal } from '@slayzone/api'
import { BREAK_GLASS_PATH, type BreakGlass, isBreakGlassToken } from './break-glass'
import {
  isWebSessionToken,
  resolveWebSession,
  WEB_LOGOUT_PATH,
  WEB_SESSION_COOKIE_NAME,
  WEB_SESSION_STATUS_PATH
} from './web-sessions'

/**
 * What to do with an inbound HTTP request:
 *   - `allow`  — pass straight through (gate off, exempt route, or loopback peer)
 *   - `verify` — require a valid bearer; 401 when absent/invalid
 */
export type RestAuthAction = 'allow' | 'verify'

/**
 * The EXACT better-auth routes that must stay open on an enforcing hub, because
 * they are how a client with no token obtains one.
 *
 * WAS A PREFIX, NOW AN ALLOWLIST. `/api/auth/` used to be exempted wholesale with
 * a small denylist. That is fail-OPEN by construction: every route better-auth or
 * any of its plugins mounts under that prefix — present and future — was
 * unauthenticated. Concretely, the `apiKey()` plugin mounts
 * `POST /api/auth/api-key/create`, which turned into a computer-impersonation
 * escalation (see `verifyComputerApiKey`), and the `organization()` and `jwt()`
 * plugins mount member/invite and token/JWKS routes that nothing in SlayZone
 * reads. Enumerating what is genuinely needed is the only version of this that
 * stays correct when a dependency adds a route.
 *
 * The first four are exactly what `hubSignIn` (CLI) and a browser session need:
 *   - `sign-in/email`  — obtain a FULL session. Sign-UP is deliberately absent;
 *                        `emailAndPassword.disableSignUp` also refuses it at the
 *                        source, so this is belt-and-braces.
 *   - `sign-out`       — revoke one, which a client must be able to do while
 *                        holding a token the hub may already consider invalid.
 *   - `get-session`    — probe validity. Answers "no" unauthenticated by design.
 *   - `web-login`      — OURS, not better-auth's (registerWebLoginRoute). Obtain
 *                        a SCOPED session instead: it calls `sign-in/email`
 *                        server-side and discards the full session it returns,
 *                        so a browser never holds `full` for even one request.
 *                        See `web-sessions.ts` for why that distinction exists.
 *   - `break-glass`    — OURS (break-glass.ts): redeem an operator's grant for a
 *                        break-glass session. Answers 404 unless break-glass is on
 *                        (login required); without a grant opened on the hub machine
 *                        and the verifier that matches it, it answers 403.
 *   - `web-session`, `web-logout` — OURS (web-session-routes.ts, T-13): is this
 *                        browser's web-session cookie live, and end it. Like
 *                        `sign-out`, reachable holding a session the hub may already
 *                        consider dead; both act only on the cookie the request carries
 *                        and only from the hub's own page (`Origin`).
 *
 * Matching is EXACT, so `/api/auth/sign-in/email/extra` inherits nothing. Adding
 * a route here is a security decision: it makes that route reachable by anyone
 * who can reach the hub.
 *
 * With password sign-in off (T-10) the two password routes are not in the list
 * ({@link PASSWORD_BOOTSTRAP_PATHS}) — and never get this far: {@link withRestAuth}
 * refuses every password route first ({@link passwordRouteRefusal}).
 */
const AUTH_BOOTSTRAP_PATHS = keySet([
  '/api/auth/sign-in/email',
  '/api/auth/sign-out',
  '/api/auth/get-session',
  '/api/auth/web-login',
  BREAK_GLASS_PATH,
  WEB_SESSION_STATUS_PATH,
  WEB_LOGOUT_PATH
])

/** The members of {@link AUTH_BOOTSTRAP_PATHS} that sign in with a password. */
const PASSWORD_BOOTSTRAP_PATHS = keySet(['/api/auth/sign-in/email', '/api/auth/web-login'])

/**
 * Every route that takes, checks, sets or resets a password (T-10): better-auth's
 * (hub-auth `PASSWORD_AUTH_ENDPOINTS`, under its `/api/auth` base) plus our
 * `web-login`, with the audit event a refusal writes. Plus the
 * `/api/auth/reset-password/<token>` link route, matched by prefix.
 */
const PASSWORD_ROUTES = new Map<string, HubPasswordEvent>([
  ...Object.entries(PASSWORD_AUTH_ENDPOINTS).map(
    ([path, event]) => [`/api/auth${path}`, event] as [string, HubPasswordEvent]
  ),
  ['/api/auth/web-login', 'auth.signin']
])
const PASSWORD_RESET_LINK_PREFIX = '/api/auth/reset-password/'

/** A password route refused because password sign-in is off: its audit event and name. */
export interface PasswordRouteRefusal {
  event: HubPasswordEvent
  /** The route below `/api/auth/`, e.g. `sign-in/email` (the audit line's `op`). */
  op: string
  /** The path as the audit line records it (a reset token replaced by `:token`). */
  route: string
}

/**
 * With password sign-in off (`SLAYZONE_HUB_ENABLE_PASSWORD=0`, T-10): is `url` a
 * password route? Then {@link withRestAuth} answers it 403 `HUB_PASSWORD_DISABLED`
 * with one audit line — on EVERY hub, login on or off, bearer or none, before the gate
 * and before better-auth (which would 404 it anyway, hub-auth `password.ts`). Null
 * with the switch on, or for any other route. Pure.
 *
 * 403 with a stable code rather than 404: an attempt at a password sign-in on a hub
 * where there is none is exactly what the audit trail should show, the existing
 * switch refusals answer the same way, and a client can say why (the web shell shows
 * the message; `slay hub login` names the switch) instead of a bare "not found".
 */
export function passwordRouteRefusal(
  url: string | undefined,
  passwordEnabled: boolean
): PasswordRouteRefusal | null {
  if (passwordEnabled || !url) return null
  const path = routePathKey(url)
  if (path === null) return null // the gate refuses it (fail closed)
  const event = PASSWORD_ROUTES.get(path)
  if (event) return { event, op: path.slice('/api/auth/'.length), route: path }
  // The link route carries a reset token in its path: never written to the audit line.
  return path.startsWith(PASSWORD_RESET_LINK_PREFIX)
    ? {
        event: 'auth.password.change',
        op: 'reset-password/:token',
        route: `${PASSWORD_RESET_LINK_PREFIX}:token`
      }
    : null
}

/**
 * The Entra sign-in routes (T-09), open ONLY on a hub with Entra sign-in on — on any
 * other hub they stay behind the bearer like every unlisted `/api/auth/` route.
 *   - `sign-in/social` — starts the flow: answers the Entra authorize URL and sets the
 *                        state cookie. better-auth only knows the one provider this
 *                        hub installs, and refuses its ID-token variant (entra.ts).
 *   - `callback/microsoft`, `callback/oidc` — where the issuer sends the browser back
 *                        (the Entra setup, a generic OpenID issuer). By exact path; a
 *                        hub installs ONE provider and better-auth refuses the other id.
 *                        It signs in nobody without the state cookie and a code the
 *                        issuer will redeem for this hub's own credential.
 * Better-auth's other OAuth routes (`/link-social`, `/refresh-token`,
 * `/get-access-token`, `/account-info`, its `/error` page) are not listed: each needs a
 * session, or nothing the server flow uses.
 *
 * Device sign-in (T-14, hub-auth `device.ts`), for a CLI/desktop with no token yet:
 *   - `device/code`  — issue a device + user code to a known client id.
 *   - `device/token` — poll; answers a bearer only after the person approved on
 *                      `/device` (the hub's page, outside `/api`), signed in by Entra.
 * The plugin's browser-leg routes (`/device`, `/device/approve`, `/device/deny`) are
 * not listed and answer 404 over HTTP even with a bearer: only the page calls them.
 *
 * The web shell's sign-in (T-13, hub-auth `web-sign-in.ts`):
 *   - `web-sso` — where "Sign in with Microsoft" goes: sends the browser through Entra
 *                 and, back from it, mints the browser's scoped web session.
 *
 * The native app's sign-in (hub-auth `app-sign-in.ts`), for an app with no token yet:
 *   - `app-sso`         — the start and return legs in the app's auth session: through
 *                         Entra, then the confirm page. Checks its own parameters.
 *   - `app-sso/confirm` — the confirm page's form: the browser's flow cookie, a fresh
 *                         Entra session and a trusted Origin, or nothing.
 *   - `app-sso/token`   — the app trades a single-use code + its PKCE verifier for a
 *                         session token.
 */
const SSO_BOOTSTRAP_PATHS = keySet([
  '/api/auth/sign-in/social',
  `/api/auth/callback/${ENTRA_PROVIDER_ID}`,
  `/api/auth/callback/${OIDC_PROVIDER_ID}`,
  '/api/auth/device/code',
  '/api/auth/device/token',
  WEB_SIGN_IN_PATH,
  APP_SIGN_IN_PATH,
  APP_SIGN_IN_CONFIRM_PATH,
  APP_SIGN_IN_TOKEN_PATH
])

/**
 * AI-app connectors (hub-auth `mcp-oauth.ts`), open ONLY on a hub with the provider on
 * (`SLAYZONE_HUB_ENABLE_MCP_OAUTH=1`, login required, a public address):
 *   - `oauth2/authorize` — the client's browser leg: always sends the browser to the
 *                          hub's own sign-in page (`server.ts` strips its Cookie).
 *   - `oauth2/token`     — a code + PKCE verifier, or a refresh token, for tokens.
 *   - `oauth2/revoke`    — a client ends its own refresh token.
 *   - `jwks`             — the public keys access tokens are signed with.
 * The provider's other routes are never served (`mcpOAuthRouteOf`: 404).
 */
const MCP_OAUTH_PATHS = keySet([...MCP_OAUTH_HTTP_ROUTES])

/**
 * A route a client with no token yet signs in through ({@link AUTH_BOOTSTRAP_PATHS},
 * {@link SSO_BOOTSTRAP_PATHS}; whether it is open on THIS hub is still
 * {@link restAuthAction}'s call). The browser-page guard lets a native client reach
 * these under a name the hub is not published under (a tailnet name, say).
 */
export function isSignInPath(url: string | undefined): boolean {
  const key = routePathKey(url ?? '/')
  return key !== null && (AUTH_BOOTSTRAP_PATHS.has(key) || SSO_BOOTSTRAP_PATHS.has(key))
}

/**
 * Routes that carry their OWN stronger guard and must not additionally require a
 * bearer.
 *
 * `/api/computers/join-token`: the Electron MAIN process mints a token over
 * loopback at boot to auto-enroll the co-located computer, and main has no session
 * (no tRPC client, no credentials) — requiring a bearer would break local-computer
 * auto-enroll on an otherwise-enforcing hub. The route self-guards on loopback OR
 * a verified bearer (see its `joinTokenAuthDecision`), which is still at least as
 * tight as this gate: an off-box caller is admitted only on the same authority
 * `/trpc` already accepts for the identical `computers.mintJoinToken` operation.
 * Keeping the exemption is what preserves that route's own status codes — gating
 * here would 401 an off-box request before it could report the 503 (listener not
 * yet bound) or the 403 that says "wrong machine" rather than "no credential".
 *
 * `/api/hub/users`: backs `slay hub users …`, which an operator runs ON the
 * hub box (typically over SSH) and which holds no session. Requiring a bearer would
 * make it impossible to create the FIRST account on a remote hub — and since
 * `emailAndPassword.disableSignUp` closes public signup, that hub would be
 * permanently unauthenticatable. Same protection as above: the route 403s every
 * non-loopback peer, so a shell on the box is the credential.
 *
 * EXACT-PATH matching is load-bearing for both: `restAuthAction` compares the
 * pathname verbatim, so a nested path (`/api/hub/users/extra`) does NOT inherit the
 * exemption. Any future route needing this must be listed here in full — which is
 * also why the user routes put the target email in the request body rather than in
 * a `/:email` path segment.
 */
const SELF_GUARDED = keySet(['/api/computers/join-token', '/api/hub/users'])

/** A set of route paths, in {@link routePathKey} form (every path here is literal). */
function keySet(paths: Iterable<string>): ReadonlySet<string> {
  return new Set([...paths].map((p) => routePathKey(p) ?? p))
}

/**
 * A request path as express 5 routes it — the ONE form every decision here compares:
 * the query and fragment cut, percent-encoding decoded, letter case folded (routing
 * is case-insensitive), repeated slashes collapsed, a trailing slash dropped (not
 * `strict`). Comparing the raw path let `/API/panels` reach the panels route with no
 * principal (M9). Null — malformed encoding, an encoded `/` or `\`, a NUL: no single
 * route it could be, so callers fail closed.
 */
export function routePathKey(url: string): string | null {
  const raw = url.split(/[?#]/)[0] ?? ''
  let decoded: string
  try {
    decoded = decodeURIComponent(raw)
  } catch {
    return null
  }
  if (/%2f|%5c|%00/i.test(raw) || decoded.includes('\0')) return null
  const collapsed = decoded.toLowerCase().replace(/\/+/g, '/')
  return collapsed.length > 1 ? collapsed.replace(/\/$/, '') : collapsed
}

/**
 * Whether a request path has a `.` or `..` segment (raw or percent-encoded). Express
 * routes such a path literally while better-auth resolves it, so one path could be
 * two routes: `/api/auth/./oauth2/consent` passes every exact-path check here and in
 * `server.ts`, then better-auth serves `oauth2/consent`. The hub refuses them all
 * (no client of the hub sends one; a browser resolves them before sending).
 */
export function hasDotSegment(url: string): boolean {
  const raw = url.split(/[?#]/)[0] ?? ''
  return raw.split(/\/|\\|%2f|%5c/i).some((seg) => /^(\.|%2e){1,2}$/i.test(seg))
}

/** The MCP tool endpoint — same power as the tRPC router, so same gating. */
const MCP_PATH = '/mcp'

/**
 * Everything a break-glass session (`szbg_`, break-glass.ts) may call: EXACT
 * `METHOD path`, matched before {@link restAuthAction}, so the self-guarded and open
 * routes are covered too. Anything else is 403 with one `authz.denied` line
 * (`reason: 'break_glass'`) — `/mcp`, every content route, `POST /api/hub/users`
 * (creating accounts) and `POST /api/computers/join-token` (enrolling a computer it
 * would own) included. `/trpc` refuses the token outright (hub-trpc-context.ts). The
 * session exists to stop access — disable an account, revoke a computer — so this is an
 * allowlist, not the admin role: whatever the role gate or ownership rules would let an
 * admin read, a break-glass session reaches none of it (O-6).
 *
 * Role changes through `PATCH /api/hub/users` are still the hub's to refuse: on a hub
 * with Entra sign-in every one (`SSO_MANAGED_ROLE`), and the break-glass account's own
 * anywhere (hub-auth `protected`).
 *
 * A route listed here is reachable in EVERY shape it takes — the match is method and
 * path, never query or body. So nothing beyond stopping access may ride on one: content
 * erasure has its own `/api/hub/content-erasure`, which is not listed (the account
 * routes answer its old `?erasure=` / `{ action }` shapes 410).
 */
export const BREAK_GLASS_ROUTES: ReadonlySet<string> = new Set([
  'GET /api/hub/users',
  'PATCH /api/hub/users',
  'GET /api/computers',
  'PATCH /api/hub/computers',
  `DELETE ${BREAK_GLASS_PATH}`
])

export interface RestAuthActionOptions {
  /** Whether THIS hub requires login (`SLAYZONE_HUB_REQUIRE_LOGIN`, see `server.ts`). */
  hubAuthRequired: boolean
  /** Whether Entra sign-in is on (`HubBootSettings.ssoActive`). Opens {@link SSO_BOOTSTRAP_PATHS}. */
  ssoActive?: boolean
  /** `SLAYZONE_HUB_ENABLE_PASSWORD`; default on. Off closes {@link PASSWORD_BOOTSTRAP_PATHS}. */
  passwordEnabled?: boolean
  /** AI-app connectors on (`hubAuth` built with `mcpOAuth`). Opens {@link MCP_OAUTH_PATHS}. */
  mcpOAuthActive?: boolean
  /** The raw request url (`req.url`), query string included. */
  url: string | undefined
}

/**
 * Decide whether a request must present a verified bearer.
 *
 * Fail-CLOSED by default once the hub requires login: an unparseable/absent url or
 * an unknown peer address resolves to `verify`, never `allow`. The only openings
 * are the two deliberate ones — the gate being off, and the exempt paths documented
 * above. There is NO loopback exemption: a co-located caller (the Electron host's
 * helpers, a task terminal's `slay`) presents a bearer like anyone else — the CLI
 * has the plumbing for one, and a reverse proxy on the same box makes every
 * off-box request arrive as a loopback peer, so a peer-address pass would make the
 * gate inert exactly where login matters. (A hub with login off never gets here:
 * it returned `allow` above.)
 *
 * Only `/api/*` and `/mcp` are gated at all. `/health` is answered pre-express
 * and `/trpc` is a WS upgrade that never reaches this handler; any other path
 * 404s in express regardless, so gating them would add nothing.
 */
export function restAuthAction(opts: RestAuthActionOptions): RestAuthAction {
  if (!opts.hubAuthRequired) return 'allow'
  // No url at all → cannot prove the route is exempt, so demand a bearer.
  if (!opts.url) return 'verify'
  const path = routePathKey(opts.url)
  // Not one path express could route: never shown to be exempt.
  if (path === null) return 'verify'
  if (path !== MCP_PATH && !path.startsWith('/api/')) return 'allow'
  if (SELF_GUARDED.has(path)) return 'allow'
  if (
    AUTH_BOOTSTRAP_PATHS.has(path) &&
    (opts.passwordEnabled !== false || !PASSWORD_BOOTSTRAP_PATHS.has(path))
  ) {
    return 'allow'
  }
  if (opts.ssoActive === true && SSO_BOOTSTRAP_PATHS.has(path)) return 'allow'
  if (opts.mcpOAuthActive === true && MCP_OAUTH_PATHS.has(path)) return 'allow'
  return 'verify'
}

/** Extract a bearer token from `Authorization: Bearer <token>`. Null for
 *  anything else — absent header, non-Bearer scheme, blank token, or a
 *  DUPLICATED header (node hands back `string[]` for a repeated header, which
 *  is rejected rather than resolved by picking one — an ambiguous credential
 *  must not authenticate). */
function extractBearerToken(headers: IncomingHttpHeaders): string | null {
  const raw = headers.authorization
  if (typeof raw !== 'string') return null
  const match = /^Bearer[ ]+(.+)$/i.exec(raw.trim())
  return match?.[1]?.trim() || null
}

/**
 * Parse a `Cookie` header into a name→value map. Minimal on purpose — no
 * attribute parsing (this only ever reads the header a browser SENDS, which
 * carries name=value pairs only, never `Set-Cookie`'s attributes).
 */
export function parseCookieHeader(headers: IncomingHttpHeaders): Record<string, string> {
  const raw = headers.cookie
  if (typeof raw !== 'string') return {}
  const out: Record<string, string> = {}
  for (const pair of raw.split(';')) {
    const eq = pair.indexOf('=')
    if (eq === -1) continue
    const name = pair.slice(0, eq).trim()
    if (!name) continue
    out[name] = decodeURIComponent(pair.slice(eq + 1).trim())
  }
  return out
}

/**
 * Resolve a REST-side principal from a request's credentials. This is the
 * twin of `resolveConnectionPrincipal` (`hub-trpc-context.ts`) for `/api/*` —
 * same two credential classes, same fail-closed/fail-quiet shape, reached over
 * headers instead of a tRPC connect frame.
 *
 * TWO CREDENTIAL CLASSES, checked in a specific order (plus a break-glass session's
 * `szbg_` bearer, resolved by `breakGlass` alone and refused without it):
 *   1. A `szw_`-prefixed value — from EITHER the bearer header OR the
 *      `slayzone_web_session` cookie — is looked up in `web_sessions` and
 *      resolves to that row's OWN `scopes`. Checked FIRST and by prefix alone,
 *      so a scoped token is never even tried against `verifySession`.
 *   2. Anything else in the BEARER HEADER (never the cookie — see below) is
 *      checked against `verifySession`, resolving to `['full']` on success.
 *
 * COOKIES ARE NEVER CONSULTED FOR THE FULL PATH. A cookie is automatically
 * attached by the browser to every request to this origin, which is exactly
 * the CSRF shape — an attacker's page can trigger a request that carries it,
 * but cannot read or forge an `Authorization` header cross-origin. Restricting
 * cookie-based auth to the ONE credential class that is scope-limited by
 * construction (never `full`) bounds what a forged request could do even
 * before the Origin check (`cookieOriginDecision`, ws-origin.ts — `withRestAuth`
 * applies it to every state-changing request that would authenticate by the
 * cookie) is considered.
 *
 * Returns `null` for anything but a clean hit — absent/blank/duplicated
 * header, unknown/expired/revoked web session, invalid better-auth session, a
 * disabled account (either class), a null `auth`, or a throw inside either
 * verify path. The principal carries the account's `role`.
 */
export async function verifyRestBearer(
  auth: HubAuth | null,
  db: SlayzoneDb | null,
  headers: IncomingHttpHeaders,
  cookies: Record<string, string> = {},
  breakGlass: Pick<BreakGlass, 'resolve'> | null = null
): Promise<RestPrincipal | null> {
  const bearerToken = extractBearerToken(headers)
  // A break-glass session (break-glass.ts), from the header only — never a cookie.
  if (bearerToken && isBreakGlassToken(bearerToken)) {
    if (!breakGlass) return null
    try {
      return await breakGlass.resolve(bearerToken)
    } catch {
      return null
    }
  }
  const cookieToken = cookies[WEB_SESSION_COOKIE_NAME]
  const webToken =
    bearerToken && isWebSessionToken(bearerToken)
      ? bearerToken
      : cookieToken && isWebSessionToken(cookieToken)
        ? cookieToken
        : null

  if (webToken) {
    if (!db) return null
    try {
      return await resolveWebSession(auth, db, webToken)
    } catch {
      return null
    }
  }

  // Not a szw_ token — the ONLY remaining path is a real better-auth bearer,
  // and ONLY from the header (see the docstring's CSRF reasoning).
  if (!auth || !bearerToken) return null
  try {
    const ctx = await verifySession(auth, new Headers({ authorization: `Bearer ${bearerToken}` }))
    return ctx ? { userId: ctx.userId, role: ctx.role, orgId: ctx.orgId, scopes: ['full'] } : null
  } catch {
    return null
  }
}

/** Methods that change nothing: a cookie may carry them without an `Origin`. */
const SAFE_METHODS: ReadonlySet<string> = new Set(['GET', 'HEAD', 'OPTIONS'])

/** Does {@link verifyRestBearer} take its credential from the web-session cookie? */
function viaWebSessionCookie(bearer: string | null, cookies: Record<string, string>): boolean {
  const cookie = cookies[WEB_SESSION_COOKIE_NAME]
  return Boolean(cookie && isWebSessionToken(cookie)) && !(bearer && isWebSessionToken(bearer))
}

/**
 * Wrap a request handler in the bearer gate. `server.ts` calls this ONCE and
 * mounts the result, so the allow/verify/401 sequencing lives here (tested)
 * rather than inline in the boot path.
 *
 * The gate sits ABOVE the desktop reverse-proxy on purpose: those routes
 * (`/api/browser/*`, artifact exports) drive live WebContents — arbitrary JS eval
 * in a real browser view — so they are the LAST thing that should reach the
 * desktop app unauthenticated.
 *
 * Never throws and always terminates the response: `verifyRestBearer` is already
 * fail-quiet, and the `.catch` is a belt-and-braces guard so no future refactor
 * can leave a socket hanging open.
 */
export function withRestAuth(opts: {
  getHubAuthRequired: () => boolean
  /** Entra sign-in on: its two routes pass the gate (see {@link SSO_BOOTSTRAP_PATHS}). */
  getSsoActive?: () => boolean
  /**
   * AI-app connectors on (hub-auth `mcp-oauth.ts`): {@link MCP_OAUTH_PATHS} pass the
   * gate, `/mcp` accepts the provider's access tokens, and a `/mcp` 401 carries the
   * RFC 9728 challenge a client starts its sign-in from.
   */
  getMcpOAuthActive?: () => boolean
  /** `SLAYZONE_HUB_ENABLE_PASSWORD`; absent = on. Off: {@link passwordRouteRefusal}. */
  getPasswordEnabled?: () => boolean
  getHubAuth: () => HubAuth | null
  /** Needed to resolve a `szw_` web-session token — null on a host with no
   *  such table available (there is none today; kept optional for callers
   *  that genuinely have no DB, e.g. a future capability-only test double). */
  getDb: () => SlayzoneDb | null
  /** Resolves a break-glass session (`szbg_`, break-glass.ts). Absent: such a bearer
   *  never authenticates. */
  getBreakGlass?: () => Pick<BreakGlass, 'resolve'> | null
  /** Is this request's `Origin` the hub's own page (ws-origin.ts `cookieOriginDecision`)?
   *  Absent = never: a state-changing request never authenticates by the cookie. */
  isCookieOriginAllowed?: (req: IncomingMessage) => boolean
  /** In-process, authenticated computer transport only. Undefined means a normal
   * HTTP request; null means a delegated request whose identity was refused. */
  resolveInternalPrincipal?: (req: IncomingMessage) => Promise<RestPrincipal | null> | undefined
  next: (req: IncomingMessage, res: ServerResponse) => void
}): (req: IncomingMessage, res: ServerResponse) => void {
  const deny = (
    res: ServerResponse,
    code: 401 | 403,
    message: string,
    challenge: string | null
  ): void => {
    if (res.headersSent) return
    res.writeHead(code, {
      'content-type': 'application/json',
      ...(challenge ? { 'www-authenticate': challenge } : {})
    })
    res.end(JSON.stringify({ error: message }))
  }
  return (req, res) => {
    // Audit (T-03): every request runs with its caller as the acting user, so the
    // lines written below it (a better-auth sign-in, a hub → computer call) carry
    // who and from where; every refusal here writes one `authz.denied` line.
    const ip = peerAddress(req)
    const route = routeOf(req.method, req.url)
    const mcpOAuthOn = opts.getMcpOAuthActive?.() === true
    const onMcp = routePathKey(req.url ?? '') === MCP_PATH
    const admit = (actor: string | null): void =>
      runWithSecurityContext({ actor, ip, route }, () => opts.next(req, res))
    const refuse = (
      code: 401 | 403,
      message: string,
      reason: string,
      actor: string | null
    ): void => {
      securityEvent({
        event: 'authz.denied',
        outcome: 'denied',
        actor,
        ip,
        route,
        detail: { reason, status: code }
      })
      // A connector client (the Claude app) learns where to sign in from this header.
      const auth = code === 401 && onMcp && mcpOAuthOn ? opts.getHubAuth() : null
      deny(res, code, message, auth ? mcpOAuthChallenge(auth) : null)
    }
    const admitPrincipal = (principal: RestPrincipal): void => {
      if (!principal.scopes.includes('full')) {
        refuse(
          403,
          'a scoped web session cannot use the REST API — use /trpc instead',
          'scoped_session',
          principal.userId
        )
        return
      }
      bindRestPrincipal(req, principal)
      admit(principal.userId)
    }
    const delegated = opts.resolveInternalPrincipal?.(req)
    if (delegated) {
      void delegated
        .then((principal) => {
          if (!principal && opts.getHubAuthRequired()) {
            refuse(
              401,
              'Computer owner authentication unavailable. Check computer enrollment and account access.',
              'computer_owner',
              null
            )
            return
          }
          if (principal) admitPrincipal(principal)
          else admit(null)
        })
        .catch(() =>
          refuse(401, 'Computer owner authentication unavailable.', 'computer_owner', null)
        )
      return
    }
    const passwordEnabled = opts.getPasswordEnabled?.() !== false
    const passwordRefusal = passwordRouteRefusal(req.url, passwordEnabled)
    if (passwordRefusal) {
      // The switch-refusal shape (hub-switch-refusal.ts): one `denied` line, then 403
      // `{ ok: false, error, code }` like every other switched-off operation.
      const auditRoute = `${req.method ?? 'GET'} ${passwordRefusal.route}`
      const thrown = runWithSecurityContext({ actor: null, ip, route: auditRoute }, () => {
        try {
          assertHubPasswordEnabled(
            passwordRefusal.event,
            { op: passwordRefusal.op, detail: { method: 'password' } },
            false
          )
          return null
        } catch (err) {
          return err
        }
      })
      const off = isHubSwitchedOffError(thrown)
        ? thrown
        : new HubSwitchedOffError('HUB_PASSWORD_DISABLED')
      if (!res.headersSent) {
        res.writeHead(403, { 'content-type': 'application/json' })
        res.end(JSON.stringify({ ok: false, error: off.message, code: off.code }))
      }
      return
    }
    // A break-glass session reaches BREAK_GLASS_ROUTES and nothing else — decided here,
    // before the exemptions below, so no open or self-guarded route is a way around it.
    // Each request it makes is one `auth.break_glass.use` line. Only where login is
    // required: elsewhere every request is admitted as before and break-glass is off.
    const bearer = extractBearerToken(req.headers)
    if (bearer && isBreakGlassToken(bearer) && opts.getHubAuthRequired()) {
      const breakGlass = opts.getBreakGlass?.() ?? null
      void (breakGlass ? breakGlass.resolve(bearer) : Promise.resolve(null))
        .then((principal) => {
          if (!principal) {
            refuse(401, 'Unauthorized', 'invalid_credential', null)
            return
          }
          const path = routePathKey(req.url ?? '')
          if (path === null || !BREAK_GLASS_ROUTES.has(`${req.method ?? 'GET'} ${path}`)) {
            refuse(
              403,
              'a break-glass session can only manage accounts and computers',
              'break_glass',
              principal.userId
            )
            return
          }
          securityEvent({
            event: 'auth.break_glass.use',
            outcome: 'success',
            actor: principal.userId,
            ip,
            route
          })
          bindRestPrincipal(req, principal)
          admit(principal.userId)
        })
        .catch(() => {
          if (!res.headersSent) refuse(401, 'Unauthorized', 'gate_error', null)
        })
      return
    }
    // An AI-app connector's access token (hub-auth `mcp-oauth.ts`): on `/mcp` ONLY, so it
    // never reaches `/api/*` (where the same bearer is just an invalid session token).
    // The principal is the person who connected the client, role read live; the MCP
    // tools gate on that role as for any other caller.
    if (
      mcpOAuthOn &&
      onMcp &&
      opts.getHubAuthRequired() &&
      bearer !== null &&
      looksLikeMcpAccessToken(bearer)
    ) {
      const auth = opts.getHubAuth()
      void (auth ? verifyMcpAccessToken(auth, bearer) : Promise.resolve(null))
        .then((principal) => {
          if (!principal) {
            refuse(401, 'Unauthorized', 'invalid_credential', null)
            return
          }
          bindRestPrincipal(req, {
            userId: principal.userId,
            role: principal.role,
            orgId: null,
            scopes: ['full'],
            // `/mcp` serves this app the app tools (api `mcp-app/`).
            client: principal.clientId
          })
          admit(principal.userId)
        })
        .catch(() => {
          if (!res.headersSent) refuse(401, 'Unauthorized', 'gate_error', null)
        })
      return
    }
    const action = restAuthAction({
      hubAuthRequired: opts.getHubAuthRequired(),
      ssoActive: opts.getSsoActive?.() === true,
      passwordEnabled,
      mcpOAuthActive: mcpOAuthOn,
      url: req.url
    })
    if (action === 'allow') {
      admit(null)
      return
    }
    const cookies = parseCookieHeader(req.headers)
    // CSRF (T-13): a state-changing request that would authenticate by the web-session
    // cookie — which the browser attaches to whatever asked — must come from the hub's
    // own page. A missing Origin is no exception: browsers send one on these requests.
    if (
      viaWebSessionCookie(bearer, cookies) &&
      !SAFE_METHODS.has(req.method ?? 'GET') &&
      opts.isCookieOriginAllowed?.(req) !== true
    ) {
      refuse(403, "a cookie request must come from the hub's own page", 'origin', null)
      return
    }
    // Only to tell "presented nothing" from "presented something invalid" in the log.
    const presented =
      req.headers.authorization !== undefined || cookies[WEB_SESSION_COOKIE_NAME] !== undefined
    void verifyRestBearer(opts.getHubAuth(), opts.getDb(), req.headers, cookies)
      .then((principal) => {
        if (!principal) {
          refuse(401, 'Unauthorized', presented ? 'invalid_credential' : 'no_credential', null)
          return
        }
        // A scoped web session is deliberately GIVEN NO REST ACCESS in Phase 1
        // — the granular per-route scope map that would make a narrower grant
        // safe does not exist for `/api/*` the way `SCOPE_POLICY` does for
        // `/trpc` (see scopes.ts). Denying categorically here is the twin
        // `rest-auth.ts`'s own docstring calls for: the SAME operation (e.g.
        // `pty.write`) must not be reachable through REST when tRPC's scope
        // gate would refuse it, and REST simply has no scope gate of its own
        // yet — so `full` is the only principal class this surface accepts.
        // 403, not 401: the credential is real, just the wrong class for this
        // door — a distinction worth preserving for whoever reads the log.
        // Route handlers read it back with `restPrincipalOf(req)` — who created a
        // project, for one (T-16).
        admitPrincipal(principal)
      })
      .catch(() => {
        if (!res.headersSent) refuse(401, 'Unauthorized', 'gate_error', null)
      })
  }
}
