import { securityEvent } from '@slayzone/platform/security-log'
import { createDirectListener, type DirectListener } from './direct/listener'
import { createDirectGrantStore, type DirectGrantStore } from './direct/grants'
import type { DirectPtyService } from './handlers/pty'
import type { DirectChatService, DirectTaskDataService } from './handlers/chat-runtime'
import { createDirectGrantHandlers } from './direct/handlers'
import { createRtcAnswerer, type RtcAnswerer } from './direct/rtc-answerer'
import { loadRtcPolyfill, rtcRuntimeAvailable, type RtcPolyfill } from './direct/rtc-runtime'
import { createPtyHistory, ptyHistoryDir } from './pty-history'
import { createChatRuntimeHandlers } from './handlers/chat-runtime'
import { assertChatControlScope, isChatControlRequest } from './chat-control-scope'
/**
 * Computer main — wires config + credential store + hub dialer into a running
 * exec node. The transport, enrollment, heartbeats, and reconnect logic live in
 * `@slayzone/computer-transport`; this module owns the hub→computer request DISPATCH TABLE that
 * routes each method to its exec handler (pty.*, git.*, fs.*, proc.*), plus a
 * graceful `computer.shutdown`. Unknown methods answer `-32001 unimplemented`.
 *
 * T-27: the dispatcher is also where every hub request is checked for its actor
 * (refused without one — a pre-v3 hub), mapped from a jail refusal to
 * `refusedByComputer`, and written as exactly one line to the local request log
 * (`request-log.ts`). `ping` alone is answered inside the dialer and not logged:
 * it is liveness, not work.
 *
 * @module computer/main
 */

import { unwatchFile, watchFile } from 'node:fs'
import { dirname, join } from 'node:path'
import { totalmem } from 'node:os'
import {
  createFileCredentialStore,
  credentialsFilePath,
  HubDialer,
  hubHostFromUrl,
  type ComputerCredentialStore,
  type ComputerIdentity
} from '@slayzone/computer-transport/client'
import {
  COMPUTER_EXIT_NEEDS_RE_ENROLLMENT,
  ComputerTransportErrorCodes,
  ComputerToHubMethods,
  HubToComputerMethods,
  JSON_RPC_INTERNAL_ERROR,
  RpcError,
  chatIdlePolicyResultSchema,
  computerShutdownParamsSchema,
  directRtcOfferParamsSchema,
  projectNotPlacedError,
  requestActorSchema
} from '@slayzone/computer-transport/shared'
import { hubAddrFromUrl } from '@slayzone/platform/hub-addr'
import { DESKTOP_COMPUTER_CAPABILITY } from '@slayzone/platform/computer-identity'
import { AI_CONFIG_HASH_CAPABILITY } from '@slayzone/ai-config/config-fs'
import { getComputerConfigFilePath } from '@slayzone/platform/slayzone-config'
import { DEFAULT_DIRECT_LISTEN_ADDRESS, effectiveHubUrls, type ComputerConfig } from './config'
import {
  implicitSpawnScope,
  JailViolationError,
  runInScopeJail,
  type ScopeJail,
  scopedSpawnCwd,
  setProtectedPaths,
  withDeclaredRoot
} from './path-jail'
import type { WirePathScope } from '@slayzone/platform/path-scope'
import { createRequestLog, REQUEST_LOG_DIR_NAME, type RequestLog } from './request-log'
import { startHostIdReconciler } from './host-id'
import { createAgentHookServer } from './handlers/agent-hook'
import { createComputerCliRelay, type ComputerCliRelay } from './cli-relay'
import { createFsHandlers } from './handlers/fs'
import { createSlayHandlers } from './handlers/slay'
import { createGhHandlers } from './handlers/gh'
import { createClaudeSessionHandlers } from './handlers/claude-session'
import { createGitHandlers } from './handlers/git'
import { createGitOpHandlers } from './handlers/git-op'
import { createExecRunHandlers } from './handlers/exec-run'
import { enableCcsInstanceLookup, execCcsInstanceSource } from '@slayzone/terminal/ccs-instances'
import { createAgentConfigHandlers } from './handlers/agent-config'
import { createUsageCollectHandlers } from './handlers/usage-collect'
import { createTestScanHandlers } from './handlers/test-scan'
import { createWorkspaceChangesHandlers } from './handlers/workspace-changes'
import { createProcHandlers } from './handlers/proc'
import { createProjectHandlers } from './handlers/project'
import { createWorkspaceMoveHandlers } from './handlers/workspace-move-handlers'
import { createPtyHandlers } from './handlers/pty'
import type { SpawnAdmission } from './spawn-admission'
import { agentLauncher, createAgentIsolation, type AgentLauncher } from './agent-isolation'
import {
  createComputerHealth,
  type ChatInventory,
  type ChatInventorySource
} from './computer-health'
import { COMPUTER_LOG_DIR_NAME } from './file-log'
import { createComputerConfigHandlers, reloadLocalRootsFromFile } from './handlers/computer-config'
import { createProjectPathStore, type ProjectPathStore } from './project-paths'
import { isWithinDirectory } from './project-relocation'
import type { HandlerContext, HubMethodTable, ComputerDialer, ComputerLog } from './handlers/types'
import { forEachIsolatedSync, isStorageFatal } from '@slayzone/platform/isolation'
import {
  startEventLoopStallDetector,
  type EventLoopStallDetector,
  type EventLoopStallDetectorOptions
} from '@slayzone/platform/event-loop-stall'
import { createStallReporter } from './stall-report'

/** Running package release, advertised on enrollment and reconnect. */
declare const __SLAYZONE_COMPUTER_VERSION__: string | undefined
export const COMPUTER_VERSION =
  typeof __SLAYZONE_COMPUTER_VERSION__ === 'string' ? __SLAYZONE_COMPUTER_VERSION__ : '0.0.0'

// All hub connections share this computer's disk. A relocation must also fence
// starts and detect processes belonging to another connected hub.
const relocationHosts = new Set<{
  assertAvailable(): void
  hasFolderWork(contains: (cwd: string) => boolean): boolean
}>()

export interface ComputerRuntimeDeps {
  log?: ComputerLog
  /**
   * The WebRTC runtime (tests): whether it is installed, and loading it. Default
   * node-datachannel (`direct/rtc-runtime.ts`).
   */
  rtc?: { available(): boolean; load(): RtcPolyfill | null }
  initiallyPaused?: boolean
  hookDirectory?: (hubUrl: string) => string | undefined
  createDialer?: (options: ConstructorParameters<typeof HubDialer>[0]) => HubDialer
  /** Invoked after a graceful `computer.shutdown` stop completes. */
  onShutdown?: (reason: string) => void
  /** Override the credential store (tests). */
  credentialStore?: ComputerCredentialStore
  /**
   * The computer's own state dir: its `computer.config.json`, credentials and
   * request log. Default: where `computer.config.json` lives (`SLAYZONE_ROOT`, else
   * `~/.slayzone`). Tests pass a temp dir.
   */
  stateDir?: string
  /** See {@link HubRequestHandlerDeps.pathReady}. Shared by every hub's dispatch. */
  pathReady?: Promise<unknown>
  /**
   * Obtain a fresh join token for a hub added with {@link ComputerHandle.setSecondaryHubs}
   * (the dialer's `refreshJoinToken`: a single-use token already spent). The desktop's
   * supervised computer asks its parent app, which can mint one. Absent: a refused
   * token stays fatal for that hub, as for any dialer without the hook.
   */
  refreshJoinTokenFor?: (hubUrl: string) => Promise<string | null>
  /**
   * Called for EVERY hub connection this computer creates — the initial ones and any
   * added later by `setSecondaryHubs` — synchronously, before its dialer starts, so a
   * listener attached here misses none of its events.
   */
  onConnection?: (connection: HubConnectionInfo) => void
  /**
   * Start the main-thread stall sampler (tests inject a fake). Default: the hub's own
   * `startEventLoopStallDetector`. Each stall is logged and reported to every hub.
   */
  startStallDetector?: (options: EventLoopStallDetectorOptions) => EventLoopStallDetector
}

