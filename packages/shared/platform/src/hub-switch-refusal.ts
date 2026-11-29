/**
 * Refusals for work a hub switch turned off (T-04, T-05, T-06, T-07).
 *
 *   SLAYZONE_HUB_ENABLE_PROCESSES=0     the hub runs nothing itself: no background
 *                                       process, no automation command (`run_command`,
 *                                       `ai`), no terminal or agent spawned in its own
 *                                       process (T-04/05), and no git, `gh`, shell probe,
 *                                       OS opener or project-file access on its own disk
 *                                       (T-06, "connect a computer"). Work routed to a
 *                                       computer is unaffected.
 *   SLAYZONE_HUB_ENABLE_INTEGRATIONS=0  no integration connect, no stored provider
 *                                       credential, no provider call, no sign-in start.
 *   SLAYZONE_HUB_ENABLE_PASSWORD=0      no password sign-in, sign-up, change or reset,
 *                                       no account with a generated password (T-10).
 *   SLAYZONE_HUB_ENABLE_TELEMETRY=0     no Convex sign-in start (the hub's only Convex
 *                                       call), even with a Convex address set.
 *   SLAYZONE_HUB_ENABLE_PUSH=0          no phone registration for push notifications, and
 *                                       nothing sent to the push service.
 *
 * ONE SHAPE FOR EVERY REFUSAL. A chokepoint calls `assertHub*Enabled`, which writes one
 * `denied` audit line and throws {@link HubSwitchedOffError}: a stable `code` and one
 * message per switch that names the variable. Each transport maps that error the same
 * way wherever it surfaces — tRPC `FORBIDDEN` with `data.appCode`, REST 403
 * `{ error, code }` — so a refusal deep in a domain reads exactly like one at a router.
 *
 * Read per call through {@link resolveHubSwitches}: a hub validated every switch at
 * boot (B4), and `hub.config.json` is already folded into env by then, so there is
 * nothing to cache. Defaults are on, so a process that never sets these (the desktop
 * app's hub, tests) behaves exactly as before.
 *
 * Lean leaf (hub-switches + hub-convex + security-log only), also the
 * `@slayzone/platform/hub-switch-refusal` subpath.
 *
 * @module platform/hub-switch-refusal
 */
import { HUB_CONVEX_ADDRESS_ENV, HUB_SWITCH_ENV, resolveHubSwitches } from './hub-switches'
import { securityEvent } from './security-log'
import { convexOriginOf, hubConvexOrigin } from './hub-convex'

export type HubSwitchedOffCode =
  | 'HUB_PROCESSES_DISABLED'
  | 'HUB_INTEGRATIONS_DISABLED'
  | 'NO_COMPUTER_CONNECTED'
  | 'HUB_PASSWORD_DISABLED'
  | 'HUB_CONVEX_NOT_CONFIGURED'
  | 'HUB_CONVEX_MISMATCH'
  | 'HUB_TELEMETRY_DISABLED'
  | 'HUB_PUSH_DISABLED'

const MESSAGES: Record<HubSwitchedOffCode, string> = {
  HUB_PROCESSES_DISABLED:
    'This hub does not run processes, automation commands, terminals or agents itself ' +
    `(${HUB_SWITCH_ENV.enableProcesses}=0).`,
  HUB_INTEGRATIONS_DISABLED: `Integrations are switched off on this hub (${HUB_SWITCH_ENV.enableIntegrations}=0).`,
  NO_COMPUTER_CONNECTED:
    'Connect a computer: this hub does not read project files or run git, gh or other ' +
    `commands itself (${HUB_SWITCH_ENV.enableProcesses}=0).`,
  HUB_PASSWORD_DISABLED: `Password sign-in is switched off on this hub (${HUB_SWITCH_ENV.enablePassword}=0).`,
  HUB_CONVEX_NOT_CONFIGURED: `GitHub sign-in is off on this hub: no Convex deployment is configured (${HUB_CONVEX_ADDRESS_ENV}).`,
  HUB_CONVEX_MISMATCH:
    'This hub starts GitHub sign-in only against its own Convex deployment ' +
    `(${HUB_CONVEX_ADDRESS_ENV}); the request named another.`,
  HUB_TELEMETRY_DISABLED:
    'GitHub sign-in (leaderboard, feedback) is off on this hub: third-party telemetry is ' +
    `switched off (${HUB_SWITCH_ENV.enableTelemetry}=0).`,
  HUB_PUSH_DISABLED: `Push notifications are switched off on this hub (${HUB_SWITCH_ENV.enablePush}=0).`
}

