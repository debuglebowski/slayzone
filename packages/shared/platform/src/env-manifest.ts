/**
 * The typed env-var scope manifest + the central spawn-env sanitizer.
 *
 * WHY: one desktop client hosts the hub sidecar + a local computer + user
 * terminals, all forked from the SAME `process.env`. Every spawn used
 * `{...process.env}` with no allowlist, so a var set high in the tree (e.g. the
 * computer's `SLAYZONE_HUB_ADDRESS`) silently leaked DOWN into a user terminal,
 * where a different consumer (`slay` CLI) reinterpreted it and hard-exited. An
 * ALLOWLIST can't work at these boundaries — the hub/computer ARE the parents of
 * user terminals, which legitimately need the full user env (PATH/HOME/
 * toolchains). So the mechanism is a DENYLIST derived from this manifest.
 *
 * FAIL CLOSED: the strip-list is derived from the scope tags, NOT hand-written.
 * Only a var explicitly tagged `global` survives; every other SLAYZONE_* —
 * including one not yet in the manifest — is stripped. So adding a new secret to
 * the manifest auto-strips it, and forgetting to add a new var at all ALSO
 * strips it (safe default). The only way to leak a var into a terminal is the
 * deliberate `global` tag.
 *
 * Lean leaf (node builtins only, like hub-addr.ts) so the computer bundle can
 * import it via the `@slayzone/platform/env-manifest` subpath WITHOUT pulling the
 * platform barrel (which references better-sqlite3 + the shell/cli-install graph).
 *
 * @module platform/env-manifest
 */

/**
 * The scope of a SlayZone env var, deciding whether it survives into a spawned
 * user-terminal / agent child:
 *   - `global`   — same app-wide, safe to inherit verbatim. KEEP.
 *   - `infra`    — SlayZone process wiring a terminal must not reinterpret
 *                  (hub address, ports, mode, dev toggles). STRIP.
 *   - `secret`   — credentials/tokens. STRIP. Infrastructure credentials never
 *                  reach a terminal; the computer re-adds only a freshly issued,
 *                  session-limited CLI relay capability at the spawn boundary.
 *   - `identity` — per-task/agent identity. STRIP from the inherited base; the
 *                  caller's per-spawn overlay (buildMcpEnv) re-adds the CORRECT
 *                  value, so a terminal for task B never inherits task A's id and
 *                  a taskless shell has it ABSENT rather than stale.
 */
export type EnvScope = 'global' | 'infra' | 'secret' | 'identity'

/**
 * Every `SLAYZONE_*` var the product reads/writes at runtime, tagged by scope.
 * NOT included (intentionally): compile-time `define` constants (`__…__`
 * forms — SLAYZONE_PROFILE/CHROMIUM_PROD/REACT_DEV read only at build config
 * time), JS const names, script-only comment markers (SLAYZONE_NOTIFY_VERSION),
 * and retired/inert/test-only vars (SLAYZONE_HUB_URL, HUB_HOST, HUB_PORT,
 * HUB_PUBLIC_URL — all folded into HUB_ADDRESS/HUB_PUBLIC_ADDRESS; MODE — replaced
 * by the per-hub switches below, a leftover value is ignored; STORE_DIR,
 * DB_DIR, DB_PATH — the DB file DERIVES from SLAYZONE_ROOT + SLAYZONE_DEV and is
 * not overridable; ALLOW_PLAINTEXT_CREDENTIALS — retired: tokens are never written in
 * plaintext any more, see integrations/server/credentials.ts; AGENT_MODE,
 * RUNNER_CONFIG, RUNNER_TRANSPORT_BASE_URL, RUNNER_ALLOWED_ROOTS, RUNNER_NAME,
 * RUNNER_CREDENTIALS_DIR, SEED_DEMO). An
 * unlisted SLAYZONE_* is stripped by default (fail closed), so omissions are
 * safe, never leaky — which is also why a RETIRED name needs no entry: a stale
 * inherited value is stripped by the same default that covers a brand-new var.
 */
