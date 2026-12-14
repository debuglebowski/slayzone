import type { IncomingHttpHeaders } from 'node:http'
import { fromNodeHeaders } from 'better-auth/node'
import type { RequestHandler, Response } from 'express'
import type { HubAuthContext, ComputerPrincipal } from '../shared/types'
import { isDisabled, readRole } from './account'
import type { HubAuth } from './auth'
import { findComputerServiceUserId } from './computer-keys'
import {
  bindingHoldsFor,
  type IdpAuthorization,
  idpModeFenceOk,
  idpRolesOf,
  type SessionBinding
} from './idp-roles'

/** Header computers present their API key in (mirrors the apiKey plugin default). */
export const API_KEY_HEADER = 'x-api-key'

function toWebHeaders(headers: Headers | IncomingHttpHeaders): Headers {
  return headers instanceof Headers ? headers : fromNodeHeaders(headers)
}

/**
 * Why a credential did not verify:
 *   - `invalid`: it does not stand for an account now and will not by itself — no such
 *     session (expired, signed out, revoked), a disabled account, a session from another
 *     activation epoch, or the IdP refused the account. The person must sign in again.
 *   - `unavailable`: it could not be checked right now — the session store threw, or the
 *     IdP gate failed internally or lost a race to a newer sign-in. Asking again later
 *     may succeed.
 */
export type SessionVerifyFailure = 'invalid' | 'unavailable'

export type SessionVerifyResult =
  | { ok: true; context: HubAuthContext }
  | { ok: false; failure: SessionVerifyFailure }

/**
 * Which {@link SessionVerifyFailure} an IdP-gate refusal is. Every reason but two is a
 * verdict on the account (and the gate already revoked what it had to). `error` (the
 * gate itself failed: storage, a thrown callback) and `superseded` (a newer sign-in won
 * the race; this session was not judged) say nothing about it.
 */
export function idpRefusalKind(
  reason: Extract<IdpAuthorization, { ok: false }>['reason']
): SessionVerifyFailure {
  return reason === 'error' || reason === 'superseded' ? 'unavailable' : 'invalid'
}

/**
 * {@link verifySession}, saying WHY a credential did not verify
 * ({@link SessionVerifyFailure}). Never throws: a throw from the session store is
 * `unavailable`.
 */
export async function verifySessionResult(
  auth: HubAuth,
  headers: Headers | IncomingHttpHeaders,
  opts: {
    /** Never renew the session's expiry (better-auth renews one used near its end). */
    disableRefresh?: boolean
  } = {}
): Promise<SessionVerifyResult> {
  try {
    return await verifySessionDetailed(auth, headers, opts)
  } catch {
    return { ok: false, failure: 'unavailable' }
  }
}

/**
 * Plain session verify usable outside express. Resolves a session from
 * request headers — session cookie or `Authorization: Bearer <token>` (bearer
 * plugin). Returns null when there is no valid session, or when its account is
 * disabled: disabling revokes the account's sessions, and this refuses one that
 * exists anyway (see account.ts). Throws what the session store throws
 * ({@link verifySessionResult} tells the two apart).
 *
 * IdP-role mode (./idp-roles.ts): also null unless the session belongs to the current
 * activation epoch and the account's role evidence is fresh — revalidated at the issuer
 * inline when due. The role returned is the freshly proven one. Every human bearer
 * (REST, `/trpc`, CLI, desktop, iOS app) and cookie passes here.
 */
export async function verifySession(
  auth: HubAuth,
  headers: Headers | IncomingHttpHeaders,
  opts: {
    /** Never renew the session's expiry (better-auth renews one used near its end). */
    disableRefresh?: boolean
  } = {}
): Promise<HubAuthContext | null> {
  const result = await verifySessionDetailed(auth, headers, opts)
  return result.ok ? result.context : null
}

/** The one implementation behind both verifies; throws what the session store throws. */
async function verifySessionDetailed(
  auth: HubAuth,
  headers: Headers | IncomingHttpHeaders,
  opts: { disableRefresh?: boolean }
): Promise<SessionVerifyResult> {
  const invalid = { ok: false, failure: 'invalid' } as const
  const result = await auth.api.getSession({
    headers: toWebHeaders(headers),
    ...(opts.disableRefresh ? { query: { disableRefresh: true } } : {})
  })
  if (!result) return invalid
  const user = result.user as typeof result.user & Record<string, unknown>
  if (isDisabled(user)) return invalid
  let role = readRole(user.role)
  const idp = idpRolesOf(auth)
  // A process whose view of the mode is not the persisted one (still running with it
  // off after another boot turned it on, or an older config) authorizes nobody.
  if (!idp && !idpModeFenceOk(auth)) return invalid
  if (idp) {
    const epoch = (result.session as Record<string, unknown>).idpEpoch
    const verdict = await idp.authorize(user.id, {
      createdAtMs: new Date(result.session.createdAt).getTime(),
      epoch: typeof epoch === 'number' ? epoch : null
    })
    if (!verdict.ok) return { ok: false, failure: idpRefusalKind(verdict.reason) }
    role = verdict.role
  }
  const orgId = (result.session.activeOrganizationId as string | null | undefined) ?? null
  return { ok: true, context: { userId: user.id, role, orgId, session: result.session } }
}

/**
 * The synchronous per-operation check of an already-verified session (open `/trpc`
 * sockets: every operation, every subscription output). Storage only, never a network
 * call. Mode off: this process's view of the mode must still be the persisted one, and
 * the account must exist and not be disabled. Mode on: the runtime's `liveNow`.
 */
