/**
 * AI-app connectors: an MCP client such as the Claude app (claude.ai, desktop, mobile)
 * signs in to the hub's `/mcp` with OAuth 2.1, as a person on this hub, and calls the
 * hub's MCP tools as that person. The hub is the authorization server AND the protected
 * resource. On only with `SLAYZONE_HUB_ENABLE_MCP_OAUTH=1` on a hub that requires login
 * and has a public address (the resource identifier is `https://<public address>/mcp`).
 *
 * THE STANDARD PARTS ARE better-auth's (`@better-auth/mcp`, built on
 * `@better-auth/oauth-provider`, plus `@better-auth/cimd`): discovery (RFC 9728
 * protected-resource metadata, RFC 8414 authorization-server metadata), PKCE (S256
 * only), audience-bound JWT access tokens (`typ: at+jwt`, `aud` = the resource, signed
 * by the jwt plugin's key), rotating refresh tokens, revocation, and client
 * registration by Client ID Metadata Document (CIMD) — the way the Claude app
 * registers (its `client_id` is the URL of its metadata document). Dynamic client
 * registration stays OFF; a metadata document is fetched only from
 * {@link MCP_OAUTH_CLIENT_DOCUMENTS}, so no other client can register at all.
 *
 * THE PERSON-FACING PARTS ARE OURS, like the device page and the app sign-in:
 *
 *   1. `GET /api/auth/oauth2/authorize` (the client's browser leg). The hub strips the
 *      `Cookie` header before better-auth sees it (`server.ts`), so authorize never
 *      finds a browser session and always sends the browser to OUR sign-in page with
 *      the provider's signed query. Nothing is ever issued silently: every connection
 *      is a fresh sign-in plus the consent page.
 *   2. `GET /mcp-oauth/sign-in?<signed query>` — checks the signature and the client,
 *      sets the FLOW cookie (start time, bound to this request's signature, MAC'd with
 *      the auth secret, `Path=/mcp-oauth`, 10 minutes) and offers the hub's sign-in
 *      methods: email + password (when on) and/or Entra (when on).
 *   3. `POST /mcp-oauth/sign-in` (password) or the Entra round trip (`?sso=1`, back to
 *      the consent page) — makes a better-auth session in this browser. Password goes
 *      through `auth.api.signInEmail` in process, so the hub's flood limit covers it
 *      (flood-limits.ts), as for `web-login`.
 *   4. `GET /mcp-oauth/consent?<signed query>` — only with the flow cookie and a session
 *      made AFTER the flow started that passes `verifySession` (not disabled; the
 *      IdP-role gate). Names the account, the client, where it sends the browser back,
 *      and what it gets. Allow / Deny.
 *   5. `POST /mcp-oauth/consent` — `Origin` checked (CSRF), every check again, then
 *      better-auth's consent in process, which issues the code. The browser's session
 *      is ended right there: it only proved who the person is, a browser keeps no hub
 *      credential (as app-sign-in.ts).
 *
 * ON `/mcp`: {@link verifyMcpAccessToken} — the JWT's signature (the jwt plugin's keys,
 * in process), `iss`, `aud` = the resource, `typ: at+jwt`, `azp`, expiry; no `cnf` (no
 * DPoP-bound token: nothing here verifies the proof). Then, every request, the person:
 * the account exists and is not disabled, passes the IdP-role gate when that mode is on,
 * and the consent still exists. Revoking ({@link revokeMcpConnections}) deletes the
 * consent and the refresh tokens, so an access token already handed out stops working
 * at its next request, not at its expiry. Disabling an account, the Entra re-check and
 * break-glass revoke every connection of the account.
 *
 * A token is accepted on `/mcp` ONLY (the hub's REST gate): never on `/api/*` or
 * `/trpc`, which keep their own credentials.
 *
 * @module hub-auth/mcp-oauth
 */
import { createHash, createHmac, randomUUID, timingSafeEqual } from 'node:crypto'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { cimd } from '@better-auth/cimd'
import { fetchClientMetadataResource } from '@better-auth/cimd/node'
import { mcp } from '@better-auth/mcp'
import { verifyOAuthQueryParams } from '@better-auth/oauth-provider'
import { securityEvent } from '@slayzone/platform/security-log'
import { isAPIError } from 'better-auth/api'
import { createLocalJWKSet, type JSONWebKeySet, jwtVerify } from 'jose'
import { isDisabled, readRole } from './account'
import type { HubAuth } from './auth'
import { ssoDisplayLabelOf } from './entra'
import { idpModeFenceOk, idpRolesOf } from './idp-roles'
import type { HubRole } from '../shared/types'
import {
  cookieOnlyHeaders,
  escapeHtml as esc,
  formOriginRefusal,
  readUrlEncodedForm,
  redirectToEntraSignIn,
  sendHubPage
} from './sso-page'
import { verifySession } from './verify'