export const ENV_MANIFEST: Record<string, EnvScope> = {
  // --- secret: credentials/tokens, never inherited into a terminal ---
  SLAYZONE_HUB_TOKEN: 'secret',
  SLAYZONE_CLI_RELAY_TOKEN: 'secret', // computer-issued capability, re-added per session
  // HMAC signing key for ALL of hub-auth (better-auth's session/cookie signer AND
  // the computer enroll/api-key credentials) — hence `HUB_AUTH`, not the former
  // `HUB_COMPUTER_TRANSPORT_SECRET`, which named just one of its consumers. Rule 2
  // (name by what the value IS). `_SECRET` = a key you HOLD and sign with, vs
  // `_TOKEN` = a bearer you PRESENT (SLAYZONE_HUB_TOKEN above).
  SLAYZONE_HUB_AUTH_SECRET: 'secret',
  // Hub-scoped by VALUE: the hub mints it, and it embeds the hub's url and a
  // secret verified against the hub's `join_tokens`
  // row. `mintJoinToken` binds it to NO computer (computer_id stays NULL until
  // redemption), so any computer can redeem any unused token — there is no computer in
  // the value to name. Rule 2 (name by what the value IS, not who reads it).
  SLAYZONE_HUB_JOIN_TOKEN: 'secret',
  // Retired before it was ever read: Entra sign-in authenticates with a certificate
  // (SLAYZONE_HUB_SSO_CERT_PATH / _KEY_PATH below), and boot refuses a hub that still
  // sets this (B7). Still classified `secret` so a leftover value never reaches a
  // terminal or a log.
  SLAYZONE_HUB_SSO_CLIENT_SECRET: 'secret',
  // Per-boot bearer the desktop's `/cap` listener requires on every connection
  // (desktop-bridge-server.ts `verifyClient`). Loopback is NOT trusted there —
  // the threat this closes is another loopback process finding the port — so
  // this is a real credential, `secret`-scoped like the two above it.
  SLAYZONE_DESKTOP_BRIDGE_TOKEN: 'secret',
  // The key the hub encrypts integration tokens under (integrations hub-cipher.ts).
  // Set by the desktop app (a per-install key, safeStorage-wrapped on disk) or by an
  // operator; otherwise a hub derives it from SLAYZONE_HUB_AUTH_SECRET. Env only.
  SLAYZONE_HUB_CREDENTIALS_SECRET: 'secret',
  // Which inherited fd carries the desktop's credentials keys (never the keys).
  SLAYZONE_HUB_CREDENTIALS_FD: 'infra',
  // The pre-rename `SLAYZONE_RUNNER_JOIN_TOKEN` is deliberately UNLISTED: it is
  // retired, not aliased. It never shipped (the published computer betas read
  // `SLAYZONE_JOIN_TOKEN`), so no operator env carries it and there is nothing to
  // keep working. Unlisted ⇒ the fail-closed default strips it, same as every
  // other retired name in this rename sweep.

  // --- infra: SlayZone wiring a terminal must not reinterpret ---
  // The hub to CONNECT to, host[:port] (computer, `slay`); the scheme derives from
  // the host (loopback → http/ws, else https/wss). A hub no longer reads this name:
  // it LISTENS on SLAYZONE_HUB_LISTEN_ADDRESS, and a hub that still gets the old
  // name refuses to boot. Stripping both here keeps a terminal's dial address from
  // ever being mistaken for another process's listen address.
  SLAYZONE_HUB_ADDRESS: 'infra',
  // The NODE_ENV the launcher handed SlayZone before SlayZone overrode it for its own
  // processes ('' = the launcher had none). See overrideNodeEnv.
  SLAYZONE_LAUNCHER_NODE_ENV: 'infra',
  SLAYZONE_CLI_RELAY_ADDRESS: 'infra', // computer loopback; re-added per session
  SLAYZONE_HUB_LISTEN_ADDRESS: 'infra', // hub-only; where the hub listens
  SLAYZONE_HUB_PUBLIC_ADDRESS: 'infra', // hub-only; how other machines reach it, written into join tokens
  // Hub-only; the front ends (IPs/CIDRs, comma-separated) whose X-Forwarded-For names
  // the client (client-address.ts). Not `_ADDRESS`: these are networks, not an authority.
  SLAYZONE_HUB_TRUSTED_PROXIES: 'infra',
  // Per-hub switches (0|1) replacing SLAYZONE_MODE. Infra: they describe THIS hub
  // process, so a task terminal must not inherit them (a hub started from one would
  // otherwise pick up its parent's switches by accident).
  SLAYZONE_HUB_REQUIRE_LOGIN: 'infra',
  SLAYZONE_HUB_ENABLE_PASSWORD: 'infra',
  SLAYZONE_HUB_ENABLE_SSO: 'infra',
  SLAYZONE_HUB_ENABLE_PROCESSES: 'infra',
  SLAYZONE_HUB_ENABLE_INTEGRATIONS: 'infra',
  SLAYZONE_HUB_ENABLE_TELEMETRY: 'infra',
  SLAYZONE_HUB_ENABLE_PUSH: 'infra',
  SLAYZONE_HUB_REQUIRE_PUSH_REDACTED: 'infra',
  SLAYZONE_HUB_ENABLE_MCP_OAUTH: 'infra',
  SLAYZONE_HUB_SSO_TENANT_ID: 'infra',
  SLAYZONE_HUB_SSO_CLIENT_ID: 'infra',
  // Paths to the Entra client certificate and its private key, and the MFA switch.
  // Infra, not secret: a path is not the key (the file's own permissions protect it),
  // but a task terminal must still never inherit a hub's SSO wiring.
  SLAYZONE_HUB_SSO_CERT_PATH: 'infra',
  SLAYZONE_HUB_SSO_KEY_PATH: 'infra',
  SLAYZONE_HUB_SSO_REQUIRE_MFA: 'infra',
  // Generic OIDC sign-in (any OpenID provider; hub-auth oidc.ts). The issuer, client id
  // and scopes are wiring; the client secret is a credential.
  SLAYZONE_HUB_OIDC_ISSUER: 'infra',
  SLAYZONE_HUB_OIDC_CLIENT_ID: 'infra',
  SLAYZONE_HUB_OIDC_SCOPES: 'infra',
  SLAYZONE_HUB_OIDC_CLIENT_SECRET: 'secret',
  // Hub-only; the Google OAuth client users connect their calendars with (rest
  // google-calendar.ts). The id is wiring, the secret a credential.
  SLAYZONE_HUB_GOOGLE_CLIENT_ID: 'infra',
  SLAYZONE_HUB_GOOGLE_CLIENT_SECRET: 'secret',
  // Operator-facing hub name (`slay hub ls`/`stop` address a hub by it). Infra,
  // not global: it identifies THIS hub process, so inheriting it into a task
  // terminal — which may target a different hub entirely — would mislabel.
  SLAYZONE_HUB_NAME: 'infra',
  // Days THIS hub keeps session content (T-23, hub session-retention.ts); 0 = off, the
  // default. Infra like the switches: a hub started from a task terminal must not
  // inherit its parent's period and start deleting.
  SLAYZONE_HUB_SESSION_RETENTION_DAYS: 'infra',
  // The Convex deployment (host[:port]) the hub starts GitHub sign-in against — never
  // a client-named one (T-99). Hub process config, set by the desktop app for its hub.
  SLAYZONE_HUB_CONVEX_ADDRESS: 'infra',
  SLAYZONE_HUB_STUN_ADDRESSES: 'infra',
  // Hub-only; the push service (Expo by default) phone notifications go through.
  SLAYZONE_HUB_PUSH_SERVICE_ADDRESS: 'infra',
  SLAYZONE_DESKTOP_BRIDGE_ADDRESS: 'infra', // sidecar→desktop capability bridge + REST proxy
  SLAYZONE_COMPUTER_FOLLOW_HUB_VERSION: 'infra',
  // Pre-rename name of SLAYZONE_COMPUTER_FOLLOW_HUB_VERSION, still read by the
  // computer, so it stays manifested (unmanifested = stripped at spawn).
  SLAYZONE_COMPUTER_AUTO_UPGRADE: 'infra',
  SLAYZONE_COMPUTER_UPGRADE_WORKER: 'infra',
  SLAYZONE_SUPERVISED: 'infra', // "started by the desktop app" flag
  SLAYZONE_USER_DATA_DIR: 'infra', // Playwright Electron userData redirect
  SLAYZONE_SIDECAR_HOT_RESTART: 'infra',
  SLAYZONE_BOOT_LOG_PATH: 'infra',
  SLAYZONE_DEBUG_BOOT: 'infra',
  SLAYZONE_DEV_1PASSWORD: 'infra',
  SLAYZONE_REGISTER_DEV_PROTOCOL: 'infra',
  SLAYZONE_NONINTERACTIVE: 'infra',
  // Historical opt-IN, now a NO-OP: e2e runs computer-ON by default, so the boot
  // gate no longer reads this. Kept manifested because specs still set it to
  // document "this spec wants a computer" (an unmanifested var would be stripped
  // by sanitizeSpawnEnv, fail-closed, and read as a silent typo).
  SLAYZONE_E2E_ALLOW_COMPUTER: 'infra',
  // Opt-OUT, and the only lever that changes behavior now: set by the specs that
  // must boot computer-less (remote-mode, sidecar-crash, and the "hub accepts
  // computers with none spawned" contract test).
  SLAYZONE_E2E_NO_COMPUTER: 'infra',
  SLAYZONE_E2E_INSTALL_HOOKS: 'infra',
  // PLAYWRIGHT-only: the port the desktop app's hub listens on. E2E otherwise takes an
  // OS-assigned one per launch; a spec that quits and relaunches the app pins it, as
  // the per-channel fixed port does outside e2e, so the computer's per-hub state
  // (chat storage, terminal history) is the same hub's across the restart.
  SLAYZONE_E2E_HUB_PORT: 'infra',
  // PLAYWRIGHT-only: the Convex deployment (host[:port], '' = off) the desktop app's
  // renderer + hub use instead of the build's (app main convex-deployment.ts). Infra:
  // a hub started from a task terminal must not inherit a spec's deployment.
  SLAYZONE_E2E_CONVEX_ADDRESS: 'infra',
  // Redirects the MACHINE-WIDE ~/.slayzone (hooks/, bin/) — the files shared by
  // every SlayZone process on the box, which deliberately do NOT follow
  // SLAYZONE_ROOT. Sandbox redirect for tests, same role as the per-provider
  // overrides below. `infra`: a spawned terminal must never inherit it, or an
  // agent would resolve a different notify.sh than the one wired into its hooks.
  SLAYZONE_MACHINE_DIR: 'infra',
  // TEST-ONLY: moves the hub port block (sidecar fixed ports, hub bind range, `slay`
  // discovery sweep) off the shipped 51100-51199, so a test's `slay` with no hub
  // address can never reach the developer's running app (paths.ts). Set by the test
  // runners only. Infra: a terminal or agent must never inherit it.
  SLAYZONE_TEST_HUB_PORT_BLOCK_START: 'infra',
  // Computer-only: a directory whose executables take precedence over PATH for
  // every process the computer starts (spawn-env.ts). The e2e chat group puts its
  // fake `claude` there — a dir merely prepended to the inherited PATH loses to the
  // login-shell PATH the computer adopts at boot. Infra: an agent must not inherit it.
  SLAYZONE_COMPUTER_BIN_OVERRIDE_DIR: 'infra',
  // Computer-only: where its direct-link listener binds, and the authority clients
  // dial for it (docs/direct-link.md). Two vars because "where I listen" and "how
  // I am reached" are two concepts (rule 4), like the hub's LISTEN/PUBLIC pair.
  SLAYZONE_COMPUTER_LISTEN_ADDRESS: 'infra',
  SLAYZONE_COMPUTER_PUBLIC_ADDRESS: 'infra',
  // per-provider config/hook/plugin path overrides (test/sandbox redirects)
  SLAYZONE_CLAUDE_SETTINGS_PATH: 'infra',
  SLAYZONE_GEMINI_SETTINGS_PATH: 'infra',
  SLAYZONE_CODEX_HOOKS_PATH: 'infra',
  SLAYZONE_ANTIGRAVITY_HOOKS_PATH: 'infra',
  SLAYZONE_OPENCODE_PLUGIN_PATH: 'infra',

  // --- identity: per-task/agent; overlay re-adds the correct value per spawn ---
  SLAYZONE_TASK_ID: 'identity',
  SLAYZONE_PROJECT_ID: 'identity',
  // `SLAYZONE_SESSION_ID` (a warm agent's pre-task identity) is RETIRED and
  // deliberately unlisted: warm agents boot with SLAYZONE_TASK_ID now.
  SLAYZONE_AGENT_ID: 'identity',
  // `chat` when the agent is driven through a chat (absent for a terminal agent).
  SLAYZONE_AGENT_SURFACE: 'identity',
  SLAYZONE_AGENT_HOOK_URL: 'identity',
  SLAYZONE_COMPUTER_HOOK_DIR: 'identity',
  // Pairs with _HOOK_URL (where to post / who is posting). The pre-v4 name
  // `SLAYZONE_HOOK_CONTEXT` is RETIRED and deliberately unlisted: unlisted =
  // stripped (fail closed), and the old-name value an older release channel's app
  // supplies rides its OWN per-spawn overlay (applied after sanitizeSpawnEnv), so
  // notify.sh v4's fallback read still sees it. A manifest entry would only let a
  // stale inherited value survive.
  SLAYZONE_AGENT_HOOK_CONTEXT: 'identity',

  // --- global: same app-wide, safe to inherit verbatim ---
  SLAYZONE_RELEASE_CHANNEL: 'global', // attribution-only (hook envelope channel)
  // INSTALL IDENTITY — which SlayZone install this process tree belongs to, not
  // which task/session. A child MUST resolve the SAME install as its parent: the
  // `slay` CLI derives its DB from BOTH (getStorageDir() reads ROOT; the
  // filename is `slayzone{.dev}.sqlite` per DEV — apps/cli/src/db.ts getDbPath).
  // Strip either and a bare `slay` in a dev-app task terminal exits 1
  // ("Database not found … Re-run with --dev"), and under an isolated e2e ROOT a
  // child would escape the sandbox to the real ~/.slayzone. Neither is a
  // credential and neither can be reinterpreted as a different kind of target
  // (unlike a hub address), so both inherit verbatim.
  //
  // ROOT is NOT covered by the identity overlay: buildMcpEnv sets it only inside
  // setHookIdentity(), gated on a hook-capable agent mode — a plain `terminal`
  // PTY, a non-hook agent, or a pre-warmed pool spawn gets no overlay at all.
  SLAYZONE_ROOT: 'global',
  SLAYZONE_DEV: 'global'
}

