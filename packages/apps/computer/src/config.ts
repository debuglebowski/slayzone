/**
 * Computer configuration — env-first, layered over the computer's own config file
 * at `<ROOT>/computer.config.json` (see @slayzone/platform/slayzone-config). Precedence:
 *
 *   env var  >  <ROOT>/computer.config.json  >  default
 *
 * (plus the join-token embedded hubUrl as the lowest fallback). Env still
 * wins so operators / the supervised host can override per boot. There is no
 * separate `SLAYZONE_COMPUTER_CONFIG` path-pointing knob — one derived config file.
 *
 * @module computer/config
 */

import { createHash } from 'node:crypto'
import { homedir, hostname } from 'node:os'
import { isAbsolute } from 'node:path'
import { z } from 'zod'
import {
  DEFAULT_LOCAL_COMPUTER_NAME,
  getComputerConfigFilePath,
  ignoredComputerConfigKeys,
  loadComputerConfigFile,
  readComputerAgentResources,
  readComputerConfigSnapshot,
  readJsonObject,
  type ComputerConfig as ComputerConfigFile
} from '@slayzone/platform/slayzone-config'
import { hubUrlFromAddr, isBareAuthority, isLoopbackComputerUrl } from '@slayzone/platform/hub-addr'
import { decodeJoinToken, joinTokenCarriesCertPin } from '@slayzone/platform/join-token'

export const computerConfigSchema = z.object({
  /** `ws://` or `wss://` hub computer endpoint. */
  hubUrl: z.string().min(1),
  /**
   * Standalone supervisor installs the release the connected hub runs (`/health`
   * `version`). Default on; off = stay on the current release. Formerly `autoUpgrade`.
   */
  followHubVersion: z.boolean().optional(),
  /**
   * Additional hubs this computer serves, beyond `hubUrl`.
   *
   * OPT-IN, and absent by default. The credential store and the project-path
   * store have BOTH been keyed by hub host since they were written, so serving
   * several hubs needs no new persistence — only one dialer each.
   *
   * The cost is stated plainly because it cannot be designed away: every hub's
   * work runs as the SAME OS user, in the same `$HOME`, with the same
   * credentials. `allowedRoots` bounds the RPC surface, not the processes it
   * spawns — one shell command inside a pty leaves it. So this is a convenience,
   * not isolation: for real separation, run one computer per hub under its own
   * OS account, which is the boundary the kernel actually enforces.
   *
   * No env channel: `SLAYZONE_HUB_ADDRESS` carries a single authority
   * (`host[:port]`), and a comma-separated list would collide with that format.
   */
  hubUrls: z.array(z.string().min(1)).optional(),
  /** Required for first contact; later runs reconnect with stored credentials. */
  joinToken: z.string().min(1).optional(),
  /** Human-readable computer name shown on the hub. Defaults to the hostname. */
  name: z.string().min(1),
  /** Filesystem roots this computer may operate under (fs./git. commands). */
  allowedRoots: z.array(z.string().min(1)),
  /** Capability tags advertised at enrollment. */
  capabilities: z.array(z.string().min(1)),
  agentResources: z.unknown().transform(readComputerAgentResources).optional(),
  /**
   * Does this computer manage agent memory — hold background and warm starts under
   * memory pressure or at the live-agent cap, cap the warm pool, and hibernate idle
   * chats (docs/computer-resources.md)?
   *
   * Derived only, in {@link loadComputerConfig}: yes for a standalone computer; for
   * the desktop app's own supervised computer only when its config file sets
   * `agentResources` (an explicit opt-in). Absent (a config built by hand): yes.
   */
  agentMemoryManaged: z.boolean().optional(),
  /**
   * May a hub change `allowedRoots` (`computer.setAllowedRoots`)? T-27: folder
   * limits are the device user's decision, so NO by default — set them on the
   * device (`slay computer roots`, or `computer.config.json`).
   *
   * Derived only, in {@link loadComputerConfig}: true for the desktop app's own
   * supervised computer when every hub it dials is on loopback — there the hub is
   * the local app (login off, same user, same machine), and it widens the jail for
   * projects the user adds. No file key and no env var sets it, so nothing a hub
   * can write turns it on.
   */
  hubMayEditRoots: z.boolean().optional(),
  /**
   * A directory whose executables take precedence over PATH for every process this
   * computer starts — prepended in `buildSpawnEnv`, the one place both the pty and
   * the proc handler build a child's env. Exists so tests can swap an agent CLI for
   * a scripted fake (`@slayzone/test-utils/fake-claude`): a dir merely prepended to
   * the inherited PATH loses, because the computer adopts the login-shell PATH with
   * its entries FIRST at boot (login-shell-path.ts). Absolute: a relative dir would
   * resolve against each spawn's cwd. Env channel only (`ENV_VARS.binOverrideDir`).
   */
  binOverrideDir: z
    .string()
    .min(1)
    .refine((dir) => isAbsolute(dir), { message: 'must be an absolute path' })
    .optional(),
  /**
   * Where the direct-link listener binds (docs/direct-link.md): `host:port`,
   * authority only. Default {@link DEFAULT_DIRECT_LISTEN_ADDRESS} (loadComputerConfig
   * always sets it) — loopback, ephemeral port — so only a
   * client on this machine can ever reach it unless an operator says otherwise.
   * The listener never terminates TLS; a front end does.
   */
  directListenAddress: z
    .string()
    .refine(isBareAuthority, { message: 'must be host:port with no scheme or path' })
    .optional(),
  /**
   * The authority clients dial for the direct link — what the computer advertises
   * to its hubs. OPT-IN: absent, only a loopback listener is advertised, and the
   * hub offers that to same-machine clients only. The scheme is derived from the
   * host (`hubUrlFromAddr`): any non-loopback host means wss/https at a front end.
   */
  directPublicAddress: z
    .string()
    .refine(isBareAuthority, { message: 'must be host[:port] with no scheme or path' })
    .optional()
})
export type ComputerConfig = z.infer<typeof computerConfigSchema>

