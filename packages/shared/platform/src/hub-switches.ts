/**
 * The per-hub switches that replaced `SLAYZONE_MODE`.
 *
 * There is no "hosted mode". Each hub declares what it does through explicit
 * `0|1` switches; the defaults are exactly what the desktop app's own hub does,
 * so a hub with nothing set behaves like that one:
 *
 *   SLAYZONE_HUB_REQUIRE_LOGIN        0   every client must sign in
 *   SLAYZONE_HUB_ENABLE_PASSWORD      1   email + password sign-in
 *   SLAYZONE_HUB_ENABLE_SSO           0   OIDC sign-in (Entra, or any OpenID provider)
 *   SLAYZONE_HUB_ENABLE_PROCESSES     1   hub-local processes / automation commands
 *   SLAYZONE_HUB_ENABLE_INTEGRATIONS  1   Linear / GitHub connect + sync
 *   SLAYZONE_HUB_ENABLE_TELEMETRY     1   third-party telemetry about this hub's data: off,
 *                                         an app whose OWN data lives here (the web UI, an app
 *                                         with it as default hub) sends nothing — no PostHog,
 *                                         no Convex leaderboard / feedback; any other connected
 *                                         app withholds the events about its tasks + projects
 *   SLAYZONE_HUB_ENABLE_PUSH          1   push notifications to signed-in phones (Expo Push
 *                                         Service); off, the hub sends nothing and refuses
 *                                         registrations
 *   SLAYZONE_HUB_REQUIRE_PUSH_REDACTED 0  push notifications carry no task or project name
 *                                         (they pass Expo and Apple); the phone shows the
 *                                         names once opened
 *   SLAYZONE_HUB_ENABLE_MCP_OAUTH     0   AI apps (the Claude app's custom connectors) sign in
 *                                         to `/mcp` with OAuth 2.1 (hub-auth `mcp-oauth.ts`);
 *                                         inert without login required + a public address
 *
 * Env wins over `<ROOT>/hub.config.json` (`standalone-config.ts` seeds env from the
 * file before anything reads it), so this module only ever reads env. Anything
 * other than `0` / `1` is a boot refusal (rule B4): a switch that silently fell back
 * to its default on a typo (`REQUIRE_LOGIN=true`) would fail OPEN.
 *
 * This module only parses, validates and reports the switches. Processes,
 * integrations and password off are enforced through `hub-switch-refusal.ts` (password
 * also in hub-auth and the hub's REST gate, T-10); SSO lives in hub-auth (T-09).
 * Telemetry off: the web shell's CSP drops the PostHog origins (hub
 * `security-headers.ts`), the hub never starts a Convex sign-in
 * (`assertHubConvexSignInUrl`), and clients read the switch from `hub.describe` /
 * `/health`: for their home hub they start neither PostHog nor Convex, for another hub
 * they drop the events about its data (`@slayzone/telemetry`, `trackForHub`).
 *
 * Lean leaf (it imports only `hub-addr`, itself import-free) so the CLI and computer
 * bundles can use it without the platform barrel.
 *
 * @module platform/hub-switches
 */
import { isBareAuthority } from './hub-addr'

/** Env var of each switch. */
export const HUB_SWITCH_ENV = {
  requireLogin: 'SLAYZONE_HUB_REQUIRE_LOGIN',
  enablePassword: 'SLAYZONE_HUB_ENABLE_PASSWORD',
  enableSso: 'SLAYZONE_HUB_ENABLE_SSO',
  enableProcesses: 'SLAYZONE_HUB_ENABLE_PROCESSES',
  enableIntegrations: 'SLAYZONE_HUB_ENABLE_INTEGRATIONS',
  enableTelemetry: 'SLAYZONE_HUB_ENABLE_TELEMETRY',
  enablePush: 'SLAYZONE_HUB_ENABLE_PUSH',
  requirePushRedacted: 'SLAYZONE_HUB_REQUIRE_PUSH_REDACTED',
  enableMcpOAuth: 'SLAYZONE_HUB_ENABLE_MCP_OAUTH'
} as const

export type HubSwitchKey = keyof typeof HUB_SWITCH_ENV

/** The resolved state of every switch. */
export type HubSwitches = Record<HubSwitchKey, boolean>

/** Defaults = the desktop app's hub. */
export const HUB_SWITCH_DEFAULTS: Readonly<HubSwitches> = {
  requireLogin: false,
  enablePassword: true,
  enableSso: false,
  enableProcesses: true,
  enableIntegrations: true,
  enableTelemetry: true,
  enablePush: true,
  requirePushRedacted: false,
  enableMcpOAuth: false
}