/**
 * Non-`SLAYZONE_`-prefixed keys that are still SlayZone INFRA and must be
 * stripped from a terminal child. These wire the spawned sidecar/computer to the
 * Node runtime + native modules; a user terminal must inherit none of them
 * (e.g. `ELECTRON_RUN_AS_NODE=1` would make a nested Electron launch run as bare
 * Node; `PLAYWRIGHT=1` would flip in-app test-only branches).
 */
export const NON_PREFIXED_INFRA = new Set<string>([
  'ELECTRON_RUN_AS_NODE',
  'NODE_PATH',
  'PLAYWRIGHT',
  // The IdP-role mode's settings (hub-switches.ts IDP_ROLE_ENV). UNPREFIXED BY DESIGN:
  // the shared contract (@normain/idp-role-contract) fixes these names across services,
  // a narrow exception to the SLAYZONE_ prefix rule. Hub-only process config: a task
  // agent must never inherit them (it would read a hub's role policy as its own).
  'IDP_ROLES_ENABLED',
  'IDP_ROLE_CLAIM',
  'IDP_ROLE_MAPPING',
  'IDP_RECHECK_INTERVAL_SECONDS'
])

/**
 * Produce the base env for a spawned USER-TERMINAL / agent child: keep the
 * user's own environment (PATH/HOME/toolchains) and any `global`-scoped SlayZone
 * var; strip every infra/secret/identity var, every unmanifested `SLAYZONE_*`
 * (fail closed), and every {@link NON_PREFIXED_INFRA} key. Values that are not
 * strings (an unset key present as `undefined`) are dropped, so the result is a
 * clean `Record<string,string>` ready for `child_process`/`node-pty`.
 *
 * The caller layers its per-spawn overlay (identity via buildMcpEnv, adapter
 * env, TERM/COLORTERM, etc.) AFTER this — so identity vars stripped here are
 * re-added with the correct per-spawn value, never the parent's stale one.
 *
 * Pure: never mutates `base`.
 */
