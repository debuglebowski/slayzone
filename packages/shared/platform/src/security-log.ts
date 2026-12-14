/**
 * Security audit events: one JSON object per line on stdout.
 *
 * WHY STDOUT. A hub runs as a service whose stdout a log agent ships (journald →
 * Azure Monitor Agent → Log Analytics on the Normain VM; `docker logs` elsewhere).
 * A line-delimited JSON record needs no parser config there and survives being
 * interleaved with the hub's free-text banner lines. Filter on `"type":"security"`.
 * The verbose file log (`apps/hub/src/log.ts`) is separate and unchanged; the
 * desktop app pipes its own hub's stdout into its log line by line, unparsed.
 *
 *   {"type":"security","ts":"2026-10-21T09:12:03.120Z","level":"warn",
 *    "event":"auth.signin","outcome":"failure","actor":null,"ip":"10.93.1.4",
 *    "targetKind":null,"targetId":null,"route":"POST /api/auth/sign-in/email",
 *    "detail":{"method":"password","reason":"INVALID_EMAIL_OR_PASSWORD"}}
 *
 * Every field is always present (null when unknown) so a log query sees one shape.
 * `ip` is the client address (`client-address.ts`, T-22): the TCP peer, or behind a
 * front end listed in `SLAYZONE_HUB_TRUSTED_PROXIES` the client it forwarded.
 *
 * WHAT NEVER GOES IN A LINE: passwords, tokens, cookies, secrets, prompts, terminal
 * bytes, file content, email addresses. Callers pass ids and short codes; `detail`
 * is filtered here as a second line of defence (see {@link SENSITIVE_KEY}) at any
 * depth, and every string is clipped. JSON escaping keeps a value from forging a
 * second line.
 *
 * NEVER THROWS, NEVER AWAITS. An audit line must not turn a sign-in or a pty spawn
 * into a failure: the call is synchronous, returns nothing, and swallows its own
 * errors — including a stdout that has gone away.
 *
 * ACTING USER. A call site deep in a domain (a hub → computer pty spawn) does not
 * know who asked. {@link runWithSecurityContext} carries `{ actor, ip, route }` from
 * the tRPC and REST entry points down the async chain (AsyncLocalStorage), and
 * {@link securityEvent} fills any field its caller leaves `undefined` from there.
 * An explicit `null` stays null.
 *
 * Lean leaf (node builtins and `client-address.ts` only), also the
 * `@slayzone/platform/security-log` subpath.
 *
 * @module platform/security-log
 */
import { AsyncLocalStorage } from 'node:async_hooks'
import { clientAddress } from './client-address'

/**
 * Every event name. A call site can only emit one of these, so the catalogue in
 * this list is the whole vocabulary a log query has to know.
 */
