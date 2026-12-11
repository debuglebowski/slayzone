import { mkdirSync } from 'node:fs'
import { dirname } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { apiKey } from '@better-auth/api-key'
import { betterAuth } from 'better-auth'
import { getMigrations } from 'better-auth/db/migration'
import { bearer, jwt, organization } from 'better-auth/plugins'
import { CLIENT_ADDRESS_HEADER } from '@slayzone/platform/client-address'
import { defineRequestState, hasRequestState } from '@better-auth/core/context'
import { APIError, createAuthMiddleware } from 'better-auth/api'
import { refuseDisabledSessions } from './account'
import { auditAuthResponseOf, auditDatabaseHooks } from './audit'
import { deviceSignIn, markSignInMethod } from './device'
import {
  entraSso,
  entraUserCreateAfter,
  entraUserCreateBefore,
  passedVerdict,
  type SsoConfig,
  ssoProvider,
  syncEntraRole
} from './entra'
import {
  auditIdp,
  createIdpRoles,
  IDP_AUDIT_SERVICE,
  IDP_REVALIDATION_REQUIRED,
  idpConfigIdentity,
  idpRolesOf,
  readIdpActivation,
  recordIdpActivation,
  setIdpModeFence,
  setIdpRoles
} from './idp-roles'
import type { HubRole } from '../shared/types'
import {
  type McpOAuthConfig,
  mcpOAuthPlugins,
  revokeMcpConnections,
  setMcpOAuthConfig
} from './mcp-oauth'
import { PASSWORD_AUTH_ENDPOINTS } from './password'
import { hubAuthRateLimit } from './rate-limit'
import { demoteNonEntraAdmins, ensureFirstAdmin, roleForNewAccount } from './users'

export interface HubAuthConfig {
  /**
   * Path to the hub-auth sqlite file (e.g. `<dataDir>/slayzone.auth.sqlite`).
   * This is hub-auth's OWN database — never the app's SlayzoneDb.
   */
  dbPath: string
  /**
   * Public base URL the auth endpoints are served under (e.g. `https://hub.example.com`).
   * Entra's redirect URI is built from it (`<baseURL>/api/auth/callback/microsoft`), and
   * its origin is trusted for browser requests.
   */
  baseURL: string
  /** Secret used for session-cookie signing and hashing. */
  secret: string
  /** Further browser origins better-auth trusts (callback URLs, CSRF origin check). */
  trustedOrigins?: string[]
  /**
   * Entra ID sign-in (T-09, ./entra.ts) and, with it, device sign-in for the CLI and
   * desktop (T-14, ./device.ts). Absent = no SSO: the desktop app's hub and every hub
   * without `SLAYZONE_HUB_ENABLE_SSO=1` + login required. The Entra tenant setup or a
   * generic OpenID issuer (./entra.ts `SsoConfig`); `idpRoles` on it turns the
   * IdP-role mode on (./idp-roles.ts).
   */
  sso?: SsoConfig
  /**
   * `SLAYZONE_HUB_ENABLE_PASSWORD` (T-10, ./password.ts). Default on: the desktop app's
   * hub and every hub that does not set it to 0. Off: no password sign-in, sign-up,
   * change or reset, and no account with a generated password; existing password
   * credentials are kept but cannot be used.
   */
  enablePassword?: boolean
  /**
   * better-auth's rate limiter (T-26, ./rate-limit.ts), keyed on the client address the
   * hub resolved. Default on; the hub passes false only where no other machine can
   * reach it (the desktop app's loopback hub). Never left to NODE_ENV.
   */
  rateLimit?: boolean
  /**
   * AI-app connectors (./mcp-oauth.ts): the hub as an OAuth 2.1 authorization server for
   * `/mcp`. Absent = off — every hub without `SLAYZONE_HUB_ENABLE_MCP_OAUTH=1`, login
   * required and a public address.
   */
  mcpOAuth?: McpOAuthConfig
}

/** Prefix minted computer API keys start with (SlayZone computer). */
export const COMPUTER_KEY_PREFIX = 'szr_'