/** The pages (outside `/api`, so the gate lets a browser with no credential reach them). */
export const MCP_OAUTH_PAGE_BASE = '/mcp-oauth'
export const MCP_OAUTH_SIGN_IN_PATH = `${MCP_OAUTH_PAGE_BASE}/sign-in`
export const MCP_OAUTH_CONSENT_PATH = `${MCP_OAUTH_PAGE_BASE}/consent`

/**
 * The better-auth routes a client reaches over HTTP (below `/api/auth`). Every other
 * route the provider mounts (`oauth2/register`, `oauth2/consent`, `oauth2/continue`,
 * the client-management and introspection routes, `oauth2/userinfo`,
 * `oauth2/end-session`) is answered 404 by the hub (`server.ts`): the pages call
 * consent in process, and nothing else is needed.
 */
export const MCP_OAUTH_HTTP_ROUTES = [
  '/api/auth/oauth2/authorize',
  '/api/auth/oauth2/token',
  '/api/auth/oauth2/revoke',
  '/api/auth/jwks'
] as const

/** The prefix of every route the provider mounts. */
export const MCP_OAUTH_ROUTE_PREFIX = '/api/auth/oauth2/'

/** The authorize route: the hub strips its `Cookie` header (step 1 above). */
export const MCP_OAUTH_AUTHORIZE_PATH = '/api/auth/oauth2/authorize'

/**
 * Make an authorize request credential-free before better-auth sees it (`server.ts`):
 * no browser cookie and no bearer, so it never finds a session and always sends the
 * person through the sign-in and consent pages. better-auth's bearer plugin would
 * otherwise read a hub session token as a session and issue a code for it.
 */
export function stripAuthorizeCredentials(headers: Record<string, unknown>): void {
  delete headers.cookie
  delete headers.authorization
}

/** The token route, audited per grant by the hub. */
export const MCP_OAUTH_TOKEN_PATH = '/api/auth/oauth2/token'

/**
 * The discovery documents, served at the root (`server.ts` hands these to better-auth,
 * whose plugins answer them): RFC 9728 for `/mcp` and RFC 8414 for the issuer
 * `<hub>/api/auth`.
 */
export const MCP_OAUTH_DISCOVERY_PATHS = [
  '/.well-known/oauth-protected-resource',
  '/.well-known/oauth-protected-resource/mcp',
  '/.well-known/oauth-authorization-server/api/auth',
  '/api/auth/.well-known/oauth-authorization-server'
] as const

/**
 * The client metadata documents the hub fetches — the clients that may connect. The
 * Claude app (web, desktop, mobile) registers with the first. A URL not listed here is
 * refused before any request is made.
 */
export const MCP_OAUTH_CLIENT_DOCUMENTS: readonly string[] = [
  'https://claude.ai/oauth/mcp-oauth-client-metadata'
]

/** How the hub routes one request path while the provider is on (`server.ts`). */
export type McpOAuthRoute =
  /** better-auth answers it (a discovery document, token, revoke, keys). */
  | 'provider'
  /** better-auth answers it, with the request's `Cookie` header removed first. */
  | 'authorize'
  /** One of the provider's other routes: 404, never served over HTTP. */
  | 'blocked'

/** {@link McpOAuthRoute} of a request path (no query), or null when it is none of them. */
export function mcpOAuthRouteOf(path: string): McpOAuthRoute | null {
  if (path === MCP_OAUTH_AUTHORIZE_PATH) return 'authorize'
  if ((MCP_OAUTH_HTTP_ROUTES as readonly string[]).includes(path)) return 'provider'
  if ((MCP_OAUTH_DISCOVERY_PATHS as readonly string[]).includes(path)) return 'provider'
  if (path.startsWith(MCP_OAUTH_ROUTE_PREFIX) || path.startsWith('/api/auth/admin/oauth2/')) {
    return 'blocked'
  }
  if (path.startsWith('/.well-known/oauth-') || path.startsWith('/.well-known/openid-')) {
    return 'blocked'
  }
  if (path.startsWith('/api/auth/.well-known/')) return 'blocked'
  return null
}

/** The one scope a connection gets: the hub's MCP tools, as the person. */
export const MCP_OAUTH_SCOPE = 'mcp'

/** How long an access token lives. Revoking stops one earlier (see the module doc). */
export const MCP_OAUTH_ACCESS_TOKEN_TTL_S = 60 * 60

/** How long a refresh token lives unused (each refresh rotates it). */
export const MCP_OAUTH_REFRESH_TOKEN_TTL_S = 30 * 24 * 60 * 60

/**
 * How long the browser's session outlives the consent page: the code it backs must be
 * redeemed in that time (better-auth's codes live 10 minutes; a client redeems at once).
 */
export const MCP_OAUTH_CODE_GRACE_MS = 10 * 60_000