export const SECURITY_EVENTS = [
  // Sign-in and better-auth sessions (hub-auth `audit.ts`).
  'auth.signin',
  'auth.signout',
  'auth.password.change',
  'auth.session.create',
  'auth.session.revoke',
  /** A session row removed because it had expired — housekeeping, not a revocation. */
  'auth.session.expire',
  // Scoped browser sessions (`szw_`, hub `web-sessions.ts`).
  'auth.web_session.create',
  'auth.web_session.revoke',
  /** A gate refused a request: REST bearer gate, tRPC auth/scope gates, /trpc origin. */
  'authz.denied',
  /** A path two users both registered, asked for with no computer that tells them
   *  apart: refused to both (api access.ts, N4). Never carries the path. */
  'authz.path_tie',
  // Accounts (hub-auth `users.ts`). Accounts are disabled, never deleted.
  'user.create',
  'user.disable',
  'user.enable',
  /** Includes the boot-time first-admin promotion (`detail.reason: 'first_admin'`). */
  'user.role_change',
  'content.erase.started',
  'content.erase.completed',
  'content.erase.incomplete',
  'content.erase.computer-confirmed',
  // The IdP-role mode (hub-auth `idp-roles.ts`): the shared contract's audit events
  // (@normain/idp-role-contract `AuditEventName`), one name for every service. `detail`
  // is the contract's AuditEvent: service, actor, subject, source, previousGrants,
  // newGrants, reason — opaque ids and reason codes, never a token.
  /** A role taken from a verified sign-in. */
  'idp_roles.granted',
  /** No mapped role (or no fresh evidence): denied, sessions and credentials revoked. */
  'idp_roles.denied',
  /** A verified token refresh confirmed the role (changed or not). */
  'idp_roles.revalidated',
  /** An in-hub role change refused (409 ROLES_MANAGED_BY_IDP). */
  'idp_roles.local_change_refused',
  /** The mode was activated (or its role config changed): every human session and
   *  credential invalidated once. */
  'idp_roles.activation',
  // Computers: enrollment credentials and lifecycle.
  'computer.join_token.mint',
  'computer.join_token.redeem',
  'computer.enroll',
  'computer.hello',
  'computer.revoke',
  'computer.unrevoke',
  'computer.delete',
  /** Replaced by its successor (the same machine enrolled again); `detail.successorId`. */
  'computer.replace',
  'computer.disable',
  'computer.enable',
  'computer.rename',
  'computer.fault.retry',
  'computer.fault.discard',
  'computer.claim',
  'computer.visibility.set',
  /** T-16: at boot, projects with no owner (and the settings from before login) went
   *  to the first admin; `detail` carries the counts. */
  'project.owner.backfill',
  // Privileged hub → computer calls (computer-transport `hub-audit.ts`).
  'computer.pty.spawn',
  'computer.pty.kill',
  'computer.proc.spawn',
  'computer.proc.kill',
  'computer.fs.write',
  'computer.fs.delete',
  'computer.fs.rename',
  'computer.git',
  'computer.gh',
  'computer.allowed_roots.set',
  'computer.shutdown',
  /** A direct-link capability issued to a client (hub `direct-link.ts`). `detail`: the
   *  grant id, resource kind and id, TTL — never the token. */
  'computer.direct_grant',
  /** Direct-link capabilities revoked on one computer (`detail.reason`, `detail.grants`). */
  'computer.direct_revoke',
  'computer.direct_rtc_signal',
  /** A computer's direct-link listener refused a client by a flood limit (`denied`);
   *  at most one line per limit and address per minute. `detail.limit`, `detail.max`. */
  'computer.rate_limit',
  /** `denied`: a boot rule refused to start the hub (hub `boot-rules.ts`). `success`: a
   *  hub that requires login started; `detail.methods` = how it can be signed in to (T-10). */
  'hub.boot',
  /** A backup restore (apps/hub restore-swap.ts): `detail.phase` `staged` (an admin
   *  asked; the hub restarts to apply it), `applied` (swapped in at boot), `refused`
   *  (at boot the backup could not run: the old database was kept, `detail.error`). */
  'hub.restore',
  // Switch refusals (`hub-switch-refusal.ts`); `detail.op` names what was refused.
  /** T-04: a hub-local process, terminal or agent refused (`SLAYZONE_HUB_ENABLE_PROCESSES=0`). */
  'hub.process.spawn',
  /** T-05: an automation action that execs on the hub (`run_command`, `ai`) refused, at save or at run. */
  'automation.run_command',
  /** T-06: hub-local file/git/gh/exec refused ("connect a computer", `NO_COMPUTER_CONNECTED`). */
  'hub.local_exec',
  /** A phone's push registration refused (`SLAYZONE_HUB_ENABLE_PUSH=0`, `HUB_PUSH_DISABLED`). */
  'push.register',
  // Reserved for later work — named now so those call sites cannot invent names.
  /** T-07: an integration connect, provider call or sign-in start refused. */
  'integration.connect',
  /** T-23: the retention sweep ran; `detail` carries the row counts. */
  'hub.retention.sweep',
  /** T-104: an id that is not one plain path segment, or a path outside its base dir,
   *  refused before any disk access (`safe-path.ts`); `detail.code`, `detail.kind`. */
  'hub.path.refused',
  /** A `/trpc` socket closed (level info): `detail.code`, `detail.reason`, `detail.durationMs`
   *  (since it opened), `detail.auth` (what its credential was: signed-in, none, refused,
   *  pending), `detail.windowId`. The hub's view of every drop, which a gateway's access log
   *  does not record. */
  'hub.trpc.socket.closed',
  // T-12 (added): the hourly Entra re-check (hub-auth `entra-recheck.ts`).
  /** `denied`: Entra refused an account's refresh token (or it holds no app role any
   *  more) and its sessions were revoked; `failure` (level info, once per outage): Entra
   *  could not be asked, sessions kept; `success`: asking works again. */
  'auth.sso.recheck',
  // Device sign-in (T-14, hub-auth `device.ts`): CLI/desktop sign-in approved in a
  // browser. The token itself is an `auth.signin` line with `detail.method: 'device'`.
  // `detail.requestRef` correlates one request's lines; no code is ever written.
  /** A device code issued (`success`) or refused (`denied`: unknown client, too many pending). */
  'auth.device.code',
  /** A user code on the approval page that matches nothing (`failure`), or the lockout (`denied`). */
  'auth.device.user_code',
  /** The signed-in user approved a request (`success`), or was refused approving it (`denied`). */
  'auth.device.approve',
  /** The signed-in user denied a request. */
  'auth.device.deny',
  /** A request expired before a token was issued (seen at poll, on the page, or swept). */
  'auth.device.expire',
  // App sign-in through Microsoft (hub-auth `app-sign-in.ts`): a native app's code flow
  // with PKCE. The token itself is an `auth.signin` line with `detail.method: 'app'`.
  // `detail.requestRef` correlates one code's lines; no code, verifier or token is written.
  /** A code issued to the app after the person confirmed (`success`), or not (`denied`,
   *  `detail.reason`: cancelled on the confirm page, too_many_pending). */
  'auth.app_sso.code',
  /** A used code presented again (`denied`): the session it minted is revoked. */
  'auth.app_sso.replay',
  // AI-app connectors (hub-auth `mcp-oauth.ts`): an MCP client such as the Claude app
  // signs in to `/mcp` with OAuth 2.1. `detail.clientId` names the client (for the
  // Claude app, the URL of its metadata document); no code or token is ever written.
  /** The person allowed (`success`) or denied (`denied`) a client on the consent page, or
   *  was refused reaching it (`denied`, `detail.reason`). */
  'auth.mcp_oauth.consent',
  /** The token endpoint issued (`success`) or refused (`failure`) tokens to a client;
   *  `detail.grant`: authorization_code or refresh_token. */
  'auth.mcp_oauth.token',
  /** A connection's tokens and consent were removed (`success`); `detail.reason`:
   *  revoked by the account, account disabled. */
  'auth.mcp_oauth.revoke',
  // Break-glass v2 (added): emergency admin access while sign-in is down (hub
  // `break-glass.ts`, O-9/O-23). `detail.grantRef` correlates one grant's lines.
  /** An operator on the hub machine opened a grant over the local socket (`success`,
   *  `detail.osUser`), or was refused (`denied`: a session is already open). */
  'auth.break_glass.grant',
  /** The grant was redeemed (`success`, client address in `ip`), or a redemption was
   *  refused (`denied`, `detail.reason`: none, expired, used, mismatch). */
  'auth.break_glass.redeem',
  /** One request a break-glass session made (`success`); a route it may not use is an
   *  `authz.denied` line with `detail.reason: 'break_glass'`. */
  'auth.break_glass.use',
  /** A grant or session ended; `detail.reason`: expired, ended, stop, boot, replaced. */
  'auth.break_glass.end',
  // T-26 (added): flood limits on a hub other machines can reach (`rate-limit.ts`).
  /** A request, upgrade or socket refused by a flood limit (`denied`). At most one line
   *  per limit and client address per minute, however many were refused; `detail.limit`
   *  names the limit, `detail.max`/`windowSec` its size. */
  'hub.rate_limit',
  // T-27 (added): computer-side hardening.
  /** A computer refused a hub → computer call by its own policy (`denied`): a path or
   *  spawn cwd outside its `allowedRoots`, or a hub-pushed folder-limit change, on a
   *  method with no audit event of its own. `detail.method`, `detail.code`. */
  'computer.refused'
] as const

