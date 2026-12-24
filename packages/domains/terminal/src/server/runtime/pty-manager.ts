import type * as pty from 'node-pty'
import { accessSync, constants as fsConstants, existsSync, writeSync } from 'fs'
import { randomUUID } from 'node:crypto'
import { getPtyHostBridge, onPtyHostBus, type PtySessionWindow } from '../pty-host'
import { homedir, platform, userInfo } from 'os'
import type { SlayzoneDb } from '@slayzone/platform'
import { sanitizeSpawnEnv } from '@slayzone/platform'
import { ptyEvents } from './pty-events'
import { armStartupDeadline, type StartupDeadline } from '@slayzone/platform/startup-deadline'
import { runAsSecurityActor } from '@slayzone/platform/security-log'
import {
  modeAgentId,
  SESSION_ID_UNAVAILABLE,
  supportsFreshPreMint
} from '@slayzone/terminal-contracts'
import type {
  AgentState,
  AgentWaitingOn,
  BackgroundServer,
  BackgroundWorkDetail,
  TerminalState,
  PtyInfo,
  BufferSinceResult
} from '@slayzone/terminal-contracts'
import { getDiagnosticsConfig, recordDiagnosticEvent } from '@slayzone/diagnostics/server'
import { createDbPtySessionLedger, type PtySessionLedger } from './pty-data-ops'
import type { TaskSessionStore } from './task-session-store'
// No `spawnLocalPty` import: this process no longer spawns a pty itself under any
// path. It reaches every agent through the injected backend, which routes to a
// computer. `spawnLocalPty` still exists in pty-backend for the COMPUTER's own use.
import {
  getPtyBackend,
  awaitPtyOperation,
  NodePtyUnavailableError,
  ptyReattachRefusal,
  type PtyReattachRefusal,
  type PtySpawnConfirmation,
  type BackgroundJobQuery,
  type BackgroundJobLiveness,
  type PtyExit,
  type PtyHandle,
  type PtyDetectionSpec,
  type PtySignal,
  type PtySpawnAdmission,
  type PtySpawnSpec
} from './pty-backend'
import { isHubSwitchedOffError, refuseNoComputer } from '@slayzone/platform/hub-switch-refusal'
import { RingBuffer, type BufferChunk } from '../ring-buffer'
import {
  getAdapter,
  isHookDrivenMode,
  type AgentId,
  type TerminalAdapter,
  type SpawnConfig,
  type ActivityState,
  type ErrorInfo,
  type ExecutionContext
} from '../adapters'
import { interpolateTemplate } from '../adapters/template-interpolation'
import { cliVersionedLaunchArgs } from './cli-versioned-launch'
import { parseShellArgs } from '../adapters/flag-parser'
import {
  StateMachine,
  activityToTerminalState,
  shouldFlipToIdle,
  shouldFlipToRunningOnInput,
  shouldHibernate,
  pauseRefusal,
  recordWorkingDetection,
  type StateTraceEvent
} from '../state-machine'
import {
  quoteForShell,
  buildExecCommand,
  resolveUserShell,
  getShellStartupArgs
} from '@slayzone/platform'
import {
  shouldShellFallback,
  exitWasRequested,
  buildRecoveryMessage,
  buildAutoResumeMessage,
  decideRecoveryAdoption,
  decideUnexpectedExit,
  shouldArmHubStartupDeadline,
  AUTO_RESUME_WINDOW_MS
} from '../pty-exit-strategy'
import { claudeTranscriptExists } from '../claude-transcripts'
import { computeSyncQueryResponse, type TerminalTheme } from '../sync-query-response'
import { TerminalReplyMirror } from '../terminal-reply-mirror'
import { filterBufferData } from '../filter-buffer-data'
import { analyzePtyInput, DEFAULT_SESSION_ID_COMMAND, type PtyInputFacts } from '../pty-input'
import {
  CONVERSATION_ID_WATCH_TIMEOUT_MS,
  DISK_SESSION_POLL_ATTEMPTS,
  DISK_SESSION_POLL_MS,
  PtyOutputDetector,
  SESSION_ERROR_WINDOW_MS,
  type PtyOutputDetection
} from '../pty-output-detector'
import { PtyOutputUnavailableError } from './pty-output-unavailable'
import { decideFreshReuse, resolveSpawnConversation } from '../spawn-conversation'
import { locateClaudeTranscripts, type ClaudeTranscriptLocated } from './claude-transcript-locator'
import { buildMcpEnv, resolveRemoteMcpEnv, type RemoteMcpEnvProvider } from '../mcp-env'
import { localChatRuntime } from './local-chat-runtime'
import {
  conversationInUseMessage,
  conversationInOtherTabMessage,
  isConversationLive,
  registerConversationHolder
} from './live-conversations'
import { markSessionUserInput, clearSessionUserInputMark } from '../user-input-tracker'
import { agentStarts } from './agent-starts'
import { isComputerNotConnected } from './computer-not-connected'
export { filterBufferData }

/** What `createPty` answers; `code` names a refusal the UI can act on. */
export interface PtyCreateResult {
  success: boolean
  error?: string
  /** `conversation-in-use`: a chat of the task runs this conversation (offer "Continue here").
   *  `conversation-in-other-tab`: another terminal tab of the task runs it (named in
   *  `error`); the user stops it there, or starts a new session in this tab. */
  code?:
    | 'conversation-in-use'
    | 'conversation-in-other-tab'
    | 'session-ledger-unreadable'
    /** An attach (`CreatePtyOptions.attach`) the owner refused: see `attachRefusal`. */
    | 'attach-refused'
  /** With `attach-refused`: why the live session could not be taken over
   *  (`task-elsewhere`: the task runs on another computer now). */
  attachRefusal?: PtyReattachRefusal | 'task-elsewhere'
  /** Its computer is not connected; nothing was started. The same start works once it is.
   *  Not a `code`: an app that predates it knows only the codes above (`pty.attach` says
   *  it the same way). */
  unavailable?: 'computer-offline'
}

/** A start refused: another side (or another terminal tab) runs this conversation. */
class ConversationInUseError extends Error {
  constructor(
    message: string,
    readonly code: 'conversation-in-use' | 'conversation-in-other-tab' = 'conversation-in-use'
  ) {
    super(message)
  }
}

/**
 * The task's session ledger (on the agent's computer, robustness plan §9) could
 * not be read. NOT "no session": a fresh start would silently shadow the real one,
 * so a resolver throws this and `createPty` refuses the start, naming why — the
 * user retries once the computer answers.
 */
export class SessionLedgerUnreadableError extends Error {
  readonly code = 'session-ledger-unreadable' as const
  constructor(cause: unknown) {
    const why = cause instanceof Error ? cause.message : String(cause)
    super(
      `This task's session history could not be read from its computer (${why}). Not starting a new session over it — try again once the computer answers.`,
      { cause }
    )
    this.name = 'SessionLedgerUnreadableError'
  }
}

/**
 * Transport-agnostic PTY event stream (IPC → tRPC migration, slice 3 / P17).
 * Every `webContents.send('pty:*', ...)` below ALSO fans out through this
 * emitter (dual-emit), so the tRPC `pty` router's subscriptions can mirror the
 * exact IPC event surface. Defined in ./pty-events (the chat transport publishes
 * its state changes onto it too, and cannot import this module); re-exported
 * here so every existing importer keeps its path.
 */
export { ptyEvents, type PtyEventMap } from './pty-events'

// Session-provenance ledger (hub/computer split, wave 1). Null until the
// composition root injects a DB via `setDatabase` — every call site guards on
// it, preserving the old null-before-init `if (db)` behavior. The default impl
// runs the same SQL locally; wave 2 swaps in a remote-backed impl via
// `setPtySessionLedger` without touching call sites.
let ledger: PtySessionLedger | null = null

export function setDatabase(database: SlayzoneDb, taskStore: TaskSessionStore): void {
  ledger = createDbPtySessionLedger(database, taskStore)
}

/** Wave-2 seam: inject a non-DB-backed ledger (e.g. hub RPC). NOTE: call sites
 *  re-read the module ref at each use, so a swap between a session's spawn
 *  (recordPendingSpawn) and its exit (prunePendingSpawns) sends the prune to
 *  the NEW ledger — the old one's pending row then only falls to the 10-min
 *  TTL sweep. Wave 2 must swap only at boot/reconnect quiesce points. */
export function setPtySessionLedger(ops: PtySessionLedger | null): void {
  ledger = ops
}

// Remote-MCP-env provider (hub/computer split, wave 3). Null by default: with no
// provider `resolveRemoteMcpEnv` returns null for EVERY spawn, so a session's
// mcpEnv is byte-identical to today's loopback env. The composition root wires a
// the real provider; it mints a short-lived per-task bearer +
// resolves the hub's externally-reachable base URL so a computer-routed pty's
// `slay` CLI + agent hooks dial the hub instead of loopback. Injected here (not
// baked into the ledger) so it's swappable independently of the DB ledger.
let remoteMcpEnvProvider: RemoteMcpEnvProvider | null = null

/** Wave-3 seam: inject the remote hub-target provider. */
export function setRemoteMcpEnvProvider(provider: RemoteMcpEnvProvider | null): void {
  remoteMcpEnvProvider = provider
}

/**
 * Read the injected provider. Exposed so the CHAT data ops resolve the same
 * remote target the pty path does — one provider, injected once by the
 * composition root, rather than a second seam that could drift from it.
 */
export function getRemoteMcpEnvProvider(): RemoteMcpEnvProvider | null {
  return remoteMcpEnvProvider
}

/**
 * Injected by the composition root so we can persist how a tab's agent last ended
 * (`terminal_tabs.agent_state`) without pty-manager importing the task-terminals
 * package directly (would cycle: task-terminals depends on terminal). Called with
 * `running` on successful spawn, `auto_stopped` when the idle timeout closes it, and
 * `stopped` on any other exit — unless the app is shutting down, in which case the
 * row deliberately stays `running` so the next boot can restart this agent.
 */
export type AgentStateRecorder = (tabId: string, state: Exclude<AgentState, 'new'>) => void
let agentStateRecorder: AgentStateRecorder | null = null
export function setAgentStateTabRecorder(fn: AgentStateRecorder | null): void {
  agentStateRecorder = fn
}
/** Read back what (if anything) is wired. Exists because "nobody installed the
 *  recorder in the process that owns the sessions" is the exact failure that
 *  silently disabled restart-restore — an assertable seam beats a spy, which
 *  would still pass against the wrong module. */
export function getAgentStateTabRecorder(): AgentStateRecorder | null {
  return agentStateRecorder
}

/** Sessions the idle timeout is killing. Their exit is recorded as `auto_stopped`,
 *  not `stopped` — the kill goes through the same exit path as any other. */
const hibernatingSessions = new Set<string>()

/**
 * Spawn-time hook self-heal (injected by the composition root — apps/app, which
 * owns `installNotifyScript` + the Vite-bundled notify.sh source). Called
 * fire-and-forget just before spawning a hook-driven agent so the shared
 * `~/.slayzone/hooks/notify.sh` is repaired UPWARD just-in-time.
 *
 * Why: that file is shared across release channels (prod + dev). Another release
 * channel booting between our boots can leave a STALE copy on disk; the install-time
 * version gate only runs at boot, so a long-lived app would keep firing hooks
 * through a downgraded script. Re-running the version-gated installer at each
 * spawn closes that window. The gate guarantees UPWARD-only (never a downgrade),
 * and the installer is a cheap no-op when bytes already match — so this stays
 * idempotent and safe on the hot spawn path. Kept behind a seam so this domain
 * never imports the app / Vite `?raw` graph.
 */
let reinstallHooks: (() => Promise<void>) | null = null
export function setReinstallHooks(fn: (() => Promise<void>) | null): void {
  reinstallHooks = fn
}

/**
 * Fire the spawn-time hook self-heal for `agentId` — the AGENT a spawn runs
 * (`modeAgentId`), so a user-defined provider is covered — if wired + hook-driven.
 * Fire-and-forget + throw-safe: a repair hiccup must NEVER block or fail a
 * spawn. Centralised so EVERY agent-spawn path (cold createPty AND the warm
 * pool) triggers the just-in-time repair through one gate — the warm pool is
 * precisely the frozen-env population the clobber bug made invisible, so it must
 * NOT be the one path that skips the heal. No-op when the seam is unset (tests)
 * or the mode isn't hook-driven (plain shells don't use notify.sh).
 */
export function maybeReinstallHooksForSpawn(agentId: string): void {
  if (!reinstallHooks || !isHookDrivenMode(agentId)) return
  void reinstallHooks().catch(() => {
    /* best-effort — a stale-hook repair never blocks a spawn */
  })
}

/**
 * Idle-close (hibernation) config, injected by the composition root so
 * pty-manager doesn't import the settings package. Read each sweep tick.
 * Default OFF — feature is opt-in until validated.
 */
type IdleCloseConfig = { enabled: boolean; idleMs: number }
let idleCloseConfigGetter: (() => IdleCloseConfig) | null = null
export function setIdleCloseConfigGetter(fn: (() => IdleCloseConfig) | null): void {
  idleCloseConfigGetter = fn
}

/** Grace window between the hibernate warning and the actual kill. The client
 *  shows a cancellable countdown of the same length; any input/output/touch in
 *  this window aborts. */
const HIBERNATE_GRACE_MS = 10_000

/** Providers whose `--resume` does NOT faithfully restore a prior conversation
 *  must never be hibernated (reopen would start fresh = data loss). Reuses the
 *  shared `SESSION_ID_UNAVAILABLE` set (cursor-agent, opencode — never capture a
 *  session id) plus copilot, whose `--resume={id}` lacks a fresh/resume
 *  distinction (pending real-world validation). */
const HIBERNATE_EXCLUDED_MODES = new Set<string>(['copilot'])
function isResumeEligibleMode(mode: AgentId): boolean {
  return !SESSION_ID_UNAVAILABLE.includes(mode) && !HIBERNATE_EXCLUDED_MODES.has(mode)
}

let mainTabForTask: ((taskId: string) => string | undefined) | null = null

export function setMainTabResolver(resolve: typeof mainTabForTask): void {
  mainTabForTask = resolve
}

function isMainTabSession(sessionId: string): boolean {
  const taskId = taskIdFromSessionId(sessionId)
  return taskId !== null && resolveTabRowId(sessionId) === (mainTabForTask?.(taskId) ?? taskId)
}

/**
 * App shutdown gate. When true, `finalizeSessionExit` leaves `agent_state`
 * at `running` so reboots can restore the warm set. Composition root
 * MUST set this true before invoking `killAllPtys()` during app quit.
 */
let isShuttingDown = false
export function setShuttingDown(v: boolean): void {
  isShuttingDown = v
}

/** Raw decode of the tab row id from a legacy `taskId:tabId` session string. */
function splitTabRowId(sessionId: string): string {
  const colon = sessionId.indexOf(':')
  return colon >= 0 ? sessionId.slice(colon + 1) : sessionId
}

/** Resolve the terminal_tabs row id this PTY session corresponds to. Prefers the
 *  identity map (populated at createPty); falls back to splitting a legacy
 *  `taskId:tabId` sessionId (main session id is `${taskId}`, pane is
 *  `${taskId}:${tabId}`). */
function resolveTabRowId(sessionId: string): string {
  return sessionTabMap.get(sessionId) ?? splitTabRowId(sessionId)
}

export type { BufferChunk }

interface PtySession {
  win: PtySessionWindow
  pty: pty.IPty
  sessionId: string
  taskId: string
  mode: AgentId
  adapter: TerminalAdapter
  // Everything derived from raw output (activity, errors, prompts, OSC title,
  // dev-server URLs, conversation id), plus its per-session memory: the
  // stale-resume error window, seen URLs, the /status watch.
  detector: PtyOutputDetector
  // Set once a stale `--resume` is detected (provider auto-cleaned the session,
  // issue #90). Suppresses forwarding the CLI's death-throes output (the raw
  // "No conversation found …" line) to the renderer so the friendly "session
  // expired" overlay isn't preceded by a scary red error. Diagnostics buffer
  // still records everything.
  suppressOutput?: boolean
  buffer: RingBuffer
  // The terminal size the process has now: the spawn size, then every successful
  // resize (clamped, as the pty got it). Read by clients that render the session
  // without sizing it (`getPtySize`, the `resize` event).
  cols: number
  rows: number
  lastOutputTime: number
  // Timestamp of the last GENUINE user interaction with this terminal, reported
  // by the renderer (real DOM keydown/mouse/wheel/paste/focus — NOT PTY bytes,
  // which carry focus/cursor protocol noise). This is the "user engaged" axis of
  // the idle-close gate. Initialised at spawn so a fresh agent gets a full
  // window; bumped via `touchPty` (the `pty:touch` IPC).
  lastUserInteractionAt: number
  // Captured conversation id for resume-by-id. Set at spawn (existing id),
  // on /status detection, and via the agent hook. Gate for hibernation:
  // never hibernate without one (reopen could not resume).
  conversationId?: string | null
  // Authoritative "agent is blocked waiting for the user" signal from the agent
  // lifecycle hook (claude/codex/antigravity). Set on blocking PreToolUse /
  // PermissionRequest, cleared on resume/done. Needed because "blocked on user"
  // and "turn done" BOTH map to 'idle' for hook-driven agents, so state alone
  // can't distinguish them. NOT sourced from output detectPrompt — that fuzzy
  // signal (e.g. any line ending in '?') gave sticky false positives.
  awaitingUser?: boolean
  // Claude background jobs (Bash run_in_background / Monitor) still running,
  // per the agent-hook route. Sidebar indicator + blocks hibernation (the kill
  // would take the jobs down with it).
  backgroundJobs?: number
  // The subset of those jobs listening on TCP (dev servers). Data only: the
  // hibernate/pause guards keep reading `backgroundJobs`.
  backgroundServers?: BackgroundServer[]
  // Of those jobs, the Monitors, and the background subagents still working
  // (agent-hook route → agent tree). Data only, for the row's background marker.
  backgroundMonitors?: number
  backgroundSubagents?: number
  // What the claude agent waits on the user for (agent-hook route → agent tree).
  // No guard, state, or attention path reads it; clients read it (with
  // `awaitingUser`) as a blocker for the task's agent group.
  waitingOn?: AgentWaitingOn
  // Armed cancellable timer between hibernate-warn and the kill.
  hibernateTimer?: NodeJS.Timeout
  // Set the instant the process's exit is finalized. The session then lingers
  // ~100ms for trailing output; `state` cannot mark that window ('dead' goes
  // through the debounced state machine), so `hasLivePty` reads this.
  exited?: boolean
  // Set when the hub asked the process to die (`killPty`), before its exit arrives
  // (a computer's exit frame is a round trip away). Not live from then on: a mode
  // switch's remount asked `pty.exists`, got "yes", and reattached to the dying
  // session instead of starting the new mode.
  killRequested?: boolean
  // When the user last typed ^C / ^D into it (`PtyInputFacts.interrupt`): an exit
  // shortly after is theirs, not unexpected (`decideUnexpectedExit`).
  lastInterruptInputAt?: number
  // Set while this session's agent is being resumed in place (it died
  // unexpectedly): input typed meanwhile, held for the resumed process instead of
  // being written to the dead one (`writePty`, flushed on adoption).
  heldInput?: Array<{
    data: string
    writeId?: string
    resolve: (accepted: boolean | PromiseLike<boolean>) => void
    reject: (reason: unknown) => void
  }>
  /**
   * Set when this session is a process the computer was ALREADY running (a previous
   * hub run's), taken over rather than started (`adoptAttached`). A later ordinary
   * start of the tab binds to it instead of replacing it (review H2).
   */
  adoptedAt?: number
  /** The folder this process was started in, as its caller asked (`createPty`'s cwd). */
  cwd?: string
  /**
   * The task's folder changed (worktree linked/unlinked) while something ran that
   * a restart would kill: where to move once it all ended (`requestPtyMove`).
   */
  pendingMoveTo?: string
  createdAt: number
  state: TerminalState
  // CLI state tracking
  activity: ActivityState
  error: ErrorInfo | null
  // /status monitoring
  inputBuffer: string
  statusWatchTimeout?: NodeJS.Timeout
  sessionIdAutoDetectTimer?: NodeJS.Timeout
  // Pending partial escape sequence from previous onData chunk
  syncQueryPending: string
  // Headless copy of this session's screen: answers state-dependent queries
  // (CPR, DECRQM, DECRQSS) in stream order. See terminal-reply-mirror.ts.
  replyMirror: TerminalReplyMirror
  // Last emitted process title (to deduplicate pty:title-change events)
  lastEmittedTitle: string
  // The current pty's owner (a computer) is unreachable: its scrollback can't be read.
  outputUnavailable?: boolean
  // Whether the current pty's owner was last told to stream output here
  // (`watchPtyOutput`); an owner that always streams ignores it.
  relayed: boolean
  // Polls pty.process on interval — decoupled from data flow so idle shells update too
  titlePollInterval?: NodeJS.Timeout
  // Closure-scoped finalizer registered by createPty. Allows external callers
  // (e.g. killPty) to route through the same exit path as natural exits so the
  // renderer reliably receives pty:exit + pty:state-change → 'dead'.
  finalizer?: (exitCode: number) => void
  shutdownWaiters?: Set<(exitCode: number) => void>
  // One-shot trigger label + sample for the next emitted state change.
  // Consumed by emitStateChange so pty.state_change diagnostics include
  // *why* a transition fired (e.g. "detect:✻ Cogitating..." vs "silence-timer").
  pendingTransitionTrigger?: { source: string; preview?: string }
  // Sliding window of recent 'working' detection timestamps. Multi-chunk
  // gate: idle→running on detection path requires ≥2 hits within window
  // to defeat single chrome-redraw bullets.
  workingDetections?: number[]
}

export type { PtyInfo }

const sessions = new Map<string, PtySession>()
// Session-identity seam (plans/agent-sessions.md slice 3): the runtime key is
// becoming an opaque uuid that no longer encodes task/tab. These maps resolve a
// sessionId → its task/tab, populated at createPty. `taskIdFromSessionId` /
// `resolveTabRowId` read them, falling back to a `taskId:tabId` split for legacy
// ids and any session not registered through createPty. A null taskId (pooled
// session) is stored as the sentinel '' so a present-but-taskless entry is
// distinguishable from a missing one on lookup.
const sessionTaskMap = new Map<string, string>()
/**
 * When each session id was last auto-resumed after an unexpected exit — the rate
 * limit of `decideUnexpectedExit` (an agent that keeps dying gets the recovery
 * shell, not a restart loop). Keyed by session id so it survives the in-place
 * re-spawn; entries past the window are pruned on write.
 */
const lastAutoResumeAt = new Map<string, number>()

function noteAutoResume(sessionId: string, now: number): void {
  for (const [id, at] of lastAutoResumeAt)
    if (now - at >= AUTO_RESUME_WINDOW_MS) lastAutoResumeAt.delete(id)
  lastAutoResumeAt.set(sessionId, now)
}

/** Tests (unit + e2e reset): forget every session's auto-resume history. */
export function resetAutoResumeForTests(): void {
  lastAutoResumeAt.clear()
}
const sessionTabMap = new Map<string, string>()
const sessionChangeListeners = new Set<() => void>()
const dataListeners = new Map<string, Set<(data: string, seq: number) => void>>()
const stateChangeListeners = new Map<
  string,
  Set<(newState: TerminalState, oldState: TerminalState) => void>
>()

function toErrorMessage(err: unknown): string {
  return err instanceof Error ? err.message : String(err)
}

function recordPtyCallbackError(
  sessionId: string,
  taskId: string,
  phase: string,
  err: unknown
): void {
  try {
    recordDiagnosticEvent({
      level: 'error',
      source: 'pty',
      event: 'pty.callback_error',
      sessionId,
      taskId,
      message: toErrorMessage(err),
      payload: {
        phase,
        stack: err instanceof Error ? err.stack : null
      }
    })
  } catch {
    // Native node-pty callbacks must never rethrow during Electron shutdown.
  }
}

function guardPtyCallback<T extends unknown[]>(
  sessionId: string,
  taskId: string,
  phase: string,
  cb: (...args: T) => void
): (...args: T) => void {
  return (...args) => {
    try {
      cb(...args)
    } catch (err) {
      recordPtyCallbackError(sessionId, taskId, phase, err)
      try {
        console.error(`[pty-manager] ${phase} callback threw for ${sessionId}:`, err)
      } catch {
        // ignore
      }
    }
  }
}