/**
 * SSO settings (not switches, but `ENABLE_SSO=1` is refused without them — B7).
 *
 * The hub proves itself to Entra with a CERTIFICATE (a signed client assertion,
 * `private_key_jwt`), never a client secret: the two paths name a PEM certificate and
 * its PEM private key (one file holding both may be named twice). Paths only — the key
 * itself never travels through env, `hub.config.json` or a log line.
 */
export const HUB_SSO_ENV = {
  tenantId: 'SLAYZONE_HUB_SSO_TENANT_ID',
  clientId: 'SLAYZONE_HUB_SSO_CLIENT_ID',
  /** PEM certificate registered on the Entra app (its SHA-256 thumbprint goes in each assertion). Env only. */
  certPath: 'SLAYZONE_HUB_SSO_CERT_PATH',
  /** PEM private key of that certificate (RSA, unencrypted). Env only. */
  keyPath: 'SLAYZONE_HUB_SSO_KEY_PATH',
  /** `0|1`, default `1`: refuse a sign-in whose ID token's `amr` does not contain `mfa`. */
  requireMfa: 'SLAYZONE_HUB_SSO_REQUIRE_MFA'
} as const

/**
 * Generic OIDC sign-in: any OpenID Connect provider (Okta, Keycloak, Google, Auth0,
 * Entra, …), hub-auth `oidc.ts`. Set INSTEAD of the Entra tenant settings above, never
 * with them (B7). The client authenticates with the certificate in
 * {@link HUB_SSO_ENV.certPath} / `keyPath` (`private_key_jwt`) or with a client secret.
 * An Entra issuer (`https://login.microsoftonline.com/<tenant>/v2.0`) keeps the Entra
 * setup's provider id and account keys, so moving from the tenant settings to these
 * loses no account.
 */
export const HUB_OIDC_ENV = {
  /** The issuer, exactly as its tokens' `iss` (discovery: `<issuer>/.well-known/openid-configuration`). */
  issuer: 'SLAYZONE_HUB_OIDC_ISSUER',
  clientId: 'SLAYZONE_HUB_OIDC_CLIENT_ID',
  /** `client_secret_basic`. Env only, never in hub.config.json. */
  clientSecret: 'SLAYZONE_HUB_OIDC_CLIENT_SECRET',
  /** Space-separated; default `openid profile email offline_access`. */
  scopes: 'SLAYZONE_HUB_OIDC_SCOPES'
} as const

/**
 * The IdP-role mode's settings — the shared contract's names (@normain/idp-role-contract
 * `parseConfig`), UNPREFIXED on purpose: every service of the contract reads the same
 * names with the same values (`true|false`, a JSON mapping). The ONE exception to the
 * `SLAYZONE_` prefix and `0|1` rules, for these four only; every other hub switch keeps
 * them. Hub-only: stripped from task agents (env-manifest `NON_PREFIXED_INFRA`) and
 * cleared by a parent spawning a hub ({@link HUB_PROCESS_ENV}). Parsed by the hub (B20).
 */
export const IDP_ROLE_ENV = {
  enabled: 'IDP_ROLES_ENABLED',
  claim: 'IDP_ROLE_CLAIM',
  mapping: 'IDP_ROLE_MAPPING',
  recheckIntervalSeconds: 'IDP_RECHECK_INTERVAL_SECONDS'
} as const

/**
 * The client-secret setting T-02 reserved. Never read: Entra sign-in uses the
 * certificate above (B7 refuses a hub that still sets it, so nobody believes a secret
 * is in use). Kept in {@link HUB_PROCESS_ENV} so a parent still clears it.
 */
export const RETIRED_HUB_SSO_CLIENT_SECRET_ENV = 'SLAYZONE_HUB_SSO_CLIENT_SECRET'

/** The names the hub reads for where it listens / how others reach it. */
export const HUB_ADDRESS_ENV = {
  /** Where the hub LISTENS. Renamed from `SLAYZONE_HUB_ADDRESS`, which now only
   *  means "the hub to connect to" on a computer / `slay`. */
  listen: 'SLAYZONE_HUB_LISTEN_ADDRESS',
  /** How OTHER machines reach the hub (`host[:port]`, no scheme). */
  public: 'SLAYZONE_HUB_PUBLIC_ADDRESS',
  /** Signing key of hub-auth. */
  authSecret: 'SLAYZONE_HUB_AUTH_SECRET'
} as const