export type SecurityEventName = (typeof SECURITY_EVENTS)[number]

/** `success`; `failure` = attempted, did not complete; `denied` = refused by policy. */
export type SecurityOutcome = 'success' | 'failure' | 'denied'

/** Defaults: `info` for success, `warn` for failure and denied. */
export type SecurityLevel = 'info' | 'warn' | 'error'

/** What an event acted on. */
export type SecurityTargetKind =
  | 'erasure'
  | 'session'
  | 'web_session'
  | 'user'
  | 'computer'
  | 'join_token'
  | 'procedure'
  | 'hub'
  /** A filesystem path. Its id is never logged (it can carry a user's directory names). */
  | 'path'

export interface SecurityEventInput {
  event: SecurityEventName
  outcome: SecurityOutcome
  level?: SecurityLevel
  /** User id, or computer id for a computer acting. `undefined` = from context. */
  actor?: string | null
  /** `undefined` = from context. */
  ip?: string | null
  targetKind?: SecurityTargetKind | null
  targetId?: string | null
  /** `METHOD /path` or `trpc <path>`. Query strings are cut. `undefined` = from context. */
  route?: string | null
  /** Small object of ids, codes, booleans and counts. Filtered and clipped. */
  detail?: Record<string, unknown>
}

/** Who is acting, carried down an async chain by {@link runWithSecurityContext}. */
export interface SecurityContext {
  actor: string | null
  ip: string | null
  route: string | null
}