/** Subscribe to live PTY output. Returns unsubscribe function. */
/** Live output; `seq` is the session's (the owner's, for an owner-buffered one). */
export function subscribeToPtyData(
  sessionId: string,
  cb: (data: string, seq: number) => void
): () => void {
  if (!dataListeners.has(sessionId)) dataListeners.set(sessionId, new Set())
  dataListeners.get(sessionId)!.add(cb)
  const unwatch = watchPtyOutput([sessionId])
  return () => {
    dataListeners.get(sessionId)?.delete(cb)
    unwatch()
  }
}

// Who watches which session's live output. A process owner that can (a computer)
// streams a session's bytes here only while someone does; the rest of the time it
// just buffers + detects them, and a new watcher reads the buffer as replay.
let watchingAll = 0
const watchers = new Map<string, number>()

function isWatched(sessionId: string): boolean {
  return watchingAll > 0 || (watchers.get(sessionId) ?? 0) > 0
}

/** How often a watch of every session is reported again while it lasts. */
export const WATCH_ALL_REPORT_MS = 60_000
let watchAllTimer: ReturnType<typeof setInterval> | null = null

/**
 * A watch of every session (`pty.onData` without `sessionIds`: an app before v0.39,
 * or a desktop hub's own tool) has every session on every computer stream through
 * the hub. Seen when it starts and each minute while it lasts.
 */
function reportWatchAll(): void {
  const report = () =>
    recordDiagnosticEvent({
      level: 'warn',
      source: 'pty',
      event: 'pty.watch_all_active',
      payload: { watchers: watchingAll, sessions: sessions.size }
    })
  report()
  if (watchAllTimer) clearInterval(watchAllTimer)
  watchAllTimer = setInterval(report, WATCH_ALL_REPORT_MS)
  watchAllTimer.unref?.()
}

/** Bring each session's relay in line with who watches it now. */
function syncRelays(): void {
  for (const session of sessions.values()) syncRelay(session)
}

/**
 * Relaying is hub-shared state — one stream per session for every watcher, whoever
 * they are — so its request runs as the hub, never as the caller whose watch changed
 * it: a watch of every session by user A used to ask user B's computer AS A, which
 * the owner check refused, and B's output stayed dead (L2). A request that fails is
 * not applied: the session reads unrelayed again, so the next change (a watcher, the
 * computer coming back) asks again.
 */
function syncRelay(session: PtySession): void {
  const want = isWatched(session.sessionId)
  if (session.relayed === want) return
  session.relayed = want
  const handle = session.pty as unknown as PtyHandle
  let sent: Promise<void> | void
  try {
    sent = runAsSecurityActor(null, () => handle.setRelay?.(want))
  } catch (err) {
    sent = Promise.reject(err)
  }
  void Promise.resolve(sent).catch(() => {
    if (
      sessions.get(session.sessionId) === session &&
      (session.pty as unknown as PtyHandle) === handle &&
      session.relayed === want
    ) {
      session.relayed = !want
    }
  })
}

/**
 * Register interest in live output: specific sessions, or `'all'` (an unfiltered
 * subscriber, e.g. the desktop renderer). Returns the unregister.
 */
export function watchPtyOutput(target: readonly string[] | 'all'): () => void {
  if (target === 'all') {
    watchingAll++
    if (watchingAll === 1) reportWatchAll()
  } else for (const id of target) watchers.set(id, (watchers.get(id) ?? 0) + 1)
  syncRelays()
  let done = false
  return () => {
    if (done) return
    done = true
    if (target === 'all') {
      watchingAll--
      if (watchingAll === 0 && watchAllTimer) {
        clearInterval(watchAllTimer)
        watchAllTimer = null
      }
    } else {
      for (const id of target) {
        const n = (watchers.get(id) ?? 1) - 1
        if (n > 0) watchers.set(id, n)
        else watchers.delete(id)
      }
    }
    syncRelays()
  }
}

/** Register a callback for session create/destroy events. Returns unsubscribe function. */
export function onSessionChange(cb: () => void): () => void {
  sessionChangeListeners.add(cb)
  return () => sessionChangeListeners.delete(cb)
}

/** Subscribe to state changes for a specific session. Returns unsubscribe function. */
export function subscribeToStateChange(
  sessionId: string,
  cb: (newState: TerminalState, oldState: TerminalState) => void
): () => void {
  if (!stateChangeListeners.has(sessionId)) stateChangeListeners.set(sessionId, new Set())
  stateChangeListeners.get(sessionId)!.add(cb)
  return () => {
    stateChangeListeners.get(sessionId)?.delete(cb)
  }
}

type GlobalStateChangeListener = (
  sessionId: string,
  newState: TerminalState,
  oldState: TerminalState
) => void | Promise<void>

const globalStateChangeListeners = new Set<GlobalStateChangeListener>()

/** Subscribe to state changes for ALL sessions. Returns unsubscribe function. */
export function onGlobalStateChange(cb: GlobalStateChangeListener): () => void {
  globalStateChangeListeners.add(cb)
  return () => {
    globalStateChangeListeners.delete(cb)
  }
}

/**
 * Fire global state-change listeners for a session not owned by pty-manager
 * (e.g. chat-transport sessions). Lets task-automation and other main-side
 * subscribers react to chat activity through the same channel as PTY.
 *
 * Awaits async listeners (DB writes now run through the SQLite worker) so
 * callers can observe their effects on resolve — the test hook relies on this.
 */
export async function notifyGlobalStateListeners(
  sessionId: string,
  newState: TerminalState,
  oldState: TerminalState
): Promise<void> {
  await Promise.all(
    [...globalStateChangeListeners].map(async (cb) => {
      try {
        await cb(sessionId, newState, oldState)
      } catch (err) {
        recordPtyCallbackError(
          sessionId,
          taskIdFromSessionId(sessionId),
          'global-state-listener',
          err
        )
      }
    })
  )
}

/**
 * Fires when a PTY input line is submitted (Enter pressed) with non-empty
 * buffered input. Used by agent-turns to mark turn boundaries in xterm-mode
 * tabs (where structured agent events are unavailable).
 *
 * Args: sessionId (`${taskId}` or `${taskId}:${tabId}`), taskId, line (the
 * accumulated stdin since the previous Enter, raw — caller should trim).
 */
const inputSubmitListeners = new Set<(sessionId: string, taskId: string, line: string) => void>()

export function onPtyInputSubmit(
  cb: (sessionId: string, taskId: string, line: string) => void
): () => void {
  inputSubmitListeners.add(cb)
  return () => {
    inputSubmitListeners.delete(cb)
  }
}

function emitInputSubmit(sessionId: string, taskId: string, line: string): void {
  for (const cb of inputSubmitListeners) {
    try {
      cb(sessionId, taskId, line)
    } catch (err) {
      console.error('[pty-manager] inputSubmit listener threw:', err)
    }
  }
}

function notifySessionChange(): void {
  for (const cb of sessionChangeListeners) {
    try {
      cb()
    } catch (err) {
      recordPtyCallbackError('session-change', 'session-change', 'session-change-listener', err)
    }
  }
}
/**
 * Diagnostic tracer for every state-machine decision. Lets us see WHY a
 * pending `running → idle` transition (e.g. from a Stop hook) gets dropped:
 * was it canceled by a subsequent same-target request, by an unregister, or
 * did it fire and the state still didn't reach the renderer? Pure
 * observation — must not influence state.
 *
 * Temporary instrumentation for the "PTY stuck on running after ESC" bug.
 * Strip once the root cause is fixed and the fix has a regression test.
 */
function traceStateMachine(event: StateTraceEvent): void {
  const session = sessions.get(event.sessionId)
  const taskId = session?.taskId
  const payload: Record<string, unknown> = { kind: event.kind }
  if (event.kind === 'request') {
    payload.from = event.fromState
    payload.to = event.toState
    payload.hadPending = event.hadPending
  } else if (event.kind === 'skipped_same') {
    payload.state = event.state
  } else if (event.kind === 'immediate' || event.kind === 'fired') {
    payload.from = event.fromState
    payload.to = event.toState
  } else if (event.kind === 'queued') {
    payload.from = event.fromState
    payload.to = event.toState
    payload.debounceMs = event.debounceMs
  } else if (event.kind === 'canceled') {
    payload.canceledTarget = event.canceledTarget
    payload.reason = event.reason
  }
  recordDiagnosticEvent({
    level: 'info',
    source: 'pty',
    event: `pty.state_machine_${event.kind}`,
    sessionId: event.sessionId,
    taskId,
    message: event.kind,
    payload
  })
}

const stateMachine = new StateMachine((sessionId, newState, oldState) => {
  const session = sessions.get(sessionId)
  if (!session) return
  // Sync session.state for debounced transitions (timer fires after transitionState returns)
  session.state = newState
  // Agent resumed work / left idle → abort any pending hibernate countdown.
  // (The idle clock itself is the user-interaction axis, owned by the client.)
  if (newState !== 'idle') cancelHibernateCountdown(session)
  emitStateChange(session, sessionId, newState, oldState)
}, traceStateMachine)

// Maximum buffer size (5MB) per session
const MAX_BUFFER_SIZE = 750 * 1024

// Idle timeout in milliseconds (60 seconds)
const IDLE_TIMEOUT_MS = 60 * 1000

// Check interval for idle sessions (10 seconds)
const IDLE_CHECK_INTERVAL_MS = 10 * 1000
const STARTUP_TIMEOUT_MS = 10 * 1000
const FAST_EXIT_FALLBACK_WINDOW_MS = 2000
// Delay after first PTY output before auto-sending session detection command

// Exit code used when a PTY is killed programmatically by the app (e.g. task reached
// terminal status). Distinct from -1 (unknown) so diagnostics and renderer logic
// can distinguish intentional host kills from crashes.
export const PTY_EXIT_KILLED_BY_HOST = -2

// Watchdog delay — if SIGKILL doesn't result in onExit firing within this window,
// the finalizer is invoked explicitly so the renderer never observes a zombie session.
const KILL_FINALIZE_WATCHDOG_MS = 500
const DEFAULT_SHUTDOWN_TERM_GRACE_MS = 1500
const DEFAULT_SHUTDOWN_HARD_TIMEOUT_MS = 5000

export interface PtyShutdownOptions {
  termGraceMs?: number
  hardTimeoutMs?: number
}

export interface PtyShutdownResult {
  total: number
  exited: number
  killed: number
  timedOut: number
  errors: Array<{ id: string; phase: string; message: string }>
}

// Interval reference for idle checker
let idleCheckerInterval: NodeJS.Timeout | null = null

/** App-provided self-heal for a stored conversation id whose on-disk transcript
 *  may be gone (a phantom from the old eager commit, or retention pruning).
 *  Invoked just before a resume builds `--resume <id>`; returns the id to actually
 *  resume — repointed to the task's real conversation (recorded history, or a
 *  near-certain orphan transcript) — or the original id when nothing safe is
 *  found (→ the honest "session expired" overlay). `fresh: true` means the id
 *  never had a transcript (never prompted): spawn it with the INITIAL command
 *  under that same id instead of resuming. Registered from the app
 *  (apps/app) because the decision needs task-DB access, and the package
 *  dependency runs task → terminal (so terminal/main must not import task/main).
 *  No-op when unset. See plans/conv-id-robustness-v2.md. */
export interface ConversationHealRequest {
  taskId: string
  mode: AgentId
  /** The spawning tab: a heal repoints only to THIS tab's sessions (v201). */
  tabId: string
  cwd: string
  storedId: string
  /** Where the agent runs: transcripts are looked up on THAT computer's disk. */
  computerId?: string | null
  projectId?: string | null
}
export type ConversationHealer = (
  req: ConversationHealRequest
) => Promise<{ id: string | null; healed: boolean; fresh?: boolean }>

let conversationHealer: ConversationHealer | null = null

export function setConversationHealer(handler: ConversationHealer | null): void {
  conversationHealer = handler
}

/** Resolve the authoritative conversation id for a (task, mode) from the
 *  append-only `task_conversations` ledger. `createPty` calls this when the
 *  renderer passed no `existingConversationId`, so MAIN — not a possibly-stale
 *  or boot-time-null renderer hint — is the authority for the fresh-vs-resume
 *  decision. Without it, a missing hint silently mints a fresh session that
 *  durably shadows a conversation main already knew about (the restart-clobber
 *  bug). Registered from the app (apps/app) for the same task → terminal
 *  dependency reason as the healer. No-op when unset. */
export type ConversationResolver = (req: {
  /** The computer the agent runs on: its session ledger answers (robustness plan §9). */
  computerId: string | null
  taskId: string
  mode: AgentId
  /** Sessions are scoped per tab (v201): the spawning tab's session, never the
   *  main tab's for a secondary tab. Main tab id = task id. */
  tabId: string
}) => Promise<string | null>

let conversationResolver: ConversationResolver | null = null

export function setConversationResolver(handler: ConversationResolver | null): void {
  conversationResolver = handler
}

/** Raw decode of the task id from a legacy `taskId:tabId` session string. */
function splitTaskId(sessionId: string): string {
  return sessionId.split(':')[0] || sessionId
}

/** Resolve the task id owning this PTY session. Prefers the identity map
 *  (populated at createPty); falls back to splitting a legacy `taskId:tabId`
 *  sessionId. A pooled session is registered with the '' sentinel → returns ''
 *  (no owning task), never a bogus uuid-as-taskId. */
function taskIdFromSessionId(sessionId: string): string {
  return sessionTaskMap.get(sessionId) ?? splitTaskId(sessionId)
}

// Theme colors used to respond to OSC 10/11/12 color queries synchronously.
// Set by the renderer via pty:set-theme IPC whenever the theme changes.
let currentTerminalTheme: TerminalTheme = {
  foreground: '#ffffff',
  background: '#000000',
  cursor: '#ffffff'
}

export function setTerminalTheme(theme: TerminalTheme): void {
  currentTerminalTheme = theme
  // Owners that answer terminal queries themselves answer with this theme too.
  getPtyBackend().setTheme?.(theme)
}

// Answer timing-critical terminal queries synchronously. See computeSyncQueryResponse
// in ./sync-query-response for the pure logic. Writes responses via writeSync(fd)
// rather than pty.write() (which is async) so they reach the program in the same
// read loop iteration — an async response would land after the program had moved
// on and show up as garbage bytes in stdin.
//
// Stateless replies are computed here; state-dependent queries go to the
// session's reply mirror. Every part passes through the mirror in stream order,
// so replies reach the program in the order it asked — a real terminal's
// guarantee, which termenv (gh) depends on.
function interceptSyncQueries(session: PtySession, data: string): string {
  const input = session.syncQueryPending + data
  const { parts, forwarded, pendingPartial } = computeSyncQueryResponse(input, currentTerminalTheme)
  session.syncQueryPending = pendingPartial
  session.replyMirror.apply(parts)
  return forwarded
}

function writeQueryReply(session: PtySession, reply: string): void {
  try {
    writeSync((session.pty as unknown as { fd: number }).fd, reply)
  } catch {
    try {
      session.pty.write(reply)
    } catch {
      // Process already gone — nobody left to answer.
    }
  }
}

/** Send a PTY event to every live renderer window (excludes the splash `data:`
 *  window). For events that represent a GLOBAL session fact rather than a
 *  per-window stream — e.g. hibernation, which any window's sidebar must
 *  reflect regardless of who currently owns the session's IPC channel. */
function broadcastPtyEvent(channel: string, ...args: unknown[]): void {
  for (const win of getPtyHostBridge().getAllWindows()) {
    if (win.isDestroyed() || win.webContents.getURL().startsWith('data:')) continue
    try {
      win.webContents.send(channel, ...args)
    } catch {
      // Window torn down mid-send — ignore.
    }
  }
}

// Emit state change via IPC
function emitStateChange(
  session: PtySession,
  sessionId: string,
  newState: TerminalState,
  oldState: TerminalState
): void {
  const trigger = session.pendingTransitionTrigger
  session.pendingTransitionTrigger = undefined
  recordDiagnosticEvent({
    level: 'info',
    source: 'pty',
    event: 'pty.state_change',
    sessionId,
    taskId: taskIdFromSessionId(sessionId),
    message: `${oldState} -> ${newState}`,
    payload: {
      oldState,
      newState,
      triggerSource: trigger?.source,
      triggerPreview: trigger?.preview
    }
  })

  // Leaving `starting` by any road (first output, exit, kill) ends the start.
  if (newState !== 'starting') agentStarts.clear(sessionId)
  ptyEvents.emit('state-change', sessionId, newState, oldState)
  checkPendingMove(session)
  if (session.win && !session.win.isDestroyed()) {
    try {
      session.win.webContents.send('pty:state-change', sessionId, newState, oldState)
    } catch {
      /* Window destroyed */
    }
  }

  // Notify REST API subscribers
  const listeners = stateChangeListeners.get(sessionId)
  if (listeners) {
    for (const cb of listeners) {
      try {
        cb(newState, oldState)
      } catch (err) {
        recordPtyCallbackError(sessionId, taskIdFromSessionId(sessionId), 'state-listener', err)
      }
    }
  }

  // Notify global subscribers. Listeners may be async (DB writes via the SQLite
  // worker); fire-and-forget here but route both sync throws and async
  // rejections to the error recorder so neither escapes as an unhandled crash.
  for (const cb of globalStateChangeListeners) {
    try {
      void Promise.resolve(cb(sessionId, newState, oldState)).catch((err) => {
        recordPtyCallbackError(
          sessionId,
          taskIdFromSessionId(sessionId),
          'global-state-listener',
          err
        )
      })
    } catch (err) {
      recordPtyCallbackError(
        sessionId,
        taskIdFromSessionId(sessionId),
        'global-state-listener',
        err
      )
    }
  }
}

// Delegate state transitions to the extracted state machine
// (immediate for 'running', 100ms debounce for others)
function transitionState(sessionId: string, newState: TerminalState): void {
  const session = sessions.get(sessionId)
  if (!session) return
  // Keep session.state in sync for code that reads it directly
  stateMachine.setState(sessionId, session.state)
  stateMachine.transition(sessionId, newState)
  // Update session.state from state machine (immediate transitions update synchronously)
  session.state = stateMachine.getState(sessionId) ?? session.state
}

// Check for inactive sessions and transition state (fallback timeout)
// Window-free on purpose: every effect below reaches the renderer through
// `ptyEvents` (tRPC), and the sessions live in the hub, which has no window.
// It used to bail out unless the Electron host's cached main window existed,
// so once the sessions moved to the hub the sweep never did anything.
function checkInactiveSessions(): void {
  // Quit / test-reset kill cascade in progress — don't arm countdowns or flip
  // states on sessions that are being torn down.
  if (isShuttingDown) return

  const now = Date.now()
  for (const [sessionId, session] of sessions) {
    const timeout = session.adapter.idleTimeoutMs ?? IDLE_TIMEOUT_MS
    if (shouldFlipToIdle(session.state, session.lastOutputTime, now, timeout)) {
      session.activity = 'unknown'
      session.pendingTransitionTrigger = {
        source: 'silence-timer',
        preview: `${Math.round((now - session.lastOutputTime) / 1000)}s since last activity-refresh (timeout ${timeout}ms)`
      }
      transitionState(sessionId, 'idle')
    }

    // Idle-close: arm a cancellable countdown on the main agent tab once it has
    // been idle past the window. The kill itself (→ Start screen) happens after
    // the grace, unless input/output/touch cancels it first.
    if (!session.hibernateTimer && isHibernateEligible(session)) {
      ptyEvents.emit('hibernate-warn', sessionId, HIBERNATE_GRACE_MS / 1000)
      if (!session.win.isDestroyed()) {
        try {
          session.win.webContents.send('pty:hibernate-warn', sessionId, HIBERNATE_GRACE_MS / 1000)
        } catch {
          // Window destroyed, ignore
        }
      }
      session.hibernateTimer = setTimeout(() => hibernateSession(sessionId), HIBERNATE_GRACE_MS)
    }
  }
}

/** Evaluate the full hibernation gate against this session's live signals.
 *  Delegates to the pure `shouldHibernate`; fails safe (default config OFF). */
function isHibernateEligible(session: PtySession): boolean {
  const cfg = idleCloseConfigGetter?.() ?? {
    enabled: false,
    idleMs: 30 * 60_000
  }
  return shouldHibernate({
    enabled: cfg.enabled,
    isMainTab: isMainTabSession(session.sessionId),
    mode: session.mode,
    resumeEligible: isResumeEligibleMode(session.mode),
    hasConversationId: !!session.conversationId,
    awaitingUser: !!session.awaitingUser,
    backgroundJobs: session.backgroundJobs ?? 0,
    state: session.state,
    lastUserInteractionAt: session.lastUserInteractionAt,
    now: Date.now(),
    idleMs: Math.max(5_000, cfg.idleMs)
  })
}

/** Abort a pending hibernate countdown (activity arrived or user cancelled).
 *  Notifies the renderer so it hides the countdown overlay. */
function cancelHibernateCountdown(session: PtySession): void {
  if (!session.hibernateTimer) return
  clearTimeout(session.hibernateTimer)
  session.hibernateTimer = undefined
  ptyEvents.emit('hibernate-cancelled', session.sessionId)
  if (!session.win.isDestroyed()) {
    try {
      session.win.webContents.send('pty:hibernate-cancelled', session.sessionId)
    } catch {
      // Window destroyed, ignore
    }
  }
}

/** Fire the hibernation: re-assert eligibility (state may have changed during
 *  the grace), then put the session to sleep (`sleepSession`). */
function hibernateSession(sessionId: string): void {
  const session = sessions.get(sessionId)
  if (!session) return
  session.hibernateTimer = undefined
  if (!isHibernateEligible(session)) return
  sleepSession(session, 'idle agent hibernated (killed → Start screen; resumes on reopen)', {
    idleMs: Date.now() - session.lastUserInteractionAt
  })
}

/** Pause: the user hibernates the main agent now — no idle clock, no countdown, no
 *  idle-close setting (`pauseRefusal` keeps the rules that make it resumable).
 *  Throws the refusal, so the caller shows why it did not pause. */
export function hibernatePtyNow(sessionId: string): void {
  const session = sessions.get(sessionId)
  if (!session) throw new Error('No running agent to pause')
  const refusal = pauseRefusal({
    isMainTab: isMainTabSession(sessionId),
    mode: session.mode,
    resumeEligible: isResumeEligibleMode(session.mode),
    hasConversationId: !!session.conversationId,
    backgroundJobs: session.backgroundJobs ?? 0,
    state: session.state
  })
  if (refusal) throw new Error(refusal)
  if (session.hibernateTimer) {
    clearTimeout(session.hibernateTimer)
    session.hibernateTimer = undefined
  }
  sleepSession(session, 'agent paused by the user (killed → Start screen; resumes on reopen)', {
    state: session.state
  })
}

/** Tell every window the agent sleeps, record `auto_stopped`, then kill via the
 *  normal `killPty` path (emits `pty:exit`, frees buffer). Reopen resumes the
 *  conversation via the stored id. */
function sleepSession(
  session: PtySession,
  message: string,
  payload: Record<string, unknown>
): void {
  const sessionId = session.sessionId
  recordDiagnosticEvent({
    level: 'info',
    source: 'pty',
    event: 'pty.hibernate',
    sessionId,
    taskId: session.taskId,
    message,
    payload: { mode: session.mode, ...payload }
  })
  // Broadcast to ALL windows, not just session.win: hibernation is a global
  // fact (the agent is asleep), and a session's owning window gets rerouted by
  // redirectSessionWindow (secondary task window / floating agent panel / agent
  // side-panel claim). A window-targeted send leaves every OTHER window's
  // sidebar dot stale until reconcile heals it; broadcasting flips 💤 at once.
  broadcastPtyEvent('pty:hibernated', sessionId)
  ptyEvents.emit('hibernated', sessionId)
  // Persist the status so 💤 / Reopen survive reload + restart. Written now AND by
  // the exit the kill below triggers (which reads `hibernatingSessions`), so the row
  // ends `auto_stopped` even if that exit is never observed.
  hibernatingSessions.add(sessionId)
  try {
    agentStateRecorder?.(resolveTabRowId(sessionId), 'auto_stopped')
  } catch {
    // Best-effort
  }
  killPty(sessionId)
}