/**
 * The hub's integration-credentials key (integrations hub-cipher.ts). `secret`: an
 * operator's value (env only, read once and removed from the hub's environment).
 * `fd`: the file descriptor the desktop app writes its keys on — the desktop never
 * puts them in an environment (`ps eww`, child processes; review M1).
 */
export const HUB_CREDENTIALS_ENV = {
  secret: 'SLAYZONE_HUB_CREDENTIALS_SECRET',
  fd: 'SLAYZONE_HUB_CREDENTIALS_FD'
} as const

/**
 * The Google OAuth client the hub connects users' Google Calendars with (SuperSlay's
 * rest, `@slayzone/rest` server `google-calendar.ts`): a "Desktop app" client, the user
 * signing in through their browser and a loopback redirect on their computer. Unset:
 * the hub offers no calendar. The desktop app hands its own hub the client its build
 * carries; an operator sets their own. The secret of a Desktop app client is not
 * confidential (Google: it ships inside the app), but it stays out of
 * `hub.config.json` like every client secret.
 */
export const HUB_GOOGLE_ENV = {
  clientId: 'SLAYZONE_HUB_GOOGLE_CLIENT_ID',
  clientSecret: 'SLAYZONE_HUB_GOOGLE_CLIENT_SECRET'
} as const

/** The hub's Google OAuth client ({@link HUB_GOOGLE_ENV}); null unless both are set. */
export function hubGoogleClient(
  env: NodeJS.ProcessEnv = process.env
): { clientId: string; clientSecret: string } | null {
  const clientId = env[HUB_GOOGLE_ENV.clientId]?.trim()
  const clientSecret = env[HUB_GOOGLE_ENV.clientSecret]?.trim()
  return clientId && clientSecret ? { clientId, clientSecret } : null
}

/** The old hub-side name of {@link HUB_ADDRESS_ENV.listen}. */
export const LEGACY_HUB_LISTEN_ENV = 'SLAYZONE_HUB_ADDRESS'

/**
 * Days a hub keeps session content (T-23, hub `session-retention.ts`): a non-negative
 * integer, `0` = kept until deleted. Not a switch, so not `0|1`; anything that is not a
 * non-negative integer refuses boot (rule B16). Env only, no `hub.config.json` key.
 */
export const HUB_SESSION_RETENTION_DAYS_ENV = 'SLAYZONE_HUB_SESSION_RETENTION_DAYS'

/** Extra browser origins the hub accepts on its websocket (comma-separated). */
export const HUB_ALLOWED_WEB_ORIGINS_ENV = 'SLAYZONE_HUB_ALLOWED_WEB_ORIGINS'

/**
 * The front ends whose `X-Forwarded-For` the hub believes: comma-separated IPs and
 * CIDRs (T-22, `@slayzone/platform/client-address`). Unset = trust nobody.
 */
export const HUB_TRUSTED_PROXIES_ENV = 'SLAYZONE_HUB_TRUSTED_PROXIES'

/**
 * The Convex deployment this hub starts GitHub sign-in against (`host[:port]`, no
 * scheme — loopback → http, else https). Unset, or `SLAYZONE_HUB_ENABLE_TELEMETRY=0`, = no
 * Convex sign-in on this hub. The hub never POSTs to a Convex URL a client names (T-99);
 * see `hub-convex.ts`.
 */
export const HUB_CONVEX_ADDRESS_ENV = 'SLAYZONE_HUB_CONVEX_ADDRESS'

/**
 * STUN servers the hub hands both peers of a WebRTC direct link (docs/direct-link.md):
 * comma-separated authorities (`host:port`, no `stun:` scheme, env rule 5). Unset = the
 * default below; empty = none (peers then connect only where their own addresses reach
 * each other). Also `stunAddresses` in `hub.config.json`; env wins. A malformed value
 * refuses boot (rule B19): a typo that fell back to the default would quietly send every
 * client's address to a server the operator did not choose.
 */
export const HUB_STUN_ADDRESSES_ENV = 'SLAYZONE_HUB_STUN_ADDRESSES'

/**
 * The push service the hub sends phone notifications through (`host[:port]`, no
 * scheme — loopback → http, else https): the Expo Push Service by default. Only tests
 * and a self-run Expo-compatible relay set it. A malformed value refuses boot (rule
 * B21): a typo must not send notification text to a host nobody chose.
 */
export const HUB_PUSH_SERVICE_ADDRESS_ENV = 'SLAYZONE_HUB_PUSH_SERVICE_ADDRESS'

/** Expo's push service. */
export const DEFAULT_HUB_PUSH_SERVICE_ADDRESS = 'exp.host'

