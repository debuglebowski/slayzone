import type { SlayzoneDb } from '@slayzone/platform'
import {
  getSlayzoneReleaseChannel,
  getSlayzoneHomeDir,
  isHubLoginRequired
} from '@slayzone/platform'
import { readBootstrapOwner } from '@slayzone/platform/hub-owner-file'
import {
  HOOK_SUPPORTED_AGENT_IDS,
  isBuiltinAgentId,
  isChatSupported,
  modeAgentId,
  type HookAgentId,
  type AgentId
} from '@slayzone/terminal-contracts'

/** Path the agent lifecycle hook (notify.sh) POSTs to — see agent-hook.ts. */
export const AGENT_HOOK_PATH = '/api/agent-hook'

/**
 * A resolved REMOTE hub target for a task whose PTY runs on a computer
 * (hub/computer split, Model A). Built by the caller (pty-manager, via an injected
 * provider) and passed IN so `buildMcpEnv` stays a pure function of its inputs.
 *
 * `null`/absent (today's only path, and every local spawn) => the loopback env
 * below is byte-identical to before this seam existed.
 */
export interface RemoteMcpEnv {
  /** Non-empty computer id this session's OS process spawns on. */
  computerId: string
  /**
   * The hub's externally-reachable HTTP base URL (e.g. `https://hub:8443`), no
   * trailing slash. The provider MUST return `null` rather than an empty/invalid
   * base. Not written into the agent env: neither the hook nor `slay` dials it.
   *
   * The AGENT HOOK posts to the COMPUTER's own loopback `/api/agent-hook`, and the
   * computer relays to the hub over its authenticated ws channel (so the agent env
   * is byte-identical local vs remote and carries no per-agent hub bearer). The
   * `slay` CLI dials `SLAYZONE_HUB_ADDRESS`, which the COMPUTER also sets — the
   * authority it dials this hub at (apps/computer handlers/spawn-env.ts) — because
   * only that side knows how its box reaches the hub.
   */
  hubBaseUrl: string
}

/**
 * Resolves the remote hub target (base URL) for a session that spawns on a
 * computer. Injected by the composition root; UNSET by default (so
 * `resolveRemoteMcpEnv` short-circuits to `null` and every spawn keeps today's
 * loopback env). Kept a plain function so `buildMcpEnv` itself stays a pure
 * function of its inputs — the impurity (read the hub URL) lives behind this
 * seam.
 */
export type RemoteMcpEnvProvider = (args: {
  taskId: string | undefined
  computerId: string
  mode?: AgentId
}) => Promise<RemoteMcpEnv | null> | RemoteMcpEnv | null

/**
 * Resolve the remote target for a spawn: `null` for a hub-local session
 * (`computerId == null` — today's only path) or when no provider is wired. Only a
 * `computerId != null` session with a provider mints/reads a target. Never throws
 * — a provider error degrades to `null` (spawn continues; the remote backend's
 * own routing surfaces a hard failure if the computer is truly unreachable).
 */
export async function resolveRemoteMcpEnv(
  provider: RemoteMcpEnvProvider | null | undefined,
  args: { taskId: string | undefined; computerId: string | null; mode?: AgentId }
): Promise<RemoteMcpEnv | null> {
  if (args.computerId == null || !provider) return null
  try {
    const resolved = await provider({
      taskId: args.taskId,
      computerId: args.computerId,
      mode: args.mode
    })
    if (!resolved) return null
    // Enforce the provider contract defensively: a blank base URL would yield an
    // empty hub target + a relative hook URL (both broken on the computer), so
    // treat it as "no valid remote target" rather than emit a poisoned env.
    if (resolved.hubBaseUrl.trim() === '') return null
    return resolved
  } catch {
    return null
  }
}