/** Mark genuine user interaction with this terminal (the "user engaged" axis of
 *  the idle-close gate). Called by the renderer on real DOM interaction
 *  (keydown/mouse/wheel/paste/focus, throttled) and by the countdown's explicit
 *  "Keep open". Resets the idle window + aborts any pending countdown. */
export function touchPty(sessionId: string): boolean {
  const session = sessions.get(sessionId)
  if (!session) return false
  session.lastUserInteractionAt = Date.now()
  cancelHibernateCountdown(session)
  return true
}

/** Mark engagement on a task's MAIN agent session, given only the bare taskId.
 *  Used by callers that don't know the session-id convention (e.g. the hub's
 *  relay of browser `engaged` events — a WebContentsView's input never reaches
 *  the renderer DOM, so the desktop reports it by bare taskId). The
 *  main session is registered under `${taskId}:${taskId}` but `session.taskId`
 *  holds the bare id, so we resolve by that field + `isMainTabSession` rather
 *  than reconstructing the key — drift-proof if the convention ever changes.
 *  Returns true if a matching session was touched. */
export function touchTaskMainSession(taskId: string): boolean {
  for (const [sessionId, session] of sessions) {
    if (session.taskId === taskId && isMainTabSession(sessionId)) {
      return touchPty(sessionId)
    }
  }
  return false
}

/**
 * User pressed an interrupt key (Esc / Ctrl+C) in the terminal — optimistically
 * flip a *running* session to idle.
 *
 * Mirrors Superset's `useTerminalInterruptClear`: Ctrl+C kills the foreground
 * agent process while the shell stays alive, and Claude Code's `Stop` hook does
 * NOT fire on user interrupt — so a hook-driven agent (idleTimeoutMs=Infinity,
 * no silence fallback) would otherwise stay stuck on 'running'. We flip the
 * authoritative backend state here so the dot clears and reconcile agrees; if
 * the agent is in fact still working, its next lifecycle hook
 * (UserPromptSubmit/PreToolUse) re-asserts 'running'. No-op unless running, so
 * an Esc that didn't actually interrupt anything costs nothing.
 */
export function interruptPty(sessionId: string): boolean {
  const session = sessions.get(sessionId)
  if (!session) return false
  if (session.state !== 'running') return false
  session.activity = 'unknown'
  session.pendingTransitionTrigger = {
    source: 'user-interrupt',
    preview: 'Esc/Ctrl+C'
  }
  transitionState(sessionId, 'idle')
  return true
}

/** Record a conversation id captured out-of-band (e.g. the agent SessionStart
 *  hook) so the hibernation gate sees a resumable session for hook-driven
 *  providers like claude-code that never run `/status`. */
export function noteSessionConversationId(sessionId: string, conversationId: string | null): void {
  const session = sessions.get(sessionId)
  if (session && conversationId) session.conversationId = conversationId
}

/** Authoritative "agent is blocked waiting for the user" signal from the agent
 *  lifecycle hook. Set true on blocking PreToolUse / PermissionRequest, false on
 *  resume/turn-complete. Blocks hibernation (a paused-mid-interaction agent must
 *  not be killed even though it reports 'idle' like a completed turn). Also
 *  aborts a pending countdown when it flips true. */
export function setSessionAwaitingInput(sessionId: string, awaiting: boolean): void {
  const session = sessions.get(sessionId)
  if (!session) return
  if (awaiting) cancelHibernateCountdown(session)
  noteAwaitingUser(session, awaiting)
}

/** Set `awaitingUser` and, when it changed, publish it to clients with the
 *  session's `waitingOn` (one `waiting-on` event carries both blocker facts; the
 *  task's agent group reads them — `agentGroup` in `@slayzone/task-contracts`). */
function noteAwaitingUser(session: PtySession, awaiting: boolean): void {
  if (!!session.awaitingUser === awaiting) {
    session.awaitingUser = awaiting
    return
  }
  session.awaitingUser = awaiting
  ptyEvents.emit('waiting-on', session.sessionId, session.waitingOn, awaiting)
  checkPendingMove(session)
}

/** Claude background-job count + which of those jobs listen on TCP, from the
 *  agent-hook route (it alone knows the job set), with `detail`: of the jobs, the
 *  Monitors, and the background subagents still working. Broadcast as its own
 *  event when any of it changed; a running job also aborts a pending hibernate
 *  countdown (subagents don't: their own state, `background`, already does). */
export function setSessionBackgroundJobs(
  sessionId: string,
  count: number,
  servers: readonly BackgroundServer[] = [],
  detail: BackgroundWorkDetail = {}
): void {
  const session = sessions.get(sessionId)
  if (!session) return
  const prevServers = session.backgroundServers ?? []
  const monitors = detail.monitors ?? 0
  const subagents = detail.subagents ?? 0
  if (
    (session.backgroundJobs ?? 0) === count &&
    sameBackgroundServers(prevServers, servers) &&
    (session.backgroundMonitors ?? 0) === monitors &&
    (session.backgroundSubagents ?? 0) === subagents
  ) {
    return
  }
  session.backgroundJobs = count
  session.backgroundServers = servers.length > 0 ? servers.map(copyBackgroundServer) : undefined
  session.backgroundMonitors = monitors > 0 ? monitors : undefined
  session.backgroundSubagents = subagents > 0 ? subagents : undefined
  if (count > 0) cancelHibernateCountdown(session)
  ptyEvents.emit('background-jobs', sessionId, count, session.backgroundServers ?? [], {
    ...(session.backgroundMonitors ? { monitors: session.backgroundMonitors } : {}),
    ...(session.backgroundSubagents ? { subagents: session.backgroundSubagents } : {})
  })
  checkPendingMove(session)
}

// ---- Folder moves (the task's worktree linked or unlinked) ----

/** What `requestPtyMove` answers: `ready` = restart it in `to` now; `pending` = it
 *  waits, and `move-ready` fires once it may; `none` = nothing to move. */
export type PtyMoveAnswer =
  | { status: 'none' }
  | { status: 'ready' | 'pending'; from: string; to: string }

const sameFolder = (a: string, b: string): boolean =>
  a.replace(/[\\/]+$/, '') === b.replace(/[\\/]+$/, '')

/**
 * Nothing runs that a restart would kill: no turn, no question to the user, no
 * background job, no background sub-agent — what idle-close waits for too. An
 * exited or never-started agent has nothing to lose.
 */
function quietForMove(session: PtySession): boolean {
  if (session.exited || session.killRequested) return true
  return (
    session.state !== 'running' &&
    session.state !== 'background' &&
    session.state !== 'starting' &&
    !session.awaitingUser &&
    (session.backgroundJobs ?? 0) === 0 &&
    (session.backgroundSubagents ?? 0) === 0
  )
}

/**
 * The pane showing a session asks to run it in `cwd` (the task's folder now). The
 * process cannot change folder, so a move is a restart there (on the task's
 * session for the new folder: a folder change resets its sessions) — which the PANE does, on `ready` or on `move-ready`. Never under
 * running work unasked: that waits; `now` (the user's "Move now") does not.
 * Asking with the session's own folder again cancels a waiting move.
 */
export function requestPtyMove(
  sessionId: string,
  cwd: string,
  opts: { now?: boolean } = {}
): PtyMoveAnswer {
  const session = sessions.get(sessionId)
  if (!session || !session.cwd || !cwd) return { status: 'none' }
  const from = session.cwd
  if (sameFolder(from, cwd)) {
    if (session.pendingMoveTo !== undefined) {
      session.pendingMoveTo = undefined
      recordMoveDiagnostic(
        session,
        'pty.move_cancelled',
        'folder move cancelled: back in its folder'
      )
    }
    return { status: 'none' }
  }
  if (opts.now || quietForMove(session)) {
    if (!quietForMove(session)) {
      recordMoveDiagnostic(
        session,
        'pty.move_stopped_work',
        'folder move stops running work',
        'warn'
      )
    }
    session.pendingMoveTo = undefined
    return { status: 'ready', from, to: cwd }
  }
  if (session.pendingMoveTo !== cwd) {
    session.pendingMoveTo = cwd
    recordMoveDiagnostic(session, 'pty.move_deferred', 'folder move waits for running work')
  }
  return { status: 'pending', from, to: cwd }
}

function recordMoveDiagnostic(
  session: PtySession,
  event: string,
  message: string,
  level: 'info' | 'warn' = 'info'
): void {
  recordDiagnosticEvent({
    level,
    source: 'pty',
    event,
    sessionId: session.sessionId,
    taskId: session.taskId,
    message,
    payload: {
      from: session.cwd,
      to: session.pendingMoveTo,
      state: session.state,
      awaitingUser: !!session.awaitingUser,
      backgroundJobs: session.backgroundJobs ?? 0,
      backgroundSubagents: session.backgroundSubagents ?? 0
    }
  })
}

/** A move waits and the session went quiet: tell the pane to move it now. */
function checkPendingMove(session: PtySession): void {
  const to = session.pendingMoveTo
  if (to === undefined || session.exited || !quietForMove(session)) return
  session.pendingMoveTo = undefined
  ptyEvents.emit('move-ready', session.sessionId, to)
}

function copyBackgroundServer(s: BackgroundServer): BackgroundServer {
  return { jobId: s.jobId, ports: [...s.ports] }
}

function sameBackgroundServers(
  a: readonly BackgroundServer[],
  b: readonly BackgroundServer[]
): boolean {
  return (
    a.length === b.length &&
    a.every(
      (x, i) =>
        x.jobId === b[i].jobId &&
        x.ports.length === b[i].ports.length &&
        x.ports.every((p, j) => p === b[i].ports[j])
    )
  )
}

/** What the claude agent is waiting on the user for, from the agent-hook route
 *  (it alone holds the agent tree). Broadcast as its own `waiting-on` event when
 *  it changes (with the session's `awaitingUser`); undefined = nothing. Never
 *  touches state, the hibernate/pause guards, or `awaitingUser`; clients read it
 *  as a blocker for the task's agent group. */
export function setSessionWaitingOn(
  sessionId: string,
  waitingOn: AgentWaitingOn | undefined
): void {
  const session = sessions.get(sessionId)
  if (!session) return
  // A small, plain-JSON record built in one fixed key order by `waitingOnOf`.
  if (JSON.stringify(session.waitingOn) === JSON.stringify(waitingOn)) return
  session.waitingOn = waitingOn ? structuredClone(waitingOn) : undefined
  ptyEvents.emit('waiting-on', sessionId, session.waitingOn, !!session.awaitingUser)
}

/** Ask whoever owns the session's process which of `jobs` are still alive —
 *  see `PtyBackend.probeBackgroundJobs` for the null/reject contract. */
export function probeSessionBackgroundJobs(
  sessionId: string,
  jobs: BackgroundJobQuery[]
): Promise<BackgroundJobLiveness[] | null> {
  return getPtyBackend().probeBackgroundJobs?.(sessionId, jobs) ?? Promise.resolve(null)
}

/** Start the inactivity sweep (silence-timer idle flips + idle-close countdowns).
 *  Must be started by the process that OWNS the sessions — the hub — or it sweeps
 *  an empty registry. Idempotent: a second call restarts the interval. Unref'd so
 *  a sweep is never what keeps a process alive. */
export function startIdleChecker(): void {
  if (idleCheckerInterval) {
    clearInterval(idleCheckerInterval)
  }
  idleCheckerInterval = setInterval(checkInactiveSessions, IDLE_CHECK_INTERVAL_MS)
  idleCheckerInterval.unref?.()
}

// Stop the inactivity checker
export function stopIdleChecker(): void {
  if (idleCheckerInterval) {
    clearInterval(idleCheckerInterval)
    idleCheckerInterval = null
  }
}

// ---------------------------------------------------------------------------
// Execution context: transport wrapping for docker/ssh
// ---------------------------------------------------------------------------

interface TransportSpawn {
  file: string
  args: string[]
  cwd: string
  env: Record<string, string>
}

function buildTransportSpawn(
  ctx: ExecutionContext | null | undefined,
  cwd: string,
  env: Record<string, string>,
  adapterEnv: Record<string, string>,
  mcpEnv: Record<string, string>
): TransportSpawn | null {
  if (!ctx || ctx.type === 'host') return null // use default spawn path

  if (ctx.type === 'docker') {
    const workdir = ctx.workdir || cwd
    const containerShell = ctx.shell || '/bin/bash'
    const dockerArgs = ['exec', '-it']

    // Forward adapter + MCP env vars via -e flags
    for (const [k, v] of Object.entries({ ...adapterEnv, ...mcpEnv })) {
      dockerArgs.push('-e', `${k}=${v}`)
    }
    dockerArgs.push('-w', workdir, '--', ctx.container, containerShell, '-i', '-l')

    return { file: 'docker', args: dockerArgs, cwd: homedir(), env }
  }

  if (ctx.type === 'ssh') {
    const workdir = ctx.workdir || cwd
    const remoteShell = ctx.shell || '/bin/bash'
    const serverPort = (globalThis as Record<string, unknown>).__serverPort as number | undefined

    const sshArgs = ['-t']
    // Reverse port forward so remote CLI can reach the host server
    if (serverPort) {
      sshArgs.push('-R', `${serverPort}:localhost:${serverPort}`)
    }
    sshArgs.push('--', ctx.target)

    // Build remote command: cd + export env + launch shell
    const parts: string[] = [`cd ${quoteForShell(workdir)}`]
    for (const [k, v] of Object.entries({ ...adapterEnv, ...mcpEnv })) {
      parts.push(`export ${k}=${quoteForShell(v)}`)
    }
    parts.push(`${quoteForShell(remoteShell)} -i -l`)
    sshArgs.push(parts.join(' && '))

    return { file: 'ssh', args: sshArgs, cwd: homedir(), env }
  }

  return null
}

/**
 * Reaching a docker / ssh execution context from where agents start — the caller's
 * computer (the hub wires `exec.run`). None wired: "connect a computer".
 */
export type ExecutionContextProbe = (
  file: string,
  args: string[]
) => Promise<{ success: boolean; error?: string }>
const noProbe: ExecutionContextProbe = async () =>
  refuseNoComputer({ op: 'pty.test_execution_context' })
let executionContextProbe: ExecutionContextProbe = noProbe
export function setExecutionContextProbe(next: ExecutionContextProbe | null): void {
  executionContextProbe = next ?? noProbe
}

export function testExecutionContext(
  context: ExecutionContext
): Promise<{ success: boolean; error?: string }> {
  if (context.type === 'host') return Promise.resolve({ success: true })
  const cmd = context.type === 'docker' ? 'docker' : 'ssh'
  const args =
    context.type === 'docker'
      ? ['exec', '--', context.container, 'echo', 'ok']
      : ['-o', 'ConnectTimeout=5', '--', context.target, 'echo', 'ok']
  return executionContextProbe(cmd, args)
}

const TITLE_POLL_MS = 500

/** Emit a title change if the title differs from the last emitted one. */
function emitTitle(session: PtySession, title: string): void {
  if (!title || title === session.lastEmittedTitle) return
  session.lastEmittedTitle = title
  ptyEvents.emit('title-change', session.sessionId, title)
  if (!session.win.isDestroyed()) {
    try {
      session.win.webContents.send('pty:title-change', session.sessionId, title)
    } catch {
      /* Window destroyed */
    }
  }
}

/** Start polling pty.process on an interval. Decoupled from data flow so idle shells update too. */
function startTitlePolling(session: PtySession, target: pty.IPty): void {
  stopTitlePolling(session)
  session.titlePollInterval = setInterval(() => {
    const s = sessions.get(session.sessionId)
    if (!s || s.pty !== target) {
      stopTitlePolling(session)
      return
    }
    const raw = s.pty.process
    if (raw) emitTitle(s, raw)
  }, TITLE_POLL_MS)
}

function stopTitlePolling(session: PtySession): void {
  if (session.titlePollInterval) {
    clearInterval(session.titlePollInterval)
    session.titlePollInterval = undefined
  }
}

/** Base shell environment shared by every PTY spawn (cold createPty + warm pool).
 *  Sanitized through the shared env manifest: the user's own env
 *  (PATH/HOME/toolchains) survives, but every SlayZone infra/secret/identity var
 *  (and any unmanifested SLAYZONE_*, fail closed) is STRIPPED — a user terminal
 *  must never inherit the host's hub address/creds/task-identity. Per-spawn
 *  identity is re-added afterward via `mcpEnv` (buildMcpEnv), so a terminal for
 *  task B never carries task A's SLAYZONE_TASK_ID and a bare shell has none. */
function buildAppearanceEnv(): Record<string, string> {
  const dark = getPtyHostBridge().isDarkTheme()
  return { COLORFGBG: dark ? '15;0' : '0;15', TERM_BACKGROUND: dark ? 'dark' : 'light' }
}

export function buildBaseEnv(): Record<string, string> {
  return {
    ...sanitizeSpawnEnv(process.env),
    USER: process.env.USER || process.env.USERNAME || userInfo().username,
    HOME: process.env.HOME || homedir(),
    TERM: 'xterm-256color',
    COLORTERM: 'truecolor',
    ...buildAppearanceEnv()
  } as Record<string, string>
}

// `spawnLoginShell` lived here to give the warm-process pool a bare login shell on
// the HUB. It is gone with the pool: warm agents run on computers, spawned via
// `PtyBackend.warmSpawn` → `pty.warmSpawn`, and the computer resolves and spawns the
// shell itself. Removing it (rather than leaving it unused) is the point — it was
// the last function in this process capable of starting an agent locally.

export interface CreatePtyOptions {
  win: PtySessionWindow
  sessionId: string
  /** False after a requested stop/reset: never bind to a surviving adopted process. */
  takeOver?: boolean
  /**
   * The session's task + tab, passed explicitly so the runtime no longer has to
   * decode them from the `sessionId` string (plans/agent-sessions.md slice 3 —
   * the key becomes an opaque uuid). When omitted, falls back to splitting a
   * legacy `taskId:tabId` sessionId. `taskId` is null for a pooled session with
   * no task yet.
   */
  taskId?: string | null
  tabId?: string | null
  /**
   * Hub/computer split (wave 2, Model A): the computer this session's OS process
   * spawns on, or `null`/absent for a hub-local session (today's only path).
   * Threaded into the `PtySpawnSpec` so a remote `PtyBackend` can route the
   * spawn; resolved by pty-store's `ptyCreate` via `PtySpawnLookups`.
   */
  computerId?: string | null
  /**
   * Threaded into the spawn spec so the COMPUTER can resolve its own cwd. `cwd`
   * below still wins when non-empty — a worktree path or a `task.base_dir`
   * override is a directory the computer created or was explicitly told about,
   * not a hub guess about someone else's disk.
   */
  projectId?: string | null
  cwd: string
  conversationId?: string | null
  existingConversationId?: string | null
  mode?: AgentId
  initialPrompt?: string | null
  providerArgs?: string[]
  executionContext?: ExecutionContext | null
  type?: string
  initialCommand?: string | null
  resumeCommand?: string | null
  defaultFlags?: string | null
  patternWorking?: string | null
  patternError?: string | null
  cols?: number
  rows?: number
  /**
   * The tab this session belongs to is the one on screen. An agent spawn then
   * goes to the front of its computer's admission queue (`PtySpawnAdmission`).
   * Absent ⇒ background: FIFO behind the visible tab's.
   */
  foreground?: boolean
  /**
   * Adopt an already-spawned, idle login shell instead of spawning a fresh one
   * (warm-process pool). When present, the initial `pty.spawn()` is skipped and
   * this pty is registered under `sessionId` from the start — the session is never
   * renamed, so the core I/O path is untouched. The post-spawn command (e.g.
   * `export SLAYZONE_TASK_ID=…; exec claude …`) is written into the live shell.
   *
   * `preWarmedAgent` (plans/agent-sessions.md slice 4/B): the adopted pty is
   * ALREADY running the agent (claude booted, MCP up, idle) — NOT a bare shell.
   * Adoption then skips the exec (the agent is live), binds the pre-recorded
   * pooled session (`sessionId` = `agent_sessions.id`) to this task, adopts its
   * `conversationId`, and sends the task's initial prompt to the running agent.
   */
  adoptPty?: {
    /** Key the COMPUTER currently files the warm session under. */
    warmId: string
    /** Computer holding it. Adoption is a rekey there, not a local handoff. */
    computerId: string
    preWarmedAgent?: boolean
    /** Pooled `agent_sessions.id` to bind to this task (preWarmedAgent only). */
    sessionId?: string
    /** The warm agent's already-established conversation id (preWarmedAgent only). */
    conversationId?: string | null
  }
  /**
   * ATTACH, never start: take over the session `computerId` already runs under this
   * id as attempt `spawnId` (left by a previous hub run — hub processes restart,
   * computers keep their ptys; see `PtyBackend.reattach`). No launch is built and
   * nothing is spawned: the process keeps running as it is, and this registers it —
   * output, input, state, exit — like any session. Refused (`attach-refused`) when
   * it cannot be taken over or a session is already tracked under the id.
   */
  attach?: { computerId: string; spawnId: string; signal?: AbortSignal }
}

// Test-only (PLAYWRIGHT) pty-create capture at the TRUE spawn chokepoint (every
// spawn path — renderer pty.create, server auto-start, warm adopt — funnels here).
// When on, record a serializable opts subset and return a success stub (no spawn).
let ptyCreateCaptureOn = false
const ptyCreateCapturedOpts: Array<Record<string, unknown>> = []
// Kill calls recorded while the capture is on. Lifecycle specs (94-session-
// invalidation) assert reset/restart actually kill the old session — with the
// capture stub there is no real process, so record the killPty() CALL itself.
const ptyKillCapturedSessionIds: string[] = []
export function setPtyCreateCapture(enabled: boolean): void {
  ptyCreateCaptureOn = enabled
  if (enabled) {
    ptyCreateCapturedOpts.length = 0
    ptyKillCapturedSessionIds.length = 0
  }
}
export function takePtyCreateOpts(): Array<Record<string, unknown>> {
  return ptyCreateCapturedOpts
}
export function takePtyKillCalls(): string[] {
  return ptyKillCapturedSessionIds
}

/**
 * Re-spawn of a session whose agent died unexpectedly mid-session: the same launch
 * as any resume (`createPty`), continuing the SAME session in place — its
 * scrollback and output numbering, with `preamble` between the old process's
 * output and the new one's — instead of replacing it. Internal: never on the wire.
 */
interface PtyContinuation {
  /** The session whose process died. Replaced only while it still holds the id. */
  from: PtySession
  /** The line shown between the dead process's output and the resumed agent's. */
  preamble: string
}

export function createPty(opts: CreatePtyOptions): Promise<PtyCreateResult> {
  return createPtyImpl(opts)
}