export const ENV_VARS = {
  followHubVersion: 'SLAYZONE_COMPUTER_FOLLOW_HUB_VERSION',
  // Pre-rename name of followHubVersion. Still read (an operator's service unit may
  // set it), the new name wins when both are set; reported by renamedConfigNotices.
  legacyAutoUpgrade: 'SLAYZONE_COMPUTER_AUTO_UPGRADE',
  // Authority ONLY — `host[:port]`, no scheme, no path. The dial scheme
  // (ws/wss) is derived from the host via hubUrlFromAddr (loopback → ws, any other
  // host → wss), and `/computers` is
  // appended here, so this env channel can never carry a scheme the CLI would
  // reinterpret (the retired `SLAYZONE_HUB_URL` ws-vs-http collision). computer.config.json
  // `hubUrl` + the join token still carry a FULL url (they're not env-inherited
  // into terminals, so outside the collision).
  hubAddress: 'SLAYZONE_HUB_ADDRESS',
  // HUB_-prefixed because the token is hub-scoped BY VALUE, not by reader: the hub
  // mints it and it embeds the hub's `wss://…/computers` url and a secret checked
  // against the hub's `join_tokens` row.
  // `mintJoinToken` binds it to NO computer (computer_id is NULL until redemption), so
  // any computer can redeem any unused token — the old `SLAYZONE_RUNNER_JOIN_TOKEN`
  // named its CONSUMER, which is what CLAUDE.md rule 2 forbids. `_TOKEN` suffix +
  // `HUB_` family per rule 3, matching the domain term used everywhere else
  // (`szjt1.`, the `join_tokens` table, mintJoinToken, POST /api/computers/join-token).
  joinToken: 'SLAYZONE_HUB_JOIN_TOKEN',
  // Read only by the computer (rule 2), a directory (rule 3). See `binOverrideDir`.
  binOverrideDir: 'SLAYZONE_COMPUTER_BIN_OVERRIDE_DIR',
  // Read only by the computer (rule 2), authority only (rule 5); LISTEN vs PUBLIC
  // are two concepts (rule 4), mirroring SLAYZONE_HUB_LISTEN/PUBLIC_ADDRESS.
  directListenAddress: 'SLAYZONE_COMPUTER_LISTEN_ADDRESS',
  directPublicAddress: 'SLAYZONE_COMPUTER_PUBLIC_ADDRESS'
  // No alias for the pre-rename `SLAYZONE_RUNNER_JOIN_TOKEN`: it never shipped.
  // The published computer betas (0.36.0-beta.2/3) read `SLAYZONE_JOIN_TOKEN`, and
  // the name it was renamed FROM only ever existed on unreleased main, so there is
  // no operator env carrying it. Unmanifested ⇒ sanitizeSpawnEnv strips it, and
  // loadComputerConfig ignores it, so setting it fails loudly with the
  // missing-SLAYZONE_HUB_JOIN_TOKEN error rather than half-working.
  // allowedRoots has NO env channel: a SUPERVISED computer self-derives its FS
  // path-jail to `[homedir()]` (below) unless its own computer.config.json keeps the
  // roots its loopback hub set ({@link supervisedComputerConfigFile}), a STANDALONE
  // computer gets it from <ROOT>/computer.config.json `allowedRoots` (+ the ROOT
  // default in bin.ts). The
  // computer NAME likewise has no env channel — it derives from SUPERVISED (→
  // DEFAULT_LOCAL_COMPUTER_NAME) or computer.config.json `computerName`, else the hostname.
  // There is no certificate pin on any channel: a wss:// hub's front end is verified
  // the normal way (see ignoredCertPinNotices).
} as const

