import { runWithRequestAbort } from '@slayzone/platform/request-abort'
import { initTRPC, TRPCError } from '@trpc/server'
import {
  peerAddress,
  runWithSecurityContext,
  securityEvent,
  type SecurityContext
} from '@slayzone/platform/security-log'
import {
  assertHubLocalExecEnabled,
  isHubSwitchedOffError
} from '@slayzone/platform/hub-switch-refusal'
import { isUnsafePathError } from '@slayzone/platform/safe-path'
import {
  COMPUTER_REFUSED,
  isComputerRefusal,
  PathScopeRequiredError,
  UnknownScopeError
} from '@slayzone/platform/path-scope'
import {
  COMPUTER_FRAME_TOO_LARGE,
  isComputerFrameTooLarge
} from '@slayzone/platform/computer-frame-limit'
import type { TrpcContext } from './context'
import { getAuthGate } from './auth-gate'
import { trpcTransformer } from './trpc-transformer'
import { ADMIN_ONLY, roleAllows } from './access-class'
import { adminOnlyTrpcError, isAdminOnlyError } from './admin-gate'
import { registeredAppCodes } from './app-codes'
import {
  AUTH_REQUIRED,
  AUTH_UNAVAILABLE,
  SESSION_ENDED,
  SIGNED_OUT,
  SignInRefusal,
  signInRefusalCode
} from './connection-auth'
import { assertClientApiServed, isClientTooOldError } from './client-api-gate'
import { CLIENT_TOO_OLD } from './api-version'
import { procedurePolicy, registeredProcedurePolicy } from './procedure-policy'

const t = initTRPC.context<TrpcContext>().create({
  // superjson on the wire; responses skip superjson's walk when they are plain
  // JSON data (byte-identical output) — see trpc-transformer.ts.
  transformer: trpcTransformer,
  // A hub-switch refusal carries its stable code (`HUB_PROCESSES_DISABLED`, …) to the
  // client as `data.appCode`; every other error keeps its shape exactly.
  errorFormatter: ({ shape, error }) => ({
    ...shape,
    data: {
      ...shape.data,
      ...(isHubSwitchedOffError(error.cause) ? { appCode: error.cause.code } : {}),
      // A role refusal (T-15) carries `ADMIN_ONLY` the same way.
      ...(isAdminOnlyError(error.cause) ? { appCode: ADMIN_ONLY } : {}),
      // A client older than this hub serves (client-api-gate.ts): `CLIENT_TOO_OLD`.
      ...(isClientTooOldError(error.cause) ? { appCode: CLIENT_TOO_OLD } : {}),
      // An id refused as a path segment (T-104): `INVALID_ID` / `PATH_OUTSIDE_BASE`.
      ...(isUnsafePathError(error.cause) ? { appCode: error.cause.code } : {}),
      // A computer's refusal by its own policy (its path jail, T-27): `COMPUTER_REFUSED`.
      ...(isComputerRefusal(error.cause) ? { appCode: COMPUTER_REFUSED } : {}),
      // A frame over the computer link limit (`frameTooLarge`): `COMPUTER_FRAME_TOO_LARGE`.
      ...(isComputerFrameTooLarge(error.cause) ? { appCode: COMPUTER_FRAME_TOO_LARGE } : {}),
      // A domain's own refusal, registered by the module defining its error (see
      // app-codes.ts) — e.g. a refused join-token mint (T-20, `@slayzone/api`'s
      // join-token-policy.ts): `JOIN_TOKEN_OWNER_REQUIRED`, `…_TTL_TOO_LONG`, ….
      ...registeredAppCodes(error.cause),
      // Why a call was refused for sign-in (connection-auth.ts).
      ...(signInRefusalCode(error.cause) ? { appCode: signInRefusalCode(error.cause) } : {})
    }
  })
})

export const router = t.router
export const middleware = t.middleware
export const mergeRouters = t.mergeRouters

/**
 * Who is calling, for the audit lines this call writes (T-03). Runs first, so the
 * gate refusals below and every hub → computer call the procedure makes further
 * down (`computer.pty.spawn`, …) carry the caller's user id, peer address and
 * procedure path. A no-op for behavior: it only sets the async context.
 */