async function createPtyImpl(
  opts: CreatePtyOptions,
  continuation?: PtyContinuation
): Promise<PtyCreateResult> {
  if (opts.attach?.signal?.aborted) return { success: false, error: 'Attachment cancelled.' }
  if (process.env.PLAYWRIGHT === '1' && ptyCreateCaptureOn && !continuation && !opts.attach) {
    // What the spawn would resume: the caller's id, else the session ledger's on the
    // agent's computer (robustness plan §9) — the same resolver a real spawn asks.
    const taskId = opts.taskId !== undefined ? (opts.taskId ?? '') : splitTaskId(opts.sessionId)
    const resolved =
      !opts.existingConversationId && conversationResolver && taskId
        ? await conversationResolver({
            computerId: opts.computerId ?? null,
            taskId,
            mode: (opts.mode || 'claude-code') as AgentId,
            tabId: opts.tabId ?? splitTabRowId(opts.sessionId)
          }).catch(() => null)
        : null
    ptyCreateCapturedOpts.push({
      sessionId: opts.sessionId,
      cwd: opts.cwd,
      mode: opts.mode,
      conversationId: opts.conversationId ?? null,
      existingConversationId: opts.existingConversationId ?? null,
      resumeConversationId: opts.existingConversationId ?? resolved ?? null,
      providerArgs: opts.providerArgs ?? null
    })
    return { success: true }
  }
  const {
    win: originalWin,
    sessionId,
    cwd,
    conversationId,
    existingConversationId,
    mode,
    initialPrompt,
    providerArgs,
    executionContext,
    type,
    initialCommand,
    resumeCommand,
    defaultFlags,
    patternWorking,
    patternError
  } = opts
  if (isShuttingDown) {
    return {
      success: false,
      error: 'Cannot create PTY while app is shutting down.'
    }
  }
  // The window this session's events go to now. Resolved on every call (never
  // captured): `redirectSessionWindow` re-points a running session's record.
  function getWin(): PtySessionWindow {
    const live = sessions.get(sessionId)
    return live === undefined ? originalWin : live.win
  }
  // Register the session-identity seam: prefer explicit task/tab (opaque-id path);
  // fall back to splitting a legacy `taskId:tabId` sessionId. A null taskId
  // (pooled) is stored as '' so it never decodes to a bogus uuid-as-taskId.
  sessionTaskMap.set(
    sessionId,
    opts.taskId !== undefined ? (opts.taskId ?? '') : splitTaskId(sessionId)
  )
  sessionTabMap.set(
    sessionId,
    opts.tabId !== undefined ? (opts.tabId ?? '') : splitTabRowId(sessionId)
  )
  const taskId = taskIdFromSessionId(sessionId)
  // Hub/computer split (wave 2): which computer this session spawns on (null =
  // hub-local, today's only path). Threaded into every PtySpawnSpec below.
  const computerId = opts.attach?.computerId ?? opts.computerId ?? null
  /** Taking over a running process (see `CreatePtyOptions.attach`): nothing is launched. */
  const attaching = opts.attach !== undefined
  const createStartedAt = Date.now()
  let spawnAttempt: {
    shell: string
    shellArgs: string[]
    hasPostSpawnCommand: boolean
  } | null = null
  recordDiagnosticEvent({
    level: 'info',
    source: 'pty',
    event: 'pty.create',
    sessionId,
    taskId,
    payload: {
      mode: mode ?? null,
      type: type ?? null,
      initialCommand: initialCommand ?? null,
      resumeCommand: resumeCommand ?? null,
      defaultFlags: defaultFlags ?? null,
      patternWorking: patternWorking ?? null,
      patternError: patternError ?? null,
      providerArgs: providerArgs ?? [],
      hasConversationId: Boolean(conversationId),
      hasExistingConversationId: Boolean(existingConversationId),
      attach: attaching
    }
  })

  // A process the hub took over (a previous run's agent) is THE agent of this tab: an
  // ordinary start of the tab binds to it — replacing it would kill it mid-work and
  // resume a twin. Only a requested end (kill/restart) lets a start replace it.
  const atEntry = sessions.get(sessionId)
  const boundToAdopted = (session: PtySession | undefined): boolean =>
    opts.takeOver !== false &&
    !continuation &&
    !attaching &&
    !!session?.adoptedAt &&
    !session.exited &&
    !session.killRequested
  if (boundToAdopted(atEntry)) {
    recordDiagnosticEvent({
      level: 'info',
      source: 'pty',
      event: 'pty.create_bound_to_adopted',
      sessionId,
      taskId,
      payload: { when: 'entry' }
    })
    return { success: true }
  }
  // An attach never replaces: a session tracked under the id already is the live one.
  if (attaching && sessions.has(sessionId)) {
    return {
      success: false,
      error: `A session is already attached at ${sessionId}.`,
      code: 'attach-refused',
      attachRefusal: 'already-tracked'
    }
  }

  // Kill existing if any — unless this IS that session continuing (its process is
  // already gone, and it must not emit an exit: the terminal stays on it).
  if (!continuation && sessions.has(sessionId)) {
    recordDiagnosticEvent({
      level: 'warn',
      source: 'pty',
      event: 'pty.replace_existing',
      sessionId,
      taskId
    })
    // Never silent: an adopted agent ending here is a choice someone made.
    if (atEntry?.adoptedAt) {
      recordDiagnosticEvent({
        level: 'warn',
        source: 'pty',
        event: 'pty.adopted_replaced',
        sessionId,
        taskId,
        message: 'A start replaced an agent the hub had taken over after a restart.',
        payload: {
          reason: atEntry.killRequested
            ? 'restart-requested'
            : atEntry.exited
              ? 'exited'
              : 'replace'
        }
      })
    }
    // Emit BEFORE killPty (see `replacing` doc on PtyEventMap): this is the one
    // deterministic point where we know the id is being reused, ahead of the
    // outgoing process's own (unawaited, possibly delayed) exit. Guarded: a
    // throwing listener must not be able to abort the replace and leak the
    // outgoing process (TypedEmitter is a bare EventEmitter — a listener
    // exception propagates straight out of `emit`).
    try {
      ptyEvents.emit('replacing', sessionId)
    } catch (err) {
      recordDiagnosticEvent({
        level: 'warn',
        source: 'pty',
        event: 'pty.replacing_listener_error',
        sessionId,
        taskId,
        message: err instanceof Error ? err.message : String(err)
      })
    }
    killPty(sessionId)
  }

  let adoptedHandle: PtyHandle | undefined
  let adoptionAccepted = false
  let adoptionReleased = false
  const releaseAdoption = (): void => {
    if (!adoptedHandle || adoptionReleased) return
    adoptionReleased = true
    const current = sessions.get(sessionId)
    if (current?.pty === (adoptedHandle as unknown as pty.IPty)) {
      current.killRequested = true
      stopSessionTimers(current)
      current.finalizer?.(PTY_EXIT_KILLED_BY_HOST)
      if (sessions.get(sessionId) === current) {
        current.replyMirror.dispose()
        sessions.delete(sessionId)
        sessionTaskMap.delete(sessionId)
        sessionTabMap.delete(sessionId)
        stateMachine.unregister(sessionId)
        notifySessionChange()
      }
    }
    if (adoptedHandle.adoption) adoptedHandle.adoption.release()
    else adoptedHandle.kill()
  }

  try {
    const agentId = mode || 'claude-code'
    const adapter = getAdapter({
      mode: agentId,
      type,
      patterns: { working: patternWorking, error: patternError }
    })
    // MAIN is authoritative: when the renderer gave no hint (e.g. the boot board
    // load hadn't hydrated a hint yet — today there never is one), resolve the id from
    // the ledger BEFORE deciding fresh-vs-resume. A null/stale hint must never
    // cause a destructive fresh-mint over a conversation main already knows.
    // Best-effort — on any failure keep null and fall through to a fresh spawn.
    // Honors the ledger's manual-reset cutoff + provenance gate (a deliberate
    // reset resolves to null here, so a reset is never silently undone).
    // Skipped for a pre-warmed agent: it is claimed only by a task created this
    // instant (single-use reserved id, fresh start), so the ledger cannot know a
    // conversation for it, and its own id is adopted below regardless — asking
    // would only sleep through the null retries.
    let ledgerConversationId: string | null = null
    if (
      !existingConversationId &&
      conversationResolver &&
      !opts.adoptPty?.preWarmedAgent &&
      !attaching
    ) {
      // Resolve the authoritative id from the ledger, RETRYING on null. During
      // early boot the async db worker can momentarily return null for a query
      // that has a real answer — the first-spawn race that re-clobbered the
      // active tab on restart. Minting a fresh session over a real conversation
      // is destructive, so a single null is not taken at face value here; a real
      // id (no rows) costs at most ~300ms of retry on the cold spawn path.
      // A ledger that could not be READ (its computer restarting, a timeout) is
      // retried the same way, then refuses the start: unknown is not "none".
      let unreadable: SessionLedgerUnreadableError | null = null
      for (let attempt = 0; attempt < 3; attempt++) {
        unreadable = null
        try {
          ledgerConversationId = await conversationResolver({
            computerId,
            taskId,
            mode: agentId,
            tabId: resolveTabRowId(sessionId)
          })
        } catch (err) {
          ledgerConversationId = null
          if (err instanceof SessionLedgerUnreadableError) unreadable = err
        }
        if (ledgerConversationId) break
        if (attempt < 2) await new Promise((r) => setTimeout(r, 150))
      }
      if (unreadable) throw unreadable
    }
    // Pure fresh-vs-resume decision — see resolveSpawnConversation. The invariant
    // (known id ⇒ resume, never mint over it) lives there + is unit-tested.
    // An attach launches nothing, so it decides nothing: the process runs whatever
    // conversation it runs, and reports it (`attached.conversationId`).
    const decision = attaching
      ? { resolvedExistingId: null, shouldMintFresh: false }
      : resolveSpawnConversation({
          existingConversationId,
          ledgerConversationId,
          conversationId,
          supportsFreshPreMint: supportsFreshPreMint(initialCommand)
        })
    // Canary: surface every spawn decision so a fresh-mint-over-a-task (the
    // restart-clobber signature) is visible in diagnostics. `ledgerResolved` +
    // `resolverReady` pinpoint a resolver gap if a clobber ever recurs.
    if (!attaching)
      recordDiagnosticEvent({
        level: decision.shouldMintFresh ? 'warn' : 'info',
        source: 'pty',
        event: 'conv_id.spawn_decision',
        sessionId,
        taskId,
        payload: {
          tabId: resolveTabRowId(sessionId),
          hasExisting: Boolean(existingConversationId),
          hasConversationId: Boolean(conversationId),
          resolverReady: Boolean(conversationResolver),
          ledgerResolved: ledgerConversationId,
          resuming: Boolean(decision.resolvedExistingId),
          shouldMintFresh: decision.shouldMintFresh
        }
      })
    // Self-heal a stale/phantom stored conversation id before building --resume.
    // No-op for healthy ids; for a missing one it repoints to the task's real
    // conversation (recorded history, or a near-certain orphan). Best-effort — on
    // any failure we keep the original id and let the stale-resume overlay surface.
    let resolvedExistingId = decision.resolvedExistingId
    // Set when the healer proves the resume target never had a transcript: the
    // spawn starts that same id fresh (`--session-id`) rather than `--resume`.
    let neverWrittenId: string | null = null
    if (resolvedExistingId && conversationHealer) {
      try {
        const healed = await conversationHealer({
          taskId,
          mode: agentId,
          tabId: resolveTabRowId(sessionId),
          cwd,
          storedId: resolvedExistingId,
          computerId,
          projectId: opts.projectId ?? null
        })
        if (healed?.fresh) {
          neverWrittenId = resolvedExistingId
          resolvedExistingId = null
        } else if (healed?.id && healed.id !== resolvedExistingId) {
          resolvedExistingId = healed.id
        }
      } catch {
        // keep resolvedExistingId as-is
      }
    }
    // Where the Claude transcript is — on the agent's computer, in any project dir
    // (claude-transcript-locator.ts). Two uses: never start a KNOWN id fresh over
    // an existing transcript (decideFreshReuse), and resume from the folder the
    // session last worked in (EnterWorktree moves the transcript to the
    // worktree's project dir). `undefined` = not looked up (other providers,
    // docker/ssh, a pre-warmed agent); null = the computer could not answer.
    let resumeLocated: ClaudeTranscriptLocated | null | undefined
    if (agentId === 'claude-code' && !executionContext && !opts.adoptPty?.preWarmedAgent) {
      const freshId =
        neverWrittenId ??
        (!resolvedExistingId && conversationId && supportsFreshPreMint(initialCommand)
          ? conversationId
          : null)
      const target = resolvedExistingId ?? freshId
      if (target) {
        const located = await locateClaudeTranscripts({
          taskId,
          computerId,
          projectId: opts.projectId ?? null,
          cwd,
          sessionIds: [target]
        })
        const hit = located?.get(target) ?? null
        const source = neverWrittenId ? 'healer-never-written' : 'caller'
        if (freshId && decideFreshReuse({ source, found: hit?.found ?? null }) === 'resume') {
          recordDiagnosticEvent({
            level: 'warn',
            source: 'pty',
            event: 'conv_id.fresh_refused',
            sessionId,
            taskId,
            message: freshId,
            payload: { source, found: hit?.found ?? null, computerId }
          })
          resolvedExistingId = freshId
          neverWrittenId = null
        }
        if (resolvedExistingId) resumeLocated = hit
      }
    }
    const resumeCwd = resolvedExistingId ? (resumeLocated?.resumeCwd ?? null) : null
    if (resumeCwd) {
      recordDiagnosticEvent({
        level: 'info',
        source: 'pty',
        event: 'conv_id.resume_cwd',
        sessionId,
        taskId,
        message: resumeCwd,
        payload: { taskCwd: cwd, computerId }
      })
    }
    const resuming = !!resolvedExistingId
    // Never two processes on one conversation (chat A, plan 3.10): a chat of this
    // task runs it — the hand-off ("Continue in terminal") stops it first.
    if (resolvedExistingId && isConversationLive('chat', taskId, resolvedExistingId)) {
      throw new ConversationInUseError(conversationInUseMessage('chat'))
    }
    // …and never two terminal tabs on one conversation. A tab resolves only its own
    // sessions, so this needs a race or a heal to happen — and then the spawn is
    // REFUSED, naming the tab that runs it. Never a silent fresh start instead:
    // a fresh mint over a session the tab owns is exactly how a tab's session got
    // lost (robustness plan §2).
    const knownConversationId = resolvedExistingId || neverWrittenId
    const holderSessionId = knownConversationId
      ? terminalSessionRunning(taskId, knownConversationId, sessionId)
      : null
    if (knownConversationId && holderSessionId) {
      const holderTabId = resolveTabRowId(holderSessionId)
      const label = ledger ? await ledger.tabLabel(taskId, holderTabId).catch(() => null) : null
      recordDiagnosticEvent({
        level: 'warn',
        source: 'pty',
        event: 'conv_id.live_elsewhere',
        sessionId,
        taskId,
        message: knownConversationId,
        payload: { tabId: resolveTabRowId(sessionId), holderTabId, holderSessionId }
      })
      throw new ConversationInUseError(
        conversationInOtherTabMessage(label ?? (holderTabId === taskId ? 'Main' : holderTabId)),
        'conversation-in-other-tab'
      )
    }
    // Fresh-spawn pre-mint (decision.shouldMintFresh): when the provider's
    // `initialCommand` has the literal `{id}` placeholder (today: claude-code,
    // qwen-code) and nothing is known, slay mints a UUID at spawn time and
    // threads it through the template. That gives the agent's SessionStart hook
    // a sessionId slay already knows — binary match-or-foreign provenance,
    // structurally identical to the resume path. For providers whose
    // `initialCommand` has no `{id}` (codex, antigravity, cursor-agent,
    // opencode), the agent mints internally and slay falls back to the
    // temporal-proximity gate via `pending-spawn` rows (`expectedSessionId=null`).
    const mintedFreshId = decision.shouldMintFresh ? randomUUID() : null
    // A pre-warmed pooled agent already established its conversation id at warm
    // time — adopt it directly (no resolve / heal / mint).
    const effectiveConversationId = opts.adoptPty?.preWarmedAgent
      ? (opts.adoptPty.conversationId ?? null)
      : resolvedExistingId || neverWrittenId || conversationId || mintedFreshId

    // Pick template: resume if resuming and resume_command exists, otherwise initial
    const template = resuming && resumeCommand ? resumeCommand : initialCommand || undefined

    // Build spawn config via template interpolation
    const shell = resolveUserShell()
    const shellConfig = { shell, args: getShellStartupArgs(shell) }
    let postSpawnCommand: string | undefined
    // A pre-warmed agent is already running its command — never build/exec it
    // again (that would type the command into the live agent's TUI as input).
    if (template && !opts.adoptPty?.preWarmedAgent && !attaching) {
      const binary = interpolateTemplate({
        template,
        conversationId: effectiveConversationId || undefined,
        flags:
          providerArgs && providerArgs.length > 0 ? providerArgs : parseShellArgs(defaultFlags),
        initialPrompt: initialPrompt || undefined
      })
      // Flags the computer's own CLI version decides (codex `--no-daemon`), ahead
      // of every other arg so they also precede a subcommand (`resume`).
      const versionedArgs = await cliVersionedLaunchArgs({
        adapter,
        backend: getPtyBackend(),
        computerId,
        binary: binary.name,
        args: binary.args,
        sessionId,
        taskId
      })
      const allArgs = [...versionedArgs, ...binary.args]
      if (binary.initialPrompt) allArgs.push(binary.initialPrompt)
      postSpawnCommand = buildExecCommand(binary.name, allArgs)
    }
    const spawnConfig: SpawnConfig = { ...shellConfig, postSpawnCommand }
    // An agent is running in this session: launched by the command above, or — for
    // an attach — already running. Its exit then follows the agent rules (resume,
    // recovery shell); a plain shell's exit just ends the session.
    const runsAgent = Boolean(spawnConfig.postSpawnCommand) || (attaching && agentId !== 'terminal')

    spawnAttempt = {
      shell: spawnConfig.shell,
      shellArgs: spawnConfig.args,
      hasPostSpawnCommand: runsAgent
    }
    recordDiagnosticEvent({
      level: 'info',
      source: 'pty',
      event: 'pty.spawn_config',
      sessionId,
      taskId,
      payload: {
        launchStrategy: spawnConfig.postSpawnCommand ? 'shell_exec' : 'direct_shell',
        shell: spawnConfig.shell,
        shellArgs: spawnConfig.args,
        hasPostSpawnCommand: Boolean(spawnConfig.postSpawnCommand)
      }
    })

    // Spawn-time hook self-heal: repair the shared ~/.slayzone/hooks/notify.sh
    // UPWARD just-in-time, closing the window where another release channel left
    // a stale copy on disk between our boots. Skipped for a pre-warmed ADOPT: that
    // agent already self-healed at WARM-spawn time (warm-process-manager), and it
    // is never re-exec'd here, so re-healing at adoption is redundant. A cold
    // spawn heals here; a warm spawn heals in the warm path — no agent slips
    // through (the warm pool is exactly the population the clobber bug hit).
    // Gated on the AGENT the mode runs, so a user-defined provider wrapping a
    // hook-driven agent is healed too (it relies on the same notify.sh).
    if (!opts.adoptPty?.preWarmedAgent && !attaching) {
      maybeReinstallHooksForSpawn(modeAgentId(agentId, type))
    }

    // Hub/computer split (wave 3): when this session spawns on a computer, resolve
    // its remote hub target (base URL) so the CLI can reach the hub. The agent
    // HOOK posts to loopback (local sidecar, or the computer's own relay) — never a
    // hub URL. `computerId == null` (every local spawn) OR no provider wired =>
    // null, so the mcpEnv resolution stays byte-identical to today's loopback env.
    const remoteMcpEnv = attaching
      ? null
      : await resolveRemoteMcpEnv(remoteMcpEnvProvider, {
          taskId,
          computerId,
          mode: agentId
        })

    // A pre-warmed agent already has its env baked in from spawn time (warm pool)
    // and is never re-exported/re-exec'd (see the preWarmedAgent guard above) — its
    // mcpEnv would only feed the export-prefix / spawnOptions.env below, both of
    // which are unreachable for it. Skip the DB round-trip entirely on this path.
    // Ledger-null fallback (pre-init) matches the old `buildMcpEnv(null, …)`
    // behavior: env is still built (task id, MCP port, hook URL) minus the
    // DB-resolved project id.
    // An attach launches nothing: its process kept the env it started with.
    const mcpEnv: Record<string, string> =
      opts.adoptPty?.preWarmedAgent || attaching
        ? {}
        : ledger
          ? await ledger.buildMcpEnv(taskId, agentId, remoteMcpEnv)
          : await buildMcpEnv(null, taskId, agentId, undefined, remoteMcpEnv)

    // Bind the pending-spawn ledger row to this exact launch. Codex may wait
    // minutes for its first prompt before emitting SessionStart; a timestamp
    // alone cannot safely distinguish that hook from a stale row after a crash.
    let spawnToken: string | undefined
    if (mcpEnv.SLAYZONE_AGENT_HOOK_CONTEXT) {
      try {
        const hookContext = JSON.parse(mcpEnv.SLAYZONE_AGENT_HOOK_CONTEXT) as unknown
        if (hookContext && typeof hookContext === 'object' && !Array.isArray(hookContext)) {
          spawnToken = randomUUID()
          mcpEnv.SLAYZONE_AGENT_HOOK_CONTEXT = JSON.stringify({
            ...hookContext,
            spawnToken,
            // Routes this agent's hooks to its own tab's PTY (two same-mode tabs).
            // Provenance never trusts it: the token names the spawn, and the
            // spawn row names its tab.
            tabId: resolveTabRowId(sessionId)
          })
        }
      } catch {
        // A malformed injected context must not stop the agent from launching.
        // The legacy short-window capture path remains available.
      }
    }

    // Adoption: the warm shell was spawned without the task-scoped MCP env
    // (SLAYZONE_TASK_ID etc.) — env can't be mutated on a live process, so export
    // it into the shell immediately before `exec <agent>`. Reuses the SAME mcpEnv a
    // cold spawn bakes in, so the adopted agent's task identity is byte-for-byte correct.
    if (opts.adoptPty && spawnConfig.postSpawnCommand) {
      const exportPrefix = Object.entries(mcpEnv)
        .map(([k, v]) => `export ${k}=${quoteForShell(v)}`)
        .join('; ')
      if (exportPrefix) {
        spawnConfig.postSpawnCommand = `${exportPrefix}; ${spawnConfig.postSpawnCommand}`
      }
    }

    const baseEnv = computerId != null ? buildAppearanceEnv() : buildBaseEnv()

    // Check for docker/ssh transport wrapping
    const transport = buildTransportSpawn(
      executionContext,
      cwd || homedir(),
      baseEnv,
      spawnConfig.env ?? {},
      mcpEnv
    )

    // Validate cwd exists AND is readable before spawn. posix_spawnp fails
    // opaquely on missing dirs; a dir that exists but isn't readable (mode
    // bits, ACL, or macOS TCC denying reads on Desktop/Documents/iCloud/
    // network volumes) lets spawn succeed but then shell init breaks — e.g.
    // `brew shellenv` aborts with "current working directory must be readable
    // to $USER to run brew", which in turn breaks PATH for every CLI launched
    // through the shell (droid, etc.). Fall back to homedir in either case.
    //
    // Only for a spawn on THIS machine. A spawn routed to a computer checks its cwd
    // there (its jail, its disk): this hub's disk says nothing about it, and the
    // hub's home folder is not a folder on that computer. An empty cwd travels as
    // absent, so the computer starts the agent in its own folder for the project or
    // refuses with `project_not_placed`.
    const onComputer = computerId != null
    const spawnCwd = resumeCwd ?? cwd
    // A docker / ssh transport works in its own workdir; on a computer its local
    // process starts in the task's own folder there (§9 Phase 7c: the computer
    // confines a spawn's cwd to them — this hub's home folder is not one).
    let effectiveCwd = transport
      ? onComputer
        ? ''
        : transport.cwd
      : onComputer
        ? spawnCwd || ''
        : spawnCwd || homedir()
    if (!transport && !onComputer && effectiveCwd) {
      const fallback = homedir()
      if (!existsSync(effectiveCwd)) {
        recordDiagnosticEvent({
          level: 'warn',
          source: 'pty',
          event: 'pty.cwd_fallback',
          sessionId,
          taskId,
          message: `cwd not found: ${effectiveCwd}, falling back to ${fallback}`
        })
        effectiveCwd = fallback
      } else {
        try {
          accessSync(effectiveCwd, fsConstants.R_OK)
        } catch {
          recordDiagnosticEvent({
            level: 'warn',
            source: 'pty',
            event: 'pty.cwd_unreadable_fallback',
            sessionId,
            taskId,
            message: `cwd not readable: ${effectiveCwd}, falling back to ${fallback}. Check dir perms or grant SlayZone Full Disk Access in System Settings → Privacy & Security.`
          })
          effectiveCwd = fallback
        }
      }
    }

    const spawnOptions = {
      name: 'xterm-256color',
      cols: opts.cols ?? 80,
      rows: opts.rows ?? 24,
      cwd: effectiveCwd,
      env: transport
        ? transport.env
        : ({
            ...baseEnv,
            ...spawnConfig.env,
            ...mcpEnv
          } as Record<string, string>)
    }

    const spawnFile = transport ? transport.file : spawnConfig.shell
    const initialArgs = transport ? [...transport.args] : [...spawnConfig.args]

    // When a post-spawn command is present, pass it via -c flag instead of
    // writing to stdin after a delay.  This prevents shell init prompts
    // (e.g. oh-my-zsh update [Y/n]) from consuming/corrupting the command.
    const directExec =
      !transport && !!spawnConfig.postSpawnCommand && platform() !== 'win32' && !opts.adoptPty
    if (directExec) {
      initialArgs.push('-c', spawnConfig.postSpawnCommand!)
    }

    const canRetryInteractiveOnly =
      !transport && initialArgs.includes('-i') && initialArgs.includes('-l')
    let usedArgs = [...initialArgs]
    let usedFallback = false
    let usedShellFallback = false
    /** The agent died unexpectedly and its in-place resume is starting. */
    let resumeInFlight = false
    // Record slay's spawn intent BEFORE the PTY starts so the agent's
    // SessionStart hook can verify provenance (`task_conversations`,
    // origin='pending-spawn'). `effectiveConversationId` is the id slay is
    // about to ask the agent to resume; `null` means "fresh PTY spawn — agent
    // will mint its own id, accept the first observation as fresh". Awaited
    // so the row is durable before the child process can race ahead. Drops
    // on PTY exit via `prunePendingSpawns` below. Legacy rows without tokens
    // retain the time limit; token-bearing rows can wait for the first prompt.
    // The row id is pruned on THIS process's exit — only its own row, never a
    // sibling tab's in-flight one.
    const pendingRowIds: string[] = []
    recordDiagnosticEvent({
      level: 'info',
      source: 'pty',
      event: 'conv_id.spawn_effective',
      sessionId,
      taskId,
      message: effectiveConversationId ?? null,
      payload: { tabId: resolveTabRowId(sessionId), mode: agentId, resuming }
    })
    if (ledger && !opts.adoptPty?.preWarmedAgent && !attaching) {
      try {
        pendingRowIds.push(
          await ledger.recordPendingSpawn({
            computerId,
            taskId,
            mode: agentId,
            tabId: resolveTabRowId(sessionId),
            expectedSessionId: effectiveConversationId || null,
            usedResume: resuming,
            spawnToken
          })
        )
      } catch {
        // Best-effort — a failed pending row falls back to "no pending" in the
        // hook handler, which records as foreign-observed for that one session.
      }
    }
    const spawnStartTs = Date.now()
    let ptyProcess: pty.IPty
    // Hub/computer split (wave 2, Model A): route EVERY OS spawn — the initial
    // spawn below AND the two onExit recovery re-spawns — through the swappable
    // `PtyBackend`. The default `localPtyBackend` wraps non-transport spawns in
    // `/bin/sh -c 'ulimit -n 65535; exec <shell> <args>'` (transport docker/ssh
    // spawns run as-is) and returns the raw node-pty IPty SYNCHRONOUSLY, so the
    // -l / shell fallback control flow (which mutates usedArgs/usedFallback and
    // runs inside a synchronous onExit callback) stays byte-identical for the
    // hub-local path (`computerId == null`). A remote backend (`computerId != null`)
    // may return a Promise; only the INITIAL spawn awaits it (`spawnRemote`), and
    // the local -l / shell fallbacks never fire for a remote session — the computer
    // owns its own shell semantics.
    // The session's startup deadline, handed to whoever spawns it: the owner of the
    // process runs it (see `PtySpawnSpec.startupTimeoutMs`), and pty-manager runs
    // its own only when that owner does not (`armHubStartupDeadlineUnlessOwned`).
    const startupTimeoutMs = adapter.startupTimeoutMs ?? STARTUP_TIMEOUT_MS
    // Output detection runs where the output is when the owner can (a computer);
    // the hub then mirrors its signals instead of parsing a copy.
    const detection: PtyDetectionSpec = {
      mode: agentId,
      ...(type ? { type } : {}),
      patterns: { working: patternWorking ?? null, error: patternError ?? null },
      resuming,
      ...(resuming && resolvedExistingId ? { resumeConversationId: resolvedExistingId } : {}),
      // The same answer the hub's own exit check would use (resumeLocated).
      ...(resuming && resumeLocated !== undefined
        ? {
            resumeTranscript:
              resumeLocated === null ? 'unknown' : resumeLocated.found ? 'found' : 'missing'
          }
        : {}),
      theme: currentTerminalTheme
    }
    // The relay state the latest spawn/adopt asked for (see `watchPtyOutput`).
    let spawnRelay = isWatched(sessionId)
    const buildSpec = (
      rawFile: string,
      rawArgs: string[],
      deadlineMs: number | undefined,
      admission?: PtySpawnAdmission,
      carryOutput?: { preamble: string }
    ): PtySpawnSpec => ({
      sessionId,
      ...(opts.takeOver === false ? { takeOver: false } : {}),
      taskId,
      computerId,
      projectId: opts.projectId ?? null,
      file: rawFile,
      args: rawArgs,
      options: spawnOptions,
      transport: !!transport,
      ...(computerId != null && !transport
        ? {
            computerShellCommand:
              directExec && rawArgs.includes('-c') ? spawnConfig.postSpawnCommand : undefined
          }
        : {}),
      ...(deadlineMs !== undefined ? { startupTimeoutMs: deadlineMs } : {}),
      ...(admission ? { admission } : {}),
      detection,
      relay: (spawnRelay = isWatched(sessionId)),
      ...(carryOutput ? { carryOutput } : {})
    })
    // Synchronous spawn — the hub-local path (and every recovery re-spawn). Throws
    // if the active backend returns a Promise: only a remote (computerId != null)
    // spawn may be async, and that path never routes through here.
    const spawn = (
      rawFile: string,
      rawArgs: string[],
      deadlineMs: number | undefined
    ): pty.IPty => {
      const handle = getPtyBackend().spawn(buildSpec(rawFile, rawArgs, deadlineMs))
      if (handle instanceof Promise) {
        throw new Error(
          '[pty-manager] the local PtyBackend must spawn synchronously; a remote (computerId != null) spawn takes the async spawnRemote path'
        )
      }
      return handle as unknown as pty.IPty
    }
    // Remote spawn — awaits the backend (a network round-trip). Only reached for a
    // computer-routed session (computerId != null); tolerates a sync or async handle.
    const spawnRemote = async (
      rawFile: string,
      rawArgs: string[],
      deadlineMs: number | undefined,
      admission?: PtySpawnAdmission,
      carryOutput?: { preamble: string }
    ): Promise<pty.IPty> =>
      (await getPtyBackend().spawn(
        buildSpec(rawFile, rawArgs, deadlineMs, admission, carryOutput)
      )) as unknown as pty.IPty
    // Re-checked right before starting anything: the hub may have taken this tab's
    // running agent over while this start was being prepared (review H2).
    const appeared = sessions.get(sessionId)
    if (appeared !== atEntry && boundToAdopted(appeared)) {
      if (ledger && pendingRowIds.length) {
        const ids = pendingRowIds.splice(0)
        void ledger.prunePendingSpawns({ computerId, ids }).catch(() => {
          // Best-effort — a leftover token row cannot claim another launch.
        })
      }
      recordDiagnosticEvent({
        level: 'info',
        source: 'pty',
        event: 'pty.create_bound_to_adopted',
        sessionId,
        taskId,
        payload: { when: 'pre-spawn' }
      })
      return { success: true }
    }
    if (opts.attach) {
      // Attach: the process already runs on the computer (a previous hub run's).
      // Taking it over starts and stops nothing; what comes back is an ordinary
      // routed handle whose confirmation says `attached`.
      const backend = getPtyBackend()
      if (!backend.reattach) {
        throw Object.assign(
          new Error(
            '[pty-manager] attaching requires a routing PtyBackend (sessions live on computers)'
          ),
          { reattachRefusal: 'computer-too-old' }
        )
      }
      const attach = opts.attach
      ptyProcess = (await awaitPtyOperation(
        () =>
          backend.reattach!(attach.computerId, sessionId, attach.spawnId, {
            processName: spawnConfig.shell,
            ...(taskId ? { taskId } : {}),
            mode: agentId,
            relay: (spawnRelay = isWatched(sessionId)),
            signal: attach.signal
          }),
        attach.signal
      )) as unknown as pty.IPty
      adoptedHandle = ptyProcess as unknown as PtyHandle
    } else if (opts.adoptPty) {
      // Warm-process adoption: the agent is already running ON THE COMPUTER. Adopting
      // REKEYS it there (warmId → this sessionId) rather than spawning anything, so
      // pid, output buffer and seq counter carry over and what comes back is an
      // ordinary routed handle. Everything the agent emitted while warm arrives as
      // the first chunk on that handle.
      const backend = getPtyBackend()
      if (!backend.adopt) {
        throw new Error(
          '[pty-manager] warm adoption requires a routing PtyBackend — warm agents live on computers'
        )
      }
      ptyProcess = (await backend.adopt(
        opts.adoptPty.computerId,
        opts.adoptPty.warmId,
        sessionId,
        spawnFile,
        taskId || undefined,
        detection,
        (spawnRelay = isWatched(sessionId))
      )) as unknown as pty.IPty
    } else if (computerId != null) {
      // Remote session: await the computer spawn. No local -l / interactive-shell
      // fallback — a computer owns its shell startup, and its handle can't be
      // re-spawned synchronously inside an onExit callback.
      //
      // An AGENT's start goes through the computer's admission queue (a few agent
      // starts at a time; the tab the user is looking at first) — restoring a
      // workspace would otherwise start every tab's agent at once. A plain shell
      // starts at once, as does every recovery shell below.
      const admission: PtySpawnAdmission | undefined =
        agentId === 'terminal' ? undefined : opts.foreground ? 'foreground' : 'background'
      // A continuation keeps the session's scrollback on its computer: the dead
      // process's buffer (seq continues), the preamble, then the resumed agent.
      ptyProcess = await spawnRemote(
        spawnFile,
        initialArgs,
        startupTimeoutMs,
        admission,
        continuation ? { preamble: continuation.preamble } : undefined
      )
    } else {
      try {
        ptyProcess = spawn(spawnFile, initialArgs, startupTimeoutMs)
      } catch (err) {
        // Fallback for shells that reject login flag combinations (host only). A
        // switch refusal is policy, not a rejected flag: retrying would only refuse
        // (and audit) a second time. Nor is a missing node-pty, which fails the same
        // way twice.
        if (
          !canRetryInteractiveOnly ||
          isHubSwitchedOffError(err) ||
          err instanceof NodePtyUnavailableError
        )
          throw err
        usedArgs = initialArgs.filter((arg) => arg !== '-l')
        ptyProcess = spawn(spawnFile, usedArgs, startupTimeoutMs)
        usedFallback = true
        recordDiagnosticEvent({
          level: 'warn',
          source: 'pty',
          event: 'pty.spawn_fallback',
          sessionId,
          taskId: taskIdFromSessionId(sessionId),
          message: (err as Error).message,
          payload: {
            shell: spawnConfig.shell,
            fromArgs: initialArgs,
            toArgs: usedArgs
          }
        })
      }
    }
    const shellSpawnMs = Date.now() - spawnStartTs
    // Readiness, straight from whoever owns the process. Present only on a
    // round-trip backend; a synchronous spawn has nothing left to confirm.
    const spawnConfirmation = (ptyProcess as unknown as PtyHandle).whenSpawned
    // Is the process in THIS process's table? Only then does a pid mean anything
    // here — `process.kill(pid, 0)` against a pid that belongs to a computer is
    // asking the wrong kernel. Adoption always targets a computer (`adoptPty`
    // carries a required `computerId`), so it is remote even when `computerId` is
    // unset on the spawn itself.
    const isHubLocalProcess = computerId == null && !opts.adoptPty && !attaching

    // A continuation adopts its new process only into the session it continues:
    // closed, restarted or quitting while the spawn was in flight, the new process
    // belongs to nothing and is stopped (the dead session's exit is reported by
    // whoever ended it, or by the caller).
    const carried = continuation?.from
    if (carried) {
      const verdict = decideRecoveryAdoption({
        finalized: !!carried.exited || !!carried.killRequested,
        sessionReplaced: sessions.get(sessionId) !== carried,
        isShuttingDown,
        killRequested: !!carried.killRequested
      })
      if (verdict.action === 'discard') {
        try {
          ptyProcess.kill()
        } catch {
          // Already gone.
        }
        return { success: false, error: 'superseded' }
      }
      stopSessionTimers(carried)
      carried.replyMirror.dispose()
      // A debounced transition the dead process queued must not land on its successor.
      stateMachine.unregister(sessionId)
    }

    const registerSession = (): void => {
      opts.attach?.signal?.throwIfAborted()
      sessions.set(sessionId, {
        win: carried?.win ?? originalWin,
        pty: ptyProcess,
        sessionId,
        taskId,
        mode: agentId,
        adapter,
        // Only checks for session errors if we're trying to resume
        detector: new PtyOutputDetector({ adapter, mode: agentId, resuming }),
        buffer: carried?.buffer ?? new RingBuffer(MAX_BUFFER_SIZE),
        cols: spawnOptions.cols,
        rows: spawnOptions.rows,
        lastOutputTime: Date.now(),
        lastUserInteractionAt: carried?.lastUserInteractionAt ?? Date.now(),
        conversationId: effectiveConversationId ?? null,
        createdAt: Date.now(),
        state: 'starting',
        // CLI state tracking
        activity: 'unknown',
        error: null,
        // /status monitoring
        inputBuffer: '',
        syncQueryPending: '',
        replyMirror: new TerminalReplyMirror(spawnOptions.cols, spawnOptions.rows, (reply) => {
          const live = sessions.get(sessionId)
          if (live) writeQueryReply(live, reply)
        }),
        lastEmittedTitle: '',
        relayed: spawnRelay,
        ...(cwd ? { cwd } : {}),
        // Taken over, not started: marked at once (its confirmation settles a tick later).
        ...(attaching ? { adoptedAt: Date.now() } : {})
      })
    }
    if (adoptedHandle?.adoption) {
      if (!adoptedHandle.adoption.commit(registerSession))
        throw new Error('Attachment ownership was cancelled before manager registration.')
    } else registerSession()
    adoptionAccepted = true
    // Disposal may re-enter immediately after the atomic ownership transfer.
    opts.attach?.signal?.throwIfAborted()

    // Interest may have changed while the spawn was in flight.
    syncRelay(sessions.get(sessionId)!)
    // Adoption: the warm shell was spawned before any tab existed, so it has no
    // real cols/rows to size to — it's stuck at spawnLoginShell's placeholder
    // default. Resize to the tab's actual dimensions now that we know them, so
    // the already-running agent's first paint isn't laid out for the wrong size.
    if (opts.adoptPty) {
      resizePty(sessionId, opts.cols ?? 80, opts.rows ?? 24)
    }
    // No seed append here any more: the warm output is replayed by the COMPUTER in
    // the adopt reply and arrives as the first chunk on this session's normal data
    // path, so it lands in the RingBuffer (and through `filterBufferData`) exactly
    // like live output. Appending it here as well would duplicate it.
    // Pre-warmed pool adoption: bind the pre-recorded pooled session entity to
    // this task+tab (set-once). Its write-once conversation id then becomes the
    // task's resume target via the resolver (which reads agent_sessions by task).
    if (opts.adoptPty?.preWarmedAgent && opts.adoptPty.sessionId && ledger) {
      try {
        await ledger.bindSessionToTask({
          computerId: opts.adoptPty.computerId,
          sessionId: opts.adoptPty.sessionId,
          taskId,
          tabId: resolveTabRowId(sessionId)
        })
      } catch {
        // Best-effort — a failed bind leaves the session pooled; the resolver
        // simply won't surface it for this task (no phantom binding).
      }
    }
    // Record this tab's agent as running — survives app shutdown so the next boot
    // restarts it. finalizeSessionExit records how it ended.
    hibernatingSessions.delete(sessionId)
    try {
      agentStateRecorder?.(resolveTabRowId(sessionId), 'running')
    } catch (err) {
      recordDiagnosticEvent({
        level: 'warn',
        source: 'pty',
        event: 'pty.agent_state_set_failed',
        sessionId,
        taskId,
        message: (err as Error).message
      })
    }
    notifySessionChange()
    // `starting` lasts until the session's FIRST OUTPUT (see onData), not one
    // tick: an agent can wait for a start slot on its computer and then take
    // seconds to boot, and the tab shows `starting` for all of it. It used to
    // flip to `idle` on the next microtask, so a queued agent looked stopped.
    // Never stuck: a session that prints nothing is killed by the startup
    // deadline (computer-owned, or the hub's fallback), and its exit → `dead`.
    stateMachine.register(sessionId, 'starting')
    if (carried) {
      const continued = sessions.get(sessionId)!
      // The dead session already showed `starting` and the info line (at the exit,
      // see onExit) — unless a state change raced in since.
      if (carried.state !== 'starting') {
        continued.pendingTransitionTrigger = { source: 'auto-resume' }
        emitStateChange(continued, sessionId, 'starting', carried.state)
      }
      // What the user typed while the resume was starting reaches the resumed
      // process (an owner queues it until its process has started).
      const held = carried.heldInput ?? []
      carried.heldInput = undefined
      for (const { data, writeId, resolve, reject } of held) {
        try {
          resolve(writePty(sessionId, data, writeId))
        } catch (error) {
          reject(error)
        }
      }
    }
    // An AGENT's start is tracked for the startup card: `queued` until its owner
    // confirms the launch (after any wait for an admission slot), then `booting`
    // until its first output. A plain shell starts at once — not tracked.
    if (agentId !== 'terminal' && !attaching) {
      agentStarts.mark(sessionId, spawnConfirmation ? 'queued' : 'booting')
    }
    let firstOutputTs: number | null = null
    /** When the owner confirmed the spawn (round-trip backends) — after any admission wait. */
    let spawnConfirmedTs: number | null = null
    void spawnConfirmation?.then(
      (confirmed) => {
        spawnConfirmedTs = Date.now()
        // Nothing booted when the owner took a running session over (`attached`).
        // Only this spawn's own entry: a replacement at the same id tracks itself.
        if (!confirmed.attached && sessions.get(sessionId)?.pty === ptyProcess)
          agentStarts.markBooting(sessionId)
      },
      () => {
        // Refusals are handled where the confirmation is consumed below.
      }
    )
    let commandDispatchedTs: number | null = null
    let startupDeadline: StartupDeadline | undefined
    let earlyExitWatchdog: NodeJS.Timeout | undefined
    /** Lifecycle cause the backend attached to the exit (`startup-timeout`, a transport outcome). */
    let lastExitReason: string | undefined
    /** The owner's own words for `lastExitReason` (a spawn refusal's message). */
    let lastExitDetail: string | undefined
    /** The pty the HUB's own startup deadline killed — its exit is a startup timeout. */
    let hubStartupKilled: pty.IPty | null = null

    const clearStartupTimeout = (): void => {
      startupDeadline?.cancel()
      startupDeadline = undefined
    }

    const clearEarlyExitWatchdog = (): void => {
      if (!earlyExitWatchdog) return
      clearTimeout(earlyExitWatchdog)
      earlyExitWatchdog = undefined
    }

    let finalized = false
    /** How long an ended session stays registered so trailing output still lands. */
    const EXIT_DRAIN_MS = 100
    /**
     * Ends this launch, whichever road got here (the process exited, `killPty`
     * gave up waiting for it, or it never started). Idempotent: every caller may
     * race, only the first one acts. Effects on the session record apply only
     * while the record still holds THIS launch's process — a record taken over by
     * a later launch at the same id is that launch's to end.
     */
    const finalizeSessionExit = (exitCode: number): void => {
      if (finalized) return
      finalized = true
      clearStartupTimeout()
      clearEarlyExitWatchdog()

      const candidate = sessions.get(sessionId)
      const own: PtySession | undefined =
        candidate !== undefined && candidate.pty === ptyProcess ? candidate : undefined
      if (own) {
        own.exited = true
        refuseHeldInput(own)
        if (own.sessionIdAutoDetectTimer) {
          clearTimeout(own.sessionIdAutoDetectTimer)
          own.sessionIdAutoDetectTimer = undefined
        }
        stopTitlePolling(own)
      }

      // Dead means dead: no agent may outlive the session that reported it gone.
      try {
        ptyProcess.kill()
      } catch {
        // The process is already gone.
      }

      if (ledger && pendingRowIds.length > 0) {
        const spent = pendingRowIds.splice(0)
        void ledger.prunePendingSpawns({ computerId, ids: spent }).catch(() => {
          // Best-effort: a stale pending row ages out on its own.
        })
      }

      // How the tab's agent ended. Skipped while quitting: the row stays
      // `running` so the next boot brings this agent back.
      if (!isShuttingDown) {
        const endState = hibernatingSessions.delete(sessionId) ? 'auto_stopped' : 'stopped'
        try {
          agentStateRecorder?.(resolveTabRowId(sessionId), endState)
        } catch {
          // Persisting the end state must never block the exit path.
        }
      }

      const waiters = own?.shutdownWaiters
      if (waiters) {
        const pending = [...waiters]
        waiters.clear()
        for (const wake of pending) {
          try {
            wake(exitCode)
          } catch (err) {
            recordPtyCallbackError(sessionId, taskId, 'shutdown-waiter', err)
          }
        }
      }

      if (own) {
        own.pendingTransitionTrigger = { source: 'pty-exit', preview: `exit code ${exitCode}` }
        transitionState(sessionId, 'dead')
      }
      recordDiagnosticEvent({
        level: 'info',
        source: 'pty',
        event: 'pty.exit',
        sessionId,
        taskId,
        payload: {
          exitCode,
          ...(lastExitReason !== undefined ? { reason: lastExitReason } : {}),
          ...(lastExitDetail !== undefined ? { detail: lastExitDetail } : {})
        }
      })

      // Linger briefly so output still in flight reaches the renderer, then
      // forget the session — unless a restart or agent switch re-registered the
      // id meanwhile. Scheduled after the `dead` transition (same debounce), so
      // that transition lands before the state machine forgets the session.
      setTimeout(() => {
        own?.replyMirror.dispose()
        if (own === undefined || sessions.get(sessionId) !== own) return
        sessions.delete(sessionId)
        dataListeners.delete(sessionId)
        sessionTaskMap.delete(sessionId)
        sessionTabMap.delete(sessionId)
        stateMachine.unregister(sessionId)
        clearSessionUserInputMark(sessionId)
        notifySessionChange()
      }, EXIT_DRAIN_MS)

      const errorCode = own?.error?.code ?? null
      ptyEvents.emit('title-change', sessionId, '')
      ptyEvents.emit(
        'exit',
        sessionId,
        exitCode,
        errorCode,
        lastExitReason ?? null,
        lastExitDetail ?? null
      )
      const target = getWin()
      if (target.isDestroyed()) return
      try {
        target.webContents.send('pty:title-change', sessionId, '')
        target.webContents.send('pty:exit', sessionId, exitCode, errorCode)
      } catch {
        // The window closed while we were reporting.
      }
    }

    // Expose the finalizer on the session so external callers (killPty) can
    // route through the same single exit path as natural exits.
    const registeredSession = sessions.get(sessionId)
    if (registeredSession) registeredSession.finalizer = finalizeSessionExit

    const recordStartupTimeout = (armedBy: 'hub' | 'computer'): void => {
      recordDiagnosticEvent({
        level: 'warn',
        source: 'pty',
        event: 'pty.startup_timeout',
        sessionId,
        taskId: taskIdFromSessionId(sessionId),
        payload: {
          timeoutMs: startupTimeoutMs,
          armedBy,
          shell: spawnConfig.shell,
          shellArgs: usedArgs,
          launchStrategy: spawnConfig.postSpawnCommand ? 'shell_exec' : 'direct_shell'
        }
      })
    }

    // pty-manager's OWN startup deadline — only for a pty whose owner does not run
    // one (see `armHubStartupDeadlineUnlessOwned`). The shared helper reads output
    // that is already waiting before it judges, so a hub stall alone can no longer
    // make every session in flight look silent at once.
    const armStartupTimeout = (target: pty.IPty): void => {
      clearStartupTimeout()
      startupDeadline = armStartupDeadline({
        timeoutMs: startupTimeoutMs,
        onExpire: () => {
          const live = sessions.get(sessionId)
          if (!live || live.pty !== target || firstOutputTs !== null) return
          recordStartupTimeout('hub')
          hubStartupKilled = target
          try {
            target.kill('SIGKILL')
          } catch {
            // ignore
          }
          // Safety net: if onExit doesn't fire within 2s after SIGKILL,
          // finalize directly to prevent zombie 'starting' sessions
          setTimeout(() => {
            const stillLive = sessions.get(sessionId)
            if (!stillLive || stillLive.pty !== target) return
            lastExitReason = 'startup-timeout'
            recordDiagnosticEvent({
              level: 'error',
              source: 'pty',
              event: 'pty.startup_timeout_missed_exit',
              sessionId,
              taskId: taskIdFromSessionId(sessionId),
              payload: { timeoutMs: startupTimeoutMs }
            })
            finalizeSessionExit(-1)
          }, 2000)
        }
      })
    }

    /**
     * Arm the hub's startup deadline for `target` unless whoever owns the process
     * confirms it runs one itself (`shouldArmHubStartupDeadline`). An in-process
     * spawn has no confirmation and is armed at once; a remote one waits for the
     * computer's reply, and a computer that predates computer-side deadlines still
     * gets the hub's.
     */
    const armHubStartupDeadlineUnlessOwned = (target: pty.IPty): void => {
      const confirmation = (target as unknown as PtyHandle).whenSpawned
      if (!confirmation) {
        if (shouldArmHubStartupDeadline('synchronous')) armStartupTimeout(target)
        return
      }
      void confirmation.then(
        (confirmed) => {
          const live = sessions.get(sessionId)
          if (!live || live.pty !== target || finalized || firstOutputTs !== null) return
          if (shouldArmHubStartupDeadline(confirmed)) armStartupTimeout(target)
        },
        () => {
          // Refused: the spawn-confirmation handler finalizes the session.
        }
      )
    }

    const schedulePostSpawnCommand = (target: pty.IPty): void => {
      // Pre-warmed agent: nothing to exec (it's already running). Send the
      // task's initial prompt to the live agent instead, if any.
      if (opts.adoptPty?.preWarmedAgent) {
        commandDispatchedTs = Date.now()
        if (initialPrompt) target.write(`${initialPrompt}\r`)
        return
      }
      if (!spawnConfig.postSpawnCommand) return
      // When using -c (directExec), the command is already in the shell args —
      // no need to write to stdin.
      if (directExec) {
        commandDispatchedTs = Date.now()
        return
      }
      // Adoption: the warm shell is already rc-initialized and idle at its prompt,
      // so write the launch command immediately — no shell-init delay needed.
      if (opts.adoptPty) {
        commandDispatchedTs = Date.now()
        target.write(`${spawnConfig.postSpawnCommand}\r`)
        return
      }
      // Fallback for Windows: delay to let shell initialize
      setTimeout(() => {
        const live = sessions.get(sessionId)
        if (!live || live.pty !== target) return
        commandDispatchedTs = Date.now()
        target.write(`${spawnConfig.postSpawnCommand}\r`)
      }, 250)
    }

    // Each attached pty's exit handler, so a continuation whose start its owner
    // refused can be handled as that process's exit (recovery shell), not a bare end.
    const exitHandlers = new WeakMap<object, (exit: PtyExit) => void>()
    const attachPtyHandlers = (target: pty.IPty): void => {
      // The session's first output: started. From the bytes, or — when nothing is
      // relayed to this side — from the owner's `firstOutput` signal.
      const onFirstOutput = (): void => {
        if (firstOutputTs !== null) return
        firstOutputTs = Date.now()
        clearStartupTimeout()
        // Started. Adapter detection below still drives idle → running.
        const settling = sessions.get(sessionId)
        if (settling && settling.state === 'starting') {
          settling.pendingTransitionTrigger = { source: 'startup-settle' }
          transitionState(sessionId, 'idle')
        }
        recordDiagnosticEvent({
          level: 'info',
          source: 'pty',
          event: 'pty.startup_timing',
          sessionId,
          taskId: taskIdFromSessionId(sessionId),
          payload: {
            shellSpawnMs,
            firstOutputMs: firstOutputTs - createStartedAt,
            firstOutputAfterCommandMs: commandDispatchedTs
              ? firstOutputTs - commandDispatchedTs
              : null,
            // Split of `firstOutputMs` for a round-trip spawn: time until the
            // owner started it (incl. waiting for an agent-start slot), then
            // time from start to first output.
            spawnConfirmedMs: spawnConfirmedTs !== null ? spawnConfirmedTs - createStartedAt : null,
            firstOutputAfterSpawnMs:
              spawnConfirmedTs !== null ? firstOutputTs - spawnConfirmedTs : null,
            usedFallback,
            shell: spawnConfig.shell,
            shellArgs: usedArgs
          }
        })

        // Auto-detect session ID from disk for providers that support it.
        // Polls periodically — the CLI may not write the session file until
        // the first API handshake completes, which can take several seconds.
        // An owner that detects output reads ITS disk and reports the id.
        if (
          adapter.detectSessionFromDisk &&
          !resuming &&
          !(target as unknown as PtyHandle).detectsOutput
        ) {
          let attempts = 0
          const maxAttempts = DISK_SESSION_POLL_ATTEMPTS
          const timer = setInterval(async () => {
            attempts++
            const sess = sessions.get(sessionId)
            if (!sess || sess.pty !== target) {
              clearInterval(timer)
              return
            }

            try {
              const detected = await adapter.detectSessionFromDisk!(createStartedAt, cwd)
              if (!detected) {
                if (attempts >= maxAttempts) clearInterval(timer)
                return
              }
              clearInterval(timer)
              const liveSess = sessions.get(sessionId)
              if (!liveSess || liveSess.pty !== target) return

              recordDiagnosticEvent({
                level: 'info',
                source: 'pty',
                event: 'pty.conversation_detected',
                sessionId,
                taskId: taskIdFromSessionId(sessionId),
                payload: { conversationId: detected, method: 'disk' }
              })
              ptyEvents.emit('session-detected', sessionId, detected)
              const detectedWin = getWin()
              if (!detectedWin.isDestroyed()) {
                try {
                  detectedWin.webContents.send('pty:session-detected', sessionId, detected)
                } catch {
                  // Window destroyed, ignore
                }
              }
            } catch {
              if (attempts >= maxAttempts) clearInterval(timer)
            }
          }, DISK_SESSION_POLL_MS)

          const sess = sessions.get(sessionId)
          if (sess) sess.sessionIdAutoDetectTimer = timer as unknown as NodeJS.Timeout
        }
      }
      // The effects of one chunk's detection — local (`PtyOutputDetector`) or
      // reported by the owner (`PtySignal`). HEAD runs before the chunk is emitted
      // (a stale-resume error must suppress that very chunk), TAIL after it.
      const applyDetectionHead = (
        session: PtySession,
        detection: PtyOutputDetection | PtySignal,
        win: PtySessionWindow,
        rawLength: number
      ): void => {
        // A failed resume's cause, reported by the owner just before its exit.
        if ('exitError' in detection && detection.exitError) session.error = detection.exitError
        const detectedActivity = detection.activity

        // Idle clock policy lives in `shouldRefreshIdleClock`. TUI adapters
        // (default) refresh only on detected activity so cursor blinks /
        // status redraws don't pin the clock open; output-driven adapters
        // (`transitionOnInput === false`, e.g. plain shell) refresh on every chunk.
        if (detection.refreshIdleClock) {
          const agoMs = 'idleClockAgoMs' in detection ? (detection.idleClockAgoMs ?? 0) : 0
          session.lastOutputTime = Date.now() - agoMs
        }

        if (detectedActivity) {
          session.activity = detectedActivity
          // A working agent is, by definition, not blocked awaiting the user.
          if (detectedActivity === 'working') noteAwaitingUser(session, false)
          // Clear error state on valid activity (recovery from error)
          if (session.error && detectedActivity !== 'unknown') {
            session.error = null
          }
          // Map activity to TerminalState for backward compatibility
          const newState = activityToTerminalState(detectedActivity)
          if (newState) {
            const preview = detection.preview
            // A reattach snapshot is the owner's settled view, not one chunk.
            const isSnapshot = 'snapshot' in detection && detection.snapshot === true
            if (newState === 'running' && session.state !== 'running' && !isSnapshot) {
              // See `recordWorkingDetection` in state-machine.ts for the why.
              const gate = recordWorkingDetection(session.workingDetections, Date.now())
              session.workingDetections = gate.history
              if (gate.shouldPromote) {
                session.workingDetections = []
                session.pendingTransitionTrigger = {
                  source: 'detect-activity:working',
                  preview
                }
                transitionState(sessionId, newState)
              }
            } else {
              session.pendingTransitionTrigger = {
                source: `detect-activity:${detectedActivity}`,
                preview
              }
              transitionState(sessionId, newState)
            }
          }
        }

        // Adapter error detection, already through the session-error gate:
        // SESSION_NOT_FOUND is only honored during the resume startup window; after
        // it closes a match is a mid-session echo of the literal "No conversation
        // found with session ID:" string (e.g. an agent discussing this very bug —
        // which is how task 753 froze itself) and is ignored.
        const detectedError = detection.error
        if (detectedError) {
          session.error = detectedError
          session.pendingTransitionTrigger = {
            source: `detect-error:${detectedError.code}`,
            preview: detectedError.message?.slice(0, 200)
          }
          transitionState(sessionId, 'error')
          recordDiagnosticEvent({
            level: 'error',
            source: 'pty',
            event: 'pty.adapter_error',
            sessionId,
            taskId: taskIdFromSessionId(sessionId),
            message: detectedError.message,
            payload: {
              code: detectedError.code,
              rawLength
            }
          })
          // The error code is carried to the renderer on `pty:exit` (see
          // finalizeSessionExit) so the dead overlay can show a friendly,
          // error-specific message. No separate IPC — on a stale resume the
          // CLI exits and the overlay rides that exit. From here on, suppress
          // forwarding this session's output so the raw "No conversation
          // found …" line never paints before that overlay.
          if (detection.suppressOutput) session.suppressOutput = true
        }

        // Check for prompts (drives the needs-attention UI). NOT used as a
        // hibernation blocker — the fuzzy match (any line ending in '?') gave
        // sticky false positives. Hibernation uses the hook signal instead.
        const prompt = detection.prompt
        if (prompt) ptyEvents.emit('prompt', sessionId, prompt)
        if (prompt && !win.isDestroyed()) {
          try {
            win.webContents.send('pty:prompt', sessionId, prompt)
          } catch {
            // Window destroyed, ignore
          }
        }

        // OSC title handling: AI modes (claude-code, codex, etc.) set meaningful OSC titles.
        // Plain terminals ignore OSC (shell prompts emit noisy paths like "user@host:~/dir").
        // pty.process polling is handled separately by startTitlePolling().
        if (detection.title) emitTitle(session, detection.title)
      }
      const applyDetectionTail = (
        session: PtySession,
        detection: PtyOutputDetection | PtySignal,
        win: PtySessionWindow
      ): void => {
        // Dev server URLs (localhost/127.0.0.1/0.0.0.0 with port), first sighting only.
        for (const url of detection.devServerUrls) {
          // Owner-reported URLs can repeat (a reattach snapshot lists them all).
          if ('seq' in detection && !session.detector.noteDevServerUrl(url)) continue
          ptyEvents.emit('dev-server-detected', sessionId, url)
          if (win.isDestroyed()) continue
          try {
            win.webContents.send('pty:dev-server-detected', sessionId, url)
          } catch {
            // Window destroyed, ignore
          }
        }

        // Conversation ID parsed from /status output
        const detectedConversationId = detection.conversationId
        if (detectedConversationId) {
          // Remember it on the session so the hibernation gate knows this
          // agent can be resumed by id.
          session.conversationId = detectedConversationId
          recordDiagnosticEvent({
            level: 'info',
            source: 'pty',
            event: 'pty.conversation_detected',
            sessionId,
            taskId: taskIdFromSessionId(sessionId),
            payload: {
              conversationId: detectedConversationId
            }
          })
          ptyEvents.emit('session-detected', sessionId, detectedConversationId)
          if (!win.isDestroyed()) {
            try {
              win.webContents.send('pty:session-detected', sessionId, detectedConversationId)
            } catch {
              // Window destroyed, ignore
            }
          }
          if (session.statusWatchTimeout) {
            clearTimeout(session.statusWatchTimeout)
            session.statusWatchTimeout = undefined
          }
        }
      }
      // The owner going away and coming back: the session's output is unavailable
      // meanwhile, and clients say so instead of showing a blank or hung terminal.
      ;(target as unknown as PtyHandle).onAvailability?.(
        guardPtyCallback(sessionId, taskId, 'onAvailability', (available: boolean) => {
          const session = sessions.get(sessionId)
          if (!session || session.pty !== target) return
          session.outputUnavailable = !available
          ptyEvents.emit('output-availability', sessionId, available)
          // Back: the relay it holds may not be the one asked for (a request that
          // failed while it was away) — ask again.
          if (available) {
            session.relayed = !isWatched(sessionId)
            syncRelay(session)
          }
        })
      )
      // A client wrote to the computer directly (docs/direct-link.md): the same
      // input effects as a write relayed through writePty.
      ;(target as unknown as PtyHandle).onInput?.(
        guardPtyCallback(sessionId, taskId, 'onInput', (facts: PtyInputFacts) => {
          const session = sessions.get(sessionId)
          if (!session || session.pty !== target) return
          applyPtyInputFacts(sessionId, facts, facts.submitted?.length ?? 1)
        })
      )
      // Owner-detected output (see `PtySpawnSpec.detection`): same effects, for a
      // chunk this side delivered but did not detect.
      ;(target as unknown as PtyHandle).onSignal?.(
        guardPtyCallback(sessionId, taskId, 'onSignal', (signal: PtySignal) => {
          const session = sessions.get(sessionId)
          if (!session || session.pty !== target) return
          if (signal.firstOutput) onFirstOutput()
          const win = getWin()
          applyDetectionHead(session, signal, win, signal.preview.length)
          applyDetectionTail(session, signal, win)
        })
      )
      // Forward data to renderer
      target.onData(
        guardPtyCallback(sessionId, taskId, 'onData', (data0: string, ownerSeq?: number) => {
          const win = getWin() // Dynamic lookup for redirectSessionWindow()
          onFirstOutput()
          // Only process if session still exists (prevents data leaking after kill)
          const session = sessions.get(sessionId)
          if (!session || session.pty !== target) {
            recordDiagnosticEvent({
              level: 'warn',
              source: 'pty',
              event: 'pty.data_without_session',
              sessionId,
              taskId: taskIdFromSessionId(sessionId),
              payload: {
                length: data0.length
              }
            })
            return
          }

          // Intercept all terminal queries synchronously before data reaches the renderer.
          // An async renderer round-trip would arrive too late — once readline is active,
          // late response bytes appear as garbage text in the user's prompt.
          // A process owner that runs the output pipeline (`detection` acked) has
          // already answered terminal queries and filtered the chunk; doing either
          // again here would answer a query twice.
          const ownerPipeline = (target as unknown as PtyHandle).detectsOutput === true
          const data = ownerPipeline ? data0 : interceptSyncQueries(session, data0)

          // NOTE: output does NOT touch the idle-close clock. Hook-driven TUI
          // agents emit cosmetic redraws while idle; counting those as activity
          // would make agents un-hibernatable. The "user engaged" clock is the
          // renderer's real DOM interaction (via `pty:touch`); the "agent
          // blocked/working" axis is the hook-driven state + `awaitingUser`.

          // Append to buffer for history restoration (filter problematic sequences)
          const cleanData = ownerPipeline ? data : filterBufferData(data)
          // An owner-buffered session keeps NO copy here: the chunk is already in
          // the owner's buffer under `ownerSeq`, which is what clients see.
          const ownsOutput =
            (target as unknown as PtyHandle).ownsOutput === true && ownerSeq !== undefined
          const seq = ownsOutput ? ownerSeq : session.buffer.append(cleanData)
          // Notify external data subscribers (REST API follow endpoints)
          const listeners = dataListeners.get(sessionId)
          if (listeners) {
            for (const cb of listeners) {
              try {
                cb(cleanData, seq)
              } catch (err) {
                recordPtyCallbackError(sessionId, taskId, 'data-listener', err)
              }
            }
          }
          // Track current seq for IPC emission
          const currentSeq = seq

          // What this chunk says: detected here, unless the process owner detects
          // it where the output is and reports it as signals (`onSignal` above).
          const detection = (target as unknown as PtyHandle).detectsOutput
            ? null
            : session.detector.detect(data)
          if (detection) applyDetectionHead(session, detection, win, data.length)

          if (!session.suppressOutput) ptyEvents.emit('data', sessionId, cleanData, currentSeq)
          if (!win.isDestroyed() && !session.suppressOutput) {
            try {
              // cleanData already filtered above (buffer append)
              win.webContents.send('pty:data', sessionId, cleanData, currentSeq)
            } catch {
              // Window destroyed between check and send, ignore
            }
          }

          if (detection) applyDetectionTail(session, detection, win)

          const config = getDiagnosticsConfig()
          recordDiagnosticEvent({
            level: 'debug',
            source: 'pty',
            event: 'pty.data',
            sessionId,
            taskId: taskIdFromSessionId(sessionId),
            payload: config.includePtyOutput
              ? { length: data.length, data }
              : { length: data.length, included: false }
          })
        })
      )

      const onTargetExit = guardPtyCallback(
        sessionId,
        taskId,
        'onExit',
        (exit: { exitCode: number; signal?: number }) => {
          const { exitCode } = exit
          const win = getWin() // Dynamic lookup for redirectSessionWindow()
          clearStartupTimeout()
          clearEarlyExitWatchdog()

          const session = sessions.get(sessionId)
          if (!session || session.pty !== target) return
          // A second exit report for the process being resumed (its kill raced the
          // resume): nothing left to decide — report it once.
          if (resumeInFlight) {
            finalizeSessionExit(exitCode)
            return
          }
          // A routed handle carries the lifecycle cause the exit code cannot.
          lastExitReason =
            (exit as PtyExit).reason ??
            (hubStartupKilled === target ? 'startup-timeout' : undefined)
          lastExitDetail = (exit as PtyExit).detail
          // The owner's deadline fired: record it exactly as the hub's own would,
          // then let the ordinary exit path below decide on a recovery shell.
          if (lastExitReason === 'startup-timeout') recordStartupTimeout('computer')
          // SlayZone asked for this exit (close, replace, task done, hand-off, quit,
          // hibernation): it ends the session — no retry, no recovery shell, no resume,
          // whatever the code says (a computer-routed kill reports a null code, as 1).
          const requested = exitWasRequested({
            killRequested: !!session.killRequested,
            shuttingDown: isShuttingDown,
            hibernating: hibernatingSessions.has(sessionId)
          })

          const canAsyncFallback =
            !requested &&
            computerId == null && // remote sessions never use the local shell fallback
            canRetryInteractiveOnly &&
            !usedFallback &&
            firstOutputTs === null &&
            Date.now() - createStartedAt <= FAST_EXIT_FALLBACK_WINDOW_MS
          if (canAsyncFallback) {
            const fallbackArgs = initialArgs.filter((arg) => arg !== '-l')
            try {
              const fallbackPty = spawn(spawnConfig.shell, fallbackArgs, startupTimeoutMs)
              usedArgs = fallbackArgs
              usedFallback = true
              ptyProcess = fallbackPty
              session.pty = fallbackPty
              recordDiagnosticEvent({
                level: 'warn',
                source: 'pty',
                event: 'pty.spawn_fallback',
                sessionId,
                taskId: taskIdFromSessionId(sessionId),
                message: `Fast exit (${String(exitCode)}) without output; retrying without -l`,
                payload: {
                  shell: spawnConfig.shell,
                  fromArgs: initialArgs,
                  toArgs: fallbackArgs,
                  reason: 'fast_exit_no_output'
                }
              })
              armHubStartupDeadlineUnlessOwned(fallbackPty)
              attachPtyHandlers(fallbackPty)
              schedulePostSpawnCommand(fallbackPty)
              startTitlePolling(session, fallbackPty)
              return
            } catch (fallbackErr) {
              recordDiagnosticEvent({
                level: 'error',
                source: 'pty',
                event: 'pty.spawn_fallback_failed',
                sessionId,
                taskId: taskIdFromSessionId(sessionId),
                message: (fallbackErr as Error).message,
                payload: {
                  shell: spawnConfig.shell,
                  attemptedArgs: fallbackArgs
                }
              })
            }
          }

          // Stale-resume detection. A failed `--resume` (the provider
          // auto-cleaned the session — issue #90) exits NON-ZERO, which would
          // otherwise trip the interactive-shell fallback below and bury the
          // "No conversation found" error in a raw recovery shell. Detecting it
          // suppresses the fallback so the friendly "session expired" dead
          // overlay surfaces instead. The code rides `pty:exit` (see
          // finalizeSessionExit) to drive that overlay.
          //
          // TWO signals, deterministic first:
          //  (1) DISK TRUTH — a claude-code resume that exits non-zero while its
          //      target transcript does not exist on disk is DEFINITIVELY stale.
          //      This needs no output and is immune to the string-scan timing
          //      race (a fast exit can beat the "No conversation found" line into
          //      the ring buffer, which made the overlay-vs-recovery-shell choice
          //      flaky). Disk is the same source of truth the healer uses.
          //  (2) STRING SCAN — the exit-code-agnostic fallback (covers providers
          //      whose path we don't read, and mid-run cleanups).
          // Gated on `resuming`: only a resume attempt can hit a stale session.
          // An owner that runs the pipeline made both checks on ITS disk and output,
          // and reported the cause (`exitError`) before this exit arrived.
          if (resuming && !session.error && !(target as unknown as PtyHandle).detectsOutput) {
            const transcriptGone =
              agentId === 'claude-code' &&
              exitCode !== 0 &&
              !!resolvedExistingId &&
              // The spawn-time lookup on the agent's computer (any project dir);
              // unknown (null) defers to the string scan. Not looked up
              // (docker/ssh): this machine's disk, as before.
              (resumeLocated !== undefined
                ? resumeLocated?.found === false
                : !claudeTranscriptExists(cwd, resolvedExistingId))
            if (transcriptGone) {
              session.error = {
                code: 'SESSION_NOT_FOUND',
                message: 'Session not found',
                recoverable: false
              }
            } else {
              const scanned = session.adapter.detectError(session.buffer.toString())
              if (scanned) session.error = scanned
            }
          }
          const isStaleResume = resuming && session.error?.code === 'SESSION_NOT_FOUND'
          const isResumeConflict = resuming && session.error?.code === 'SESSION_IN_USE'

          const exitCtx = {
            exitCode,
            agentId,
            hasPostSpawnCommand: runsAgent,
            resuming,
            usedShellFallback,
            isStale: isStaleResume || isResumeConflict,
            requested
          }

          // The existing recovery: a recovery shell where one applies, else the exit.
          const recoverOrFinalize = (): void => {
            // #5: Shell fallback — spawn interactive shell when AI provider exits
            // non-zero. Suppressed only for a stale session (the "session expired"
            // overlay handles that case).
            //
            // Runs for COMPUTER-ROUTED sessions too. It used to be gated on
            // `computerId == null` back when a computer was the exotic case and a local
            // spawn was the norm; since every pty routes through a computer that gate
            // disabled the feature outright — an agent that crashed left a dead pane
            // with no recovery shell, on the ONLY path that exists. What actually
            // differs remotely is the SPAWN CALL, not the recovery semantics: a
            // remote spawn is a network round-trip, so it cannot run inside this
            // synchronous onExit callback. Hence the async continuation below —
            // everything after the spawn (buffer/seq bookkeeping, handler
            // re-attachment, title polling) is shared, so the two paths cannot drift.
            if (requested && shouldShellFallback({ ...exitCtx, requested: false }))
              recordDiagnosticEvent({
                level: 'info',
                source: 'pty',
                event: 'pty.exit_requested',
                sessionId,
                taskId: taskIdFromSessionId(sessionId),
                message: `${agentId} exited with code ${String(exitCode)} after SlayZone ended it; no recovery shell`,
                payload: { exitCode, mode: agentId, computerId }
              })
            if (shouldShellFallback(exitCtx)) {
              const shellOnlyArgs = transport ? [...transport.args] : [...spawnConfig.args]
              const previousArgs = [...usedArgs]
              // The deadline is "until the SESSION's first output", not per pty: a
              // session that already printed has proven it starts, so its recovery
              // shell gets none — exactly as the hub's own timer behaved.
              const recoveryDeadlineMs = firstOutputTs === null ? startupTimeoutMs : undefined

              // Adopt a freshly-spawned recovery shell as this session's pty. Shared
              // verbatim by both paths; the ONLY difference upstream is sync vs await.
              const adoptRecoveryShell = (fallbackShellPty: pty.IPty): void => {
                usedShellFallback = true
                ptyProcess = fallbackShellPty
                session.pty = fallbackShellPty
                session.relayed = spawnRelay
                syncRelay(session)
                usedArgs = shellOnlyArgs
                usedFallback = true

                const infoLine = buildRecoveryMessage(agentId, exitCode)
                // An owner-buffered session got this line in the owner's buffer
                // (`carryOutput.preamble`); it shows on the next replay.
                if (!outputOwner(session)) session.buffer.append(infoLine)
                if (!outputOwner(session) && !win.isDestroyed()) {
                  try {
                    win.webContents.send(
                      'pty:data',
                      sessionId,
                      infoLine,
                      session.buffer.getCurrentSeq()
                    )
                  } catch {
                    // Window destroyed, ignore
                  }
                }

                recordDiagnosticEvent({
                  level: 'warn',
                  source: 'pty',
                  event: 'pty.shell_fallback',
                  sessionId,
                  taskId: taskIdFromSessionId(sessionId),
                  message: `${agentId} exited with code ${String(exitCode)}; falling back to interactive shell`,
                  payload: {
                    exitCode,
                    mode: agentId,
                    previousArgs,
                    fallbackArgs: shellOnlyArgs,
                    computerId
                  }
                })

                armHubStartupDeadlineUnlessOwned(fallbackShellPty)
                attachPtyHandlers(fallbackShellPty)
                startTitlePolling(session, fallbackShellPty)
              }

              const recordFallbackFailure = (fallbackErr: unknown): void => {
                recordDiagnosticEvent({
                  level: 'error',
                  source: 'pty',
                  event: 'pty.shell_fallback_failed',
                  sessionId,
                  taskId: taskIdFromSessionId(sessionId),
                  message: (fallbackErr as Error).message,
                  payload: {
                    shell: spawnFile,
                    attemptedArgs: shellOnlyArgs,
                    computerId
                  }
                })
              }

              if (computerId != null) {
                // Remote: the spawn is a round-trip, so finalize is deferred to the
                // continuation rather than falling through synchronously below. On
                // failure we finalize there — the session must never be left with a
                // dead pty and no exit recorded.
                // The owner keeps ONE scrollback across the process change: the
                // agent's output, this line, then the recovery shell's.
                void spawnRemote(spawnFile, shellOnlyArgs, recoveryDeadlineMs, undefined, {
                  preamble: buildRecoveryMessage(agentId, exitCode)
                }).then(
                  (fallbackShellPty) => {
                    // The session can be torn down (tab closed, task killed, app
                    // quitting) while the spawn is in flight — the local path cannot
                    // race this way because it spawns synchronously inside onExit.
                    // The decision is `decideRecoveryAdoption` (pure + unit-tested:
                    // the three conditions fail independently and only the happy
                    // path is reachable from e2e).
                    const verdict = decideRecoveryAdoption({
                      finalized,
                      sessionReplaced: sessions.get(sessionId) !== session,
                      isShuttingDown,
                      killRequested: !!session.killRequested
                    })
                    if (verdict.action === 'discard') {
                      try {
                        fallbackShellPty.kill()
                      } catch {
                        // Already gone — nothing to clean up.
                      }
                      if (verdict.finalize) finalizeSessionExit(exitCode)
                      return
                    }
                    adoptRecoveryShell(fallbackShellPty)
                  },
                  (fallbackErr: unknown) => {
                    recordFallbackFailure(fallbackErr)
                    finalizeSessionExit(exitCode)
                  }
                )
                return
              }

              try {
                adoptRecoveryShell(spawn(spawnFile, shellOnlyArgs, recoveryDeadlineMs))
                return
              } catch (fallbackErr) {
                recordFallbackFailure(fallbackErr)
              }
            }

            finalizeSessionExit(exitCode)
          }

          // An agent that died MID-SESSION without SlayZone asking (the 2026-11-14
          // stray sweep SIGHUP'd 31 of them) is resumed on its conversation, in
          // place — not buried under a recovery shell. Everything else (a start
          // failure, a requested kill, a stale resume, a transport outcome, the
          // user's ^C) keeps the handling above. Pure + unit-tested.
          const signal = (exit as PtyExit).signal
          const unexpected = decideUnexpectedExit({
            exitCode,
            ...(signal ? { signal } : {}),
            ...(lastExitReason ? { reason: lastExitReason } : {}),
            hasPostSpawnCommand: exitCtx.hasPostSpawnCommand,
            usedShellFallback,
            isStale: exitCtx.isStale,
            hasResumeCommand: !!resumeCommand,
            resumeEligibleMode: isResumeEligibleMode(agentId),
            conversationId: session.conversationId ?? null,
            killRequested: !!session.killRequested,
            shuttingDown: isShuttingDown,
            hibernating: hibernatingSessions.has(sessionId),
            firstOutputAt: firstOutputTs,
            lastInterruptInputAt: session.lastInterruptInputAt ?? null,
            lastAutoResumeAt: lastAutoResumeAt.get(sessionId) ?? null,
            now: Date.now()
          })
          if (unexpected.action === 'rate-limited') {
            recordDiagnosticEvent({
              level: 'warn',
              source: 'pty',
              event: 'pty.auto_resume_rate_limited',
              sessionId,
              taskId: taskIdFromSessionId(sessionId),
              message: `${agentId} exited unexpectedly again within ${String(AUTO_RESUME_WINDOW_MS / 60_000)} min of its last auto-resume; not resuming`,
              payload: { exitCode, signal: signal ?? null, mode: agentId, computerId }
            })
          }
          if (unexpected.action !== 'resume') {
            recoverOrFinalize()
            return
          }

          const resumeId = session.conversationId as string
          const preamble = buildAutoResumeMessage(agentId, exitCode, signal)
          resumeInFlight = true
          noteAutoResume(sessionId, Date.now())
          // The dead process's per-session state goes with it, as on any replace:
          // its agent tree (a death without SessionEnd — SIGKILL, OOM — would leave
          // a stale subagent id pinning the resumed agent on 'background').
          // Guarded: a throwing listener must not stop the resume.
          try {
            ptyEvents.emit('replacing', sessionId)
          } catch (err) {
            recordDiagnosticEvent({
              level: 'warn',
              source: 'pty',
              event: 'pty.replacing_listener_error',
              sessionId,
              taskId,
              message: err instanceof Error ? err.message : String(err)
            })
          }
          // From now until the resumed process exists (resolve, heal, locate and
          // spawn round trips — seconds on a loaded computer) the tab shows what is
          // happening, and what the user types is held for the new process.
          session.heldInput = []
          if (session.state !== 'starting') {
            const was = session.state
            stateMachine.unregister(sessionId)
            stateMachine.register(sessionId, 'starting')
            session.state = 'starting'
            session.pendingTransitionTrigger = { source: 'auto-resume' }
            emitStateChange(session, sessionId, 'starting', was)
          }
          // A hub-buffered session shows the line now; an owner-buffered one gets
          // it in its owner's scrollback with the spawn (`carryOutput`).
          if (!outputOwner(session)) {
            const seq = session.buffer.append(preamble)
            ptyEvents.emit('data', sessionId, preamble, seq)
            if (!win.isDestroyed()) {
              try {
                win.webContents.send('pty:data', sessionId, preamble, seq)
              } catch {
                // Window destroyed, ignore
              }
            }
          }
          // This launch's provenance rows are spent: the resume records its own.
          if (ledger && pendingRowIds.length) {
            const ids = pendingRowIds.splice(0)
            void ledger.prunePendingSpawns({ computerId, ids }).catch(() => {
              // Best-effort, as in finalizeSessionExit.
            })
          }
          recordDiagnosticEvent({
            level: 'warn',
            source: 'pty',
            event: 'pty.auto_resumed',
            sessionId,
            taskId: taskIdFromSessionId(sessionId),
            message: `${agentId} exited unexpectedly (${signal ? `signal ${String(signal)}` : `code ${String(exitCode)}`}); resuming its conversation`,
            payload: {
              exitCode,
              signal: signal ?? null,
              mode: agentId,
              computerId,
              conversationId: resumeId,
              uptimeMs: firstOutputTs === null ? null : Date.now() - firstOutputTs
            }
          })
          void createPtyImpl(
            {
              ...opts,
              win: session.win,
              cols: session.cols,
              rows: session.rows,
              existingConversationId: resumeId,
              conversationId: undefined,
              initialPrompt: undefined,
              adoptPty: undefined,
              // The resume LAUNCHES the agent again: never an attach.
              attach: undefined,
              computerId
            },
            { from: session, preamble }
          )
            .catch(
              (err: unknown): PtyCreateResult => ({
                success: false,
                error: err instanceof Error ? err.message : String(err)
              })
            )
            .then((res) => {
              if (res.success) return
              resumeInFlight = false
              // Never typed into a recovery shell: it would run as commands.
              const heldWrites = refuseHeldInput(session)
              if (finalized) return
              // Ended (closed, restarted, quitting) while the resume was starting:
              // report the exit, never a recovery shell nobody asked for.
              if (sessions.get(sessionId) !== session || isShuttingDown || session.killRequested) {
                finalizeSessionExit(exitCode)
                return
              }
              recordDiagnosticEvent({
                level: 'warn',
                source: 'pty',
                event: 'pty.auto_resume_failed',
                sessionId,
                taskId: taskIdFromSessionId(sessionId),
                message: res.error ?? 'resume failed',
                payload: { exitCode, mode: agentId, computerId, droppedInputWrites: heldWrites }
              })
              recoverOrFinalize()
            })
        }
      )
      exitHandlers.set(target, onTargetExit)
      target.onExit(onTargetExit)
    }

    attachPtyHandlers(ptyProcess)
    armHubStartupDeadlineUnlessOwned(ptyProcess)
    schedulePostSpawnCommand(ptyProcess)
    startTitlePolling(sessions.get(sessionId)!, ptyProcess)
    // Did this session actually start? Three cases, and collapsing them is how a
    // healthy session gets buried:
    //
    //  (a) Round-trip backend — await the owner's reply. It is the only authority
    //      on whether the spawn happened, and its latency is unbounded in
    //      practice (a computer restoring a dozen sessions at once, or one reached
    //      across a network). No hub-side deadline can second-guess that
    //      correctly, so none is applied: a slow reply is slow, not dead.
    //  (b) Hub-local spawn — the pty already exists, so an invalid or vanished
    //      pid is a fact, and the short watchdog still catches a child that died
    //      before handlers attached.
    //  (c) Remote, already confirmed (warm adoption) — the computer replied before
    //      handing the handle over. Its pid belongs to the computer's process table,
    //      so probing it here would be meaningless; a real exit arrives over the
    //      wire like any other.
    //
    // Nothing here is the sole net against a session that starts but never says
    // anything: the startup deadline owns that, keyed on OUTPUT rather than pid —
    // run by the process's owner, or by `armHubStartupDeadlineUnlessOwned`.
    // A spawn its owner did not start. An ordinary one ends here (the overlay says
    // why); an auto-resume is handled as its process's exit, so a start that never
    // happened gets the recovery shell the resume replaced — not a dead pane.
    const endUnstarted = (): void => {
      const deliver = continuation ? exitHandlers.get(ptyProcess) : undefined
      if (deliver)
        deliver({
          exitCode: -1,
          ...(lastExitReason ? { reason: lastExitReason } : {}),
          ...(lastExitDetail ? { detail: lastExitDetail } : {})
        })
      else finalizeSessionExit(-1)
    }
    /**
     * The owner took over a process it was ALREADY running (a previous hub run's) —
     * `attached`. Nothing started: the session is past its startup, its scrollback
     * lives with the owner, its conversation is the one it reports. Settle it as a
     * running agent and drop what this call prepared for a launch that never came.
     */
    const adoptAttached = (
      session: PtySession,
      taken: NonNullable<PtySpawnConfirmation['attached']>
    ): void => {
      if (session.killRequested || opts.attach?.signal?.aborted) return
      if (firstOutputTs === null) firstOutputTs = Date.now()
      session.adoptedAt = Date.now()
      clearStartupTimeout()
      clearEarlyExitWatchdog()
      agentStarts.clear(sessionId)
      // No resume is starting: the stale-resume window does not apply.
      session.detector.checkingForSessionError = false
      session.suppressOutput = false
      if (session.state === 'starting') {
        session.pendingTransitionTrigger = { source: 'adopted-live' }
        transitionState(sessionId, 'idle')
      }
      if (taken.conversationId && taken.conversationId !== session.conversationId) {
        noteSessionConversationId(sessionId, taken.conversationId)
      }
      // This call's provenance row named a launch that never happened; the live
      // process keeps its own (its hooks carry that spawn's token).
      if (ledger && pendingRowIds.length) {
        const ids = pendingRowIds.splice(0)
        void ledger.prunePendingSpawns({ computerId, ids }).catch(() => {
          // Best-effort — a leftover token row cannot claim another launch.
        })
      }
      recordDiagnosticEvent({
        level: 'info',
        source: 'pty',
        event: 'pty.orphan_adopted',
        sessionId,
        taskId,
        message: 'Attached to the session the computer was still running (hub restarted).',
        payload: {
          computerId,
          mode: agentId,
          via: attaching ? 'reattach' : 'spawn',
          seq: taken.seq,
          conversationId: taken.conversationId
        }
      })
    }
    if (spawnConfirmation) {
      void spawnConfirmation.then(
        ({ pid, attached }) => {
          const session = sessions.get(sessionId)
          if (!session || session.pty !== ptyProcess || finalized) return
          if (attached) {
            adoptAttached(session, attached)
            return
          }
          if (typeof pid === 'number' && pid > 0) return
          // Confirmed spawned, yet no usable pid — the owner replied that it has
          // no process. Unlike an unanswered reply, this IS a verdict.
          recordDiagnosticEvent({
            level: 'warn',
            source: 'pty',
            event: 'pty.missed_exit_recovered',
            sessionId,
            taskId: taskIdFromSessionId(sessionId),
            payload: { reason: 'confirmed_without_pid' }
          })
          lastExitReason = 'spawn-failed'
          endUnstarted()
        },
        (err: unknown) => {
          const session = sessions.get(sessionId)
          if (!session || session.pty !== ptyProcess || finalized) return
          recordDiagnosticEvent({
            level: 'warn',
            source: 'pty',
            event: 'pty.missed_exit_recovered',
            sessionId,
            taskId: taskIdFromSessionId(sessionId),
            message: err instanceof Error ? err.message : String(err),
            payload: { reason: 'spawn_refused' }
          })
          lastExitReason = 'spawn-failed'
          lastExitDetail = err instanceof Error ? err.message : String(err)
          endUnstarted()
        }
      )
    } else if (isHubLocalProcess) {
      // Recover from rare race where an ultra-fast child can exit before handlers are attached.
      earlyExitWatchdog = setTimeout(() => {
        const session = sessions.get(sessionId)
        if (!session || firstOutputTs !== null) return
        const pid = session.pty.pid
        if (typeof pid !== 'number' || pid <= 0) {
          recordDiagnosticEvent({
            level: 'warn',
            source: 'pty',
            event: 'pty.missed_exit_recovered',
            sessionId,
            taskId: taskIdFromSessionId(sessionId),
            payload: { reason: 'invalid_pid' }
          })
          finalizeSessionExit(-1)
          return
        }
        try {
          process.kill(pid, 0)
        } catch {
          recordDiagnosticEvent({
            level: 'warn',
            source: 'pty',
            event: 'pty.missed_exit_recovered',
            sessionId,
            taskId: taskIdFromSessionId(sessionId),
            payload: { reason: 'pid_not_running', pid }
          })
          finalizeSessionExit(-1)
        }
      }, 300)
    }

    // Stop checking for session errors 5 seconds after the process STARTS. A
    // round-trip spawn may wait for an agent-start slot on its computer first
    // (`PtySpawnSpec.admission`), so the window opens at its confirmation — a
    // window opened at create could close before a queued resume had even run,
    // and a stale-resume failure would then go unrecognised. Opened on a refusal
    // too, so output suppression can never outlive it.
    const openSessionErrorWindow = (): void => {
      setTimeout(() => {
        const session = sessions.get(sessionId)
        if (session) {
          session.detector.checkingForSessionError = false
          // Safety net: a real stale resume exits within the window (the dead
          // overlay rides that exit), so a session still alive here did NOT fail
          // that way. Release output suppression unconditionally — it must never
          // outlive the startup window, or the terminal goes permanently blind
          // (records output but never displays it) until a tab-switch replay.
          session.suppressOutput = false
        }
      }, SESSION_ERROR_WINDOW_MS)
    }
    if (resuming) {
      if (spawnConfirmation)
        void spawnConfirmation.then(openSessionErrorWindow, openSessionErrorWindow)
      else openSessionErrorWindow()
    }

    opts.attach?.signal?.throwIfAborted()
    return { success: true }
  } catch (error) {
    releaseAdoption()
    const err = error as Error
    // A refusal, not a spawn failure: its message is the whole story.
    if (err instanceof ConversationInUseError) {
      recordDiagnosticEvent({
        level: 'warn',
        source: 'pty',
        event: 'pty.conversation_in_use',
        sessionId,
        taskId: taskIdFromSessionId(sessionId)
      })
      return { success: false, error: err.message, code: err.code }
    }
    if (opts.attach?.signal?.aborted) return { success: false, error: 'Attachment cancelled.' }
    const refusal = ptyReattachRefusal(err)
    if (refusal) {
      recordDiagnosticEvent({
        level: 'warn',
        source: 'pty',
        event: 'pty.orphan_adopt_failed',
        sessionId,
        taskId: taskIdFromSessionId(sessionId),
        message: err.message,
        payload: { refusal, computerId: opts.attach?.computerId ?? opts.computerId ?? null }
      })
      return { success: false, error: err.message, code: 'attach-refused', attachRefusal: refusal }
    }
    if (err instanceof SessionLedgerUnreadableError) {
      recordDiagnosticEvent({
        level: 'warn',
        source: 'pty',
        event: 'pty.session_ledger_unreadable',
        sessionId,
        taskId: taskIdFromSessionId(sessionId),
        message: err.message
      })
      return {
        success: false,
        error: err.message,
        code: err.code,
        ...(isComputerNotConnected(err.cause) ? { unavailable: 'computer-offline' as const } : {})
      }
    }
    recordDiagnosticEvent({
      level: 'error',
      source: 'pty',
      event: 'pty.create_failed',
      sessionId,
      taskId: taskIdFromSessionId(sessionId),
      message: err.message,
      payload: {
        stack: err.stack ?? null,
        launchStrategy: spawnAttempt?.hasPostSpawnCommand ? 'shell_exec' : 'direct_shell',
        shell: spawnAttempt?.shell ?? null,
        shellArgs: spawnAttempt?.shellArgs ?? null,
        cwd: cwd ?? null
      }
    })
    // A switch refusal is policy, not a spawn failure: let it reach the transport,
    // which answers it the same way as every other refusal (FORBIDDEN + its code).
    if (isHubSwitchedOffError(err)) throw err
    return {
      success: false,
      error: `${err.message} (shell=${spawnAttempt?.shell ?? '?'}, cwd=${cwd || '?'})`,
      ...(isComputerNotConnected(err) ? { unavailable: 'computer-offline' as const } : {})
    }
  } finally {
    if (!adoptionAccepted) releaseAdoption()
  }
}