export function readHubPushServiceAddress(
  env: NodeJS.ProcessEnv = process.env
): { ok: true; address: string } | { ok: false; message: string } {
  const raw = env[HUB_PUSH_SERVICE_ADDRESS_ENV]
  if (raw === undefined) return { ok: true, address: DEFAULT_HUB_PUSH_SERVICE_ADDRESS }
  const address = raw.trim()
  if (!isBareAuthority(address)) {
    return {
      ok: false,
      message:
        `[slayzone] ${HUB_PUSH_SERVICE_ADDRESS_ENV} must be a host[:port] authority ` +
        `(no scheme, no path), got '${raw}'.`
    }
  }
  return { ok: true, address }
}

/** Cloudflare's public STUN server. */
export const DEFAULT_HUB_STUN_ADDRESSES: readonly string[] = ['stun.cloudflare.com:3478']

/** At most this many STUN servers (each one adds gathering time). */
export const MAX_HUB_STUN_ADDRESSES = 8

export function readHubStunAddresses(
  env: NodeJS.ProcessEnv = process.env
): { ok: true; addresses: string[] } | { ok: false; message: string } {
  const raw = env[HUB_STUN_ADDRESSES_ENV]
  if (raw === undefined) return { ok: true, addresses: [...DEFAULT_HUB_STUN_ADDRESSES] }
  const addresses = raw
    .split(',')
    .map((a) => a.trim())
    .filter((a) => a.length > 0)
  const bad = addresses.find((a) => !isBareAuthority(a))
  if (bad !== undefined || addresses.length > MAX_HUB_STUN_ADDRESSES) {
    return {
      ok: false,
      message:
        `[slayzone] ${HUB_STUN_ADDRESSES_ENV} must be at most ${MAX_HUB_STUN_ADDRESSES} ` +
        `comma-separated host:port authorities (no 'stun:' scheme), got '${raw}'` +
        (bad !== undefined ? ` ('${bad}' is not one).` : '.')
    }
  }
  return { ok: true, addresses }
}

/**
 * Every variable that configures a hub PROCESS. A parent that spawns a hub with its
 * own values (the desktop app's sidecar) must clear all of these first: whatever it
 * inherited from wherever IT was launched (a task terminal, a shell profile, a CI
 * job) would otherwise reach the hub, and a stray one is not harmless — an inherited
 * public address makes the hub "reachable" with login off (B1 refuses), an inherited
 * non-0/1 switch trips B4, an inherited auth secret silently changes who can sign in.
 *
 * Includes {@link LEGACY_HUB_LISTEN_ENV}: on a hub it is the retired listen name (B5),
 * while its dial-side meaning belongs to a computer / `slay`, never to a hub.
 *
 * Includes {@link HUB_SESSION_RETENTION_DAYS_ENV}: an inherited period would start
 * deleting the desktop user's own session history.
 */
export const HUB_PROCESS_ENV: readonly string[] = [
  ...Object.values(HUB_SWITCH_ENV),
  ...Object.values(HUB_SSO_ENV),
  ...Object.values(HUB_OIDC_ENV),
  ...Object.values(IDP_ROLE_ENV),
  RETIRED_HUB_SSO_CLIENT_SECRET_ENV,
  ...Object.values(HUB_ADDRESS_ENV),
  ...Object.values(HUB_CREDENTIALS_ENV),
  ...Object.values(HUB_GOOGLE_ENV),
  LEGACY_HUB_LISTEN_ENV,
  HUB_ALLOWED_WEB_ORIGINS_ENV,
  HUB_TRUSTED_PROXIES_ENV,
  HUB_SESSION_RETENTION_DAYS_ENV,
  HUB_CONVEX_ADDRESS_ENV,
  HUB_STUN_ADDRESSES_ENV,
  HUB_PUSH_SERVICE_ADDRESS_ENV
]

/** Thrown for a malformed switch value (rule B4). */
export class HubSwitchValueError extends Error {
  constructor(
    readonly variable: string,
    readonly value: string
  ) {
    super(
      `[slayzone] ${variable} must be 0 or 1, got '${value}'. ` +
        `Switches take exactly 0 (off) or 1 (on) — not true/false/yes/no.`
    )
    this.name = 'HubSwitchValueError'
  }
}

/**
 * Parse one switch value. `undefined` (unset) → `undefined`; anything but exactly
 * `0` / `1` — including a blank string — throws {@link HubSwitchValueError}.
 */
export function parseSwitchValue(variable: string, raw: string | undefined): boolean | undefined {
  if (raw === undefined) return undefined
  if (raw === '1') return true
  if (raw === '0') return false
  throw new HubSwitchValueError(variable, raw)
}