/** How long the flow cookie, and so a sign-in, may take. */
export const MCP_OAUTH_FLOW_TTL_MS = 10 * 60_000

const FLOW_COOKIE = 'slayzone_mcp_oauth_flow'
const MAX_FORM_BYTES = 8192

/** What `buildAuth` needs to install the provider. */
export interface McpOAuthConfig {
  /** `https://<public address>/mcp` — the resource identifier and token audience. */
  resource: string
}

/**
 * The provider's plugins for `betterAuth({ plugins })`. The jwt plugin (already
 * installed) signs the access tokens; better-auth's migrations add the `oauth*` tables.
 */
export function mcpOAuthPlugins(config: McpOAuthConfig) {
  return [
    mcp({
      resource: config.resource,
      loginPage: MCP_OAUTH_SIGN_IN_PATH,
      consentPage: MCP_OAUTH_CONSENT_PATH,
      scopes: [MCP_OAUTH_SCOPE, 'offline_access'],
      accessTokenExpiresIn: MCP_OAUTH_ACCESS_TOKEN_TTL_S,
      refreshTokenExpiresIn: MCP_OAUTH_REFRESH_TOKEN_TTL_S,
      allowDynamicClientRegistration: false,
      allowUnauthenticatedClientRegistration: false,
      // No account creates, reads, lists, updates or deletes clients through the
      // provider's client routes — not even an admin, in process or not (the hub also
      // never serves them, `mcpOAuthRouteOf`). Clients come from CIMD alone. Without
      // this hook the provider lets ANY signed-in account manage clients.
      clientPrivileges: () => false
    }),
    cimd({
      fetchClientMetadataResource,
      metadataProfile: 'mcp-2026-07-28',
      isMetadataDocumentUrlAllowed: (url) => MCP_OAUTH_CLIENT_DOCUMENTS.includes(url)
    })
  ]
}

/** The provider settings of an instance, recorded by `buildAuth` (null = off). */
const configs = new WeakMap<object, McpOAuthConfig>()

export function setMcpOAuthConfig(auth: object, config: McpOAuthConfig): void {
  configs.set(auth, config)
}

export function mcpOAuthConfigOf(auth: object): McpOAuthConfig | null {
  return configs.get(auth) ?? null
}

/** `WWW-Authenticate` for a `/mcp` request without a usable token (RFC 9728 §5.1). */
export function mcpOAuthChallenge(auth: object): string | null {
  const config = mcpOAuthConfigOf(auth)
  if (!config) return null
  const url = new URL(config.resource)
  return `Bearer resource_metadata="${url.origin}/.well-known/oauth-protected-resource${url.pathname}", scope="${MCP_OAUTH_SCOPE}"`
}

/** Three base64url segments: the only shape an access token has. A session token never does. */
export function looksLikeMcpAccessToken(token: string): boolean {
  return /^[\w-]+\.[\w-]+\.[\w-]+$/.test(token)
}

// ---------------------------------------------------------------------------------------
// Access tokens on /mcp
// ---------------------------------------------------------------------------------------

/** Who an `/mcp` request acts for. */
export interface McpAccessPrincipal {
  userId: string
  role: HubRole
  /** The client's id (for the Claude app, its metadata document URL). */
  clientId: string
}

interface JwksApi {
  getJwks(): Promise<JSONWebKeySet>
}

/**
 * Verify an `/mcp` bearer (see the module doc). Null for anything but a clean hit:
 * provider off, bad signature or claims, expired, a DPoP-bound token, no such or a
 * disabled account, refused by the IdP-role gate, or consent revoked. Never throws.
 */
export async function verifyMcpAccessToken(
  auth: HubAuth,
  token: string
): Promise<McpAccessPrincipal | null> {
  const config = mcpOAuthConfigOf(auth)
  if (!config || !looksLikeMcpAccessToken(token)) return null
  try {
    const ctx = await auth.$context
    const jwks = await (auth.api as unknown as JwksApi).getJwks()
    const { payload } = await jwtVerify(token, createLocalJWKSet(jwks), {
      issuer: ctx.baseURL,
      audience: config.resource,
      typ: 'at+jwt',
      requiredClaims: ['sub', 'azp', 'exp', 'iat']
    })
    if (payload.cnf !== undefined) return null
    const userId = payload.sub
    const clientId = payload.azp
    if (typeof userId !== 'string' || typeof clientId !== 'string') return null
    const scopes = typeof payload.scope === 'string' ? payload.scope.split(' ') : []
    if (!scopes.includes(MCP_OAUTH_SCOPE)) return null
    const user = (await ctx.internalAdapter.findUserById(userId)) as Record<string, unknown> | null
    if (!user || isDisabled(user)) return null
    const consent = await ctx.adapter.findOne({
      model: 'oauthConsent',
      where: [
        { field: 'userId', value: userId },
        { field: 'clientId', value: clientId }
      ]
    })
    if (!consent) return null
    // A token from before this consent was given (one revoked by a disconnect, then
    // the person connected again) stays revoked: only the new flow's tokens work.
    const consentAt = new Date(String((consent as Row).createdAt ?? 0)).getTime()
    if (!Number.isFinite(consentAt) || Number(payload.iat) < Math.floor(consentAt / 1000)) {
      return null
    }
    const idp = idpRolesOf(auth)
    if (!idp) {
      if (!idpModeFenceOk(auth)) return null
      return { userId, role: readRole(user.role), clientId }
    }
    // The person behind a standing grant, as for the task CLI relay: the persisted mode,
    // the account's current grant, fresh role evidence (revalidated at the issuer when due).
    const verdict = await idp.authorizeAccount(userId)
    return verdict.ok ? { userId, role: verdict.role, clientId } : null
  } catch {
    return null
  }
}