const securityContext = t.middleware(async ({ ctx, next, path, type, signal }) => {
  const sc: SecurityContext = {
    actor: ctx.principal?.userId ?? null,
    ip: peerAddress(ctx.req),
    route: `trpc ${path}`
  }
  const result = await runWithRequestAbort(signal, () => runWithSecurityContext(sc, () => next()))
  // A subscription's body runs LATER — when it is subscribed to, or each time its
  // generator is pulled — outside the scope above, i.e. with no caller: its requests
  // to computers then passed the gateway's owner check as the hub's own work (K7).
  // Carry the caller into it.
  if (type === 'subscription' && result.ok) {
    return { ...result, data: withSecurityContext(sc, result.data, signal) }
  }
  return result
})

/**
 * `data` (a subscription's observable or async iterable) with its body run inside
 * `sc`: the observable's subscribe function, each `next()` of the iterator. Work the
 * body starts from there inherits it (AsyncLocalStorage follows promises).
 */
function withSecurityContext(sc: SecurityContext, data: unknown, signal?: AbortSignal): unknown {
  const withinRequest = <T>(action: () => T) =>
    runWithRequestAbort(signal, () => runWithSecurityContext(sc, action))
  // An observable is what tRPC itself takes for one (`isObservable`): an object with
  // `subscribe`. Recognised and rebuilt here without `@trpc/server/observable`, whose
  // second module copy upset unrelated module graphs in tests (the xterm addon's
  // data inflate failed after it loaded).
  if (typeof data === 'object' && data !== null && 'subscribe' in data) {
    const inner = data as {
      subscribe: (observer: unknown) => { unsubscribe: () => void }
    }
    type Op = (prev: unknown) => unknown
    const wrapped = {
      subscribe: (observer: unknown) => withinRequest(() => inner.subscribe(observer)),
      pipe: (...ops: Op[]): unknown => ops.reduce((prev: unknown, op) => op(prev), wrapped)
    }
    return wrapped
  }
  if (data && typeof (data as AsyncIterable<unknown>)[Symbol.asyncIterator] === 'function') {
    const inner = data as AsyncIterable<unknown>
    return {
      [Symbol.asyncIterator]() {
        const it = withinRequest(() => inner[Symbol.asyncIterator]())
        const within = <A extends unknown[], R>(fn: ((...a: A) => R) | undefined) =>
          fn ? (...a: A) => withinRequest(() => fn.apply(it, a)) : undefined
        return {
          next: within(it.next)!,
          ...(it.return ? { return: within(it.return) } : {}),
          ...(it.throw ? { throw: within(it.throw) } : {})
        }
      }
    }
  }
  return data
}

/** The error a connection whose principal no longer stands gets (operation or output). */
function notLiveError(): TRPCError {
  const message = 'session no longer valid; sign in again'
  return new TRPCError({
    code: 'UNAUTHORIZED',
    message,
    cause: new SignInRefusal(SESSION_ENDED, message)
  })
}

/**
 * `data` (a subscription's observable or async iterable) that delivers nothing once
 * `live()` turns false: every output is checked first, synchronously; a failed check ends
 * the subscription with UNAUTHORIZED instead of delivering.
 */
function withLiveness(live: () => boolean, data: unknown): unknown {
  if (typeof data === 'object' && data !== null && 'subscribe' in data) {
    const inner = data as {
      subscribe: (observer: {
        next: (v: unknown) => void
        error: (e: unknown) => void
        complete: () => void
      }) => { unsubscribe: () => void }
    }
    type Op = (prev: unknown) => unknown
    const wrapped = {
      subscribe: (observer: {
        next: (v: unknown) => void
        error: (e: unknown) => void
        complete: () => void
      }) => {
        let ended = false
        let sub: { unsubscribe: () => void } | null = null
        const stop = (): void => {
          if (ended) return
          ended = true
          sub?.unsubscribe()
          observer.error(notLiveError())
        }
        sub = inner.subscribe({
          next: (v) => {
            if (ended) return
            if (!live()) return stop()
            observer.next(v)
          },
          error: (e) => !ended && observer.error(e),
          complete: () => !ended && observer.complete()
        })
        if (ended) sub.unsubscribe()
        return { unsubscribe: () => ((ended = true), sub?.unsubscribe()) }
      },
      pipe: (...ops: Op[]): unknown => ops.reduce((prev: unknown, op) => op(prev), wrapped)
    }
    return wrapped
  }
  if (data && typeof (data as AsyncIterable<unknown>)[Symbol.asyncIterator] === 'function') {
    const inner = data as AsyncIterable<unknown>
    return {
      [Symbol.asyncIterator]() {
        const it = inner[Symbol.asyncIterator]()
        return {
          async next(...a: [] | [unknown]) {
            const r = await it.next(...a)
            if (!r.done && !live()) {
              await it.return?.()
              throw notLiveError()
            }
            return r
          },
          ...(it.return ? { return: (v?: unknown) => it.return!(v) } : {}),
          ...(it.throw ? { throw: (e?: unknown) => it.throw!(e) } : {})
        }
      }
    }
  }
  return data
}