/** A hub the computer serves IN ADDITION to its primary, added while it runs. */
export interface SecondaryHubSpec {
  /** `ws://` / `wss://` hub computer endpoint. */
  url: string
  /** The name this computer enrolls under on THAT hub. */
  name: string
  /** First contact, or recovery of a fatally stopped connection (see setSecondaryHubs). */
  joinToken?: string
}

export interface HubConnectionInfo {
  hubUrl: string
  /** The hub the computer was started for (`hubUrls[0]` / `hubUrl`). */
  primary: boolean
  dialer: HubDialer
}

export interface ComputerHandle {
  /** The primary hub's dialer — `hubUrls[0]`, or the single `hubUrl`. Never changes. */
  dialer: HubDialer
  /**
   * One per hub this computer serves RIGHT NOW, the primary first. Length 1 unless
   * `hubUrls` is configured or secondary hubs were added. Re-read it: the set changes
   * with {@link setSecondaryHubs}.
   */
  readonly dialers: HubDialer[]
  /**
   * Reconcile the hubs served in addition to the primary — without restarting the
   * process, which would kill every agent pty. `hubs` is the complete desired set:
   *   - a url not served yet is connected, enrolling under its entry's `name`;
   *   - a served url missing from `hubs` is disconnected (its work on this computer
   *     is torn down, as on stop);
   *   - a served url whose dialer gave up (fatal) is reconnected when its entry
   *     carries a `joinToken` — how a parent recovers it with a freshly minted one;
   *   - anything else is left alone (a new `name` does not re-enroll a live hub).
   * The primary hub, and hubs from `hubUrls`, are never touched: an entry naming one
   * (or sharing its credential key) is ignored. Calls apply in order; the promise
   * settles when this one has. Only the full computer has it (not the connector).
   */
  setSecondaryHubs?(hubs: ReadonlyArray<SecondaryHubSpec>): Promise<void>
  activate(): void | Promise<void>
  isIdle(): boolean
  setHookDirectory(hub: string, directory: string): void
  /**
   * Connector only: settles with the reason when its session-host link closes
   * without the connector having asked. The connector cannot recover from that by
   * itself — its process must exit so the upgrade supervisor relaunches it.
   */
  hostLost?: Promise<string>
  /**
   * The direct link's identity once its listener has settled (bound, or failed):
   * the address clients dial and whether WebRTC offers are answered. Values, not
   * functions: a session host hands them to its connector over JSON-RPC.
   */
  directIdentity?(): Promise<{ directAddress: string | null; directRtc: boolean }>
  drainForUpgrade(): boolean
  stop(): Promise<void>
}

/** One hub's worth of runtime: its dialer, and how to tear it down. */
interface HubConnection {
  dialer: HubDialer
  /** Added by `setSecondaryHubs` — the only connections it may replace or remove. */
  secondary: boolean
  /** The dialer gave up (a `fatal` error); it will not reconnect on its own. */
  isFatallyStopped: () => boolean
  dispose: () => Promise<void>
  isIdle: () => boolean
  setHookDirectory: (directory: string) => void
}

/**
 * Exit-code policy for the computer process: ONLY the primary hub's dialer decides
 * it. The dialer gives up on fatal auth errors (bad join token, missing creds), so
 * exit non-zero and supervisors notice instead of idling forever. A secondary hub
 * failing is that hub's problem, reported per hub — never a reason to look dead.
 *
 * Exit code 78 (EX_CONFIG, sysexits.h) is reserved for "the hub no longer
 * recognizes this computer". A supervisor cannot fix that by restarting — only an
 * operator re-enrolling can — so it needs to distinguish that from a crash, and an
 * exit code is a far sturdier channel for that than matching a log line.
 */
export function watchPrimaryHubExitCode(
  primary: HubDialer,
  setExitCode: (code: number) => void
): void {
  primary.events.on('error', ({ fatal, reason }) => {
    if (reason === 'needs-re-enrollment') {
      setExitCode(COMPUTER_EXIT_NEEDS_RE_ENROLLMENT)
      return
    }
    if (fatal) setExitCode(1)
  })
}

export interface HubRequestHandlerDeps {
  hookDirectory?: string
  stateDir?: string
  hubScope?: string
  getComputerId?: () => string | null
  cliRelayReady?: Promise<ComputerCliRelay>
  /** Trigger a graceful stop (after the ack flushes). */
  shutdown: (reason: string) => void
  /** Dialer used by streaming handlers (pty.data/exit, proc.data/exit, …). */
  dialer: ComputerDialer
  config: ComputerConfig
  log?: ComputerLog
  /** Computer loopback agent-hook URL — overlaid into every spawned agent's env
   *  (see HandlerContext.agentHookUrl). Absent → env passthrough (tests). */
  agentHookUrl?: string
  /** The authority this hub connection dials — overlaid as `SLAYZONE_HUB_ADDRESS`
   *  into everything spawned for it (see HandlerContext.hubAddress). */
  hubAddress?: string
  /**
   * May this hub edit `allowedRoots`? See HandlerContext.hubMayEditRoots. Absent:
   * the process-wide `config.hubMayEditRoots` — right for a dispatch serving the
   * computer's only (or primary) hub; `startComputer` always passes it explicitly.
   */
  hubMayEditRoots?: boolean
  /**
   * Where this computer keeps each project on disk. Read lazily: the map comes
   * from a file and the dispatch table is built synchronously, so the handlers
   * register immediately and report "still loading" until it arrives.
   */
  getProjectPaths?: () => ProjectPathStore | null
  /**
   * Settles once {@link getProjectPaths} has its map (loaded or failed). A request
   * confined to a task's / project's folders waits for it: those folders come from
   * that map, and a scope judged before it arrived would refuse a placed project.
   */
  projectPathsReady?: Promise<unknown>
  /**
   * The computer-wide agent-start admission queue, shared by every hub this
   * computer serves (see spawn-admission.ts). Absent: a private one (tests).
   */
  admission?: SpawnAdmission
  launchAgent?: AgentLauncher
  /** The local request log (T-27). Absent: nothing recorded (tests). */
  requestLog?: RequestLog
  /** Host of the hub this dispatch serves, for the request log. */
  hubHost?: string
  /**
   * Settles once the login-shell PATH is adopted (see login-shell-path.ts). Every
   * request but the pty ones waits for it: git, gh, setup scripts and chat agents
   * look their tools up on PATH, while a pty starts the user's login shell, which
   * builds its own — so terminals restore without waiting on the probe.
   */
  pathReady?: Promise<unknown>
  /**
   * The computer-wide direct-link grant table (docs/direct-link.md), shared by every
   * hub; this dispatch registers into it under `hubScope`. Absent: `direct.*` is
   * unimplemented (tests).
   */
  directGrants?: DirectGrantStore
  /**
   * The WebRTC answerer (docs/direct-link.md), late-bound: created on the first offer
   * once the direct listener is bound (node-datachannel loads then, off the boot
   * path). Null/absent = no WebRTC.
   */
  getRtcAnswerer?: () => RtcAnswerer | null
}