export function idpSessionLiveNow(auth: HubAuth, userId: string, session: SessionBinding): boolean {
  try {
    const idp = idpRolesOf(auth)
    if (idp) return idp.liveNow(userId, session)
    return idpModeFenceOk(auth) && bindingHoldsFor(auth, userId, session)
  } catch {
    return false
  }
}

/**
 * The IdP-role gate for a human acted for WITHOUT a session of theirs (the hub's task
 * CLI relay: a computer's credential acting as its owner). Mode off: `{ ok: true }` with
 * no role, unless this process's view of the mode is not the persisted one.
 */
export async function authorizeDelegatedHuman(
  auth: HubAuth,
  userId: string
): Promise<IdpAuthorization | { ok: true; role: null }> {
  const idp = idpRolesOf(auth)
  if (!idp) return idpModeFenceOk(auth) ? { ok: true, role: null } : { ok: false, reason: 'epoch' }
  return idp.authorizeAccount(userId)
}

/**
 * The IdP-role gate for a session that lives OUTSIDE hub-auth (the hub's web sessions):
 * created at `createdAtMs` (Unix ms). Mode off: `{ ok: true }` with no role (the caller
 * keeps the stored one).
 */
export async function authorizeExternalSession(
  auth: HubAuth,
  userId: string,
  createdAtMs: number
): Promise<IdpAuthorization | { ok: true; role: null }> {
  const idp = idpRolesOf(auth)
  if (!idp) return idpModeFenceOk(auth) ? { ok: true, role: null } : { ok: false, reason: 'epoch' }
  return idp.authorize(userId, { createdAtMs })
}

function readComputerId(metadata: unknown): string | null {
  let parsed = metadata
  if (typeof parsed === 'string') {
    try {
      parsed = JSON.parse(parsed)
    } catch {
      return null
    }
  }
  if (parsed === null || typeof parsed !== 'object') return null
  const computerId = (parsed as Record<string, unknown>).computerId
  return typeof computerId === 'string' && computerId.length > 0 ? computerId : null
}

/**
 * Plain API-key verify usable outside express. Valid only for keys minted by
 * `mintComputerApiKey` (i.e. carrying `{ computerId }` metadata AND owned by the
 * computer service user). Returns null for unknown, revoked, expired, or
 * non-computer keys.
 *
 * WHY THE `referenceId` CHECK IS LOAD-BEARING (privilege escalation, fixed here):
 * better-auth's apiKey plugin mounts `POST /api/auth/api-key/create` under
 * `/api/auth/`, which the hub's bearer gate exempts by necessity (a token-less
 * client must be able to reach sign-in). That endpoint accepts a SESSION-
 * authenticated request and — because the hub sets `enableMetadata: true` —
 * arbitrary `metadata`. Resolving computer identity from `metadata.computerId`
 * alone therefore let ANY account holder mint a credential that authenticates on
 * `/computers` as ANY computer, including one owned by another user. Computers
 * execute arbitrary code, so that is remote code execution in a victim's OS
 * account — the exact thing `computers/server/visibility.ts` enforces in the
 * store, bypassed because this path never reaches a router.
 *
 * Keys minted through `mintComputerApiKey` pass `userId: <service user>`, which
 * the plugin stores as `referenceId`. A key minted through the client endpoint
 * gets `referenceId = session.user.id` and can never match. Metadata is
 * attacker-controlled; `referenceId` is not.
 */
export async function verifyComputerApiKey(
  auth: HubAuth,
  key: string
): Promise<ComputerPrincipal | null> {
  const result = await auth.api.verifyApiKey({ body: { key } })
  if (!result.valid || !result.key) return null
  const computerId = readComputerId(result.key.metadata)
  if (!computerId) return null
  // Fail closed: no service user ⇒ no key was ever minted by us ⇒ nothing valid.
  const serviceUserId = await findComputerServiceUserId(auth)
  if (!serviceUserId || result.key.referenceId !== serviceUserId) return null
  return { computerId, keyId: result.key.id }
}

/**
 * Express middleware factory: rejects with 401 unless the request carries a
 * valid session (cookie or bearer token). On success the context is attached
 * as `res.locals.hubAuth` (read it via `getHubAuthContext`).
 */
export function requireSession(auth: HubAuth): RequestHandler {
  return async (req, res, next) => {
    try {
      const context = await verifySession(auth, req.headers)
      if (!context) {
        res.status(401).json({ error: 'Unauthorized' })
        return
      }
      res.locals.hubAuth = context
      next()
    } catch (error) {
      next(error)
    }
  }
}

/**
 * Express middleware factory: rejects with 401 unless the request carries a
 * valid computer API key in the `x-api-key` header. On success the principal is
 * attached as `res.locals.computer` (read it via `getComputerPrincipal`).
 */
export function requireApiKey(auth: HubAuth): RequestHandler {
  return async (req, res, next) => {
    try {
      const header = req.headers[API_KEY_HEADER]
      const key = Array.isArray(header) ? header[0] : header
      if (!key) {
        res.status(401).json({ error: 'Missing API key' })
        return
      }
      const principal = await verifyComputerApiKey(auth, key)
      if (!principal) {
        res.status(401).json({ error: 'Invalid API key' })
        return
      }
      res.locals.computer = principal
      next()
    } catch (error) {
      next(error)
    }
  }
}

/** Typed accessor for the context `requireSession` attached. */
export function getHubAuthContext(res: Response): HubAuthContext | null {
  return (res.locals.hubAuth as HubAuthContext | undefined) ?? null
}

/** Typed accessor for the principal `requireApiKey` attached. */
export function getComputerPrincipal(res: Response): ComputerPrincipal | null {
  return (res.locals.computer as ComputerPrincipal | undefined) ?? null
}