/**
 * Liveness gate: on a connection whose context carries `principalLive` (the hub, for an
 * authenticated socket), the principal is re-checked SYNCHRONOUSLY from persisted state
 * before the operation — and, for a subscription, before every output. A failure is
 * UNAUTHORIZED at once; nothing waits on a network refresh while the cached principal
 * keeps working. No `principalLive` (every other host, login off): a pass-through.
 */
/**
 * Client API gate (client-api-gate.ts): a client older than this hub serves is refused
 * before anything else runs, so what it hears is "update SlayZone", not whatever the
 * newer procedure would make of its older request. Inert while `MIN_CLIENT_API` is 0.
 */
const clientApiGate = t.middleware(({ ctx, next }) => {
  assertClientApiServed(ctx.req)
  return next()
})

const livenessGate = t.middleware(async ({ ctx, next, path, type }) => {
  const live = ctx.principalLive
  if (!ctx.principal || !live) return next()
  if (!live()) {
    auditDenied(path, { reason: 'principal_not_live' })
    throw notLiveError()
  }
  const result = await next()
  if (type === 'subscription' && result.ok)
    return { ...result, data: withLiveness(live, result.data) }
  return result
})

/** One `authz.denied` line for a gate refusal; actor/ip/route come from the context. */
function auditDenied(path: string, detail: Record<string, unknown>): void {
  securityEvent({
    event: 'authz.denied',
    outcome: 'denied',
    targetKind: 'procedure',
    targetId: path,
    detail
  })
}

/**
 * Multi-hub auth gate. On a hub that enforces auth (`getAuthGate()` true — set
 * when the hub requires login, `SLAYZONE_HUB_REQUIRE_LOGIN=1`), a connection with no
 * verified principal is rejected UNAUTHORIZED. When the gate is off (login not
 * required — the default, and the desktop app's hub), this is a straight pass-through, so every
 * existing procedure is byte-identical to the pre-auth server.
 *
 * The connection is still ACCEPTED at the socket level (see createContext) so
 * the client can reach the open `hub.describe` to discover that login is
 * required; only gated procedures 401.
 */
const authGate = t.middleware(({ ctx, next, path }) => {
  if (getAuthGate() && !ctx.principal) {
    const refusal = signInRefusalOf(ctx.connectionAuth)
    auditDenied(path, { reason: 'unauthenticated', credential: ctx.connectionAuth ?? 'none' })
    // A refused credential: the hub's socket context may close this socket (once the
    // refusal below is on its way) for a client that asked for it.
    if (ctx.connectionAuth === 'refused') ctx.onAuthRefused?.()
    throw new TRPCError({ code: 'UNAUTHORIZED', message: refusal.message, cause: refusal })
  }
  return next()
})

/** What a call on a socket without a principal is told (connection-auth.ts). */
function signInRefusalOf(connectionAuth: TrpcContext['connectionAuth']): SignInRefusal {
  if (connectionAuth === 'refused')
    return new SignInRefusal(SIGNED_OUT, 'signed out of this hub; sign in again')
  if (connectionAuth === 'unavailable')
    return new SignInRefusal(AUTH_UNAVAILABLE, 'hub could not check the sign-in yet; retrying')
  return new SignInRefusal(AUTH_REQUIRED, 'hub requires authentication')
}