export interface HubRequestDispatch {
  /**
   * Route one hub→computer request to its handler. `actor` is the envelope's raw
   * `actor` member; a request without a valid one is refused (pre-v3 hub).
   */
  handle(method: string, params: unknown, actor: unknown, signal?: AbortSignal): Promise<unknown>
  /** Tear down live sessions/processes/fs watches (computer shutdown). */
  dispose(): Promise<void>
  isIdle(): boolean
  setHookDirectory(directory: string): void
  /** Late-bind the computer loopback agent-hook URL once its listener has bound
   *  (the port is ephemeral, resolved async after the dispatch is built). The
   *  ctx is shared by reference, so pty spawns issued after this see the URL. */
  captureAgentHook(hook: import('@slayzone/terminal-contracts').ResolvedAgentHook): Promise<void>
  /** The task each of `paths` is the worktree of, from this hub's task paths here. */
  worktreeTasks(paths: string[]): Promise<Record<string, string>>
  /** The warm (unadopted) process a hook came from, or null (warm-hook-origins.ts). */
  warmHookOrigin(hook: import('@slayzone/terminal-contracts').ResolvedAgentHook): string | null
  setAgentHookUrl(url: string): void
  /** The hub connection dropped: abandon work whose reply can no longer be delivered. */
  hubDisconnected(reason: string): void
  /** Pids of the processes this hub's work runs (ptys, processes, chat agents). */
  ownedPids(): number[]
  inventory(): ChatInventory
  canHibernate: ChatInventorySource['canHibernate']
  /** This hub's idle-close window for its chats (`chat.idlePolicy`); null = off. */
  idleCloseMs(): Promise<number | null>
  /** This hub's terminals, as direct-link clients reach them (docs/direct-link.md). */
  directPty: DirectPtyService
  /** This hub's chat, as direct-link clients reach it. */
  directChat: DirectChatService
  /** This hub's computer-only task data, as direct-link clients read it. */
  directTaskData: DirectTaskDataService
}

/**
 * Build the hub→computer dispatch table. `computer.shutdown` acks then triggers the
 * graceful stop; pty/git/fs/proc methods route to their handler modules;
 * everything else throws `-32001 unimplemented`.
 */