export const DEFAULT_CAPABILITIES = ['pty', 'git', 'fs', 'proc'] as const

/** The direct-link listener's default bind: loopback, ephemeral port. */
export const DEFAULT_DIRECT_LISTEN_ADDRESS = '127.0.0.1:0'

type Env = Record<string, string | undefined>

/**
 * Map `<ROOT>/computer.config.json` onto the computer's effective config shape.
 * This is the SINGLE config file for a standalone computer — the former
 * `SLAYZONE_COMPUTER_CONFIG` env var (a second path-pointing knob at an arbitrary
 * file) is gone; there is one derived config at `<ROOT>/computer.config.json`.
 */
function fromSharedConfig(shared: ComputerConfigFile): Partial<ComputerConfig> {
  const out: Partial<ComputerConfig> = {}
  const followHubVersion = shared.followHubVersion ?? shared.autoUpgrade
  if (followHubVersion !== undefined) out.followHubVersion = followHubVersion
  if (shared.hubUrl !== undefined) out.hubUrl = shared.hubUrl
  if (shared.hubUrls !== undefined) out.hubUrls = shared.hubUrls
  if (shared.joinToken !== undefined) out.joinToken = shared.joinToken
  if (shared.computerName !== undefined) out.name = shared.computerName
  // The FS path-jail — locally-declared only, never sourced from hub-pushed data.
  if (shared.allowedRoots !== undefined) out.allowedRoots = shared.allowedRoots
  if (shared.directListenAddress !== undefined) out.directListenAddress = shared.directListenAddress
  if (shared.directPublicAddress !== undefined) out.directPublicAddress = shared.directPublicAddress
  if (shared.agentResources !== undefined) out.agentResources = shared.agentResources
  return out
}

/**
 * A SUPERVISED computer (the desktop app's own) reads `allowedRoots` and
 * `agentResources` from its own config file. Connection identity — hubUrl, hubUrls, joinToken, name,
 * direct-link addresses — stays ignored: the Electron host supplies those in full,
 * and a file must never point this computer at another hub or change whether its
 * hub may edit its roots (`hubMayEditRoots` is still derived only).
 *
 * Why this key: its loopback hub edits the roots (Settings → Computers → Folders, and
 * the hub's widening for project / work folders), and `computer.setAllowedRoots`
 * persists them to exactly this file (handlers/computer-config.ts). Unread, every
 * folder the user added vanished on the next launch while the UI had said saved.
 * Reading it back applies the user's choice at boot — before any hub frame — and
 * cannot widen the jail beyond it:
 *  - it is the computer's OWN file, `<ROOT>/computer.config.json` with ROOT the
 *    desktop's channel-scoped `~/.slayzone/<dev|stable>/computer` (never a
 *    standalone computer's root, which is its launch dir);
 *  - no hub frame can write it (a protected path of the path jail, main.ts); only
 *    `computer.setAllowedRoots` does, which only the desktop's own loopback hub may
 *    call;
 *  - never the legacy shared `config.json` beside it.
 *
 * Absolute non-empty strings only; a missing, unreadable or malformed file, or no
 * usable entry, keeps the `[homedir()]` default (never an error: the desktop's
 * computer must start). A root that does not exist right now (an unmounted drive)
 * is kept — the jail skips it until it is there.
 */