/**
 * Capability scope gate — see `@slayzone/transport/scopes` for the full design; the
 * table is reached through the registered policy (`procedure-policy.ts`). Chained AFTER
 * `authGate`, so by the time this runs on an enforcing hub, `ctx.principal` is
 * already guaranteed non-null (a null principal already 401'd above).
 *
 * INERT WHEN THE AUTH GATE ITSELF IS OFF — same short-circuit `authGate` uses,
 * checked FIRST and independently of `ctx.principal`. This is what keeps a
 * local/supervised/e2e hub byte-identical to before scopes existed: no
 * principal, no scopes, no check, full router reachable exactly as today.
 *
 * A `full`-scoped principal (every existing client: desktop, CLI, a co-located
 * `slay` using the bootstrap-owner token) is admitted for EVERY path —
 * `isPathAllowed` short-circuits on `full` before consulting `SCOPE_POLICY` at
 * all, so this is the second byte-identical guarantee for anything that isn't
 * a brand-new scoped session.
 *
 * An UNCLASSIFIED path (not in `SCOPE_POLICY`) is refused even for a scoped
 * principal that would otherwise qualify — `scopes.test.ts` asserts no live
 * path is ever in that state, but the runtime fail-closed exists independently
 * of that test passing.
 */
const scopeGate = t.middleware(({ ctx, next, path }) => {
  if (!getAuthGate()) return next()
  const scopes = ctx.principal?.scopes ?? []
  if (!procedurePolicy().scopeAllows(scopes, path)) {
    auditDenied(path, { reason: 'scope', scopes })
    throw new TRPCError({ code: 'FORBIDDEN', message: `insufficient scope for ${path}` })
  }
  return next()
})

/**
 * Account-role gate (T-15) — see `access-class.ts`; the table (`@slayzone/api`'s
 * `admin-policy.ts`) is reached through the registered policy. A non-admin account calling an
 * `admin` procedure (or an unclassified one: fail closed) gets FORBIDDEN with
 * `data.appCode: 'ADMIN_ONLY'` and one `authz.denied` line.
 *
 * Inert when the auth gate is off, exactly like the scope gate: the desktop app's
 * own hub (`SLAYZONE_HUB_REQUIRE_LOGIN=0`) has no principal and no role, so it keeps
 * full access. On an enforcing hub `authGate` already refused a null principal.
 *
 * Runs before the scope gate: both refuse with FORBIDDEN, and either order admits
 * exactly the calls that pass both.
 */
const adminGate = t.middleware(({ ctx, next, path }) => {
  if (!getAuthGate()) return next()
  if (!roleAllows(procedurePolicy().adminClassOf(path), ctx.principal?.role ?? 'user')) {
    throw adminOnlyTrpcError(path)
  }
  return next()
})

/**
 * Owner gate (T-17) — the decision is `@slayzone/api`'s `owner-gate.ts`, reached
 * through the registered policy. On a hub with login, every id a `user` procedure's
 * input names must belong to the caller (else NOT_FOUND + one `authz.denied` line),
 * and lists and subscriptions are cut to the caller's rows. Inert when the auth gate
 * is off, like the gates above.
 */
const ownerGate = t.middleware(async ({ ctx, next, path, type, getRawInput }) => {
  const filter = getAuthGate()
    ? await procedurePolicy().ownerCheck({ ctx, path, type, getRawInput })
    : null
  const result = await next()
  if (!filter || !result.ok) return result
  return { ...result, data: await filter(result.data) }
})

/**
 * Move lock — the decision is `@slayzone/api`'s `move-lock.ts`, through the registered
 * policy. A mutation that writes to a task being moved to another hub is refused
 * (PRECONDITION_FAILED), login or not: the task's rows are on their way out. The
 * move's own journal (`taskMoves.*`) is what runs the move, so it is never refused.
 */
const moveLockGate = t.middleware(async ({ ctx, next, path, type, getRawInput }) => {
  if (type === 'mutation' && !path.startsWith('taskMoves.')) {
    await registeredProcedurePolicy()?.moveLockCheck?.({ ctx, path, type, getRawInput })
  }
  return next()
})

/**
 * Work a hub switch turned off (`SLAYZONE_HUB_ENABLE_PROCESSES=0`, …) is refused by
 * a chokepoint deep in a domain, which audits and throws `HubSwitchedOffError`.
 * Surface it as FORBIDDEN with the same message wherever it was thrown, instead of
 * the INTERNAL_SERVER_ERROR an unknown throw becomes.
 */
const switchRefusal = t.middleware(async ({ next }) => {
  const result = await next()
  if (!result.ok && isHubSwitchedOffError(result.error.cause)) {
    throw new TRPCError({
      code: 'FORBIDDEN',
      message: result.error.cause.message,
      cause: result.error.cause
    })
  }
  return result
})