/**
 * Submit a user-typed prompt to the PTY. Routes through the adapter's
 * `encodeSubmit` so per-mode wire-byte encoding (Kitty Shift+Enter for
 * claude-code, plain CR for shells, etc.) lives in one place.
 *
 * Single canonical entry for "fire prompt" — used by REST `/submit`, IPC
 * `pty:submit`, future MCP submit tool. Differs from `writePty`, which is raw.
 */
export function submitPty(sessionId: string, text: string): boolean | Promise<boolean> {
  const session = sessions.get(sessionId)
  if (!session) return false
  return writePty(sessionId, session.adapter.encodeSubmit(text))
}

/** Input held for a resuming agent is bounded: a runaway paste is cut, not kept. */
const HELD_INPUT_MAX_CHARS = 64 * 1024

function refuseHeldInput(session: PtySession): number {
  const pending = session.heldInput ?? []
  session.heldInput = undefined
  for (const write of pending) write.resolve(false)
  return pending.length
}

export function writePty(
  sessionId: string,
  data: string,
  writeId?: string
): boolean | Promise<boolean> {
  const session = sessions.get(sessionId)
  if (!session || session.exited || session.killRequested) return false

  // Its agent is being resumed in place: hold the input for the new process (the
  // dead one would swallow it).
  const pending = session.heldInput
  if (pending) {
    const held = pending.reduce((n, write) => n + write.data.length, 0)
    if (held + data.length > HELD_INPUT_MAX_CHARS) return false
    return new Promise<boolean>((resolve, reject) => {
      pending.push({ data, writeId, resolve, reject })
    })
  }

  // A session a computer runs (docs/direct-link.md): the computer analyses EVERY
  // write in one input buffer and reports the facts (`pty-input`), whichever path
  // brought it — a client's (direct or relayed, applied once by its id) or one the
  // hub makes itself (submitPty, automations, the CLI), which gets an id of its own.
  // Analysing here too would split one typed line across two buffers, and count a
  // retried keystroke twice.
  const handle = session.pty as unknown as PtyHandle
  if (handle.computerId !== undefined) {
    return handle.write(data, { writeId: writeId ?? `hub-${randomUUID()}` }) ?? true
  }

  // NOTE: writePty does NOT touch the idle-close clock. PTY input is a noisy
  // mix of real typing and terminal protocol the renderer writes back (focus/
  // cursor reports). The "user engaged" signal comes from the renderer's real
  // DOM events via `pty:touch`; the "agent blocked" signal comes from hooks.

  // Buffer input to detect commands. Mouse/focus reports are dropped and the
  // result is capped: the buffer resets only on submit-Enter, so a pane the
  // user hovers over but never submits in used to accumulate reports for the
  // life of the session — and every consumer (submitted-line emit,
  // `markSessionUserInput`, the `/status` scan) read that noise as typing.
  const { buffer, facts } = analyzePtyInput(
    session.inputBuffer,
    data,
    session.adapter.sessionIdCommand ?? DEFAULT_SESSION_ID_COMMAND
  )
  session.inputBuffer = buffer
  const watchConversationId = applyPtyInputFacts(sessionId, facts, data.length)

  ;(session.pty as unknown as PtyHandle).write(
    data,
    watchConversationId ? { watchConversationId: true } : undefined
  )
  return true
}