export function createHubRequestHandler(deps: HubRequestHandlerDeps): HubRequestDispatch {
  const log =
    deps.log ??
    (() => {
      // Logging is opt-in — with no sink, handler diagnostics are discarded.
    })
  const ctx: HandlerContext = {
    dialer: deps.dialer,
    hookDirectory: deps.hookDirectory,
    config: deps.config,
    launchAgent: deps.launchAgent,
    log,
    hubMayEditRoots: deps.hubMayEditRoots ?? deps.config.hubMayEditRoots === true,
    ...(deps.agentHookUrl ? { agentHookUrl: deps.agentHookUrl } : {}),
    ...(deps.hubAddress ? { hubAddress: deps.hubAddress } : {})
  }
  const cliReady = deps.cliRelayReady?.then((relay) => {
    ctx.cliRelay = relay
  })
  void cliReady?.catch(() => log('CLI relay is unavailable'))

  const pty = createPtyHandlers(ctx, deps.getProjectPaths, {
    taskAdmission: { acquire: (taskId) => chat.taskAdmission.acquire(taskId) },
    // Task terminals' output outlives this process — per hub: one hub's sessions
    // never restore into another's.
    history: createPtyHistory({
      dir: ptyHistoryDir(
        deps.stateDir ?? dirname(getComputerConfigFilePath()),
        deps.hubScope ?? deps.hubHost ?? deps.config.hubUrl ?? ''
      )
    }),
    ...(deps.admission ? { admission: deps.admission } : {}),
    ...(deps.pathReady ? { pathReady: deps.pathReady } : {})
  })
  // Chat agents (proc.spawn with an admission lane) share the pty agents' start queue.
  const proc = createProcHandlers(ctx, deps.getProjectPaths, {
    taskAdmission: { acquire: (taskId) => chat.taskAdmission.acquire(taskId) },
    ...(deps.admission ? { admission: deps.admission } : {}),
    // The computer's protected runtime dir: no hub frame can read or rewrite it.
    groupLedgerPath: join(
      deps.stateDir ?? dirname(getComputerConfigFilePath()),
      'computer-runtime',
      'proc-groups.json'
    )
  })
  const fs = createFsHandlers(ctx)
  const chat = createChatRuntimeHandlers({
    ctx,
    stateDir: deps.stateDir ?? dirname(getComputerConfigFilePath()),
    hubScope: deps.hubScope ?? deps.hubHost ?? deps.config.hubUrl ?? '',
    computerId: deps.getComputerId ?? (() => null),
    getProjectPaths: deps.getProjectPaths ?? (() => null),
    admission: deps.admission,
    hasTaskWork: pty.hasTaskWork,
    stopTask: async (taskId, state) => {
      await pty.stopTask(taskId, state)
      if (state === 'deleted') {
        await workspaceMove.eraseTask(taskId)
        await proc.stopTask(taskId)
        await deps.dialer.forgetTaskEvents?.(taskId)
      }
    }
  })
  const workspaceMove = createWorkspaceMoveHandlers({
    ctx,
    stateDir: deps.stateDir ?? dirname(getComputerConfigFilePath()),
    hubScope: deps.hubScope ?? deps.hubHost ?? deps.config.hubUrl ?? '',
    paths: async (taskId) => {
      const rows = (await chat.request({
        kind: 'taskPaths',
        value: { op: 'get', taskIds: [taskId] }
      })) as Array<{ taskId: string; worktreePath: string | null; baseDir: string | null }>
      return rows.find((r) => r.taskId === taskId) ?? { worktreePath: null, baseDir: null }
    },
    project: (projectId) => deps.getProjectPaths?.()?.get(projectId) ?? undefined,
    history: chat.moveHistoryModes,
    hasWork: (taskId) =>
      pty.hasTaskWork(taskId) || proc.hasTaskWork(taskId) || chat.hasTaskWork(taskId),
    stop: async (taskId) => {
      await pty.stopTask(taskId)
      await proc.stopTask(taskId)
      await chat.stopForMove(taskId)
    },
    setPaths: async (taskId, projectId, paths) => {
      await chat.request({
        kind: 'taskPaths',
        value: { op: 'set', taskId, projectId, ...paths, at: Date.now() }
      })
    }
  })
  ctx.assertTaskAvailable = workspaceMove.assertAvailable
  const { recoverRelocation, assertRelocationAvailable, ...projectHandlers } =
    createProjectHandlers(ctx, deps.getProjectPaths ?? (() => null), {
      assertIdle: async (projectId) => {
        await chat.assertProjectIdle(projectId)
        const roots = (await chat.scopeBounds({ kind: 'project', projectId })).roots
        const contains = (cwd: string) => roots.some((root) => isWithinDirectory(cwd, root))
        if (
          [...relocationHosts].some((host) => host.hasFolderWork(contains)) ||
          (await chat.projectTaskIds(projectId)).some(
            (id) => pty.hasTaskWork(id) || proc.hasTaskWork(id) || chat.hasTaskWork(id)
          )
        )
          throw new Error(
            'Stop this project’s running terminals, agents and processes before relocating it.'
          )
      },
      remap: chat.relocateProjectPaths
    })
  const relocationHost = {
    assertAvailable: () => {
      if (deps.getProjectPaths?.()) assertRelocationAvailable()
    },
    hasFolderWork: (contains: (cwd: string) => boolean) =>
      pty.hasFolderWork(contains) || proc.hasFolderWork(contains) || chat.hasFolderWork(contains)
  }
  relocationHosts.add(relocationHost)
  ctx.assertWorkAllowed = () => {
    for (const host of relocationHosts) host.assertAvailable()
  }

  const shutdownHandler = async (params: unknown): Promise<{ ok: true }> => {
    const parsed = computerShutdownParamsSchema.safeParse(params ?? {})
    const reason = parsed.success ? (parsed.data.reason ?? 'hub-requested') : 'hub-requested'
    // Ack first; the dialer flushes the response before the socket drops.
    queueMicrotask(() => deps.shutdown(reason))
    return { ok: true }
  }

  /** Handlers' cleanup for a lost hub connection (their state belongs to that hub). */
  const onHubDisconnected: Array<() => void> = []
  const table: HubMethodTable = {
    [HubToComputerMethods.ping]: () => ({ ts: Date.now() }),
    [HubToComputerMethods.workspaceMove]: workspaceMove.request,
    [HubToComputerMethods.chatRequest]: chat.request,
    [HubToComputerMethods.computerShutdown]: shutdownHandler,
    ...pty.handlers,
    ...proc.handlers,
    ...createGitHandlers(ctx),
    ...createGitOpHandlers(ctx, { onHubDisconnected: (cb) => onHubDisconnected.push(cb) }),
    ...createExecRunHandlers(ctx, deps.getProjectPaths),
    ...createAgentConfigHandlers(ctx),
    // Usage is attributed to tasks here, from this hub's session ledger, and parsed
    // from the read offsets this computer keeps for this hub (§9, hub v209).
    ...createUsageCollectHandlers(ctx, {
      cursors: () => chat.usageCursors(),
      taskOf: (ids) => chat.sessionTasks(ids),
      taskOfCwd: (cwds) => chat.worktreeTasks(cwds)
    }),
    ...createTestScanHandlers(ctx),
    ...createWorkspaceChangesHandlers(ctx, deps.getProjectPaths ?? (() => null)),
    ...fs.handlers,
    ...createComputerConfigHandlers(ctx),
    ...createGhHandlers(ctx),
    ...createSlayHandlers(ctx),
    ...createClaudeSessionHandlers(ctx, deps.getProjectPaths ?? (() => null)),
    ...projectHandlers
  }

  const directGrantHandlers = deps.directGrants
    ? createDirectGrantHandlers(
        deps.directGrants,
        deps.hubScope ?? deps.hubHost ?? deps.config.hubUrl ?? ''
      )
    : {}
  Object.assign(table, directGrantHandlers)
  const directHubKey = deps.hubScope ?? deps.hubHost ?? deps.config.hubUrl ?? ''
  // Answered only for a live grant THIS hub link registered (rtc-answerer.ts).
  const directRtcHandlers = deps.getRtcAnswerer
    ? {
        [HubToComputerMethods.directRtcOffer]: async (raw: unknown) => {
          const answerer = deps.getRtcAnswerer?.()
          if (!answerer) {
            throw new RpcError(
              ComputerTransportErrorCodes.refusedByComputer,
              'this computer offers no WebRTC direct link'
            )
          }
          return answerer.answer(directHubKey, directRtcOfferParamsSchema.parse(raw))
        }
      }
    : {}
  Object.assign(table, directRtcHandlers)

  const hub = deps.hubHost ?? 'unknown'
  // Neither terminals nor grant bookkeeping look tools up on PATH, so neither waits
  // for the login-shell probe; a client waits on a grant before it can attach.
  const ptyMethods = new Set([
    ...Object.keys(pty.handlers),
    ...Object.keys(directGrantHandlers),
    ...Object.keys(directRtcHandlers)
  ])

  /** Spawns whose cwd is confined to the task's / project's own folders (§9 Phase 7c). */
  const SCOPED_SPAWNS: ReadonlySet<string> = new Set([
    HubToComputerMethods.ptySpawn,
    HubToComputerMethods.ptyWarmSpawn,
    HubToComputerMethods.procSpawn
  ])

  // Existing processes and direct-link grants don't touch the relocated folder.
  // Keep their controls available, including when recovery needs user intervention.
  const relocationControls = new Set([
    ...[...ptyMethods].filter((method) => !SCOPED_SPAWNS.has(method)),
    HubToComputerMethods.procList,
    HubToComputerMethods.procStats,
    HubToComputerMethods.procWrite,
    HubToComputerMethods.procKill,
    HubToComputerMethods.procPrioritize,
    HubToComputerMethods.ping,
    HubToComputerMethods.computerShutdown
  ])

  /** A `proc.spawn` the hub declared a global background process (see its `global` field). */
  const isGlobalProcSpawn = (method: string, p: unknown): boolean =>
    method === HubToComputerMethods.procSpawn &&
    typeof p === 'object' &&
    p !== null &&
    (p as { global?: unknown }).global === true

  /** The jail one request's path scope opens: its folders from this hub's store. */
  const scopeJailOf = (scope: WirePathScope): Promise<ScopeJail> => chat.scopeJail(scope)
  // These controls name existing local identities, never a filesystem path. Their
  // handlers still enforce this hub's process ownership and the parsed actor.
  const storeIndependentControls = new Set<string>([
    HubToComputerMethods.ping,
    HubToComputerMethods.procKill,
    HubToComputerMethods.ptyKill,
    HubToComputerMethods.computerShutdown
  ])

  /** Exactly one log line per request, whatever its outcome. */
  const handle = async (
    method: string,
    params: unknown,
    rawActor: unknown,
    signal?: AbortSignal
  ): Promise<unknown> => {
    const parsedActor = requestActorSchema.safeParse(rawActor)
    const actor = parsedActor.success ? parsedActor.data : null
    const record = (result: 'ok' | 'error' | 'refused', code?: number, reason?: string): void =>
      deps.requestLog?.record({
        hub,
        method,
        actor,
        params,
        result,
        ...(code !== undefined ? { code } : {}),
        ...(reason !== undefined ? { reason } : {})
      })

    if (!actor) {
      // A v3 hub always sends one (null userId included); none = an older hub. Refused
      // rather than run unattributed — see COMPUTER_PROTOCOL_VERSION.
      const err = new RpcError(
        ComputerTransportErrorCodes.protocolMismatch,
        "hub sent no actor with this request (a hub older than computer protocol v3) — upgrade the hub to this computer's release"
      )
      record('refused', err.code, err.message)
      throw err
    }
    const entry0 =
      method === HubToComputerMethods.chatRequest
        ? (p: unknown) => chat.request(p, { signal })
        : Object.hasOwn(table, method)
          ? table[method]
          : undefined
    // The path scope the hub authorized (§9 Phase 7b): every path judged while this
    // request is served must lie inside that task's / project's own folders here.
    const control = method === HubToComputerMethods.chatRequest && isChatControlRequest(params)
    const independent = storeIndependentControls.has(method) || control
    const scope = independent ? undefined : actor.pathScope
    const scoped =
      entry0 && scope
        ? async (p: unknown) => runInScopeJail(await scopeJailOf(scope), () => entry0(p))
        : entry0
    // A process the hub starts for a task or project (§9 Phase 7c) starts inside
    // that scope's own folders: its cwd is judged against them, or chosen from them.
    // The hub no longer knows them, so a spawn naming neither is refused — except a
    // background process the hub declares GLOBAL (no task, no project): it starts as
    // before 7c, judged by the machine bound in the proc handler. A background
    // process whose cwd its user set (`declaredCwd`, B3) starts there: that folder
    // is a root of the spawn, judged by the machine bound.
    const entry =
      scoped && SCOPED_SPAWNS.has(method)
        ? async (p: unknown) => {
            const spawnScope = scope ?? implicitSpawnScope(p)
            if (!spawnScope && isGlobalProcSpawn(method, p)) return scoped(p)
            if (!spawnScope) {
              throw new JailViolationError(
                `${method} names no task or project; refusing to start a process`
              )
            }
            const raw = (p as { cwd?: unknown }).cwd
            const cwd = typeof raw === 'string' && raw ? raw : undefined
            // A background process's own folder, set by its user (B3): a root of this
            // spawn, judged by the machine bound only — the handler runs in that jail.
            const declared =
              method === HubToComputerMethods.procSpawn &&
              cwd !== undefined &&
              (p as { declaredCwd?: unknown }).declaredCwd === true
            const jail = declared
              ? withDeclaredRoot(await scopeJailOf(spawnScope), cwd)
              : await scopeJailOf(spawnScope)
            const judged = scopedSpawnCwd(
              jail,
              cwd,
              deps.config.allowedRoots,
              // No folder for its project here: the user places it, then it starts.
              spawnScope.projectId ? () => projectNotPlacedError(spawnScope.projectId!) : undefined
            )
            const next = { ...(p as object), cwd: judged }
            return declared ? runInScopeJail(jail, () => entry0!(next)) : scoped(next)
          }
        : scoped
    if (!entry) {
      const err = new RpcError(
        ComputerTransportErrorCodes.unimplemented,
        `unimplemented: ${method}`
      )
      record('error', err.code)
      throw err
    }
    try {
      if (control) assertChatControlScope(actor, params)
      if (
        method === HubToComputerMethods.ptySpawn ||
        method === HubToComputerMethods.ptyWarmSpawn ||
        method === HubToComputerMethods.procSpawn ||
        (method === HubToComputerMethods.chatRequest && !control) ||
        method === HubToComputerMethods.slaySetup
      )
        await cliReady
      if (deps.pathReady && !ptyMethods.has(method) && !independent) await deps.pathReady
      // Chat requests judge their paths (agent start folder, `cwd` of a command,
      // folder lists) inside the task's folders too, from the same map.
      if (
        deps.projectPathsReady &&
        (scope ||
          SCOPED_SPAWNS.has(method) ||
          (method === HubToComputerMethods.chatRequest && !control) ||
          method.startsWith('project.'))
      )
        await deps.projectPathsReady
      if (deps.getProjectPaths?.() && !relocationControls.has(method) && !independent) {
        await recoverRelocation()
        ctx.assertWorkAllowed?.()
      }
      const result = await entry(params)
      record('ok')
      return result
    } catch (err) {
      if (err instanceof JailViolationError) {
        log('request refused by the path jail', { method, reason: err.message })
        const refused = new RpcError(ComputerTransportErrorCodes.refusedByComputer, err.message)
        record('refused', refused.code, err.message)
        throw refused
      }
      if (err instanceof RpcError && err.code === ComputerTransportErrorCodes.refusedByComputer) {
        log('request refused by local policy', { method, reason: err.message })
        record('refused', err.code, err.message)
        throw err
      }
      // Code only: a foreign error text (git/gh stderr) can carry a credential.
      record('error', err instanceof RpcError ? err.code : JSON_RPC_INTERNAL_ERROR)
      throw err
    }
  }

  const dispose = async (): Promise<void> => {
    relocationHosts.delete(relocationHost)
    pty.disposeAll()
    proc.disposeAll()
    fs.disposeAll()
    await Promise.all([chat.close(), proc.groupsRecorded()])
  }

  const setAgentHookUrl = (url: string): void => {
    ctx.agentHookUrl = url
  }

  const hubDisconnected = (reason: string): void => {
    chat.disconnected()
    pty.dropQueued(`hub disconnected (${reason})`)
    for (const cb of onHubDisconnected) cb()
  }

  let inFlight = 0
  const trackedHandle: HubRequestDispatch['handle'] = async (...args) => {
    inFlight++
    try {
      return await handle(...args)
    } finally {
      inFlight--
    }
  }
  return {
    setHookDirectory: (directory) => {
      ctx.hookDirectory = directory
    },
    handle: trackedHandle,
    directPty: pty.direct,
    directChat: chat.direct,
    directTaskData: chat.directTaskData,
    inventory: chat.hibernationInventory,
    async canHibernate(tabId, check) {
      try {
        const result = await deps.dialer.request?.<{ allowed?: boolean }>(
          ComputerToHubMethods.chatHibernateCheck,
          { tabId, ...check },
          1_500
        )
        return result?.allowed === true
      } catch {
        return false
      }
    },
    async idleCloseMs() {
      try {
        const result = chatIdlePolicyResultSchema.safeParse(
          await deps.dialer.request?.(ComputerToHubMethods.chatIdlePolicy, {}, 1_500)
        )
        return result.success ? result.data.idleCloseMs : null
      } catch {
        // Offline, or a hub from before idle-close (method not found): off.
        return null
      }
    },
    dispose,
    setAgentHookUrl,
    hubDisconnected,
    captureAgentHook: chat.captureHook,
    worktreeTasks: (paths) => chat.worktreeTasks(paths),
    warmHookOrigin: (hook) => pty.warmHookOrigin(hook),
    isIdle: () => inFlight === 0 && !pty.hasWork() && !proc.hasWork() && !chat.hasWork(),
    ownedPids: () => [...pty.ownedPids(), ...proc.ownedPids(), ...chat.ownedPids()]
  }
}