export function sanitizeSpawnEnv(base: NodeJS.ProcessEnv): Record<string, string> {
  const out: Record<string, string> = {}
  for (const [key, value] of Object.entries(base)) {
    if (keptInSpawnEnv(key, value)) out[key] = value
  }
  restoreLauncherNodeEnv(out, base)
  return out
}

/** Records the launcher's NODE_ENV once SlayZone overrides it. */
export const LAUNCHER_NODE_ENV = 'SLAYZONE_LAUNCHER_NODE_ENV'

/**
 * Set `NODE_ENV` for a SlayZone process (`production` for the packaged app and the
 * hub) WITHOUT handing it to user terminals and agents: the launcher's value is
 * recorded in {@link LAUNCHER_NODE_ENV}, and {@link sanitizeSpawnEnv} /
 * {@link childProcessEnv} put it back. A leaked `production` makes `npm ci` skip
 * devDependencies and runs Vite/vitest outside dev mode (issue #171).
 *
 * Only the FIRST override records: a child that inherited an override (the hub under
 * the packaged app) and overrides again keeps the original launcher's value.
 */
export function overrideNodeEnv(
  env: NodeJS.ProcessEnv,
  // What `NODE_ENV` may hold under the consumer's typings: `string` for Node, the
  // 'development' | 'production' | 'test' union where Expo/React Native narrow it.
  value: NonNullable<NodeJS.ProcessEnv['NODE_ENV']>
): void {
  if (env.NODE_ENV === value) return
  if (env[LAUNCHER_NODE_ENV] === undefined) env[LAUNCHER_NODE_ENV] = env.NODE_ENV ?? ''
  env.NODE_ENV = value
}