export function supervisedComputerConfigFile(
  path: string = getComputerConfigFilePath()
): Pick<ComputerConfigFile, 'allowedRoots' | 'agentResources'> {
  const raw = readJsonObject(path)
  const agentResources = readComputerAgentResources(raw?.agentResources)
  const policy = agentResources ? { agentResources } : {}
  const declared = raw?.allowedRoots
  if (!Array.isArray(declared)) return policy
  const roots = [
    ...new Set(
      declared.filter((r): r is string => typeof r === 'string' && r.length > 0 && isAbsolute(r))
    )
  ]
  return roots.length > 0 ? { ...policy, allowedRoots: roots } : policy
}

/**
 * Assemble the effective config. Precedence (low→high):
 *   defaults ← <ROOT>/computer.config.json ← environment
 * (with the join-token embedded hubUrl as the lowest fallback). Throws with
 * a readable message when required fields are missing.
 *
 * `shared` defaults to reading `<ROOT>/computer.config.json` ONLY for a STANDALONE
 * computer using the real `process.env`. It is skipped ({}) when:
 *   - a test passes its own `env` object (hermetic — never touch the dev's real
 *     config file), or
 *   - `SLAYZONE_SUPERVISED=1` — the app-spawned local computer
 *     (startLocalComputerWithAutoEnroll passes `{...process.env}`, which carries
 *     SUPERVISED=1). Mirrors the hub's supervised no-op: the Electron host
 *     supplies the computer's env in full (SLAYZONE_HUB_ADDRESS / SLAYZONE_HUB_JOIN_TOKEN),
 *     and the name derives from SUPERVISED (→ DEFAULT_LOCAL_COMPUTER_NAME), so the
 *     shared file must not leak into it — except its `allowedRoots`, the roots its
 *     own hub set ({@link supervisedComputerConfigFile}).
 * Callers can also pass an explicit shared config to test the layering.
 */