/**
 * Apply what a stdin write meant (`analyzePtyInput`) to the session's hub-side
 * state. Called for writes relayed through the hub (`writePty`) and for writes a
 * client sent straight to the computer, which reports their facts as a `pty-input`
 * event (docs/direct-link.md) — so attention, the turn tracker and a TUI's flip to
 * running behave the same on either path.
 *
 * Returns whether the session should start watching for its conversation id (the
 * caller tells an output-detecting owner with its write).
 */
export function applyPtyInputFacts(
  sessionId: string,
  facts: PtyInputFacts,
  bytes: number
): boolean {
  const session = sessions.get(sessionId)
  if (!session) return false

  // Observation only: the Esc key is the user's interrupt for claude-code (and
  // codex). Log as a precise anchor so we can correlate user keystrokes against
  // subsequent hook arrivals (or their absence). Pure passive — does NOT change
  // state.
  //
  // Matched via `isInterruptKey`, NOT "contains an ESC byte": with mouse
  // tracking on (every agent TUI enables it) the renderer writes an SGR mouse
  // report on each pointer move over the pane, and those outnumbered real Esc
  // presses 987:1 here — 55.7% of the whole diagnostics table was this one
  // event logging mouse movement.
  if (facts.esc) {
    recordDiagnosticEvent({
      level: 'info',
      source: 'pty',
      event: 'pty.user_esc_input',
      sessionId,
      taskId: session.taskId,
      message: 'esc-key-written',
      payload: {
        currentState: session.state,
        mode: session.mode,
        bytes
      }
    })
  }

  // On Enter: transition TUI to 'working' if adapter opts in. Submit-Enter
  // detection includes the kitty CSI-u encoding (see analyzePtyInput) — a bare
  // CR/LF check missed every typed submit once claude-code enabled the kitty
  // keyboard protocol, so markSessionUserInput never ran → needs_attention never
  // fired.
  if (facts.interrupt) session.lastInterruptInputAt = Date.now()

  const submittedLine = facts.submitted
  if (submittedLine === null) return false
  if (submittedLine.trim().length > 0) {
    // Notify turn-tracker subscribers: the just-submitted prompt.
    emitInputSubmit(sessionId, session.taskId, submittedLine)
    markSessionUserInput(sessionId)
    // Counterpart to task.attention_transition: proves the user-input mark
    // was set (and under which key) when a later running→idle checks it.
    recordDiagnosticEvent({
      level: 'info',
      source: 'pty',
      event: 'pty.user_input_marked',
      sessionId,
      taskId: session.taskId,
      message: 'submit-enter',
      payload: { mode: session.mode, bufferedChars: submittedLine.length }
    })
  }
  if (shouldFlipToRunningOnInput(session.adapter, session.state, submittedLine.trim().length)) {
    session.activity = 'working'
    session.lastOutputTime = Date.now() // reset idle timer from input submission
    session.pendingTransitionTrigger = {
      source: 'user-input',
      preview: submittedLine.slice(0, 200).replace(/\s+/g, ' ').trim()
    }
    transitionState(sessionId, 'running')
  }
  if (!facts.statusCommand) return false
  // An owner that detects output watches its own (told with this write).
  if (session.statusWatchTimeout) {
    clearTimeout(session.statusWatchTimeout)
    session.statusWatchTimeout = undefined
  }
  session.detector.watchConversationId()

  // Stop watching after timeout
  session.statusWatchTimeout = setTimeout(() => {
    if (session.detector.watchingConversationId) {
      session.detector.stopWatchingConversationId()
      session.statusWatchTimeout = undefined
    }
  }, CONVERSATION_ID_WATCH_TIMEOUT_MS)
  return true
}

