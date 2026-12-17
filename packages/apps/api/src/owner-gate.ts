/**
 * The runtime half of the tRPC owner checks (T-17): the classification is
 * `owner-policy.ts`, the decision `access.ts`, and the middleware that calls these two
 * functions is `ownerGate` in `trpc.ts` (kept there, like the other gates, so this
 * module does not import the tRPC instance).
 *
 *   before the handler  every id the input names must be accessible. One that is not —
 *                       someone else's, missing, or ownerless — answers NOT_FOUND
 *                       (never FORBIDDEN: a refusal must not say the thing exists)
 *                       with one `authz.denied` line, reason `not_owner`.
 *   after the handler   a list is cut to what the caller may access; a subscription's
 *                       observable is wrapped so each event is decided on the server.
 *
 * Inert without login (`getAuthGate()` false — the desktop app's hub): returns before
 * reading the policy, so every procedure there is byte-identical to before.
 *
 * `user` AND `admin` procedures are owner questions (T-106): the admin role decides
 * who may manage, never whose content (O-6), so an admin procedure that names a
 * project's automation is decided like any other id. Only `open` ones pass. A procedure
 * with no owner rule — one T-15 never classified included — is REFUSED here, so one
 * added without a decision fails closed at runtime as well as in `owner-policy.test.ts`.
 *
 * @module api/owner-gate
 */
import { TRPCError } from '@trpc/server'
import { isObservable, observable, type Observable } from '@trpc/server/observable'
import { getSlayzoneHomeDir, type SlayzoneDb } from '@slayzone/platform'
import { recordDiagnosticEvent } from '@slayzone/diagnostics/server'
import type { DiagnosticEvent } from '@slayzone/diagnostics/shared'
import { securityEvent } from '@slayzone/platform/security-log'
import { roleAtLeast } from '@slayzone/projects/server'
import {
  createAccessScope,
  hubStateRoots,
  isPathKind,
  requestComputerOf,
  type AccessRequest,
  type AccessRole,
  type AccessScope,
  type OwnedResource
} from './access'
import { TRPC_ADMIN_POLICY } from './admin-policy'
import { getAuthGate, type TrpcContext } from '@slayzone/trpc-server'
import {
  DROP,
  TRPC_OWNER_POLICY,
  hasOneOf,
  isOwnerQuestion,
  resourcesIn,
  type EventFilter,
  type OwnerRule,
  type StreamState
} from './owner-policy'

/** How long a live stream reuses a decision (see `AccessScopeOptions.ttlMs`). */
export const STREAM_DECISION_TTL_MS = 5_000

/** The facts `canAccess` needs, from a tRPC context. */
export function accessRequestOf(ctx: Pick<TrpcContext, 'principal' | 'dataRoot'>): AccessRequest {
  return {
    authRequired: getAuthGate(),
    principal: ctx.principal ? { userId: ctx.principal.userId } : null,
    hubRoots: hubStateRoots([ctx.dataRoot, getSlayzoneHomeDir()])
  }
}

/**
 * For a handler that aggregates (sums over rows) and so must scope its query itself:
 * the ids of the projects the caller OWNS, or null when nothing is restricted (no
 * login). Owned, not shared: an aggregate over a shared project would count tasks and
 * agent runs the caller may not see (T-100). See `SCOPED_IN_HANDLER` in owner-policy.ts.
 */
export function ownedProjectIds(
  ctx: Pick<TrpcContext, 'db' | 'principal' | 'dataRoot'>
): Promise<string[] | null> {
  return createAccessScope(ctx.db, accessRequestOf(ctx)).ownedProjectIds()
}

/** The cause of an owner refusal. Never surfaced to the client (no `appCode`): the
 *  wire shows a plain NOT_FOUND. In-process callers and tests can tell it apart. */
export class NotOwnedError extends Error {
  constructor(readonly target: string) {
    super('Not found')
    this.name = 'NotOwnedError'
  }
}

export function isNotOwnedError(err: unknown): err is NotOwnedError {
  return err instanceof Error && err.name === 'NotOwnedError'
}

function refuse(
  path: string,
  reason: 'not_owner' | 'ownerless' | 'owner_unclassified' | 'insufficient_role',
  resource?: OwnedResource
): TRPCError {
  securityEvent({
    event: 'authz.denied',
    outcome: 'denied',
    targetKind: 'procedure',
    targetId: path,
    detail: {
      reason,
      ...(resource ? { resource: resource.kind } : {}),
      // A path can carry a user's directory names; the kind is enough there.
      ...(resource && !isPathKind(resource.kind) ? { resourceId: resource.id } : {})
    }
  })
  if (reason === 'owner_unclassified') {
    return new TRPCError({
      code: 'FORBIDDEN',
      message: `${path} has no owner rule (owner-policy.ts)`
    })
  }
  // The caller can see it (a member, a grantee) — saying so reveals nothing.
  if (reason === 'insufficient_role') {
    return new TRPCError({ code: 'FORBIDDEN', message: 'Your role does not allow this' })
  }
  return new TRPCError({ code: 'NOT_FOUND', message: 'Not found', cause: new NotOwnedError(path) })
}