export function loadComputerConfig(
  env: Env = process.env,
  shared: ComputerConfigFile = env !== process.env
    ? {}
    : env.SLAYZONE_SUPERVISED === '1'
      ? supervisedComputerConfigFile()
      : loadComputerConfigFile()
): ComputerConfig {
  const fromShared = fromSharedConfig(shared)

  // A join token is self-sufficient: it embeds the hub's `wss://…/computers` URL.
  // Decode it and use that as the LOWEST-precedence fallback for hubUrl, so
  // `SLAYZONE_HUB_JOIN_TOKEN=… computer` works with no other config. An explicit hubUrl
  // (file or env) still wins, so an operator can point a token at a different
  // endpoint. A malformed token decodes to null → no fallback (schema then reports
  // the missing hubUrl, exactly as before). A pin an older hub put in the token is
  // ignored (decodeJoinToken drops it; ignoredCertPinNotices reports it).
  //
  // Env precedence: env > computer.config.json. Resolved ONCE here so the token-decode
  // fallback and the `joinToken` field can never disagree about which channel won.
  const envJoinToken = env[ENV_VARS.joinToken]
  const joinToken = envJoinToken ?? fromShared.joinToken
  const fromToken = joinToken ? decodeJoinToken(joinToken) : null

  // The env channel carries only the hub AUTHORITY (host[:port]); compose the
  // full `ws(s)://<addr>/computers` dial url here, scheme from the host (rule A1:
  // loopback → ws, any other host → wss). computer.config.json / join-token
  // fallbacks below still supply a full url directly.
  const envAddress = env[ENV_VARS.hubAddress]
  const hubUrlFromEnv =
    envAddress !== undefined ? hubUrlFromAddr(envAddress, 'ws', '/computers') : undefined

  const envFollowHubVersion = env[ENV_VARS.followHubVersion] ?? env[ENV_VARS.legacyAutoUpgrade]

  const merged = {
    // Supervised local computer → the shared const so the hub's dedup collapses it
    // to one row; standalone → the hostname (computer.config.json `computerName` overrides
    // via ...fromShared below).
    name: env.SLAYZONE_SUPERVISED === '1' ? DEFAULT_LOCAL_COMPUTER_NAME : hostname(),
    // FS path-jail default. Supervised local computer → `[homedir()]` (it operates
    // on the user's own projects under $HOME), unless its own file keeps the roots
    // its hub set; standalone → `[]` here, then computer.config.json `allowedRoots`
    // (...fromShared below) or the SLAYZONE_ROOT fallback in bin.ts. No env channel
    // either way.
    allowedRoots: env.SLAYZONE_SUPERVISED === '1' ? [homedir()] : ([] as string[]),
    capabilities: [...DEFAULT_CAPABILITIES],
    followHubVersion: env.SLAYZONE_SUPERVISED !== '1',
    directListenAddress: DEFAULT_DIRECT_LISTEN_ADDRESS,
    ...(fromToken ? { hubUrl: fromToken.hubUrl } : {}),
    // <ROOT>/computer.config.json — base under env (spread after). The single config file.
    ...fromShared,
    ...(hubUrlFromEnv !== undefined ? { hubUrl: hubUrlFromEnv } : {}),
    ...(envJoinToken !== undefined ? { joinToken: envJoinToken } : {}),
    ...(envFollowHubVersion !== undefined
      ? {
          followHubVersion:
            envFollowHubVersion === '1'
              ? true
              : envFollowHubVersion === '0'
                ? false
                : envFollowHubVersion
        }
      : {}),
    ...(env[ENV_VARS.binOverrideDir] !== undefined
      ? { binOverrideDir: env[ENV_VARS.binOverrideDir] }
      : {}),
    ...(env[ENV_VARS.directListenAddress] !== undefined
      ? { directListenAddress: env[ENV_VARS.directListenAddress] }
      : {}),
    ...(env[ENV_VARS.directPublicAddress] !== undefined
      ? { directPublicAddress: env[ENV_VARS.directPublicAddress] }
      : {})
  }

  const result = computerConfigSchema.safeParse(merged)
  if (result.success) {
    // See `hubMayEditRoots`: the desktop's own computer, talking to the desktop's
    // own loopback hub, and nothing else.
    result.data.hubMayEditRoots =
      env.SLAYZONE_SUPERVISED === '1' &&
      effectiveHubUrls(result.data).every((url) => isLoopbackComputerUrl(url))
    // See `agentMemoryManaged`: the desktop's own computer shares the machine with
    // the user's apps, so it manages memory only when its own file asks for it.
    result.data.agentMemoryManaged =
      env.SLAYZONE_SUPERVISED !== '1' || result.data.agentResources !== undefined
  }
  if (!result.success) {
    const issues = result.error.issues
      .map((i) => `${i.path.join('.') || '(root)'}: ${i.message}`)
      .join('; ')
    throw new Error(
      `invalid computer configuration (${issues}). Set ${ENV_VARS.hubAddress} (and ${ENV_VARS.joinToken} for first contact) or a <ROOT>/computer.config.json.`
    )
  }

  // Plaintext `ws://` is for a hub on THIS machine only. Credentials and the
  // command stream would cross the network unencrypted otherwise, and the hub does
  // not terminate TLS itself — a reachable hub sits behind a front end that does,
  // so a non-loopback hub is always a `wss://` url. The env channel can never
  // produce the bad shape (hubUrlFromAddr picks `wss` for a non-loopback host), so
  // this only trips on a full url supplied via computer.config.json / a join token.
  // EVERY hub this computer dials is checked, not only `hubUrl`: `hubUrls` wins over
  // it at dial time (`effectiveHubUrls`), so guarding one field alone leaves the
  // others free to carry the bad shape.
  for (const url of effectiveHubUrls(result.data)) {
    if (urlProtocol(url) === 'ws:' && !isLoopbackComputerUrl(url)) {
      throw new Error(
        `plaintext ws:// is only allowed for a hub on this machine; got '${url}'. ` +
          `A hub other machines reach is served over TLS by its front end — use a wss:// url.`
      )
    }
  }
  return result.data
}

/**
 * Certificate pins an older release enforced and this one IGNORES, one notice each.
 *
 * The hub never terminates TLS, so there is no hub certificate left to pin: a
 * `wss://` hub is reached through a front end whose certificate is verified the
 * normal way (CA chain + hostname, against Node's trust store). A pin still sitting
 * in a join token from an older hub, or in `computer.config.json`, could only ever
 * fail against that certificate. It is ignored rather than refused, so a computer
 * enrolled before the change keeps working against a CA-fronted hub; and it is
 * reported here, so the move from pinning to CA verification is never silent.
 * Verification itself is never relaxed — there is no switch that skips it.
 *
 * Same sources and precedence as {@link loadComputerConfig}: the join token from
 * env, else from the config file, and the file only for a standalone computer.
 */