export function resizePty(sessionId: string, cols: number, rows: number): boolean {
  const session = sessions.get(sessionId)
  if (!session) return false
  // Validate bounds to prevent crashes
  const safeCols = Math.max(1, Math.min(cols, 500))
  const safeRows = Math.max(1, Math.min(rows, 500))
  try {
    session.pty.resize(safeCols, safeRows)
  } catch (error) {
    // PTY fd may be invalid if process died — non-fatal
    recordDiagnosticEvent({
      level: 'warn',
      source: 'pty',
      event: 'pty.resize_failed',
      sessionId,
      taskId: taskIdFromSessionId(sessionId),
      message: (error as Error).message
    })
    return false
  }
  if (session.cols !== safeCols || session.rows !== safeRows) {
    session.cols = safeCols
    session.rows = safeRows
    session.replyMirror.resize(safeCols, safeRows)
    ptyEvents.emit('resize', sessionId, safeCols, safeRows)
  }
  return true
}

/** The session's terminal size now (spawn size, then the last resize); null = no
 *  such session. */
export function getPtySize(sessionId: string): { cols: number; rows: number } | null {
  const session = sessions.get(sessionId)
  return session ? { cols: session.cols, rows: session.rows } : null
}

/**
 * Ask a session's process to die and let its exit run the ONE exit path
 * (`finalizer`), so the renderer always sees `pty:exit` and the `dead` state.
 * The record stays registered until then: dropping it here would make the exit
 * handler disown the exit. False when no such session exists.
 */