// ---------------------------------------------------------------------------------------
// Connections: list + revoke
// ---------------------------------------------------------------------------------------

/** One client a person connected. */
export interface McpConnection {
  clientId: string
  /** The client's name from its metadata — a CLAIM, not verified. */
  clientName: string | null
  scopes: string[]
  /** When the person last allowed it (ISO-8601). */
  connectedAt: string
}

type Row = Record<string, unknown>

const parseList = (v: unknown): string[] => {
  if (Array.isArray(v)) return v.map(String)
  if (typeof v !== 'string') return []
  try {
    const parsed: unknown = JSON.parse(v)
    return Array.isArray(parsed) ? parsed.map(String) : []
  } catch {
    return v.split(' ').filter(Boolean)
  }
}

const iso = (v: unknown): string => (v instanceof Date ? v : new Date(String(v ?? 0))).toISOString()

/** The clients `userId` connected (one per client), newest first. Empty with the provider off. */
export async function listMcpConnections(auth: HubAuth, userId: string): Promise<McpConnection[]> {
  if (!mcpOAuthConfigOf(auth)) return []
  const ctx = await auth.$context
  const consents = (await ctx.adapter.findMany({
    model: 'oauthConsent',
    where: [{ field: 'userId', value: userId }]
  })) as Row[]
  const out: McpConnection[] = []
  for (const consent of consents) {
    const clientId = String(consent.clientId)
    const client = (await ctx.adapter.findOne({
      model: 'oauthClient',
      where: [{ field: 'clientId', value: clientId }]
    })) as Row | null
    out.push({
      clientId,
      clientName: typeof client?.name === 'string' ? client.name : null,
      scopes: parseList(consent.scopes),
      connectedAt: iso(consent.updatedAt ?? consent.createdAt)
    })
  }
  return out.sort((a, b) => b.connectedAt.localeCompare(a.connectedAt))
}

/** Why connections were removed (the audit line's `detail.reason`). */
export type McpRevokeReason =
  | 'revoked'
  | 'account_disabled'
  | 'sso_recheck'
  | 'break_glass'
  | 'password_changed'

/**
 * Remove `userId`'s connections — to `clientId`, or every one: consent, refresh tokens
 * and any stored access tokens. An access token already handed out fails its next
 * `/mcp` request ({@link verifyMcpAccessToken} needs the consent). Returns how many
 * clients were disconnected; 0 with the provider off.
 */
export async function revokeMcpConnections(
  auth: HubAuth,
  userId: string,
  reason: McpRevokeReason,
  clientId?: string
): Promise<number> {
  if (!mcpOAuthConfigOf(auth)) return 0
  const ctx = await auth.$context
  const where = [
    { field: 'userId', value: userId },
    ...(clientId ? [{ field: 'clientId', value: clientId }] : [])
  ]
  const consents = (await ctx.adapter.findMany({ model: 'oauthConsent', where })) as Row[]
  for (const model of ['oauthRefreshToken', 'oauthAccessToken', 'oauthConsent']) {
    await ctx.adapter.deleteMany({ model, where })
  }
  for (const consent of consents) {
    securityEvent({
      event: 'auth.mcp_oauth.revoke',
      outcome: 'success',
      actor: userId,
      targetKind: 'user',
      targetId: userId,
      detail: { clientId: String(consent.clientId), reason }
    })
  }
  return consents.length
}

// ---------------------------------------------------------------------------------------
// The pages
// ---------------------------------------------------------------------------------------

export interface McpOAuthPagesOptions {
  /** Password sign-in offered (`SLAYZONE_HUB_ENABLE_PASSWORD`). */
  passwordEnabled: boolean
  /** Entra/OIDC sign-in offered; its login origin goes in the page's `form-action`. */
  sso: { signInOrigin: string } | null
  /** `Secure` on the flow cookie (the hub is reached over https). */
  secureCookie: boolean
  /** Now, in ms (tests). */
  now?: () => number
}