/**
 * Terminal input's decisions, per socket (its principal, one object for a socket's
 * life) and named computer: reused like a live stream's (`STREAM_DECISION_TTL_MS`).
 * Every decision first catches up on access changes (`invalidateAccessCache`, and the
 * change log: a task reparented, moved or made private, a tab or session changed), so
 * a revoke takes effect on the next keystroke. Without the cache, every keystroke
 * asked the database who owns its session.
 */
interface MeteredScope {
  readonly scope: AccessScope
  /** Statements its DB has sent so far (over the scope's whole life). */
  readonly calls: () => number
}
const keystrokeScopes = new WeakMap<object, Map<string, MeteredScope>>()
function keystrokeScope(ctx: TrpcContext, computerId: string | null): MeteredScope | null {
  const principal = ctx.principal
  if (!principal) return null
  let scopes = keystrokeScopes.get(principal)
  if (!scopes) {
    scopes = new Map()
    keystrokeScopes.set(principal, scopes)
  }
  const key = computerId ?? ''
  let cached = scopes.get(key)
  if (!cached) {
    const meter = meteredDb(ctx.db)
    cached = {
      scope: createAccessScope(
        meter.db,
        { ...accessRequestOf(ctx), computerId },
        { ttlMs: STREAM_DECISION_TTL_MS }
      ),
      calls: meter.calls
    }
    scopes.set(key, cached)
  }
  return cached
}

export interface OwnerCheck {
  readonly rule: OwnerRule
  readonly scope: AccessScope
  readonly userId: string
  /** The procedure, for the slow-filter diagnostic. */
  readonly path?: string
  /** How many statements the scope has sent to the DB so far. */
  readonly dbCalls?: () => number
}

/**
 * The DB as a scope sees it, counting every statement sent to the SQLite worker (each
 * one a message every other request waits behind). A counter, nothing else: the calls
 * go through unchanged.
 */
export function meteredDb(db: SlayzoneDb): { db: SlayzoneDb; calls: () => number } {
  let calls = 0
  const metered: SlayzoneDb = {
    get: (sql, params) => (calls++, db.get(sql, params)),
    all: (sql, params) => (calls++, db.all(sql, params)),
    run: (sql, params) => (calls++, db.run(sql, params)),
    exec: (sql) => (calls++, db.exec(sql)),
    batchTxn: (ops) => (calls++, db.batchTxn(ops)),
    namedTxn: (name, params) => (calls++, db.namedTxn(name, params)),
    backup: (dest) => db.backup(dest),
    prepare: (sql) => db.prepare(sql),
    close: () => db.close()
  }
  return { db: metered, calls: () => calls }
}

/** An output filter slower than this leaves a diagnostic ({@link slowOwnerFilterEvent}). */
export const SLOW_OWNER_FILTER_MS = 100

/** How many rows a result holds: a list's length, or a record's lists and maps added up. */
function rowsIn(data: unknown): number {
  if (Array.isArray(data)) return data.length
  if (typeof data !== 'object' || data === null) return 0
  let n = 0
  for (const v of Object.values(data)) {
    if (Array.isArray(v)) n = Math.max(n, v.length)
    else if (typeof v === 'object' && v !== null) n = Math.max(n, Object.keys(v).length)
  }
  return n
}

/**
 * The diagnostic for an output filter that took `ms` (null: fast enough, nothing to
 * say). Its rows (the largest list in the result), the DB statements it sent, the time.
 */
export function slowOwnerFilterEvent(
  path: string,
  data: unknown,
  dbCalls: number,
  ms: number
):
  | (DiagnosticEvent & { payload: { path: string; rows: number; dbCalls: number; ms: number } })
  | null {
  if (ms < SLOW_OWNER_FILTER_MS) return null
  return {
    level: 'warn',
    source: 'server',
    event: 'owner_gate.slow_output_filter',
    message: path,
    payload: { path, rows: rowsIn(data), dbCalls, ms: Math.round(ms) }
  }
}

/**
 * Before the handler. Null when there is nothing to enforce: a hub without login, or
 * an `open` procedure. Throws the refusal.
 */