export function killPty(sessionId: string): boolean {
  if (process.env.PLAYWRIGHT === '1' && ptyCreateCaptureOn)
    ptyKillCapturedSessionIds.push(sessionId)
  const session = sessions.get(sessionId)
  const taskId = taskIdFromSessionId(sessionId)
  if (session === undefined) {
    recordDiagnosticEvent({
      level: 'warn',
      source: 'pty',
      event: 'pty.kill_missing',
      sessionId,
      taskId
    })
    return false
  }
  recordDiagnosticEvent({ level: 'info', source: 'pty', event: 'pty.kill', sessionId, taskId })
  session.killRequested = true
  refuseHeldInput(session)
  stopSessionTimers(session)

  const endNow = (): void => session.finalizer?.(PTY_EXIT_KILLED_BY_HOST)
  try {
    session.pty.kill('SIGKILL')
  } catch {
    // Already gone (Windows reports no exit for a dead process): end it here.
    endNow()
    return true
  }
  // An exit that never arrives must not leave a zombie session behind.
  const killedProcess = session.pty
  const watchdog = setTimeout(() => {
    const still = sessions.get(sessionId)
    if (still !== session || still.pty !== killedProcess || still.exited) return
    endNow()
  }, KILL_FINALIZE_WATCHDOG_MS)
  watchdog.unref?.()
  return true
}

/** How long a release waits for a killed session to finish exiting. */
const KILL_AND_WAIT_MS = 5000

/**
 * Kill a session and wait until its exit is finalized (or `timeoutMs` passes):
 * resolves true once it is gone. `killPty` itself does not wait — a hand-off
 * must, so the next process never overlaps this one. Unknown id: true.
 */
export function killPtyAndWait(sessionId: string, timeoutMs = KILL_AND_WAIT_MS): Promise<boolean> {
  const session = sessions.get(sessionId)
  if (!session || session.exited) return Promise.resolve(true)
  return new Promise((resolve) => {
    const onExit = (exited: string): void => {
      if (exited !== sessionId) return
      done(true)
    }
    const timer = setTimeout(() => done(false), timeoutMs)
    timer.unref?.()
    function done(ok: boolean): void {
      clearTimeout(timer)
      ptyEvents.off('exit', onExit)
      resolve(ok)
    }
    ptyEvents.on('exit', onExit)
    killPty(sessionId)
  })
}

/** This side of the never-two-processes guard (`live-conversations.ts`). */
registerConversationHolder('terminal', {
  isLive: (taskId, conversationId) => {
    for (const s of sessions.values()) {
      if (s.taskId === taskId && s.conversationId === conversationId && !s.exited) return true
    }
    return false
  },
  release: async (taskId, conversationId) => {
    const ids = [...sessions.entries()]
      .filter(([, s]) => s.taskId === taskId && s.conversationId === conversationId && !s.exited)
      .map(([id]) => id)
    await Promise.all(ids.map((id) => killPtyAndWait(id)))
  },
  liveSessionId: (taskId, conversationId) => terminalSessionRunning(taskId, conversationId, ''),
  liveConversations: (taskId) => {
    const ids = new Set<string>()
    for (const s of sessions.values())
      if (s.taskId === taskId && s.conversationId && !s.exited) ids.add(s.conversationId)
    return [...ids]
  }
})

/**
 * The user revealed this session's tab: if its agent is still waiting for an
 * admission slot on its computer, start it next. Fire-and-forget; a no-op for a
 * session that already started, a local one, or an unknown id.
 */
export function prioritizePty(sessionId: string): void {
  if (!sessions.has(sessionId)) return
  getPtyBackend().prioritize?.(sessionId)
}

/** Registered — INCLUDING an exited session's ~100ms drain window (state
 *  'dead'), which follow streams rely on to receive trailing output. Anything
 *  deciding whether to write, respawn or wait must use {@link hasLivePty}. */
export function hasPty(sessionId: string): boolean {
  return sessions.has(sessionId)
}

/** Registered, its process not exited and not asked to die. During the post-exit
 *  drain window a session is still in the map but dead, and a killed one is dying:
 *  a write there is lost, and treating it as alive skips the respawn that should
 *  replace it. */
export function hasLivePty(sessionId: string): boolean {
  const session = sessions.get(sessionId)
  return !!session && !session.exited && !session.killRequested
}

/** Find the live session a hook event is about. Used by the agent-hook REST
 *  handler to drive state transitions. `tabId` (the hook context names the
 *  agent's own tab) picks exactly that tab's session — two tabs of one mode
 *  each get their own events. Without it: the task's MAIN tab session of that
 *  mode, else any session of it. Returns null if no session matches. */
export function findSessionByTaskIdAndMode(
  taskId: string,
  mode: AgentId,
  tabId?: string
): string | null {
  let main: string | null = null
  let fallback: string | null = null
  for (const [sessionId, session] of sessions) {
    if (session.taskId !== taskId || session.mode !== mode) continue
    const tab = resolveTabRowId(sessionId)
    if (tabId) {
      if (tab === tabId) return sessionId
      continue
    }
    if (isMainTabSession(sessionId)) main ??= sessionId
    fallback ??= sessionId
  }
  return main ?? fallback
}

/** The OTHER live terminal session of `taskId` running `conversationId`, if any. */
function terminalSessionRunning(
  taskId: string,
  conversationId: string,
  exceptSessionId: string
): string | null {
  for (const [id, s] of sessions) {
    if (id === exceptSessionId || s.taskId !== taskId) continue
    if (s.conversationId === conversationId && !s.exited && !s.killRequested) return id
  }
  return null
}

/** External entry point for hook-driven state transitions. Tags the
 *  diagnostic trigger as `hook:<event>` so emit logs distinguish hook
 *  signals from regex / silence-timer paths. Also refreshes `lastOutputTime`
 *  — any hook firing is proof the agent is alive, so the silence-timer
 *  fail-safe should re-arm. No-op if session is gone. */
export function transitionStateFromHook(
  sessionId: string,
  newState: TerminalState,
  hookEvent: string
): boolean {
  const session = sessions.get(sessionId)
  if (!session) return false
  session.lastOutputTime = Date.now()
  session.pendingTransitionTrigger = { source: `hook:${hookEvent}` }
  transitionState(sessionId, newState)
  return true
}

/** Refresh the silence-timer clock for a session WITHOUT changing state.
 *  Used by hook events that prove activity but don't carry a state-transition
 *  semantic (e.g. PostToolUse, SubagentStop, PreCompact for claude-code).
 *  No-op if session is gone. Returns whether the refresh landed. */
export function markSessionActiveFromHook(sessionId: string): boolean {
  const session = sessions.get(sessionId)
  if (!session) return false
  session.lastOutputTime = Date.now()
  return true
}

/**
 * The session's current pty when ITS owner holds the only scrollback (a computer
 * running the output pipeline): buffer reads go there. Null = this side buffers.
 */
function outputOwner(session: PtySession): PtyHandle | null {
  const handle = session.pty as unknown as PtyHandle
  return handle.ownsOutput === true && handle.getReplay ? handle : null
}

/**
 * Where a client can reach this session directly (docs/direct-link.md): the
 * computer running it, and whether that computer holds its only scrollback. A
 * session whose output the hub buffers (`direct: false`) has nothing to read there.
 * Null: no such session, or one this hub runs without a computer.
 */
export function getPtyDirectTarget(
  sessionId: string
): { computerId: string; direct: boolean; taskId: string } | null {
  const session = sessions.get(sessionId)
  if (!session) return null
  const handle = session.pty as unknown as PtyHandle
  if (!handle.computerId) return null
  return {
    computerId: handle.computerId,
    direct: outputOwner(session) !== null,
    taskId: session.taskId
  }
}

export { PtyOutputUnavailableError }

/** Replay from the owner; unavailable (never a hang or a raw transport error) while away. */
async function ownerReplay(
  session: PtySession,
  owner: PtyHandle,
  afterSeq: number
): Promise<BufferSinceResult> {
  if (session.outputUnavailable) throw new PtyOutputUnavailableError(session.sessionId)
  try {
    return await owner.getReplay!(afterSeq)
  } catch (err) {
    throw new PtyOutputUnavailableError(session.sessionId, err)
  }
}

/** The full scrollback, ready to replay into a fresh terminal. */
export async function getBuffer(sessionId: string): Promise<string | null> {
  const session = sessions.get(sessionId)
  if (!session) return null
  const owner = outputOwner(session)
  if (!owner) return session.buffer.toString()
  const { chunks, prelude } = await ownerReplay(session, owner, -1)
  return prelude + chunks.map((c) => c.data).join('')
}

export async function clearBuffer(sessionId: string): Promise<{
  success: boolean
  clearedSeq: number | null
}> {
  const session = sessions.get(sessionId)
  if (!session) return { success: false, clearedSeq: null }
  const owner = outputOwner(session)
  if (owner?.clearOutput) {
    if (session.outputUnavailable) throw new PtyOutputUnavailableError(sessionId)
    const { clearedSeq } = await owner.clearOutput()
    return { success: true, clearedSeq }
  }
  const clearedSeq = session.buffer.getCurrentSeq()
  session.buffer.clear()
  return { success: true, clearedSeq }
}

export async function getBufferSince(
  sessionId: string,
  afterSeq: number
): Promise<BufferSinceResult | null> {
  const session = sessions.get(sessionId)
  if (!session) return null
  const owner = outputOwner(session)
  if (owner) return ownerReplay(session, owner, afterSeq)
  const { chunks, prelude } = session.buffer.getReplaySince(afterSeq)
  return {
    chunks,
    currentSeq: session.buffer.getCurrentSeq(),
    prelude
  }
}

/** Injected by composition root (apps/app) to surface tab id + label per
 *  session without pty-manager touching the `terminal_tabs` table (owned by
 *  the task-terminals package). */
type PtyEnricher = (raw: PtyInfo[]) => PtyInfo[] | Promise<PtyInfo[]>
let ptyEnricher: PtyEnricher | null = null

export function setPtyEnricher(fn: PtyEnricher | null): void {
  ptyEnricher = fn
}

export async function listPtys(): Promise<PtyInfo[]> {
  const raw: PtyInfo[] = []
  for (const [sessionId, session] of sessions) {
    raw.push({
      sessionId,
      taskId: session.taskId,
      // Resolve via the identity seam (correct for opaque ids); the enricher
      // then only needs to attach the label. Was '' + enricher sessionId-split.
      tabId: resolveTabRowId(sessionId),
      label: null,
      lastOutputTime: session.lastOutputTime,
      createdAt: session.createdAt,
      mode: session.mode,
      state: session.state,
      backgroundJobs: session.backgroundJobs ?? 0,
      ...(session.backgroundServers?.length
        ? { backgroundServers: session.backgroundServers.map(copyBackgroundServer) }
        : {}),
      ...(session.backgroundMonitors ? { backgroundMonitors: session.backgroundMonitors } : {}),
      ...(session.backgroundSubagents ? { backgroundSubagents: session.backgroundSubagents } : {}),
      ...(session.waitingOn ? { waitingOn: structuredClone(session.waitingOn) } : {}),
      ...(session.awaitingUser ? { awaitingUser: true } : {})
    })
  }
  return ptyEnricher ? await ptyEnricher(raw) : raw
}

/**
 * Returns a map of sessionId → PID for all alive sessions. Used for stats polling.
 *
 * Sessions whose pid is not yet known are omitted rather than reported as 0 — a
 * caller sampling per-process stats would otherwise attribute someone else's
 * numbers, or nothing at all, to this session.
 */
export function getPtyPids(): Map<string, number> {
  const pids = new Map<string, number>()
  for (const [sessionId, session] of sessions) {
    if (session.state === 'dead') continue
    const pid = session.pty.pid
    if (typeof pid === 'number' && pid > 0) pids.set(sessionId, pid)
  }
  return pids
}

export function getState(sessionId: string): TerminalState | null {
  const session = sessions.get(sessionId)
  return session?.state ?? null
}

/** The agent mode a session runs (`claude-code`, `codex`, `terminal` …); null: no such session. */
export function getPtyMode(sessionId: string): string | null {
  return sessions.get(sessionId)?.mode ?? null
}

/**
 * Send a running session's events to another window from now on (the floating
 * global agent panel detaching / reattaching). False for an unknown session.
 */
export function redirectSessionWindow(sessionId: string, newWin: PtySessionWindow): boolean {
  const record = sessions.get(sessionId)
  if (record === undefined) return false
  record.win = newWin
  return true
}

function stopSessionTimers(session: PtySession): void {
  if (session.statusWatchTimeout) {
    clearTimeout(session.statusWatchTimeout)
    session.statusWatchTimeout = undefined
  }
  if (session.sessionIdAutoDetectTimer) {
    clearTimeout(session.sessionIdAutoDetectTimer)
    session.sessionIdAutoDetectTimer = undefined
  }
  if (session.hibernateTimer) {
    clearTimeout(session.hibernateTimer)
    session.hibernateTimer = undefined
  }
  stopTitlePolling(session)
}

function shutdownPtySession(
  session: PtySession,
  opts: Required<PtyShutdownOptions>
): Promise<{
  id: string
  exited: boolean
  killed: boolean
  timedOut: boolean
  errors: PtyShutdownResult['errors']
}> {
  return new Promise((resolve) => {
    const id = session.sessionId
    const errors: PtyShutdownResult['errors'] = []
    let settled = false
    let killed = false
    let termTimer: ReturnType<typeof setTimeout> | null = null
    let hardTimer: ReturnType<typeof setTimeout> | null = null

    const recordError = (phase: string, err: unknown): void => {
      errors.push({ id, phase, message: toErrorMessage(err) })
    }
    const cleanup = (): void => {
      if (termTimer) clearTimeout(termTimer)
      if (hardTimer) clearTimeout(hardTimer)
      session.shutdownWaiters?.delete(onExit)
    }
    const settle = (timedOut: boolean): void => {
      if (settled) return
      settled = true
      cleanup()
      if (timedOut) {
        try {
          session.finalizer?.(-1)
        } catch (err) {
          recordError('finalize', err)
        }
      }
      resolve({ id, exited: !timedOut, killed, timedOut, errors })
    }
    const onExit = (): void => settle(false)

    if (!sessions.has(id) || session.state === 'dead') {
      resolve({ id, exited: true, killed: false, timedOut: false, errors })
      return
    }

    stopSessionTimers(session)
    if (!session.shutdownWaiters) session.shutdownWaiters = new Set()
    session.shutdownWaiters.add(onExit)

    try {
      session.pty.kill('SIGTERM')
    } catch (err) {
      recordError('sigterm', err)
    }

    termTimer = setTimeout(() => {
      killed = true
      try {
        session.pty.kill('SIGKILL')
      } catch (err) {
        recordError('sigkill', err)
      }
    }, opts.termGraceMs)
    termTimer.unref?.()

    hardTimer = setTimeout(() => settle(true), opts.hardTimeoutMs)
    hardTimer.unref?.()
  })
}

export async function shutdownAllPtys(
  options: PtyShutdownOptions = {}
): Promise<PtyShutdownResult> {
  setShuttingDown(true)
  const opts: Required<PtyShutdownOptions> = {
    termGraceMs: options.termGraceMs ?? DEFAULT_SHUTDOWN_TERM_GRACE_MS,
    hardTimeoutMs: options.hardTimeoutMs ?? DEFAULT_SHUTDOWN_HARD_TIMEOUT_MS
  }
  const targets = Array.from(sessions.values())
  const results = await Promise.all(targets.map((session) => shutdownPtySession(session, opts)))
  return {
    total: results.length,
    exited: results.filter((r) => r.exited).length,
    killed: results.filter((r) => r.killed).length,
    timedOut: results.filter((r) => r.timedOut).length,
    errors: results.flatMap((r) => r.errors)
  }
}

export function killAllPtys(): void {
  for (const [taskId] of sessions) {
    killPty(taskId)
  }
}

/** Broadcast a respawn request for a task to the renderer. The renderer decides
 *  whether any mounted TaskDetailPage should act (e.g. main tab PTY no longer
 *  exists and AI mode is configured). Matches the pty:exit IPC dispatch pattern. */
export function broadcastRespawnRequest(taskId: string): void {
  ptyEvents.emit('respawn-suggested', taskId)
  broadcastPtyEvent('pty:respawn-suggested', taskId)
  recordDiagnosticEvent({
    level: 'info',
    source: 'pty',
    event: 'pty.respawn_suggested',
    sessionId: taskId,
    taskId
  })
}

/** Pending ensure-alive ack waiters, keyed by per-call reqId. Each REST call
 *  gets its own reqId so the renderer can dedupe stale retries (race between
 *  ack send and retry interval firing) without affecting concurrent calls.
 *  Ack payload: 'ok' | 'already-alive' | 'error'. */
let nextEnsureAliveReqId = 1
const pendingEnsureAliveAcks = new Map<number, (result: 'ok' | 'already-alive' | 'error') => void>()

/** Resolve a pending ensure-alive waiter by reqId. Shared by the legacy
 *  `pty:ensure-alive:ack` IPC and the tRPC `pty.ackEnsureAlive` mutation
 *  (dual-emit) — both feed the same `pendingEnsureAliveAcks` map. */
export function ackEnsureAlive(reqId: number, result: 'ok' | 'already-alive' | 'error'): void {
  const resolve = pendingEnsureAliveAcks.get(reqId)
  if (!resolve) return
  pendingEnsureAliveAcks.delete(reqId)
  resolve(result)
}

onPtyHostBus(
  'pty:ensure-alive:ack',
  (_e, reqId: number, result: 'ok' | 'already-alive' | 'error') => ackEnsureAlive(reqId, result)
)

const ENSURE_ALIVE_RETRY_MS = 250

export type EnsureAliveResult = 'ok' | 'already-alive' | 'error' | 'no-window' | 'timeout'

/** Ensure a task's main PTY is alive.
 *  - force=true: kill + respawn regardless of liveness (used by `slay pty respawn`).
 *  - force=false: no-op if alive, else mount + spawn (used by `slay pty start`,
 *    `slay tasks open --start`, and auto-start in write/submit).
 *
 *  Awaits the renderer's ack to confirm a TaskDetailPage actually handled it.
 *  Retries the broadcast on an interval so a freshly-mounted TaskDetailPage
 *  (e.g. just opened via `app:open-task`) still catches the request after its
 *  useEffect attaches the listener. */
export function requestEnsureAlive(
  taskId: string,
  opts: { force: boolean; timeoutMs: number }
): Promise<EnsureAliveResult> {
  // Any live window from the host bridge (the hub's is a stub — the request and
  // its ack flow over tRPC). Splash window uses a `data:` URL — exclude it.
  const liveWindow =
    getPtyHostBridge()
      .getAllWindows()
      .find((w) => !w.isDestroyed() && !w.webContents.getURL().startsWith('data:')) ?? null
  if (!liveWindow) return Promise.resolve('no-window')
  // Note: callers should pre-check liveness (the main sessionId convention
  // lives in the renderer, e.g. `${taskId}:${taskId}` — see TaskDetailPage's
  // getMainSessionId). The renderer-side handler will ack 'already-alive' if
  // it observes a live session at receive time.
  recordDiagnosticEvent({
    level: 'info',
    source: 'pty',
    event: opts.force ? 'pty.respawn_forced' : 'pty.ensure_alive',
    sessionId: taskId,
    taskId
  })
  const reqId = nextEnsureAliveReqId++
  return new Promise((resolve) => {
    let resolved = false
    const finish = (r: EnsureAliveResult): void => {
      if (resolved) return
      resolved = true
      clearInterval(retry)
      clearTimeout(timer)
      pendingEnsureAliveAcks.delete(reqId)
      resolve(r)
    }
    pendingEnsureAliveAcks.set(reqId, (result) => finish(result))
    const send = (): void => {
      if (liveWindow.isDestroyed()) {
        finish('timeout')
        return
      }
      // tRPC mirror — re-emitted on every retry (NOT just once) so a renderer
      // that subscribes to `pty.onEnsureAlive` AFTER the first tick (e.g. a
      // TaskDetailPage still mounting from a just-fired `open-task`) still
      // catches the request. The renderer dedupes by reqId, so re-emits are
      // idempotent. Load-bearing under the side-car cutover, where the IPC
      // `webContents.send` below targets a no-op stub window (output + ack now
      // flow exclusively over tRPC: ptyEvents + the pty.ackEnsureAlive mutation).
      ptyEvents.emit('ensure-alive', taskId, reqId, opts.force)
      try {
        liveWindow.webContents.send('pty:ensure-alive', taskId, reqId, opts.force)
      } catch {
        // window destroyed mid-send — let timeout catch it
      }
    }
    send()
    const retry = setInterval(send, ENSURE_ALIVE_RETRY_MS)
    const timer = setTimeout(() => finish('timeout'), opts.timeoutMs)
  })
}

/** Single invariant entry point for "task reached a terminal status". Called from
 *  every status-write path (updateTask via runtimeAdapter, integrations sync/pull,
 *  bulk remap, project automation). Add new side-effects here, not at call sites. */
export function onTaskReachedTerminal(taskId: string): void {
  killPtysByTaskId(taskId)
  localChatRuntime()?.killByTaskId(taskId)
}

export function killPtysByTaskId(taskId: string): void {
  const toKill = [...sessions.entries()]
    .filter(([, session]) => session.taskId === taskId)
    .map(([sessionId]) => sessionId)
  for (const sessionId of toKill) {
    killPty(sessionId)
  }
}