export function ignoredCertPinNotices(
  env: Env = process.env,
  shared: ComputerConfigFile = env === process.env && env.SLAYZONE_SUPERVISED !== '1'
    ? loadComputerConfigFile()
    : {},
  ignoredFileKeys: readonly string[] = env === process.env && env.SLAYZONE_SUPERVISED !== '1'
    ? ignoredComputerConfigKeys()
    : []
): string[] {
  const notices: string[] = []
  const joinToken = env[ENV_VARS.joinToken] ?? shared.joinToken
  if (joinToken && joinTokenCarriesCertPin(joinToken)) {
    notices.push(
      'ignoring the certificate pin in the join token (minted by an older hub): ' +
        "the hub's certificate is verified against the trusted CAs instead"
    )
  }
  if (ignoredFileKeys.includes('pinnedCertSha256')) {
    notices.push(
      "ignoring 'pinnedCertSha256' in computer.config.json: certificate pinning was removed and " +
        "the hub's certificate is verified against the trusted CAs instead — delete the key"
    )
  }
  return notices
}

/**
 * A pre-rename setting name still in use (`autoUpgrade` →
 * `followHubVersion`). It keeps working; said once at boot so the operator can
 * move to the new name. Same sources as {@link loadComputerConfig}.
 */
export function renamedConfigNotices(
  env: Env = process.env,
  shared: ComputerConfigFile = env === process.env && env.SLAYZONE_SUPERVISED !== '1'
    ? loadComputerConfigFile()
    : {}
): string[] {
  const notices: string[] = []
  if (env[ENV_VARS.legacyAutoUpgrade] !== undefined)
    notices.push(
      `'${ENV_VARS.legacyAutoUpgrade}' was renamed to '${ENV_VARS.followHubVersion}'; the old name still works`
    )
  if (shared.autoUpgrade !== undefined)
    notices.push(
      "'autoUpgrade' in computer.config.json was renamed to 'followHubVersion'; the old key still works"
    )
  return notices
}

/** Parse a url's protocol (`ws:` / `wss:` / …), or `null` if malformed. */
function urlProtocol(url: string): string | null {
  try {
    return new URL(url).protocol
  } catch {
    return null
  }
}

/** Every hub this computer dials — `hubUrls` when set, else the single `hubUrl`.
 *  De-duplicated, because the same hub twice would mean two dialers racing over
 *  one credential entry. */
export function effectiveHubUrls(config: ComputerConfig): string[] {
  const all = config.hubUrls && config.hubUrls.length > 0 ? config.hubUrls : [config.hubUrl]
  return [...new Set(all)]
}

/** Only explicitly unsaved prompts survive a supervisor replacement. Ordinary
 * file keys, including deletions, always resolve from current device policy. */
export interface ComputerBootSeed {
  connection?: Pick<ComputerConfigFile, 'hubUrl' | 'hubUrls' | 'joinToken'>
  launchOverrides?: Pick<ComputerConfigFile, 'computerName' | 'allowedRoots'>
  fileFingerprint?: string
  currentFileSeen?: boolean
}
export function loadBootComputerConfig(
  seed: Partial<ComputerConfig> & ComputerBootSeed,
  env: NodeJS.ProcessEnv = process.env,
  file?: ComputerConfigFile,
  fingerprint?: string
): ComputerConfig {
  const current =
    file === undefined
      ? readComputerConfigSnapshot(undefined, { allowLegacy: !seed.currentFileSeen })
      : {
          config: file,
          fingerprint:
            fingerprint ?? createHash('sha256').update(JSON.stringify(file)).digest('hex')
        }
  const overrides = seed.fileFingerprint === current.fingerprint ? seed.launchOverrides : undefined
  const connection = seed.fileFingerprint === current.fingerprint ? seed.connection : undefined
  return loadComputerConfig(env, { ...current.config, ...connection, ...overrides })
}

/** Static host-owned policy; folder roots already reload live from the device file. */
export function hostConfigurationKey(config: ComputerConfig): string {
  return createHash('sha256')
    .update(
      JSON.stringify({
        hubs: effectiveHubUrls(config),
        name: config.name,
        capabilities: config.capabilities,
        binOverrideDir: config.binOverrideDir ?? null,
        // Only when set: an unset key must hash exactly as before it existed, or
        // every upgraded host reads as reconfigured and restarts on its old release.
        ...(config.agentResources ? { agentResources: config.agentResources } : {})
      })
    )
    .digest('hex')
}