interface ConsentApi {
  oauth2Consent(input: {
    body: { accept: boolean; oauth_query: string }
    headers: Headers
  }): Promise<{ redirect?: boolean; url?: string }>
  signInEmail(input: {
    body: { email: string; password: string }
    headers: Headers
    returnHeaders: true
  }): Promise<{ headers: Headers }>
}

/** The provider's signed query from a page URL: the signed parameters only. */
export function signedOAuthQuery(search: string): string | null {
  const params = new URLSearchParams(search)
  if (!params.has('sig')) return null
  const names = new Set(params.getAll('ba_param'))
  if (!names.size) return null
  const out = new URLSearchParams()
  for (const [k, v] of params) if (k === 'sig' || k === 'ba_param' || names.has(k)) out.append(k, v)
  return out.toString()
}

/**
 * The flow cookie: `<startedAtMs>.<flowId>.<mac>`. The MAC (auth secret) covers the start
 * time, the flow id and the client id, so a cookie from one client's flow is no use to
 * another's, and nothing in it can be moved.
 */
function flowMac(
  secret: string,
  startedAt: number,
  flowId: string,
  clientId: string,
  query: string
): string {
  return createHmac('sha256', secret)
    .update(`mcp-oauth-flow\0${startedAt}\0${flowId}\0${clientId}\0${requestRef(query)}`)
    .digest('base64url')
}

function readCookie(req: IncomingMessage, name: string): string | null {
  const raw = req.headers.cookie
  if (typeof raw !== 'string') return null
  for (const pair of raw.split(';')) {
    const eq = pair.indexOf('=')
    if (eq > 0 && pair.slice(0, eq).trim() === name) return pair.slice(eq + 1).trim()
  }
  return null
}

function flowStartedAt(
  req: IncomingMessage,
  secret: string,
  clientId: string,
  query: string,
  now: number
): number | null {
  const raw = readCookie(req, FLOW_COOKIE)
  const [startedRaw, flowId, mac] = raw?.split('.') ?? []
  const startedAt = Number(startedRaw)
  if (!flowId || !mac || !Number.isFinite(startedAt)) return null
  const want = Buffer.from(flowMac(secret, startedAt, flowId, clientId, query))
  const got = Buffer.from(mac)
  if (want.length !== got.length || !timingSafeEqual(want, got)) return null
  if (startedAt > now || now - startedAt > MCP_OAUTH_FLOW_TTL_MS) return null
  return startedAt
}

function flowCookie(value: string, secure: boolean, maxAgeS: number): string {
  return [
    `${FLOW_COOKIE}=${value}`,
    `Path=${MCP_OAUTH_PAGE_BASE}`,
    'HttpOnly',
    'SameSite=Lax',
    `Max-Age=${maxAgeS}`,
    ...(secure ? ['Secure'] : [])
  ].join('; ')
}

/** A short, stable id for one authorize request in the audit lines (never the query). */
const requestRef = (query: string): string =>
  createHash('sha256')
    .update(new URLSearchParams(query).get('sig') ?? '')
    .digest('hex')
    .slice(0, 16)

interface FlowClient {
  clientId: string
  name: string
  redirectUri: string
  redirectOrigin: string
  scopes: string[]
}

/**
 * The client a signed query names, when it exists, is enabled, and the redirect is one
 * it registered. Its name is the client's own claim — shown, never trusted — so the page
 * also shows where it sends the browser back.
 */
async function clientOf(auth: HubAuth, query: string): Promise<FlowClient | null> {
  const params = new URLSearchParams(query)
  const clientId = params.get('client_id')
  const redirectUri = params.get('redirect_uri')
  if (!clientId || !redirectUri) return null
  const ctx = await auth.$context
  const row = (await ctx.adapter.findOne({
    model: 'oauthClient',
    where: [{ field: 'clientId', value: clientId }]
  })) as Row | null
  if (!row || row.disabled === true || row.disabled === 1) return null
  if (!parseList(row.redirectUris).includes(redirectUri)) return null
  let redirectOrigin: string
  try {
    redirectOrigin = new URL(redirectUri).origin
  } catch {
    return null
  }
  return {
    clientId,
    name: typeof row.name === 'string' && row.name ? row.name : clientId,
    redirectUri,
    redirectOrigin,
    scopes: (params.get('scope') ?? '').split(' ').filter(Boolean)
  }
}

/**
 * A better-auth `Set-Cookie` from the password page, re-scoped to these pages and the
 * flow's lifetime: the browser never holds a hub session it could use anywhere else.
 */
export function flowScopedCookie(cookie: string): string {
  const [pair, ...attrs] = cookie.split(';').map((p) => p.trim())
  const kept = attrs.filter((a) => !/^(path|max-age|expires|domain)=/i.test(a))
  return [
    pair,
    `Path=${MCP_OAUTH_PAGE_BASE}`,
    `Max-Age=${Math.floor(MCP_OAUTH_FLOW_TTL_MS / 1000)}`,
    ...kept
  ].join('; ')
}