export async function checkOwnership(opts: {
  ctx: TrpcContext
  path: string
  type: 'query' | 'mutation' | 'subscription'
  getRawInput: () => Promise<unknown>
}): Promise<OwnerCheck | null> {
  if (!getAuthGate()) return null
  if (!isOwnerQuestion(TRPC_ADMIN_POLICY[opts.path])) return null
  const rule = TRPC_OWNER_POLICY[opts.path]
  if (!rule) throw refuse(opts.path, 'owner_unclassified')
  // The auth gate has already refused a call without a principal on this hub.
  const userId = opts.ctx.principal?.userId ?? ''
  const raw = rule.ids && rule.ids.length > 0 ? await opts.getRawInput() : undefined
  const computerId = requestComputerOf(raw)
  // A keystroke reuses its socket's scope: T5's invalidation (generation + change log,
  // caught up on every decision) revokes it on the next keystroke exactly as a stream's.
  const { scope, calls } =
    (rule.perKeystroke && opts.type !== 'subscription'
      ? keystrokeScope(opts.ctx, computerId)
      : null) ??
    (() => {
      const meter = meteredDb(opts.ctx.db)
      return {
        scope: createAccessScope(
          meter.db,
          // The computer the request names breaks a path tie between two owners (N4).
          { ...accessRequestOf(opts.ctx), computerId },
          opts.type === 'subscription' ? { ttlMs: STREAM_DECISION_TTL_MS } : {}
        ),
        calls: meter.calls
      }
    })()
  if (rule.ids && rule.ids.length > 0) {
    if (rule.needsOne && !hasOneOf(raw, rule.needsOne)) throw refuse(opts.path, 'ownerless')
    const need = needOf(rule, opts.type)
    for (const r of resourcesIn(raw, rule)) {
      const role = await scope.roleOf(r)
      if (role === null) throw refuse(opts.path, 'not_owner', r)
      if (!roleAtLeast(role, need)) throw refuse(opts.path, 'insufficient_role', r)
    }
  }
  return { rule, scope, userId, path: opts.path, dbCalls: calls }
}

/**
 * The role a procedure needs on every id it names (T-100): its rule's `need`, else a
 * query or subscription reads (`view`) and a mutation changes (`edit`). An owner
 * always has `manage`, so this only ever narrows what a member or grantee may do.
 */
export function needOf(rule: OwnerRule, type: 'query' | 'mutation' | 'subscription'): AccessRole {
  return rule.need ?? (type === 'mutation' ? 'edit' : 'view')
}

/** After the handler: the result the caller may see. */
export async function ownedResult(check: OwnerCheck, data: unknown): Promise<unknown> {
  if (check.rule.output) {
    const started = performance.now()
    const before = check.dbCalls?.() ?? 0
    const out = await check.rule.output(data, check.scope)
    const slow = slowOwnerFilterEvent(
      check.path ?? '',
      data,
      (check.dbCalls?.() ?? 0) - before,
      performance.now() - started
    )
    if (slow) recordDiagnosticEvent(slow)
    return out
  }
  if (check.rule.events) return filterStream(data, check.rule.events, check)
  return data
}

const isPromise = (v: unknown): v is Promise<unknown> =>
  typeof v === 'object' && v !== null && typeof (v as { then?: unknown }).then === 'function'

/**
 * Wrap a subscription's source so each event passes `filter`. Order is kept: an
 * event decided synchronously (a cached decision) goes straight through unless an
 * earlier one is still being decided, in which case it queues behind it. A filter
 * that throws drops the event (fail closed) rather than ending the stream.
 */
export function filterStream(source: unknown, filter: EventFilter, check: OwnerCheck): unknown {
  const state: StreamState = { scope: check.scope, userId: check.userId }
  if (isObservable(source))
    return filterObservable(source as Observable<unknown, unknown>, filter, state)
  if (source && typeof (source as AsyncIterable<unknown>)[Symbol.asyncIterator] === 'function') {
    return filterIterable(source as AsyncIterable<unknown>, filter, state)
  }
  return source
}

function filterObservable(
  source: Observable<unknown, unknown>,
  filter: EventFilter,
  state: StreamState
): Observable<unknown, unknown> {
  return observable((emit) => {
    let closed = false
    let tail: Promise<void> | null = null
    const deliver = (out: unknown): void => {
      if (!closed && out !== DROP) emit.next(out)
    }
    const decide = (event: unknown): unknown => {
      try {
        // Synchronously, inside the emitter's call: `byActor` reads who caused it.
        return filter(event, state)
      } catch {
        return DROP
      }
    }
    const queue = (work: () => unknown): void => {
      const run: Promise<void> = (tail ?? Promise.resolve())
        .then(work)
        .then(deliver, () => undefined)
      tail = run
      void run.then(() => {
        if (tail === run) tail = null
      })
    }
    const sub = source.subscribe({
      next(event) {
        const out = decide(event)
        if (tail === null && !isPromise(out)) return deliver(out)
        queue(() => out)
      },
      error(err) {
        queue(() => {
          if (!closed) emit.error(err)
          return DROP
        })
      },
      complete() {
        queue(() => {
          if (!closed) emit.complete()
          return DROP
        })
      }
    })
    return () => {
      closed = true
      sub.unsubscribe()
    }
  })
}

/** Async-iterable subscriptions (none today): the emitter's context is gone by the
 *  time a value is pulled, so `byActor` sees the subscriber's own — it then lets the
 *  signal through, which is the no-content side of that rule. */
async function* filterIterable(
  source: AsyncIterable<unknown>,
  filter: EventFilter,
  state: StreamState
): AsyncGenerator<unknown> {
  for await (const event of source) {
    let out: unknown
    try {
      out = await filter(event, state)
    } catch {
      out = DROP
    }
    if (out !== DROP) yield out
  }
}