const VARIABLES: Record<HubSwitchedOffCode, string> = {
  HUB_PROCESSES_DISABLED: HUB_SWITCH_ENV.enableProcesses,
  HUB_INTEGRATIONS_DISABLED: HUB_SWITCH_ENV.enableIntegrations,
  NO_COMPUTER_CONNECTED: HUB_SWITCH_ENV.enableProcesses,
  HUB_PASSWORD_DISABLED: HUB_SWITCH_ENV.enablePassword,
  HUB_CONVEX_NOT_CONFIGURED: HUB_CONVEX_ADDRESS_ENV,
  HUB_CONVEX_MISMATCH: HUB_CONVEX_ADDRESS_ENV,
  HUB_TELEMETRY_DISABLED: HUB_SWITCH_ENV.enableTelemetry,
  HUB_PUSH_DISABLED: HUB_SWITCH_ENV.enablePush
}

/** Work refused because a hub switch is `0`. */
export class HubSwitchedOffError extends Error {
  /** The env var of the switch that is off. */
  readonly variable: string

  constructor(
    readonly code: HubSwitchedOffCode,
    message: string = MESSAGES[code]
  ) {
    super(message)
    this.name = 'HubSwitchedOffError'
    this.variable = VARIABLES[code]
  }
}

/**
 * `instanceof`, plus a structural fallback for an error that crossed a module copy
 * (a bundle can hold two of this class). Matches only our own codes.
 */
export function isHubSwitchedOffError(err: unknown): err is HubSwitchedOffError {
  if (err instanceof HubSwitchedOffError) return true
  if (!(err instanceof Error) || err.name !== 'HubSwitchedOffError') return false
  const code = (err as { code?: unknown }).code
  return typeof code === 'string' && code in MESSAGES
}

/** `SLAYZONE_HUB_ENABLE_PROCESSES` — may this hub run processes itself? */
export function hubProcessesEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
  return resolveHubSwitches(env).enableProcesses
}

/** `SLAYZONE_HUB_ENABLE_INTEGRATIONS` — may this hub talk to integration providers? */
export function hubIntegrationsEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
  return resolveHubSwitches(env).enableIntegrations
}

/** `SLAYZONE_HUB_ENABLE_TELEMETRY` — may this hub and its clients use PostHog and Convex? */
export function hubTelemetryEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
  return resolveHubSwitches(env).enableTelemetry
}

/** `SLAYZONE_HUB_ENABLE_PUSH` — may this hub send push notifications to phones? */
export function hubPushEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
  return resolveHubSwitches(env).enablePush
}

/** `SLAYZONE_HUB_REQUIRE_PUSH_REDACTED` — must push notifications leave out task and project names? */
export function hubPushRedacted(env: NodeJS.ProcessEnv = process.env): boolean {
  return resolveHubSwitches(env).requirePushRedacted
}

/** `SLAYZONE_HUB_ENABLE_PASSWORD` — may anyone sign in, or get an account, with a password? */
export function hubPasswordEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
  return resolveHubSwitches(env).enablePassword
}

/** What was refused, for the audit line. Ids and short codes only — never a command. */
export interface HubRefusal {
  /** Short name of the refused operation, e.g. `create`, `pty.spawn`, `save`. */
  op: string
  detail?: Record<string, unknown>
}

function refuse(
  event:
    | 'hub.process.spawn'
    | 'automation.run_command'
    | 'integration.connect'
    | 'hub.local_exec'
    | 'push.register'
    | HubPasswordEvent,
  code: HubSwitchedOffCode,
  refusal: HubRefusal
): never {
  securityEvent({
    event,
    outcome: 'denied',
    targetKind: 'hub',
    detail: { ...refusal.detail, op: refusal.op, code, variable: VARIABLES[code] }
  })
  throw new HubSwitchedOffError(code)
}

/**
 * Throw {@link HubSwitchedOffError} (`HUB_PROCESSES_DISABLED`) after one audit line
 * when `SLAYZONE_HUB_ENABLE_PROCESSES=0`. `event` is `hub.process.spawn` for a
 * process, terminal or agent, `automation.run_command` for an automation action.
 */
export function assertHubProcessesEnabled(
  event: 'hub.process.spawn' | 'automation.run_command',
  refusal: HubRefusal
): void {
  if (!hubProcessesEnabled()) refuse(event, 'HUB_PROCESSES_DISABLED', refusal)
}

/**
 * Throw {@link HubSwitchedOffError} (`HUB_INTEGRATIONS_DISABLED`) after one
 * `integration.connect` audit line when `SLAYZONE_HUB_ENABLE_INTEGRATIONS=0`.
 */
export function assertHubIntegrationsEnabled(refusal: HubRefusal): void {
  if (!hubIntegrationsEnabled()) refuse('integration.connect', 'HUB_INTEGRATIONS_DISABLED', refusal)
}