const SCOPE_TEXT: Record<string, string> = {
  [MCP_OAUTH_SCOPE]:
    'Act as you on this hub: read, create, change and delete your tasks and their files, and ' +
    'start, message and steer your agents, answer their questions and approve their ' +
    'actions. Agents run code on your computers.',
  offline_access: 'Stay connected until you disconnect it (no need to sign in again).'
}

/**
 * The sign-in and consent pages: `(req, res) => handled`. Serve under `server.ts`'s
 * dispatch, outside the bearer gate (the pages check their own session and Origin).
 */
export function createMcpOAuthPages(
  auth: HubAuth,
  opts: McpOAuthPagesOptions
): (req: IncomingMessage, res: ServerResponse) => boolean {
  const now = opts.now ?? Date.now
  const api = auth.api as unknown as ConsentApi
  const formAction = (extra: string[] = []) =>
    ["'self'", ...(opts.sso ? [opts.sso.signInOrigin] : []), ...extra].join(' ')

  const errorPage = (res: ServerResponse, status: number, message: string) =>
    sendHubPage(res, {
      status,
      title: 'Cannot connect',
      body: `<p>${esc(message)}</p><p>Start again from the app you are connecting.</p>`,
      formAction: "'none'"
    })

  const hubName = async () => new URL((await auth.$context).baseURL).host

  /** Expire the browser's session once the code it backs can no longer be redeemed. */
  async function endBrowserSession(sessionToken: string): Promise<void> {
    const ctx = await auth.$context
    await ctx.internalAdapter.updateSession(sessionToken, {
      expiresAt: new Date(now() + MCP_OAUTH_CODE_GRACE_MS)
    })
  }

  /**
   * The browser's session cookies, moved to these pages and the flow's lifetime (an
   * Entra sign-in sets them for the whole hub): removed where better-auth put them,
   * set again with {@link flowScopedCookie}.
   */
  async function rescopedSessionCookies(req: IncomingMessage): Promise<string[]> {
    const ctx = await auth.$context
    const cookies = ctx.authCookies as Record<string, { name: string; attributes: Row }>
    const out: string[] = []
    for (const { name, attributes } of Object.values(cookies)) {
      const value = readCookie(req, name)
      if (value === null) continue
      const secure = attributes.secure === true ? ['Secure'] : []
      const path = typeof attributes.path === 'string' ? attributes.path : '/'
      if (path !== MCP_OAUTH_PAGE_BASE) {
        out.push(
          [`${name}=`, `Path=${path}`, 'Max-Age=0', 'HttpOnly', 'SameSite=Lax', ...secure].join(
            '; '
          )
        )
      }
      out.push(
        flowScopedCookie([`${name}=${value}`, 'HttpOnly', 'SameSite=Lax', ...secure].join('; '))
      )
    }
    return out
  }

  /**
   * `Set-Cookie` values that remove better-auth's cookies from the browser: where
   * better-auth sets them, and where the password page scopes them.
   */
  async function clearedAuthCookies(): Promise<string[]> {
    const ctx = await auth.$context
    const cookies = ctx.authCookies as Record<string, { name: string; attributes: Row }>
    return Object.values(cookies).flatMap(({ name, attributes }) =>
      [typeof attributes.path === 'string' ? attributes.path : '/', MCP_OAUTH_PAGE_BASE].map(
        (path) =>
          [
            `${name}=`,
            `Path=${path}`,
            'Max-Age=0',
            'HttpOnly',
            'SameSite=Lax',
            ...(attributes.secure === true ? ['Secure'] : [])
          ].join('; ')
      )
    )
  }

  async function signInPage(
    res: ServerResponse,
    query: string,
    client: FlowClient,
    status = 200,
    error: string | null = null,
    setCookie: string[] = []
  ): Promise<void> {
    const host = await hubName()
    const methods: string[] = []
    if (opts.sso) {
      const label = ssoDisplayLabelOf(auth)
      methods.push(
        `<p><a href="${MCP_OAUTH_SIGN_IN_PATH}?${esc(query)}&amp;sso=1">Sign in with ${esc(label)}</a></p>`
      )
    }
    if (opts.passwordEnabled) {
      methods.push(
        `<form method="post" action="${MCP_OAUTH_SIGN_IN_PATH}">` +
          `<input type="hidden" name="oauth_query" value="${esc(query)}">` +
          `<p><label>Email<br><input name="email" type="email" autocomplete="username" required></label></p>` +
          `<p><label>Password<br><input name="password" type="password" autocomplete="current-password" required></label></p>` +
          `<p><button type="submit">Sign in</button></p></form>`
      )
    }
    if (!methods.length) methods.push('<p>This hub has no sign-in method a browser can use.</p>')
    if (setCookie.length) res.setHeader('set-cookie', setCookie)
    sendHubPage(res, {
      status,
      title: `Connect ${client.name} to ${host}`,
      body:
        `<p>Sign in to <b>${esc(host)}</b> to connect <b>${esc(client.name)}</b>. ` +
        `You will see what it gets before anything is shared.</p>` +
        (error ? `<p class="warn">${esc(error)}</p>` : '') +
        methods.join(''),
      formAction: formAction()
    })
  }

  async function handleSignInGet(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const url = new URL(req.url ?? '/', 'http://hub')
    const query = signedOAuthQuery(url.search)
    const ctx = await auth.$context
    if (!query || !(await verifyOAuthQueryParams(query, ctx.secret))) {
      errorPage(res, 400, 'This sign-in link is invalid or has expired.')
      return
    }
    const client = await clientOf(auth, query)
    if (!client) {
      errorPage(res, 400, 'This app is not registered with this hub.')
      return
    }
    const started = now()
    const flowId = randomUUID()
    const cookie = flowCookie(
      `${started}.${flowId}.${flowMac(ctx.secret, started, flowId, client.clientId, query)}`,
      opts.secureCookie,
      Math.floor(MCP_OAUTH_FLOW_TTL_MS / 1000)
    )
    if (url.searchParams.get('sso') === '1' && opts.sso) {
      const back = `${MCP_OAUTH_CONSENT_PATH}?${query}`
      await redirectToEntraSignIn(
        auth,
        res,
        new Headers(),
        { callbackURL: back, errorCallbackURL: `${MCP_OAUTH_SIGN_IN_PATH}?${query}` },
        [cookie]
      )
      return
    }
    await signInPage(res, query, client, 200, null, [cookie])
  }

  async function handleSignInPost(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const ctx = await auth.$context
    if (!opts.passwordEnabled) {
      errorPage(res, 403, 'Password sign-in is switched off on this hub.')
      return
    }
    const originRefusal = await formOriginRefusal(auth, req)
    const form = await readUrlEncodedForm(req, MAX_FORM_BYTES)
    const query = form?.get('oauth_query') ?? null
    if (originRefusal || !form || !query || !(await verifyOAuthQueryParams(query, ctx.secret))) {
      errorPage(res, 400, 'This sign-in could not be checked.')
      return
    }
    const client = await clientOf(auth, query)
    if (!client || flowStartedAt(req, ctx.secret, client.clientId, query, now()) === null) {
      errorPage(res, 400, 'This sign-in has expired.')
      return
    }
    const email = (form.get('email') ?? '').trim()
    const password = form.get('password') ?? ''
    try {
      const { headers } = await api.signInEmail({
        body: { email, password },
        headers: new Headers(),
        returnHeaders: true
      })
      // This session only proves who the person is to the consent page: its cookie
      // goes to these pages only, for as long as the flow lasts.
      res.writeHead(303, {
        location: `${MCP_OAUTH_CONSENT_PATH}?${query}`,
        'set-cookie': headers.getSetCookie().map(flowScopedCookie),
        'cache-control': 'no-store'
      })
      res.end()
    } catch (err) {
      // One answer for every refusal, as better-auth gives (no account enumeration).
      const message =
        isAPIError(err) && err.status === 'FORBIDDEN'
          ? 'This account cannot sign in.'
          : 'Wrong email or password.'
      await signInPage(res, query, client, 401, message)
    }
  }

  /** Every check of the consent page; the session's account, or why not. */
  async function consentState(
    req: IncomingMessage,
    query: string | null
  ): Promise<
    | {
        ok: true
        query: string
        client: FlowClient
        userId: string
        email: string
        sessionToken: string
      }
    | { ok: false; status: number; message: string; reason: string; signIn?: string }
  > {
    const ctx = await auth.$context
    if (!query || !(await verifyOAuthQueryParams(query, ctx.secret))) {
      return {
        ok: false,
        status: 400,
        message: 'This link is invalid or has expired.',
        reason: 'invalid_query'
      }
    }
    const client = await clientOf(auth, query)
    if (!client) {
      return {
        ok: false,
        status: 400,
        message: 'This app is not registered with this hub.',
        reason: 'unknown_client'
      }
    }
    const startedAt = flowStartedAt(req, ctx.secret, client.clientId, query, now())
    const signIn = `${MCP_OAUTH_SIGN_IN_PATH}?${query}`
    if (startedAt === null) {
      return { ok: false, status: 400, message: 'Sign in first.', reason: 'no_flow', signIn }
    }
    // Never renewed here: the consent POST ends it (`endBrowserSession`).
    const session = await verifySession(auth, cookieOnlyHeaders(req), { disableRefresh: true })
    const createdAt = session ? new Date(session.session.createdAt).getTime() : Number.NaN
    // Only a sign-in made in THIS flow: never a session this browser already had.
    if (!session || !(createdAt >= startedAt)) {
      return { ok: false, status: 401, message: 'Sign in first.', reason: 'no_session', signIn }
    }
    const user = (await ctx.internalAdapter.findUserById(session.userId)) as Row | null
    return {
      ok: true,
      query,
      client,
      userId: session.userId,
      email: typeof user?.email === 'string' ? user.email : session.userId,
      sessionToken: String(session.session.token)
    }
  }

  async function handleConsentGet(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const url = new URL(req.url ?? '/', 'http://hub')
    const state = await consentState(req, signedOAuthQuery(url.search))
    if (!state.ok) {
      if (state.signIn) {
        res.writeHead(303, { location: state.signIn, 'cache-control': 'no-store' })
        res.end()
        return
      }
      errorPage(res, state.status, state.message)
      return
    }
    const host = await hubName()
    res.setHeader('set-cookie', await rescopedSessionCookies(req))
    const scopes = state.client.scopes.map((s) => `<li>${esc(SCOPE_TEXT[s] ?? s)}</li>`).join('')
    const form = (accept: boolean, label: string) =>
      `<form method="post" action="${MCP_OAUTH_CONSENT_PATH}">` +
      `<input type="hidden" name="oauth_query" value="${esc(state.query)}">` +
      `<input type="hidden" name="accept" value="${accept ? '1' : '0'}">` +
      `<button type="submit">${label}</button></form>`
    sendHubPage(res, {
      status: 200,
      title: `Allow ${state.client.name}?`,
      body:
        `<p>Signed in to <b>${esc(host)}</b> as <b>${esc(state.email)}</b>.</p>` +
        `<p><b>${esc(state.client.name)}</b> asks to:</p><ul>${scopes}</ul>` +
        `<p>It sends you back to <b>${esc(state.client.redirectOrigin)}</b>. ` +
        'You can disconnect it at any time in Settings.</p>' +
        form(true, 'Allow') +
        form(false, 'Deny'),
      formAction: formAction([state.client.redirectOrigin])
    })
  }

  async function handleConsentPost(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const originRefusal = await formOriginRefusal(auth, req)
    const form = await readUrlEncodedForm(req, MAX_FORM_BYTES)
    const query = form?.get('oauth_query') ?? null
    const audit = (outcome: 'success' | 'denied', actor: string | null, detail: Row) =>
      securityEvent({
        event: 'auth.mcp_oauth.consent',
        outcome,
        actor,
        detail: { requestRef: query ? requestRef(query) : null, ...detail }
      })
    if (originRefusal || !form) {
      audit('denied', null, { reason: originRefusal ?? 'bad_form' })
      errorPage(res, 403, 'This request did not come from the hub’s own page.')
      return
    }
    const state = await consentState(req, query)
    if (!state.ok) {
      audit('denied', null, { reason: state.reason })
      errorPage(res, state.status, state.message)
      return
    }
    const accept = form.get('accept') === '1'
    const cookies = cookieOnlyHeaders(req)
    const result = await api.oauth2Consent({
      body: { accept, oauth_query: state.query },
      headers: cookies
    })
    audit(accept ? 'success' : 'denied', state.userId, {
      clientId: state.client.clientId,
      ...(accept ? {} : { reason: 'denied_by_user' })
    })
    // The browser's session only proved who the person is. The browser drops it now (its
    // cookies are cleared); the row lives on only until the client redeems the code,
    // which needs it (the code is bound to the session), and is then gone for good.
    await endBrowserSession(state.sessionToken)
    const target = result.url ?? state.client.redirectUri
    res.writeHead(303, {
      location: target,
      'set-cookie': [...(await clearedAuthCookies()), flowCookie('', opts.secureCookie, 0)],
      'cache-control': 'no-store',
      'referrer-policy': 'no-referrer'
    })
    res.end()
  }

  return (req, res) => {
    const path = (req.url ?? '').split('?')[0]
    const method = req.method ?? 'GET'
    let run: Promise<void> | null = null
    if (path === MCP_OAUTH_SIGN_IN_PATH && method === 'GET') run = handleSignInGet(req, res)
    else if (path === MCP_OAUTH_SIGN_IN_PATH && method === 'POST') run = handleSignInPost(req, res)
    else if (path === MCP_OAUTH_CONSENT_PATH && method === 'GET') run = handleConsentGet(req, res)
    else if (path === MCP_OAUTH_CONSENT_PATH && method === 'POST') run = handleConsentPost(req, res)
    else if (path.startsWith(`${MCP_OAUTH_PAGE_BASE}/`) || path === MCP_OAUTH_PAGE_BASE) {
      res.writeHead(404, { 'content-type': 'text/plain' })
      res.end('Not found')
      return true
    } else return false
    run.catch((err: unknown) => {
      console.error('[hub-auth] mcp-oauth page failed:', err)
      if (!res.headersSent) errorPage(res, 500, 'Something went wrong. Try again.')
    })
    return true
  }
}