/**
 * Build MCP env vars for AI agent subprocesses (PTY shells + chat-mode SDK spawns).
 * Both transports must inject the same set so `slay` CLI and MCP tools resolve the
 * current task identically. Keep PTY + chat in sync by routing through this helper.
 *
 * When `mode` is supplied AND the agent it runs (`modeAgentId` — the mode itself
 * for a built-in, the wrapped agent for a user-defined provider) supports hook
 * lifecycle events (see HOOK_SUPPORTED_AGENT_IDS), also injects:
 *   SLAYZONE_AGENT_HOOK_URL  - URL for POST /api/agent-hook. LOCAL only: the
 *                              loopback URL. On a REMOTE computer it is NOT set
 *                              here — the computer overlays its OWN loopback URL at
 *                              spawn (see computer handlers/pty.ts) and relays to
 *                              the hub over its ws channel, so the agent env is
 *                              byte-identical local vs remote.
 *   SLAYZONE_AGENT_ID        - the AGENT id (passed back as the envelope's top-level
 *                              `agentId`, which the server accepts only when it
 *                              names a known agent). Equals the mode for a built-in.
 *                              The mode travels in the context blob as `mode` when
 *                              it differs (a user-defined provider). A chat mode
 *                              gets this var too (without any other hook env): see
 *                              the SLAYZONE_AGENT_SURFACE assignment below.
 *   SLAYZONE_ROOT            - resolved on-disk anchor, set for EVERY spawn (not
 *                              just hook-capable ones): the `slay` CLI inside the
 *                              child finds the DB directly in `<ROOT>` (same one
 *                              the hub uses). See the note at the assignment for
 *                              why the child can no longer derive this itself.
 *   SLAYZONE_AGENT_HOOK_CONTEXT
 *                            - an OPAQUE JSON blob carrying every identity field
 *                              the server needs to attribute a hook (taskId,
 *                              projectId, agentId, mode, channel). The
 *                              benign `notify.sh` forwards it VERBATIM without
 *                              naming any field — so adding a new identity field
 *                              later touches only this function + the server,
 *                              never the shared shell script (the file that rots
 *                              when an older channel clobbers it). Pairs with
 *                              `SLAYZONE_AGENT_HOOK_URL`: same subsystem prefix,
 *                              one says WHERE to post, one says WHO is posting.
 *                              (Renamed from `SLAYZONE_HOOK_CONTEXT`; notify.sh
 *                              still reads the old name as a fallback so an
 *                              older release channel's app can feed a newer
 *                              shared script — see notify.sh v4.)
 *
 * `remote` (a task's pty routed to a computer) only suppresses the loopback hook
 * URL (the computer supplies it). It injects NO hub URL and NO bearer: the hook
 * posts to computer loopback, and the computer overlays `SLAYZONE_HUB_ADDRESS` with
 * the authority it dials this hub at, so `slay` reaches the hub that spawned it —
 * never a hub `slay hub use` / `hub login` stored on that machine (see
 * apps/cli/hub-config.ts). With no `remote` (the default) nothing about the local
 * env changes.
 *
 * `SLAYZONE_HUB_ADDRESS` IS injected for a local spawn — this hub's own loopback
 * address. It is infra-scoped, so sanitizeSpawnEnv strips whatever the parent held
 * and this re-adds the correct per-spawn value, which is exactly the contract
 * `buildBaseEnv` describes ("per-spawn identity is re-added afterward via mcpEnv").
 *
 * This used to say the CLI resolved the port from `settings.server_port` in the DB.
 * That contract is dead: the CLI stopped reading that row, so a `slay` inside a pty
 * had NO pinned address and fell through to probing the fixed per-channel port —
 * which answers for whichever install happens to hold it. Under e2e that is the
 * developer's live app, so a test could mutate real data. Telling the child its
 * address is the fix; `probeFixedPort` additionally verifies the responder's root
 * (apps/cli/local-hub.ts) so the derive path fails closed rather than guessing.
 */