/**
 * An id that is not one plain path segment, or a path outside its base dir, is refused
 * deep in a domain (`@slayzone/platform/safe-path`, T-104) before any disk access.
 * Surface it as BAD_REQUEST with the same message, not INTERNAL_SERVER_ERROR.
 */
const unsafePathRefusal = t.middleware(async ({ next }) => {
  const result = await next()
  // A path-taking call that names no task or project (or one that does not exist):
  // its path scope is unknowable (`@slayzone/platform/path-scope`, §9 Phase 7b).
  if (!result.ok && result.error.cause instanceof PathScopeRequiredError) {
    throw new TRPCError({
      code: 'BAD_REQUEST',
      message: result.error.cause.message,
      cause: result.error.cause
    })
  }
  // Names a task or project this hub does not have (another hub's): NOT_FOUND, named.
  if (!result.ok && result.error.cause instanceof UnknownScopeError) {
    throw new TRPCError({
      code: 'NOT_FOUND',
      message: result.error.cause.message,
      cause: result.error.cause
    })
  }
  if (!result.ok && isUnsafePathError(result.error.cause)) {
    throw new TRPCError({
      code: 'BAD_REQUEST',
      message: result.error.cause.message,
      cause: result.error.cause
    })
  }
  return result
})

/**
 * A computer refused the request by its own policy — its path jail refused a folder
 * (outside the task's or project's folders and every folder the user declared, a
 * link out of the machine bound, its own state) — answered as CONFLICT with the
 * computer's message (B3): the caller can pick another folder. Not the
 * INTERNAL_SERVER_ERROR an unknown throw becomes.
 */
const computerRefusal = t.middleware(async ({ next }) => {
  const result = await next()
  if (!result.ok && isComputerRefusal(result.error.cause)) {
    throw new TRPCError({
      code: 'CONFLICT',
      message: result.error.cause.message,
      cause: result.error.cause
    })
  }
  return result
})

/**
 * A frame over the computer link limit — a computer's reply (or this hub's request)
 * the protocol refused to send so the connection survived — answered as
 * PAYLOAD_TOO_LARGE (413) with the message naming the method and both sizes, not the
 * INTERNAL_SERVER_ERROR an unknown throw becomes. Not transient.
 */
const computerFrameTooLarge = t.middleware(async ({ next }) => {
  const result = await next()
  if (!result.ok && isComputerFrameTooLarge(result.error.cause)) {
    throw new TRPCError({
      code: 'PAYLOAD_TOO_LARGE',
      message: result.error.cause.message,
      cause: result.error.cause
    })
  }
  return result
})

/**
 * Default procedure — auth-gated on an authed hub, then role- and scope-gated. All app
 * routers use this, so both enforcements are automatic + fail-closed (a new
 * procedure is gated by default, and unclassified by default until someone
 * adds it to `SCOPE_POLICY` — see `@slayzone/api`'s `scopes.test.ts`).
 */
export const publicProcedure = t.procedure
  .use(securityContext)
  .use(clientApiGate)
  .use(livenessGate)
  .use(authGate)
  .use(adminGate)
  .use(scopeGate)
  .use(ownerGate)
  .use(moveLockGate)
  .use(switchRefusal)
  .use(unsafePathRefusal)
  .use(computerRefusal)
  .use(computerFrameTooLarge)

/**
 * A procedure that works on the hub's OWN disk — git, `gh` probes, the OS opener,
 * project files — with no computer route (the git panel today). Refused up front,
 * with the same FORBIDDEN + `NO_COMPUTER_CONNECTED` a refusal deeper down gets, when
 * `SLAYZONE_HUB_ENABLE_PROCESSES=0` (T-06): such a hub never touches project data.
 * Up front because several of these helpers swallow errors into a default (`false`,
 * `[]`), which would hide the refusal from the client. The exec seams refuse too, so
 * a caller that skips this gate still spawns nothing.
 */
export const hubLocalProcedure = publicProcedure.use(({ next, path }) => {
  assertHubLocalExecEnabled({ op: path })
  return next()
})

/**
 * Ungated procedure for pre-auth discovery ONLY (`hub.describe`) — the client
 * must reach it to learn a hub `authRequired`, before it has a token. Use
 * sparingly; anything reachable here is exposed on an authed hub without a
 * principal.
 */
export const openProcedure = t.procedure.use(securityContext)