export function startComputer(
  config: ComputerConfig,
  deps: ComputerRuntimeDeps = {}
): ComputerHandle {
  const log =
    deps.log ??
    (() => {
      // Logging is opt-in — with no sink, computer lifecycle diagnostics are discarded.
    })

  // CCS chats keep their transcripts in their profile's config folder: every
  // transcript lookup by session id here looks there too (ccs-instances.ts).
  enableCcsInstanceLookup(execCcsInstanceSource)

  // This process's own freezes (a frozen computer misses heartbeats and is dropped
  // by its hubs): logged and reported to every hub — see stall-report.ts.
  const stallReporter = createStallReporter({ log })
  const stallDetector = (deps.startStallDetector ?? startEventLoopStallDetector)({
    onStall: (stall) => stallReporter.report(stall)
  })

  // `startComputer` is synchronous, and resolving the host id is file I/O. Rather
  // than make the whole entrypoint async, the identity object is MUTABLE and the
  // dialer reads `hostId` when it builds an enroll/hello frame — not when the
  // dialer is constructed. Local file reads finish long before a socket does, so
  // in practice the first enroll carries it; if it ever loses that race the field
  // is optional and the computer is simply ungrouped until its next connect.
  //
  // Failure is never fatal: grouping is cosmetic.
  const identity = {
    name: config.name,
    platform: `${process.platform}-${process.arch}`,
    version: COMPUTER_VERSION,
    aiConfigHashFiles: true,
    chatHistoryPages: true,
    chatTimelineRowSlices: true,
    promptSummariesAll: true,
    chatStorageCompaction: true,
    chatProcessControls: true,
    chatControlInvocations: true,
    chatControlLeases: true,
    boundedReads: true,
    gitPanelReads: true,
    ptyWriteBatches: true,
    capabilities: [...new Set([...config.capabilities, AI_CONFIG_HASH_CAPABILITY])]
  } as ComputerIdentity
  // A secondary hub enrolls this computer under its OWN name, so it gets its own
  // identity object — the same machine otherwise, host id included. One made before
  // the id resolves is filled in with the primary's; one made after copies it.
  const secondaryIdentities = new Set<ComputerIdentity>()
  let hostIdStop: (() => void) | undefined
  const hostIdReady = startHostIdReconciler({ log })
    .then((r) => {
      identity.hostId = r.hostId
      for (const secondary of secondaryIdentities) secondary.hostId = r.hostId
      hostIdStop = r.stop
    })
    .catch((err: unknown) => {
      log('host id unavailable — this computer will not be grouped onto a machine', {
        error: err instanceof Error ? err.message : String(err)
      })
    })

  let handle: ComputerHandle
  let draining = false
  let activate = (): void => undefined
  // A candidate authenticates before its release is committed. Hold the hub's
  // immediate reconciliation requests until activation instead of failing them.
  const activation = deps.initiallyPaused
    ? new Promise<void>((resolve) => {
        activate = resolve
      })
    : undefined

  // The computer's own state (T-27): its config — which holds allowedRoots — its
  // credentials and its request log are refused to every hub frame, and the log
  // is opened before any hub can send work. An unwritable state dir throws here:
  // better not to start than to work unlogged.
  const stateDir = deps.stateDir ?? dirname(getComputerConfigFilePath())
  const configFile = join(stateDir, 'computer.config.json')
  setProtectedPaths([
    configFile,
    // The legacy file computer.config.json falls back to when absent.
    join(stateDir, 'config.json'),
    credentialsFilePath(stateDir),
    join(stateDir, 'computer-runtime'),
    join(stateDir, REQUEST_LOG_DIR_NAME),
    join(stateDir, COMPUTER_LOG_DIR_NAME)
  ])
  const requestLog = createRequestLog({
    stateDir,
    onError: (err) => log('request log write failed', { error: String(err) })
  })
  log('local request log', { file: requestLog.filePath })

  // Folder limits stay local (T-27): a standalone computer applies the roots its
  // own computer.config.json declares whenever that file changes — what
  // `slay computer roots --add` writes. Polled, not fs.watch: an atomic rename
  // replaces the inode a watcher holds. Not for the desktop's supervised computer:
  // its loopback hub edits its roots live, and the file — which those edits persist
  // to — is read back only at boot (config.ts `supervisedComputerConfigFile`).
  const watchLocalRoots = !config.hubMayEditRoots
  if (watchLocalRoots) {
    watchFile(configFile, { interval: 2000, persistent: false }, (current, previous) => {
      // watchFile reports an initial missing file once. Preserve legitimate
      // env-only / legacy-only boots until the device file actually changes.
      if (current.nlink === 0 && previous.nlink === 0) return
      try {
        const applied = reloadLocalRootsFromFile(config, configFile, stateDir)
        if (!applied) return
        log('allowedRoots reloaded from local config', { applied })
        requestLog.record({
          hub: 'local',
          method: 'local.allowedRoots',
          actor: null,
          params: { roots: applied },
          result: 'ok'
        })
      } catch (err) {
        log('allowedRoots reload failed; keeping current folder policy', { error: String(err) })
      }
    })
  }

  // ONE admission queue for every hub connection: agent starts contend for this
  // machine, whichever hub asked for them. Each start's wait goes to the log (the
  // computer's log file): the record a slow restore is diagnosed from.
  const dispatchByHub = new Map<string, HubRequestDispatch>()
  const isolation = createAgentIsolation(totalmem(), log)
  const launchAgent = agentLauncher(isolation)
  const health = createComputerHealth({
    // The desktop app's own computer admits starts as it always did unless its
    // config file opts in (config.ts `agentMemoryManaged`).
    managed: config.agentMemoryManaged !== false,
    config: config.agentResources ?? {},
    isolation,
    chats: () => dispatchByHub.values(),
    onAdmissionEvent: (event) => log(`agent start ${event.type}`, { ...event }),
    log
  })
  const admission = health.admission
  // ONE direct-link grant table: one listener serves every hub, and each hub's
  // grants stay keyed by the link that registered them.
  const directGrants = createDirectGrantStore()
  // The direct-link listener (docs/direct-link.md). Its port is ephemeral by default,
  // so hubs learn the address from enroll/hello: dialing waits for the bind (a
  // loopback bind takes milliseconds), and a failed bind only costs the direct path.
  let directListener: DirectListener | null = null
  let rtcAnswerer: RtcAnswerer | null = null
  // Bound (or failed to): a hub added from now on dials at once.
  let directSettled = false
  // Which hub's handlers serve a grant: the hub key a grant is registered under.
  const directReady: Promise<void> = createDirectListener({
    grants: directGrants,
    services: {
      pty: (hubKey) => dispatchByHub.get(hubKey)?.directPty ?? null,
      chat: (hubKey) => dispatchByHub.get(hubKey)?.directChat ?? null,
      taskData: (hubKey) => dispatchByHub.get(hubKey)?.directTaskData ?? null
    },
    listenAddress: config.directListenAddress ?? DEFAULT_DIRECT_LISTEN_ADDRESS,
    ...(config.directPublicAddress ? { publicAddress: config.directPublicAddress } : {}),
    log,
    audit: (refusal) =>
      securityEvent({
        event: 'computer.rate_limit',
        outcome: 'denied',
        actor: null,
        ip: refusal.address,
        route: refusal.route,
        targetKind: 'computer',
        detail: {
          limit: refusal.limit,
          max: refusal.max,
          ...(refusal.windowSec === undefined ? {} : { windowSec: refusal.windowSec })
        }
      })
  })
    .then((listener) => {
      directListener = listener
    })
    .catch((err: unknown) => {
      log('direct link unavailable — clients use the hub relay', { error: String(err) })
    })
    .finally(() => {
      directSettled = true
    })
  identity.directAddress = () => directListener?.advertisedAddress ?? null
  // WebRTC rides on the listener (its channels are served like its sockets). The
  // addon is only located here (its binary for this platform on disk, not loaded):
  // loading it is left to the first offer, so dialing the hubs never waits on it.
  const rtcRuntime = deps.rtc ?? {
    available: rtcRuntimeAvailable,
    load: () => loadRtcPolyfill(log)
  }
  // The last load failed: a binary that is on disk yet cannot load. Each later offer
  // still retries, but hellos stop advertising WebRTC until one loads, so a hub that
  // reconnects stops sending offers this computer cannot answer.
  let rtcLoadFailed = false
  identity.directRtc = () => directListener !== null && !rtcLoadFailed && rtcRuntime.available()
  const getRtcAnswerer = (): RtcAnswerer | null => {
    if (rtcAnswerer || !directListener || !rtcRuntime.available()) return rtcAnswerer
    const rtc = rtcRuntime.load()
    rtcLoadFailed = rtc === null
    if (rtc) {
      rtcAnswerer = createRtcAnswerer({ rtc, grants: directGrants, listener: directListener, log })
    }
    return rtcAnswerer
  }

  /**
   * Everything that belongs to ONE hub.
   *
   * All of it is per-hub, including the agent-hook relay: a pty spawned by hub A
   * is dispatched by A's table and must post its hooks back over A's socket, so a
   * shared relay would forward another hub's agent lifecycle to the wrong place.
   * The two persistence layers were already keyed by hub host, so nothing new is
   * stored — this is the runtime catching up with a shape the files always had.
   *
   * `secondary` marks a hub added at runtime by `setSecondaryHubs`: it enrolls under
   * its own name, recovers a spent join token through `refreshJoinTokenFor`, may not
   * edit allowedRoots, and a `computer.shutdown` from it ends only its connection.
   */
  const connectHub = (
    hubUrl: string,
    isPrimary: boolean,
    secondary?: Omit<SecondaryHubSpec, 'url'>
  ): HubConnection => {
    // Creds always derive from the ROOT anchor, keyed by hub host. The injected
    // store (tests) applies to the PRIMARY hub only — one store cannot stand in
    // for several hubs' credentials without silently sharing one entry.
    const credentialStore =
      (isPrimary ? deps.credentialStore : undefined) ??
      createFileCredentialStore(hubHostFromUrl(hubUrl))

    let hubIdentity = identity
    if (secondary) {
      // Marked as a desktop's own computer joined to a hub besides its own: that hub
      // then never prefers it over a computer its user already had there.
      hubIdentity = {
        ...identity,
        name: secondary.name,
        capabilities: [...identity.capabilities, DESKTOP_COMPUTER_CAPABILITY]
      }
      secondaryIdentities.add(hubIdentity)
    }
    const joinToken = secondary ? secondary.joinToken : isPrimary ? config.joinToken : undefined
    const refreshJoinTokenFor = deps.refreshJoinTokenFor

    // How this box reaches the hub — what `slay` in its terminals must dial too.
    const hubAddress = hubAddrFromUrl(hubUrl)
    let dispatch: HubRequestDispatch
    let connection: HubConnection
    const dialer = (deps.createDialer ?? ((options) => new HubDialer(options)))({
      url: hubUrl,
      identity: hubIdentity,
      computerHealth: health.snapshot,
      credentialStore,
      ...(joinToken ? { joinToken } : {}),
      ...(secondary && refreshJoinTokenFor
        ? { refreshJoinToken: () => refreshJoinTokenFor(hubUrl) }
        : {}),
      onHubRequest: async (method, params, actor, signal) => {
        if (activation) await activation
        if (draining)
          throw new Error('computer is restarting for an upgrade; retry after reconnect')
        return dispatch.handle(method, params, actor, signal)
      },
      log
    })

    // Where this computer keeps THIS hub's projects. Loaded async (one file read)
    // and late-bound, like the agent-hook URL — the dispatch table is synchronous.
    let projectPaths: ProjectPathStore | null = null
    const projectPathsReady = createProjectPathStore(hubHostFromUrl(hubUrl))
      .then((store) => {
        projectPaths = store
        log('project path map loaded', {
          hubUrl,
          file: store.filePath,
          count: store.list().length
        })
      })
      .catch((err) => log('project path map failed to load', { hubUrl, error: String(err) }))

    const cliRelayReady = createComputerCliRelay(dialer)
    // Observe startup failures even before the first spawn arrives.
    void cliRelayReady.catch(() => log('CLI relay failed to start', { hubUrl }))
    dispatch = createHubRequestHandler({
      stateDir,
      hubScope: hubHostFromUrl(hubUrl),
      getComputerId: () => dialer.computerId,
      cliRelayReady,
      hookDirectory: deps.hookDirectory?.(hubUrl),
      shutdown: (reason) => {
        if (secondary) {
          // This process belongs to whoever started it with its primary hub (the
          // desktop app); a hub it merely joined must not end it — that would kill
          // every other hub's agents. It can stop being served, though.
          log('hub asked to stop serving it — disconnecting that hub only', { hubUrl, reason })
          void removeConnection(hubUrl, connection)
          return
        }
        log('computer shutdown requested by hub', { hubUrl, reason })
        void handle.stop().then(() => deps.onShutdown?.(reason))
      },
      dialer,
      config,
      log,
      getProjectPaths: () => projectPaths,
      projectPathsReady,
      admission,
      launchAgent,
      requestLog,
      directGrants,
      getRtcAnswerer,
      hubHost: hubHostFromUrl(hubUrl),
      // Per connection: the process-wide grant is for the primary (loopback) hub of
      // the desktop's own computer. A hub joined at runtime never edits the jail.
      hubMayEditRoots: !secondary && config.hubMayEditRoots === true,
      // Per hub, like the hook relay: a pty THIS hub asked for belongs to it.
      ...(hubAddress ? { hubAddress } : {}),
      ...(deps.pathReady ? { pathReady: deps.pathReady } : {})
    })
    dispatchByHub.set(hubHostFromUrl(hubUrl), dispatch)

    // Every line carries the hub, because with more than one connection "reconnect
    // scheduled" on its own does not say which peer went away.
    dialer.events.on('connected', ({ computerId, mode }) =>
      log('connected to hub', { hubUrl, computerId, mode })
    )
    // This hub sees its own processes; the primary also machine-wide CPU.
    const detachStallReports = stallReporter.attach(dialer, {
      primary: isPrimary,
      ownedPids: () => dispatch.ownedPids()
    })
    dialer.events.on('disconnected', ({ reason }) => {
      void cliRelayReady.then(
        (relay) => relay.disconnect(),
        () => {
          // Startup failure was already logged; there is no relay to disconnect.
        }
      )
      log('disconnected from hub', { hubUrl, reason })
      dispatch.hubDisconnected(String(reason))
    })
    dialer.events.on('reconnect-scheduled', ({ attempt, delayMs }) =>
      log('reconnect scheduled', { hubUrl, attempt, delayMs })
    )
    // A fatal error is final for THIS dialer (it never reconnects on its own), which
    // is what lets `setSecondaryHubs` replace it when handed a fresh token.
    let fatallyStopped = false
    dialer.events.on('error', ({ error, fatal, reason }) => {
      if (fatal) fatallyStopped = true
      // `needs-re-enrollment` is the one failure an operator can act on: that hub no
      // longer recognizes this computer (its storage was deleted, one of its two DBs
      // was restored without the other, or the computer was revoked). Log it as its
      // own thing rather than burying it in a generic fatal, because the message
      // carries the fix.
      if (reason === 'needs-re-enrollment') {
        log('NEEDS RE-ENROLLMENT — this computer will not reconnect until it is enrolled again', {
          hubUrl,
          error: error.message,
          reason
        })
        return
      }
      log(fatal ? 'fatal error' : 'error', { hubUrl, error: error.message, fatal })
    })

    // Agent-hook loopback relay: host /api/agent-hook on this computer's own
    // loopback and forward each envelope to THIS hub over its authed ws channel.
    // Its ephemeral port binds async; feed the URL into the dispatch so ptys
    // spawned after the bind overlay it into the agent env. Best-effort — a bind
    // failure only degrades remote hooks, it does not stop exec.
    const agentHookReady = createAgentHookServer(
      { dialer, config, log },
      dispatch.captureAgentHook,
      dispatch.warmHookOrigin,
      { linkedWorktrees: dispatch.worktreeTasks }
    )
      .then((srv) => {
        dispatch.setAgentHookUrl(srv.url)
        return srv
      })
      .catch((err) => {
        log('agent-hook relay failed to start', { hubUrl, error: String(err) })
        return null
      })

    let disposed = false
    connection = {
      dialer,
      secondary: secondary !== undefined,
      isFatallyStopped: () => fatallyStopped,
      isIdle: () => dispatch.isIdle(),
      setHookDirectory: (directory) => dispatch.setHookDirectory(directory),
      dispose: async () => {
        disposed = true
        // A hub no longer served grants nothing: its direct links end now (each
        // socket holding one is closed), and its terminals and chats are no longer
        // reachable through the listener.
        const hubKey = hubHostFromUrl(hubUrl)
        directGrants.revoke(hubKey, { by: 'all' })
        if (dispatchByHub.get(hubKey) === dispatch) dispatchByHub.delete(hubKey)
        // Kill live ptys/processes and close fs watches before the socket drops, so
        // nothing is orphaned and no handle keeps the stopped process alive.
        await dispatch.dispose()
        await cliRelayReady.then(
          (relay) => relay.close(),
          () => {
            // Startup failure was already logged; there is no listener to close.
          }
        )
        const agentHookServer = await agentHookReady
        if (agentHookServer) await agentHookServer.close()
        detachStallReports()
        await dialer.stop()
        secondaryIdentities.delete(hubIdentity)
      }
    }
    // Before start: a listener attached here cannot miss the first event.
    deps.onConnection?.({ hubUrl, primary: isPrimary, dialer })
    // Dial once the direct listener is bound, so the first hello carries its address.
    if (directSettled) dialer.start()
    else
      void directReady.then(() => {
        if (!disposed) dialer.start()
      })
    return connection
  }

  /**
   * Every hub served right now, keyed by url, in connect order — the primary first,
   * and it is never removed (so `handle.dialer` stays `dialers[0]`).
   */
  const connections = new Map<string, HubConnection>()
  const hubUrls = effectiveHubUrls(config)
  const primaryUrl = hubUrls[0]
  // The primary hub is required. Each additional configured hub connects on its
  // own: one that cannot (a refused url, unreadable local state) is logged and
  // never stops the computer from serving the others.
  connections.set(primaryUrl, connectHub(primaryUrl, true))
  forEachIsolatedSync(
    hubUrls.filter((url) => url !== primaryUrl),
    {
      pass: 'computer.connect-hubs',
      key: (url) => url,
      isFatal: isStorageFatal,
      log: (message, error) =>
        log('could not connect an additional hub', { message, error: String(error) })
    },
    (url) => void connections.set(url, connectHub(url, false))
  )
  const primaryDialer = connections.get(primaryUrl)!.dialer

  // Hub-set changes run one at a time, each after the previous has fully applied:
  // a hub removed and re-added must not have its old connection (same credential
  // entry, same project map) still tearing down while the new one enrolls.
  let stopped = false
  // The first change also waits for the direct listener, so a hub added at runtime
  // dials with the bound address in its first hello.
  let hubChanges: Promise<void> = directReady
  const enqueueHubChange = (change: () => Promise<void>): Promise<void> => {
    const run = hubChanges.then(change)
    hubChanges = run.catch((err: unknown) =>
      log('changing the served hubs failed', { error: String(err) })
    )
    return hubChanges
  }

  /** Drop one secondary connection, if it is still the one in the set. */
  function removeConnection(hubUrl: string, which: HubConnection): Promise<void> {
    return enqueueHubChange(async () => {
      // After stop began, stop disposes every connection itself.
      if (stopped || connections.get(hubUrl) !== which) return
      connections.delete(hubUrl)
      await which.dispose()
    })
  }

  const applySecondaryHubs = async (hubs: ReadonlyArray<SecondaryHubSpec>): Promise<void> => {
    if (stopped) return
    // Credential entries (and project maps) are keyed by hub HOST, not url: two urls
    // for one host:port would race over one entry. So a hub is identified by its
    // host key here — and the configured hubs' keys are never available to a
    // secondary, whatever url names them.
    const configuredKeys = new Set(
      [...connections.entries()].filter(([, c]) => !c.secondary).map(([url]) => hubHostFromUrl(url))
    )
    const wanted = new Map<string, SecondaryHubSpec>()
    const wantedKeys = new Set<string>()
    for (const hub of hubs) {
      let key: string
      try {
        key = hubHostFromUrl(hub.url)
      } catch {
        log('ignoring an additional hub with an invalid url', { hubUrl: hub.url })
        continue
      }
      if (configuredKeys.has(key)) {
        log('ignoring an additional hub that is a hub this computer was started for', {
          hubUrl: hub.url
        })
        continue
      }
      if (wantedKeys.has(key)) {
        log('ignoring a duplicate additional hub (same host as another)', { hubUrl: hub.url })
        continue
      }
      wantedKeys.add(key)
      wanted.set(hub.url, hub)
    }

    const drop: [string, HubConnection][] = []
    for (const [url, connection] of connections) {
      if (!connection.secondary) continue
      const spec = wanted.get(url)
      if (!spec) drop.push([url, connection])
      else if (connection.isFatallyStopped() && spec.joinToken) {
        log('reconnecting a stopped hub with a fresh join token', { hubUrl: url })
        drop.push([url, connection])
      }
    }
    for (const [url] of drop) connections.delete(url)
    await Promise.all(drop.map(([, connection]) => connection.dispose()))
    if (stopped) return

    // No host-key conflict is left here: a secondary served under another url of a
    // wanted host is not itself wanted (keys are unique above), so it was dropped.
    for (const [url, spec] of wanted) {
      if (connections.has(url)) continue
      try {
        connections.set(url, connectHub(url, false, { name: spec.name, joinToken: spec.joinToken }))
        log('serving an additional hub', { hubUrl: url, name: spec.name })
      } catch (err) {
        // A url the dialer refuses (not ws/wss) fails here, before any I/O.
        log('could not connect an additional hub', { hubUrl: url, error: String(err) })
      }
    }
  }

  handle = {
    // The primary hub's dialer. Kept as a named field because a computer serving
    // exactly one hub is the overwhelming case and every existing caller reads it;
    // `dialers` is what multi-hub callers iterate.
    dialer: primaryDialer,
    directIdentity: async () => {
      await directReady
      return {
        directAddress: identity.directAddress?.() ?? null,
        directRtc: identity.directRtc?.() ?? false
      }
    },
    get dialers() {
      return [...connections.values()].map((c) => c.dialer)
    },
    setSecondaryHubs: (hubs) => {
      // Snapshot now: the caller may reuse its array before the change applies.
      const desired = hubs.map((hub) => ({ ...hub }))
      return enqueueHubChange(() => applySecondaryHubs(desired))
    },
    activate: () => {
      activate()
      draining = false
    },
    setHookDirectory: (hub, directory) => {
      connections.get(hub)?.setHookDirectory(directory)
    },
    isIdle: () => [...connections.values()].every((c) => c.isIdle()),
    drainForUpgrade: () => {
      if (![...connections.values()].every((c) => c.isIdle())) return false
      draining = true
      return true
    },
    stop: async () => {
      // No hub change may start after this, and one in flight finishes first, so
      // no connection is created behind stop's back or left half torn down.
      stopped = true
      health.stop()
      await hubChanges
      await hostIdReady
      hostIdStop?.()
      if (watchLocalRoots) unwatchFile(configFile)
      await Promise.all([...connections.values()].map((c) => c.dispose()))
      await directReady
      await directListener?.close()
      rtcAnswerer?.close()
      directGrants.close()
      stallDetector.stop()
      // Every request line recorded before stop is on disk when stop resolves.
      await requestLog.close()
    }
  }
  return handle
}