export async function buildMcpEnv(
  db: SlayzoneDb | null | undefined,
  taskId: string | undefined,
  mode?: AgentId,
  /** Explicit project id — set when the caller already knows it without a task row
   *  (the warm pool boots an agent under a reserved task id before that task is
   *  created). Takes priority over the task-derived lookup so `SLAYZONE_PROJECT_ID`
   *  is always present. */
  projectId?: string,
  /** Resolved remote hub target when this session runs on a computer.
   *  Absent/`null` => local loopback env (byte-identical to before the seam). */
  remote?: RemoteMcpEnv | null
): Promise<Record<string, string>> {
  const env: Record<string, string> = {}
  if (taskId) env.SLAYZONE_TASK_ID = taskId
  const resolvedProjectId =
    projectId ??
    (taskId
      ? (
          await db?.get<{ project_id?: string }>('SELECT project_id FROM tasks WHERE id = ?', [
            taskId
          ])
        )?.project_id
      : undefined)
  if (resolvedProjectId) env.SLAYZONE_PROJECT_ID = resolvedProjectId

  // Gate on the AGENT the mode runs, never the mode id. A user-defined provider
  // has its own id, so gating on that made every one of them hook-INcapable: no
  // hook env, notify.sh exited at its URL guard, the conversation was never
  // captured, and each restart started an empty session. Its declared agent is
  // read only for a non-built-in mode (built-ins never re-resolve — see
  // `modeAgentId`); with no db (pre-init) it stays unresolved, i.e. not capable.
  let agentId: string | undefined
  if (mode) {
    const declaredType = isBuiltinAgentId(mode)
      ? null
      : (await db?.get<{ type: string }>('SELECT type FROM agents WHERE id = ?', [mode]))?.type
    agentId = modeAgentId(mode, declaredType)
  }
  const hookCapable = Boolean(agentId && HOOK_SUPPORTED_AGENT_IDS.has(agentId as HookAgentId))

  // The agent is driven through a chat, not a terminal — so `slay` can tell the two
  // apart (a chat shows a created artifact inline, so `artifacts create` does not
  // also open the artifact panel). Local and remote alike; absent for a terminal.
  //
  // A chat agent is still the agent: `slay` credits what it writes to it
  // (cli-author.ts), links a subtask it splits off to its task, and refuses to let
  // it wait on its own chat turn. So it carries SLAYZONE_AGENT_ID — but nothing
  // else of the hook env: the chat runtime owns its session and derives its reports
  // from the CLI's own stream (computer handlers/agent-reports.ts), so its hooks
  // must not be forwarded too. notify.sh forwards only with a hook URL, which a
  // chat spawn never gets (here: not hook-capable; on a computer: spawn-env.ts
  // gives it only to a hook agent).
  if (agentId && isChatSupported(agentId)) {
    env.SLAYZONE_AGENT_SURFACE = 'chat'
    env.SLAYZONE_AGENT_ID = agentId
  }

  // On-disk anchor for EVERY spawn, hook-capable or not — this hub's own root,
  // which the `slay` CLI inside the child uses to find the DB (post-flattening
  // the DB sits directly in `<ROOT>`, no `storage/` level).
  //
  // Unconditional on purpose. The hub is the only process that knows where its
  // state lives, and a child can no longer derive it: with the desktop app's
  // supervised roles channel-scoped (`~/.slayzone/<dev|stable>/hub`), the old
  // "everyone falls through to ~/.slayzone" assumption is dead. Worse, a pty
  // routed through the co-located LOCAL COMPUTER inherits that computer's own
  // (different, role-scoped) SLAYZONE_ROOT through the base env — the manifest
  // tags the var `global`, so sanitizeSpawnEnv keeps it. Setting it here means
  // the hub's value always overrides that inherited one at the spawn boundary
  // (the computer applies these overrides last), so a plain shell resolves the same
  // DB an agent does instead of pointing at the computer's credential dir.
  env.SLAYZONE_ROOT = getSlayzoneHomeDir()

  // The opaque identity blob the benign notify.sh forwards verbatim. Built ONLY
  // for hook-capable spawns (it rides the hook env). Carries every field the
  // server needs to resolve/attribute a hook — the per-field list lives HERE, in
  // TypeScript, never in the shared shell script (which is what rotted). `v` is
  // the envelope version; `releaseChannel` is attribution-only (which release
  // channel fired the hook), so a future cross-release-channel clobber is
  // visible in Diagnostics.
  function setHookIdentity(): void {
    env.SLAYZONE_AGENT_ID = agentId as string
    const ctx: Record<string, unknown> = {
      v: 1,
      agentId,
      releaseChannel: getSlayzoneReleaseChannel()
    }
    // The conversation ledger and the PTY registry are keyed by MODE, which equals
    // the agent only for a built-in. A user-defined provider's mode rides here so
    // its conversation is filed under its own mode, not under the built-in agent's
    // (where the two would resume each other's sessions). Omitted when equal, so
    // every built-in payload is unchanged.
    if (mode && mode !== agentId) ctx.mode = mode
    if (taskId) ctx.taskId = taskId
    if (resolvedProjectId) ctx.projectId = resolvedProjectId
    env.SLAYZONE_AGENT_HOOK_CONTEXT = JSON.stringify(ctx)
  }

  if (remote) {
    // Remote computer: the agent posts to the COMPUTER's own loopback /api/agent-hook
    // (the computer overlays SLAYZONE_AGENT_HOOK_URL at spawn and relays to the hub
    // over its ws channel). So we set NO hub URL, NO bearer, and NO hook URL here
    // — the identity env is byte-identical to a local spawn. Nor the hub address:
    // the computer overlays SLAYZONE_HUB_ADDRESS with how ITS box reaches this hub.
    if (hookCapable) setHookIdentity()
    return env
  }

  // Local (hub-local — today's only path): loopback.
  const serverPort = (globalThis as Record<string, unknown>).__serverPort as number | undefined

  if (serverPort) {
    // Tell every child WHICH app it belongs to — plain shells included, not just
    // hook-capable agents: `slay` is run by hand in a terminal far more often than
    // by an agent, and an unpinned `slay` is precisely the one that goes probing.
    // Authority only (host:port), per the env naming rules — the scheme derives
    // from the host (loopback → http), and this one is loopback.
    env.SLAYZONE_HUB_ADDRESS = `127.0.0.1:${serverPort}`

    // A hub that requires login (`SLAYZONE_HUB_REQUIRE_LOGIN=1`) requires it from
    // every caller, including one on this same box — so an in-task `slay`, or the
    // CLI a hook-capable agent shells out to, needs a bearer to do anything. The
    // hub's own bootstrap-owner file is that credential: it is a real user session,
    // provisioned specifically so a co-located caller is never locked out (see
    // bootstrap-owner.ts). Reusing SLAYZONE_HUB_TOKEN means the CLI's EXISTING
    // env-var resolution (hub-config.ts, checked before discovery) picks it up with
    // no new code path — and the var is already tagged `secret` in ENV_MANIFEST, so
    // sanitizeSpawnEnv strips any inherited copy first.
    //
    // Absent when login is off (the desktop app's hub): no auth is required there,
    // and there is no owner file to read (ensureBootstrapOwner never runs) — so this
    // block is a no-op and every such spawn is unchanged.
    if (isHubLoginRequired()) {
      const owner = await readBootstrapOwner(getSlayzoneHomeDir())
      if (owner?.token) env.SLAYZONE_HUB_TOKEN = owner.token
    }
  }

  if (serverPort && hookCapable) {
    env.SLAYZONE_AGENT_HOOK_URL = `http://127.0.0.1:${serverPort}${AGENT_HOOK_PATH}`
    setHookIdentity()
  }

  return env
}