/** Give a child's env the NODE_ENV the launcher had, if SlayZone overrode it. */
function restoreLauncherNodeEnv(
  env: Record<string, string | undefined>,
  base: NodeJS.ProcessEnv
): void {
  const launcher = base[LAUNCHER_NODE_ENV]
  if (launcher === undefined) return
  if (launcher === '') delete env.NODE_ENV
  else env.NODE_ENV = launcher
}

/** Whether one entry of a parent env survives into a spawned child's base env. */
function keptInSpawnEnv(key: string, value: unknown): value is string {
  if (typeof value !== 'string') return false
  if (NON_PREFIXED_INFRA.has(key)) return false
  // Fail closed: only an explicit `global` tag survives. infra/secret/identity AND
  // any unmanifested SLAYZONE_* are dropped.
  if (key.startsWith('SLAYZONE_')) return ENV_MANIFEST[key] === 'global'
  return true
}

/**
 * Env vars a caller layers onto a child's environment: an identity overlay, PATH
 * enrichment, a `GIT_INDEX_FILE`. A plain record, deliberately NOT `NodeJS.ProcessEnv`:
 * that type describes THIS process's `process.env`, and a runtime may augment it in
 * ways an overlay does not satisfy — Expo's ambient types (which the mobile app's
 * typecheck applies to the server sources behind `AppRouter`) make `NODE_ENV`
 * required, because a Metro bundle always inlines it. An `undefined` value unsets the
 * var in the child, as it does for `child_process`.
 */
export type EnvOverlay = Readonly<Record<string, string | undefined>>

/**
 * The `env` for a `node:child_process` spawn: {@link sanitizeSpawnEnv} of `base` with
 * `overlay` on top — exactly the object `{ ...sanitizeSpawnEnv(base), ...overlay }`
 * builds (same entries, same order), typed as the `NodeJS.ProcessEnv` child_process
 * asks for.
 *
 * Built as a copy of `base` minus the stripped entries rather than asserted to that
 * type, so it IS a `NodeJS.ProcessEnv` under every typing of it — Node's (a string
 * record) and Expo's (`NODE_ENV` required): `NODE_ENV` changes only to undo
 * SlayZone's own override ({@link overrideNodeEnv}), so it is otherwise present in the
 * child whenever it was in `base`.
 *
 * Pure: never mutates `base` or `overlay`.
 */
export function childProcessEnv(
  overlay?: EnvOverlay | null,
  base: NodeJS.ProcessEnv = process.env
): NodeJS.ProcessEnv {
  const env = { ...base }
  for (const [key, value] of Object.entries(env)) {
    if (!keptInSpawnEnv(key, value)) delete env[key]
  }
  restoreLauncherNodeEnv(env, base)
  return Object.assign(env, overlay)
}