/**
 * Throw {@link HubSwitchedOffError} (`HUB_PUSH_DISABLED`) after one `push.register`
 * audit line when `SLAYZONE_HUB_ENABLE_PUSH=0`.
 */
export function assertHubPushEnabled(refusal: HubRefusal): void {
  if (!hubPushEnabled()) refuse('push.register', 'HUB_PUSH_DISABLED', refusal)
}

/**
 * Throw {@link HubSwitchedOffError} (`NO_COMPUTER_CONNECTED`) after one `hub.local_exec`
 * audit line when `SLAYZONE_HUB_ENABLE_PROCESSES=0` (T-06). Called at every point where
 * the hub would touch its OWN disk or exec on its own machine for project work: git,
 * `gh`, login-shell probes, the OS opener, the local workspace filesystem — including
 * each fallback that used to run here when no computer was resolved. Such a hub never
 * holds or touches project data; computers do.
 */
export function assertHubLocalExecEnabled(refusal: HubRefusal): void {
  if (!hubProcessesEnabled()) refuse('hub.local_exec', 'NO_COMPUTER_CONNECTED', refusal)
}

/** Why project work has nowhere to run: it runs on computers, and none is there. */
export const NO_COMPUTER_MESSAGE =
  'Connect a computer: project files, git and commands run on a computer ' +
  '(Settings → Computers), and none is connected for this.'

/**
 * Throw {@link HubSwitchedOffError} (`NO_COMPUTER_CONNECTED`, the actionable "connect
 * a computer") after one `hub.local_exec` audit line — on EVERY hub. Project work (git,
 * `gh`, files, commands, agents) runs only on computers; the hub has no local fallback,
 * whatever its switches.
 */
export function refuseNoComputer(refusal: HubRefusal): never {
  securityEvent({
    event: 'hub.local_exec',
    outcome: 'denied',
    targetKind: 'hub',
    detail: { ...refusal.detail, op: refusal.op, code: 'NO_COMPUTER_CONNECTED' }
  })
  throw new HubSwitchedOffError('NO_COMPUTER_CONNECTED', NO_COMPUTER_MESSAGE)
}

/**
 * The audit event of a refused password operation (T-10): `auth.signin` for a password
 * check (sign-in, the web login, verify-password), `auth.password.change` for a
 * change or reset, `user.create` for an account that would get a password.
 */
export type HubPasswordEvent = 'auth.signin' | 'auth.password.change' | 'user.create'

/**
 * Throw {@link HubSwitchedOffError} (`HUB_PASSWORD_DISABLED`) after one audit line when
 * password sign-in is off (T-10). `enabled` defaults to the env switch; hub-auth passes
 * what its own better-auth instance was built with, the hub's REST gate its boot
 * switches — the same value in a running hub, from the one place each already holds.
 */
export function assertHubPasswordEnabled(
  event: HubPasswordEvent,
  refusal: HubRefusal,
  enabled: boolean = hubPasswordEnabled()
): void {
  if (!enabled) refuse(event, 'HUB_PASSWORD_DISABLED', refusal)
}

/**
 * The Convex URL a GitHub sign-in start may POST to: this hub's OWN deployment
 * ({@link HUB_CONVEX_ADDRESS_ENV}), never one a client names (T-99, `hub-convex.ts`).
 *
 * Returns that origin when `clientUrl` names the same one. Otherwise throws
 * {@link HubSwitchedOffError} after one `integration.connect` audit line, before anything
 * is sent: `HUB_TELEMETRY_DISABLED` when `SLAYZONE_HUB_ENABLE_TELEMETRY=0` (checked
 * first, so an address left set cannot reach Convex), `HUB_CONVEX_NOT_CONFIGURED` when
 * the hub has none, `HUB_CONVEX_MISMATCH` when the client named another (or nothing
 * usable) — the requested origin goes in the line.
 */
export function assertHubConvexSignInUrl(
  clientUrl: unknown,
  refusal: HubRefusal,
  env: NodeJS.ProcessEnv = process.env
): string {
  if (!hubTelemetryEnabled(env)) refuse('integration.connect', 'HUB_TELEMETRY_DISABLED', refusal)
  const own = hubConvexOrigin(env)
  if (own === null) refuse('integration.connect', 'HUB_CONVEX_NOT_CONFIGURED', refusal)
  const requested = convexOriginOf(clientUrl)
  if (requested !== own) {
    refuse('integration.connect', 'HUB_CONVEX_MISMATCH', {
      ...refusal,
      detail: { ...refusal.detail, requestedOrigin: requested }
    })
  }
  return own
}