/** Keys whose values are never emitted, at any depth, whatever a caller passes. */
const SENSITIVE_KEY =
  /pass(word|wd|phrase)|token|secret|cookie|authori[sz]ation|api[-_]?key|private[-_]?key|credential|bearer|signature|prompt|content|body|payload|stdin|stdout|stderr|bytes|email|message|^(key|data|env|args|text|input|output)$/i

const MAX_STRING = 200
const MAX_DEPTH = 4
const MAX_ITEMS = 20
const MAX_KEYS = 30

const LINE_SEPARATOR = String.fromCharCode(0x2028)
const PARAGRAPH_SEPARATOR = String.fromCharCode(0x2029)

const clip = (s: string): string => (s.length > MAX_STRING ? `${s.slice(0, MAX_STRING)}…` : s)

const str = (v: unknown): string | null => (typeof v === 'string' && v ? clip(v) : null)

/** JSON-safe copy of `value`: sensitive keys dropped, strings clipped, depth and
 *  breadth bounded, cycles and non-plain objects reduced to a marker. */
function clean(value: unknown, depth: number, seen: WeakSet<object>): unknown {
  if (value === null) return null
  switch (typeof value) {
    case 'string':
      return clip(value)
    case 'number':
      return Number.isFinite(value) ? value : String(value)
    case 'boolean':
      return value
    case 'bigint':
      return value.toString()
    case 'object':
      break
    default:
      // undefined, functions, symbols: not loggable.
      return undefined
  }
  const obj = value as object
  if (seen.has(obj)) return '[circular]'
  if (depth >= MAX_DEPTH) return '[depth]'
  if (obj instanceof Date) return Number.isNaN(obj.getTime()) ? null : obj.toISOString()
  // Bytes are never logged: they are terminal output or file content.
  if (ArrayBuffer.isView(obj) || obj instanceof ArrayBuffer) return '[bytes]'
  seen.add(obj)
  if (Array.isArray(obj)) {
    const out = obj.slice(0, MAX_ITEMS).map((v) => clean(v, depth + 1, seen) ?? null)
    if (obj.length > MAX_ITEMS) out.push(`…${obj.length - MAX_ITEMS} more`)
    return out
  }
  const proto = Object.getPrototypeOf(obj)
  if (proto !== Object.prototype && proto !== null) {
    // A class instance (an Error, a socket, a Map) — its fields are not a contract.
    return `[${(obj.constructor as { name?: string } | undefined)?.name || 'object'}]`
  }
  const out: Record<string, unknown> = {}
  let kept = 0
  for (const [k, v] of Object.entries(obj)) {
    if (SENSITIVE_KEY.test(k)) continue
    const c = clean(v, depth + 1, seen)
    if (c === undefined) continue
    if (kept++ >= MAX_KEYS) break
    out[k] = c
  }
  return out
}