/**
 * Full (better-auth) session lifetime, every hub (O-8, T-12): 7 days, renewed to 7 days
 * from now at most once a day while it is used — so it ends 7 days after its last use.
 * Both are better-auth's defaults, written down so an upgrade cannot move them. Not
 * absolute, unlike a web session (web-sessions.ts in the hub): these are the desktop
 * app's and the CLI's sessions, and on a hub with Entra sign-in the hourly re-check
 * (./entra-recheck.ts) ends a leaver's within the hour anyway. `cookieCache` stays off:
 * with it on, `getSession` answers from a signed cookie for its max age without reading
 * the session or the user, so a revoked session or a disabled account would still pass.
 */
export const SESSION_LIFETIME = {
  expiresIn: 7 * 24 * 60 * 60,
  updateAge: 24 * 60 * 60,
  cookieCache: { enabled: false }
} as const

/**
 * The SSO authentication a device code's token derives from (IdP-role mode): the browser
 * session that APPROVED the code on the device page, as recorded there
 * (`IdpRoles.recordDeviceApproval`). Not the code's issue time: the page approves only
 * with an SSO sign-in made after the code was issued, and that sign-in may itself be the
 * one that granted the account access (its first after an activation or a revocation) —
 * a grant later than the issue time, which would refuse every such token. Read BEFORE
 * the token endpoint runs (the plugin deletes the code before it creates the session)
 * and carried in request-scoped state to the session hook. No recorded approval = no
 * binding = refused (fail closed).
 */
const deviceBindingState = defineRequestState<{ authAtMs: number } | null>(() => null)

async function deviceBinding(): Promise<{ authAtMs: number } | null> {
  return (await hasRequestState()) ? deviceBindingState.get() : null
}

/**
 * Options are built inline inside `betterAuth()` so the instance type keeps
 * the plugin-inferred `auth.api` endpoints (bearer/jwt/organization/apiKey).
 */