/**
 * Resolve every switch from `env`, applying {@link HUB_SWITCH_DEFAULTS}.
 * Throws on the first malformed value (B4), naming the variable.
 */
export function resolveHubSwitches(env: NodeJS.ProcessEnv = process.env): HubSwitches {
  const out: HubSwitches = { ...HUB_SWITCH_DEFAULTS }
  for (const key of Object.keys(HUB_SWITCH_ENV) as HubSwitchKey[]) {
    const parsed = parseSwitchValue(HUB_SWITCH_ENV[key], env[HUB_SWITCH_ENV[key]])
    if (parsed !== undefined) out[key] = parsed
  }
  return out
}

/**
 * Does THIS hub process require login? Lenient on purpose (`=== '1'`, no throw):
 * for code that runs INSIDE a hub that has already passed boot validation (B4), or
 * that asks the question of its own env (MCP env builder), where a throw has no
 * useful place to land.
 */
export function isHubLoginRequired(env: NodeJS.ProcessEnv = process.env): boolean {
  return env[HUB_SWITCH_ENV.requireLogin] === '1'
}

export interface HubSsoSettings {
  tenantId?: string
  clientId?: string
  certPath?: string
  keyPath?: string
  /** {@link HUB_SSO_ENV.requireMfa}; on unless set to exactly `0`. */
  requireMfa: boolean
  /** {@link HUB_OIDC_ENV}: generic OIDC. */
  issuer?: string
  oidcClientId?: string
  clientSecret?: string
  scopes?: string[]
}

/**
 * Read the SSO settings from env; blank counts as unset. A `REQUIRE_MFA` value other
 * than `0` / `1` throws {@link HubSwitchValueError} (rule B4), like a switch.
 */
export function resolveHubSso(env: NodeJS.ProcessEnv = process.env): HubSsoSettings {
  const pick = (name: string): string | undefined => {
    const v = env[name]?.trim()
    return v ? v : undefined
  }
  const out: HubSsoSettings = {
    requireMfa: parseSwitchValue(HUB_SSO_ENV.requireMfa, env[HUB_SSO_ENV.requireMfa]) ?? true
  }
  const tenantId = pick(HUB_SSO_ENV.tenantId)
  const clientId = pick(HUB_SSO_ENV.clientId)
  const certPath = pick(HUB_SSO_ENV.certPath)
  const keyPath = pick(HUB_SSO_ENV.keyPath)
  if (tenantId) out.tenantId = tenantId
  if (clientId) out.clientId = clientId
  if (certPath) out.certPath = certPath
  if (keyPath) out.keyPath = keyPath
  const issuer = pick(HUB_OIDC_ENV.issuer)
  const oidcClientId = pick(HUB_OIDC_ENV.clientId)
  const clientSecret = pick(HUB_OIDC_ENV.clientSecret)
  const scopes = pick(HUB_OIDC_ENV.scopes)
  if (issuer) out.issuer = issuer
  if (oidcClientId) out.oidcClientId = oidcClientId
  if (clientSecret) out.clientSecret = clientSecret
  if (scopes) out.scopes = scopes.split(/\s+/).filter(Boolean)
  return out
}

/** Default of {@link HUB_SESSION_RETENTION_DAYS_ENV} = the desktop app's hub: no sweep. */
export const HUB_SESSION_RETENTION_DEFAULT_DAYS = 0

/**
 * Read {@link HUB_SESSION_RETENTION_DAYS_ENV}. Unset → the default (off). Anything but
 * decimal digits — blank, `-1`, `90d`, `1.5`, ` 90` — is not a period, and neither is a
 * number past `Number.MAX_SAFE_INTEGER`; the caller refuses boot (B16) on `ok: false`.
 * Exact like the switches: a value that silently fell back to "off" on a typo would keep
 * content the operator meant to delete.
 */
export function readHubSessionRetentionDays(
  env: NodeJS.ProcessEnv = process.env
): { ok: true; days: number } | { ok: false; message: string } {
  const raw = env[HUB_SESSION_RETENTION_DAYS_ENV]
  if (raw === undefined) return { ok: true, days: HUB_SESSION_RETENTION_DEFAULT_DAYS }
  const days = /^\d+$/.test(raw) ? Number(raw) : Number.NaN
  if (Number.isSafeInteger(days)) return { ok: true, days }
  return {
    ok: false,
    message:
      `[slayzone] ${HUB_SESSION_RETENTION_DAYS_ENV} must be a whole number of days (0 = keep ` +
      `session content until it is deleted), got '${raw}'.`
  }
}