/** Where a finished line goes. Swapped by tests. */
export type SecurityLogSink = (line: string) => void

let stdoutGuarded = false
const stdoutSink: SecurityLogSink = (line) => {
  // An EPIPE on stdout (the log reader went away) is emitted as an 'error' event,
  // which unhandled would take the hub down with it. A lost audit line is the log
  // pipeline's failure to report; a crashed hub is ours.
  if (!stdoutGuarded) {
    stdoutGuarded = true
    process.stdout.on('error', () => {
      // Swallowed on purpose — see above.
    })
  }
  process.stdout.write(`${line}\n`)
}
let sink: SecurityLogSink = stdoutSink

/** Test seam: capture lines instead of writing them. Pass nothing to restore stdout. */
export function setSecurityLogSink(next?: SecurityLogSink): void {
  sink = next ?? stdoutSink
}

const contextStore = new AsyncLocalStorage<SecurityContext>()

/** Run `fn` with `ctx` as the acting user/ip/route for every event in its async chain. */
export function runWithSecurityContext<T>(ctx: SecurityContext, fn: () => T): T {
  return contextStore.run(ctx, fn)
}

/**
 * Run `fn` as `actor`, keeping the current ip and route — for a handler that verifies
 * its own credential after the gate let it through unattributed.
 */
export function runAsSecurityActor<T>(actor: string | null, fn: () => T): T {
  const ctx = contextStore.getStore()
  return contextStore.run({ ip: ctx?.ip ?? null, route: ctx?.route ?? null, actor }, fn)
}

/** The context {@link runWithSecurityContext} established, if any. */
export function currentSecurityContext(): SecurityContext | undefined {
  return contextStore.getStore()
}

/**
 * The audit `ip` of a request (an `IncomingMessage` or anything shaped like one): its
 * client address as the hub resolved it at the front door, else the TCP peer.
 *
 * @deprecated Same function as `clientAddress` from `@slayzone/platform/client-address`
 * — use that. Kept under this name (T-22) so the call sites that already audit with it
 * (`trpc.ts`, `route-audit.ts`, hub `rest-auth.ts`, and those in open PRs) record the
 * real client without each being edited.
 */
export const peerAddress: (
  req: { socket?: { remoteAddress?: string | undefined } | null } | null | undefined
) => string | null = clientAddress

/** `METHOD /path` without the query string, which can carry codes. */
export function routeOf(method: string | undefined, url: string | undefined): string {
  return `${method ?? '?'} ${(url ?? '').split('?')[0]}`
}

/** Emit one security event. Never throws. */
export function securityEvent(input: SecurityEventInput): void {
  try {
    const ctx = contextStore.getStore()
    const route = input.route === undefined ? (ctx?.route ?? null) : input.route
    const detail = input.detail ? clean(input.detail, 0, new WeakSet()) : {}
    const line = JSON.stringify({
      type: 'security',
      ts: new Date().toISOString(),
      level: input.level ?? (input.outcome === 'success' ? 'info' : 'warn'),
      event: input.event,
      outcome: input.outcome,
      actor: str(input.actor === undefined ? ctx?.actor : input.actor),
      ip: str(input.ip === undefined ? ctx?.ip : input.ip),
      targetKind: str(input.targetKind),
      targetId: str(input.targetId),
      route: typeof route === 'string' ? str(route.split('?')[0]) : null,
      detail: detail && typeof detail === 'object' && !Array.isArray(detail) ? detail : {}
    })
      // Valid in JSON strings, but some line readers split on them.
      .replaceAll(LINE_SEPARATOR, '\\u2028')
      .replaceAll(PARAGRAPH_SEPARATOR, '\\u2029')
    sink(line)
  } catch {
    // See the module note: never into the caller.
  }
}