function buildAuth(config: HubAuthConfig, database: DatabaseSync) {
  // Bound below, once the instance exists — the session guard only runs after
  // betterAuth() has returned. Until then it fails closed.
  let findUser = (_userId: string): Promise<Record<string, unknown> | null> =>
    Promise.reject(new Error('[hub-auth] user lookup used before the instance was built'))
  const refuseDisabled = refuseDisabledSessions((userId) => findUser(userId))
  // Same late binding: the role an SSO-created account gets in role mode `hub`, and
  // this instance (for its IdP-role runtime) once built.
  let newAccountRole = (): Promise<HubRole> =>
    Promise.reject(new Error('[hub-auth] role lookup used before the instance was built'))
  let self: object | null = null
  // After an endpoint: a changed password ends the account's AI-app connections (the
  // reset route does it in `onPasswordReset`), then the audit line.
  const afterAuthResponse = createAuthMiddleware(async (ctx) => {
    const context = ctx.context as unknown as {
      returned?: unknown
      session?: { user?: { id?: unknown } }
    }
    const returned = context.returned as { statusCode?: unknown } | null | undefined
    const failed = typeof returned?.statusCode === 'number' && returned.statusCode >= 400
    const userId = context.session?.user?.id
    if (ctx.path === '/change-password' && !failed && self && typeof userId === 'string') {
      await revokeMcpConnections(self as HubAuth, userId, 'password_changed')
    }
    await auditAuthResponseOf(ctx)
  })
  const captureDeviceBinding = createAuthMiddleware(async (ctx) => {
    if (ctx.path !== '/device/token') return
    const idp = self ? idpRolesOf(self) : null
    if (!idp) return
    const deviceCode = (ctx.body as { device_code?: unknown } | undefined)?.device_code
    if (typeof deviceCode !== 'string') return
    const row = (await ctx.context.adapter.findOne({
      model: 'deviceCode',
      where: [{ field: 'deviceCode', value: deviceCode }]
    })) as { id?: unknown; status?: unknown } | null
    // Only an APPROVED code has its final binding. A poll that finds it still pending
    // binds nothing: were it approved before the plugin re-reads it, this request is
    // refused (fail closed) rather than issued under a provisional, possibly newer,
    // authentication a racing approval recorded.
    if (row?.status !== 'approved' || typeof row.id !== 'string') return
    const approval = idp.deviceApprovalOf(row.id)
    if (approval) await deviceBindingState.set(approval)
  })
  const passwordOn = config.enablePassword !== false
  const auth = betterAuth({
    baseURL: config.baseURL,
    secret: config.secret,
    ...(config.trustedOrigins?.length ? { trustedOrigins: config.trustedOrigins } : {}),
    // node:sqlite handle — better-auth's kysely adapter wraps it in its own
    // NodeSqliteDialect. Chosen over better-sqlite3: this repo rebuilds
    // better-sqlite3 against Electron's ABI, which breaks plain-node
    // consumers (vitest, CI); node:sqlite is ABI-proof in both runtimes.
    database,
    // Public signup is CLOSED. `/api/auth/sign-up/email` is necessarily exempt
    // from the hub's bearer gate (see rest-auth.ts — a client holding no token has
    // to reach it to obtain one), so leaving it open meant anyone who could reach
    // an internet-facing hub could self-register into full access: pty spawn,
    // browser eval, file ops. better-auth enforces this flag inside the route
    // itself (`if (!enabled || disableSignUp) throw BAD_REQUEST`), so the route now
    // refuses at the source and the gate exemption is harmless. Sign-in and
    // get-session are unaffected.
    //
    // Accounts therefore come from `createHubUser` (./users.ts), reached over the
    // loopback-only `/api/hub/users` route that backs `slay hub users add` — a
    // shell on the hub box is the credential, exactly as for
    // `POST /api/computers/join-token`.
    //
    // With the password switch off (T-10) email + password is off altogether and its
    // endpoints are not served (404) — see ./password.ts.
    // A new password ends every AI-app connection of the account (mcp-oauth.ts), as it
    // would a stolen session: a connection outlives the session that approved it.
    emailAndPassword: {
      enabled: passwordOn,
      disableSignUp: true,
      onPasswordReset: async ({ user }) => {
        if (self) await revokeMcpConnections(self as HubAuth, user.id, 'password_changed')
      }
    },
    // The jwt plugin's `/token` (a session as a JWT) is never served: nothing uses it, and
    // its JWTs are signed with the same key as the connectors' access tokens
    // (./mcp-oauth.ts, which also checks `typ` and `aud` so one could never pass).
    disabledPaths: [...(passwordOn ? [] : Object.keys(PASSWORD_AUTH_ENDPOINTS)), '/token'],
    // Account model (T-08), see ./account.ts. `input: false` on both: neither
    // sign-up nor `/update-user` may set them (better-auth answers
    // FIELD_NOT_ALLOWED); only ./users.ts writes them. `getMigrations` adds the
    // columns to an existing `user` table without a default, so a row from before
    // reads NULL — `readRole` reads that as 'user'.
    // The IdP-role mode's evidence (./idp-roles.ts): the identity's `sub`, the signed
    // `iat` of its newest verified role evidence (Unix seconds) and the CAS revision.
    user: {
      additionalFields: {
        role: { type: 'string', required: false, defaultValue: 'user', input: false },
        disabledAt: { type: 'date', required: false, input: false },
        idpSubject: { type: 'string', required: false, input: false },
        idpVerifiedAt: { type: 'number', required: false, input: false },
        idpRevision: { type: 'number', required: false, input: false },
        idpGrantedAt: { type: 'number', required: false, input: false },
        idpDeniedAt: { type: 'number', required: false, input: false }
      }
    },
    // 7 days (O-8), see SESSION_LIFETIME above.
    // How a session was made (T-14, ./device.ts `markSignInMethod`): `sso`, `device` or
    // null. The device approval page accepts only a recent `sso` one. Same migration
    // path as above (a nullable column; older rows read null).
    session: {
      ...SESSION_LIFETIME,
      additionalFields: {
        signInMethod: { type: 'string', required: false, input: false },
        // The IdP-role activation epoch the session was created in (./idp-roles.ts).
        idpEpoch: { type: 'number', required: false, input: false }
      }
    },
    // OAuth accounts (only Entra's, ./entra.ts; inert on a hub without SSO). An Entra
    // identity is the `account` row keyed on `<oid>.<tid>` and is NEVER linked to an
    // existing user by email: Entra's `email` claim is mutable and not proof of
    // ownership, so implicit linking would let whoever gets an address hijack the
    // account that holds it. A sign-in whose email already belongs to another account
    // is refused (`account_not_linked`). The refresh token kept on the row (O-8) is
    // encrypted with the auth secret.
    account: {
      accountLinking: { enabled: false },
      encryptOAuthTokens: true
    },
    // Hard guarantee: never phone home (better-auth telemetry is opt-in, we
    // still pin it off).
    telemetry: { enabled: false },
    // Rate limits on `/api/auth/*` over HTTP (T-26): sizes and storage in
    // ./rate-limit.ts. `enabled` is explicit so better-auth never falls back to its
    // NODE_ENV=production default.
    rateLimit: hubAuthRateLimit(config.rateLimit !== false),
    // Where a browser goes when an OAuth callback cannot be tied to the flow that named
    // its own error URL (state expired, missing, from another browser) — and where the
    // error page redirects under NODE_ENV=production: the web shell, which says what
    // happened from `?error=<code>` (T-13). Not better-auth's `/api/auth/error` page:
    // the hub's gate keeps it closed (rest-auth.ts), so the browser would see a 401.
    // Entra hubs only; no other hub has an OAuth callback.
    ...(config.sso ? { onAPIError: { errorURL: '/' } } : {}),
    // Client IP (T-22): the session row's `ipAddress` and the rate-limit key. By default
    // better-auth reads `X-Forwarded-For`, which any client can send — a direct caller
    // could pick the IP it is recorded and rate-limited under — and it cannot see the
    // TCP peer to check who sent it. So it reads ONLY the header the hub overwrites on
    // every request with the address it resolved from the peer and its trusted front
    // ends (`adoptClientAddress`); an in-process `auth.api.*` call carries none, so
    // records none (better-auth's dev/test fallback is 127.0.0.1). `trustedProxyHeaders:
    // false` pins that X-Forwarded-Host/-Proto never move the base URL (env rule 5).
    // `disableOriginCheck: false` pins the CSRF origin check on: left unset, better-auth
    // turns it off whenever it thinks it runs a test (`TEST` set, or `NODE_ENV=test`).
    advanced: {
      ipAddress: { ipAddressHeaders: [CLIENT_ADDRESS_HEADER] },
      trustedProxyHeaders: false,
      disableOriginCheck: false
    },
    // Security audit lines on stdout (T-03): sign-in, sign-out, sessions, password
    // change. See ./audit.ts.
    // Before: the device code a token request redeems (IdP-role issuance binding).
    hooks: { before: captureDeviceBinding, after: afterAuthResponse },
    databaseHooks: {
      // The Entra hooks act only inside an Entra callback whose ID token passed the
      // checks (request-scoped, see entra.ts); everywhere else they return untouched.
      user: {
        create: {
          before: (user) => entraUserCreateBefore(user, () => newAccountRole()),
          after: entraUserCreateAfter
        }
      },
      session: {
        create: {
          // A disabled account gets no session, whichever route asked for one. Then an
          // Entra sign-in sets the role its token carries — in that order, so a refused
          // sign-in changes nothing. Last, the session records how it was made.
          before: async (session, ctx) => {
            await refuseDisabled(session, ctx)
            const idp = self ? idpRolesOf(self) : null
            if (idp) {
              // IdP-role mode: an SSO sign-in persists its evidence; any other session
              // (device token, app code, …) must be bound to the SSO authentication
              // that approved it, under the account's current grant. Then the session
              // is stamped with the current activation epoch.
              try {
                if (await passedVerdict()) await idp.applySignIn(session, ctx)
                else idp.authorizeIssuance(String(session.userId), await deviceBinding())
              } catch {
                throw APIError.from('FORBIDDEN', {
                  message: 'Sign in again through your identity provider',
                  code: IDP_REVALIDATION_REQUIRED
                })
              }
              const marked = await markSignInMethod(session, ctx)
              return { data: { ...(marked?.data ?? session), idpEpoch: idp.activation.epoch } }
            }
            await syncEntraRole(session, ctx)
            return markSignInMethod(session, ctx)
          },
          after: auditDatabaseHooks.session.create.after
        },
        delete: auditDatabaseHooks.session.delete
      }
    },
    plugins: [
      bearer(),
      // No `set-auth-jwt` header on get-session: nothing reads it (see `/token` above).
      jwt({ disableSettingJwtHeader: true }),
      organization(),
      apiKey({
        // Computer identity travels in key metadata ({ computerId }).
        //
        // Attacker-controlled: `POST /api/auth/api-key/create` is session-
        // authenticated and gate-exempt (it sits under `/api/auth/`), so any
        // account holder can set this freely. `verifyComputerApiKey` therefore
        // treats metadata as a HINT and authenticates on `referenceId` — see its
        // docstring. Do not add an authorization decision that reads metadata.
        enableMetadata: true,
        // An api-key must never BE a session. Default is already false, but
        // written explicitly for the same reason `rateLimit` is: if this ever
        // flips, an `x-api-key` header becomes a full user session and every
        // computer credential silently becomes a login.
        enableSessionForAPIKeys: false,
        defaultPrefix: COMPUTER_KEY_PREFIX,
        // Computer keys are MACHINE credentials verified once per reconnect, so the
        // plugin's default verify limit (10 requests / 24h, ON unless set) bricks
        // them: the 11th reconnect in a day is denied, `verifyComputerApiKey` returns
        // null, the gateway answers `hello` with -32002, and the computer's re-enroll
        // fallback burns its single-use join token and exits fatally. Hub restarts,
        // laptop sleep and network flaps clear 10 reconnects/day easily.
        //
        // Turning it off costs no security: `validateApiKey` LOOKS THE KEY UP FIRST
        // and evaluates the limit only after, so an unknown key never reaches it —
        // it throttles nobody but the legitimate holder. Revocation
        // (`revokeComputerApiKey`) and the `computers.revoked_at` check in
        // `verifyApiKey` are the real controls. Written explicitly rather than left
        // default because the default is a footgun for this key class.
        rateLimit: { enabled: false }
      }),
      ...(config.sso
        ? [
            entraSso(config.sso, {
              onNoMappedRole: async (userId, denial) => {
                const idp = self ? idpRolesOf(self) : null
                await idp?.denyNoMappedRole(userId, denial)
              }
            }),
            ...deviceSignIn()
          ]
        : []),
      ...(config.mcpOAuth ? mcpOAuthPlugins(config.mcpOAuth) : [])
    ]
  })
  if (config.mcpOAuth) setMcpOAuthConfig(auth, config.mcpOAuth)
  findUser = async (userId) =>
    (await (await auth.$context).internalAdapter.findUserById(userId)) as Record<
      string,
      unknown
    > | null
  newAccountRole = () => roleForNewAccount(auth)
  self = auth
  return auth
}

export type HubAuth = ReturnType<typeof buildAuth>

/**
 * Create the hub-auth better-auth instance backed by its own sqlite file and
 * bring that file's schema up to date via better-auth's own migration
 * mechanism (`getMigrations` from `better-auth/db/migration`) — NOT the app's
 * migration registry. Then the admin boot step: {@link ensureFirstAdmin} (a hub
 * upgraded from before the `role` column makes its oldest account admin), or on a hub
 * with Entra sign-in {@link demoteNonEntraAdmins} (admin comes only from the Entra app
 * role there, O-4).
 */
export async function createHubAuth(config: HubAuthConfig): Promise<HubAuth> {
  mkdirSync(dirname(config.dbPath), { recursive: true })
  const database = new DatabaseSync(config.dbPath)
  database.exec('PRAGMA journal_mode = WAL;')
  const auth = buildAuth(config, database)
  const { runMigrations } = await getMigrations(auth.options)
  await runMigrations()
  const provider = config.sso ? ssoProvider(config.sso) : null
  // The IdP-role mode's epoch is recorded on EVERY boot, off included, so off → on is a
  // new activation (./idp-roles.ts).
  const identity =
    provider?.roleMode === 'idp' && provider.idpRoles
      ? idpConfigIdentity(provider, provider.idpRoles)
      : null
  const recorded = recordIdpActivation(database, identity)
  // Every request of this process is fenced against the persisted mode (idp-roles.ts).
  setIdpModeFence(auth, { db: database, identity, epoch: recorded.epoch })
  if (recorded.activated) {
    for (const { id, role } of recorded.invalidated) {
      auditIdp({
        event: 'idp_roles.activation',
        service: IDP_AUDIT_SERVICE,
        actor: 'operator',
        subject: id,
        source: 'activation',
        previousGrants: [role],
        newGrants: [],
        reason: 'activated'
      })
    }
  }
  if (config.sso && provider?.roleMode === 'idp') {
    const activation = readIdpActivation(database)
    if (!activation) throw new Error('[hub-auth] IdP-role activation was not recorded')
    setIdpRoles(
      auth,
      createIdpRoles({
        db: database,
        cfg: config.sso,
        getContext: async () => (await auth.$context) as never,
        activation,
        invalidated: recorded.invalidated.map((u) => u.id)
      })
    )
  } else if (provider?.roleMode === 'entra-app-roles') {
    await demoteNonEntraAdmins(auth)
  } else {
    await ensureFirstAdmin(auth)
  }
  return auth
}
