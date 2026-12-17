/**
 * Hub-side exec proxies — routing backends that forward OS-level exec work (ptys,
 * chat agents, child processes, git/fs worktree ops) to a computer over the computer
 * gateway. A computer is REQUIRED; see the next paragraph.
 *
 * ── Computers run the agents ────────────────────────────────────────────────────
 * There is NO in-process fallback: an unresolved computer raises
 * {@link NoComputerAvailableError} rather than silently executing on the hub. The old
 * fallback made "which machine ran this?" an invisible property of DB state — a
 * task with nothing bound looked identical to one deliberately pinned local, and a
 * chat agent could land on a different machine than its own worktree.
 *
 * This rests on `gateway.listUsableComputers()` (authenticated + inside the heartbeat
 * window) being the single presence authority. An earlier attempt at this
 * enforcement failed because it resolved through signals that lie — a DB row that
 * survives a computer which never connected, a socket map wiped on restart, a cache
 * that can name a dead computer.
 *
 * One category is hub-local by DESIGN, not by fallback, and must never route:
 * HUB-STORAGE fs ops (`hubPathExists` / `removeArtifactDir` — artifacts live under the hub's own
 * `<ROOT>/storage`, a path that does not exist on a computer).
 *
 * These are drop-in replacements for the terminal/processes/task exec backends:
 * `spawn(spec)` is served by a remote handle whose data/exit stream is demuxed
 * from the shared gateway event bus and whose write/resize/kill translate to
 * hub → computer requests.
 *
 * ── Seam types (wave-2B reconciliation) ───────────────────────────────────
 * The consumed backend contracts are imported from the REAL seams they mirror,
 * not re-declared here: `PtyBackend`/`PtyHandle`/`PtySpawnSpec` from
 * `@slayzone/terminal/server`, `ProcessBackend`/`ProcHandle`/`ProcSpawnSpec`
 * from `@slayzone/processes/server`, `WorktreeExecAdapters` from
 * `@slayzone/task/server`, and the gateway surface (`RoutingGateway`, a `Pick`
 * of `HubComputerGateway`) from this package. The two remoting divergences the
 * earlier dark landing flagged are now resolved at their source:
 *   1. The gateway emits `proc.data`/`proc.exit` (added to `ComputerGatewayEvents`).
 *   2. `WorktreeExecAdapters.pathExists`/`removeArtifactDir` were widened to
 *      `boolean | Promise<boolean>` / `void | Promise<void>` so a remote
 *      (async) impl is valid alongside the sync local default.
 *
 * @module computer/server/exec-proxies
 */

import { randomUUID } from 'node:crypto'
import {
  awaitPtyOperation,
  type PtyAdoptionLease,
  WarmPoolFullError
} from '@slayzone/terminal/pty-backend'
import type { ProcessBackend, ProcHandle, ProcSpawnSpec } from '@slayzone/processes/server'
import type { LocalWorkspaceFs, WorkspaceFsAdapters } from '@slayzone/file-editor/server'
import type { WorktreeExecAdapters } from '@slayzone/task/server'
import type {
  BackgroundJobQuery,
  ChatBackend,
  ChatProcHandle,
  ChatSpawnError,
  ChatSpawnFailureCode,
  ChatSpawnSpec,
  ChatWriteError,
  ChatWriteFailureCode,
  ChatWriteOptions,
  PtyBackend,
  PtyReattachRefusal,
  PtyDetectionSpec,
  PtyHandle,
  PtyInputFacts,
  PtySignal,
  PtySpawnConfirmation,
  PtySpawnSpec,
  PtyWriteOptions,
  UntrackedPtySession
} from '@slayzone/terminal/server'
import {
  procStatsResultSchema,
  ptyRelayResultSchema,
  ptyClearBufferResultSchema,
  ptyGetReplayResultSchema,
  type PtyDetectedSnapshot,
  PTY_SIGNAL_EVENT_NAME,
  PTY_INPUT_EVENT_NAME,
  ptyInputPayloadSchema,
  ptySignalPayloadSchema,
  ComputerTransportErrorCodes,
  fsCopyInResultSchema,
  fsDiscoverReposResultSchema,
  projectResolvePathResultSchema,
  projectSetPathResultSchema,
  fsGitStatusResultSchema,
  fsListAllFilesResultSchema,
  fsListDirResultSchema,
  fsListRootsResultSchema,
  fsMkdirResultSchema,
  fsOkResultSchema,
  fsPathExistsResultSchema,
  fsReadDirResultSchema,
  fsReadFileResultSchema,
  fsWriteFileResultSchema,
  fsReadBytesResultSchema,
  fsErrnoErrorDataSchema,
  fsSearchFilesResultSchema,
  gitGetCurrentBranchResultSchema,
  gitIsGitRepoResultSchema,
  gitRemoveWorktreeResultSchema,
  gitRunWorktreeSetupScriptResultSchema,
  HubToComputerMethods,
  pickHubPtyEnv,
  procGetBufferSinceResultSchema,
  procListResultSchema,
  ProcRefusalReasons,
  procSpawnResultSchema,
  procWriteResultSchema,
  ptyGetBufferSinceResultSchema,
  ptyListResultSchema,
  ptySpawnResultSchema,
  ptyWarmAdoptResultSchema,
  ptyAdoptResultSchema,
  ptyKillResultSchema,
  ptyWarmListResultSchema,
  ptyBackgroundJobsResultSchema,
  ptyDoctorResultSchema,
  ptyCliVersionResultSchema,
  ptyWarmSpawnResultSchema,
  computerSetAllowedRootsResultSchema,
  isCwdMissingError,
  isProjectNotPlacedError,
  isWarmPoolFullError
} from '../shared/frames'
import { RpcDisposedError, RpcError, RpcTimeoutError } from '../shared/rpc'
import { isComputerFrameTooLarge } from '@slayzone/platform/computer-frame-limit'
import { recordDiagnosticEvent } from '@slayzone/diagnostics/server'
import { runAsSecurityActor } from '@slayzone/platform/security-log'
import { currentPathScope, runInPathScope } from '@slayzone/platform/path-scope'
import { ComputerUpdatePendingError, type HubComputerGateway } from './hub-gateway'
import {
  joinDetachController,
  toSessionList,
  type DetachableEntry,
  type ListedSession,
  type OwnerGoneProbe
} from './detach-controller'
export type { OwnerGoneProbe } from './detach-controller'

// ===========================================================================
// Gateway surface
// ===========================================================================

/**
 * The slice of the computer hub gateway the routing backends consume: addressed
 * request/notify, the demux event bus, and the connected-computer roster. A `Pick`
 * of the real `HubComputerGateway` (not a re-declared mirror) so it can never
 * drift from the gateway the composition root injects.
 *
 * `listComputers` is here for the detach controller's epoch baseline: the chat
 * backend builds its routing backend at SPAWN time, long after the computer
 * connected, so a controller that learned epochs only from `computer-connected`
 * events would have no baseline for exactly those sessions and would finalize
 * them on the first disconnect. Reading the roster at construction closes that.
 */
export type RoutingGateway = Pick<HubComputerGateway, 'request' | 'events' | 'listComputers'>

/**
 * A process kill waits on the computer until the tree is gone: up to its SIGTERM
 * grace (2s) plus SIGKILL settling and the `ps` / `pgrep` probes. Generous, so a
 * slow box still gets the verdict rather than a timeout.
 */
const PROC_KILL_TIMEOUT_MS = 20_000

// ===========================================================================
// Internal helpers
// ===========================================================================

/** Disposable returned by event-registration methods (mirrors node-pty IEvent). */
interface ExecDisposable {
  dispose: () => void
}

/**
 * Terminal exit payload streamed by the routing pty handle. Wider than the
 * terminal seam's `onExit` param (`{ exitCode: number; signal?: number }`):
 * a remote computer can report a null exit code (signal death) and a string
 * signal (`computer-lost` / `computer-disconnected`). The handle stays assignable
 * to the terminal `PtyHandle` because `onExit` is a method (bivariant params);
 * pty-manager only reads `exitCode`, so the extra breadth is lossless there.
 */
export interface PtyExitEvent {
  exitCode: number | null
  signal?: number | string
  /** Lifecycle cause: the computer's own (`startup-timeout`) or a transport outcome. */
  reason?: string
  /** The computer's own words for `reason` — its refusal message on `spawn-failed`. */
  detail?: string
}

/**
 * Emitter that buffers emissions until the first listener attaches (then flushes
 * to it and stops buffering). Bridges the race where a remote data/exit frame
 * can arrive before the consumer has called `onData`/`onExit`.
 */
/**
 * Seq-gap recovery for a routed output stream (pty output, process stdout): the
 * state both `drain`s share, and the one rule for when a gap may be SKIPPED.
 *
 * A gap is skipped only on proof the frames are gone: the computer ANSWERED a
 * backfill for this position without them (evicted from its ring buffer, never
 * sent). Not while that backfill is still in flight — a frame arriving meanwhile
 * parks — and not when the request failed (timeout, link blip): that says nothing
 * about the frames, so it is retried with backoff, up to
 * {@link BACKFILL_MAX_ATTEMPTS} unanswered tries (then skipped: a visible gap
 * beats a permanent stall). Skipping used to happen on both, dropping output the
 * computer still held.
 */
interface SeqGapState {
  lastSeq: number
  pending: Map<number, string>
  backfilledAt: number | null
  /** A backfill request is out: its reply decides, nothing skips meanwhile. */
  backfilling: boolean
  /** Unanswered backfills at the current position. */
  backfillFailures: number
  backfillRetry: ReturnType<typeof setTimeout> | null
  disposed: boolean
  /** Computer unreachable: a failed backfill then waits for the reattach's own one. */
  detached: boolean
}

/** Output lost for good: the seqs `fromSeq..toSeq` (inclusive) never reached the hub. */
export interface OutputGap {
  fromSeq: number
  toSeq: number
}

const BACKFILL_MAX_ATTEMPTS = 5
const BACKFILL_RETRY_BASE_MS = 200

const seqGapInit = (): Omit<SeqGapState, 'disposed' | 'detached'> => ({
  lastSeq: -1,
  pending: new Map(),
  backfilledAt: null,
  backfilling: false,
  backfillFailures: 0,
  backfillRetry: null
})

/** What `drain` does about a gap it cannot fill from `pending`. */
function seqGapNext(entry: SeqGapState): 'wait' | 'skip' | 'backfill' {
  if (entry.backfilling) return 'wait'
  if (entry.backfilledAt === entry.lastSeq) return 'skip'
  entry.backfilledAt = entry.lastSeq
  return 'backfill'
}

/**
 * Settle a backfill: `answered` = the computer replied (its frames are merged).
 * An unanswered one re-arms the position and retries after a backoff (`redrain`).
 */
function seqGapSettle(entry: SeqGapState, answered: boolean, redrain: () => void): void {
  entry.backfilling = false
  if (entry.backfillRetry) clearTimeout(entry.backfillRetry)
  entry.backfillRetry = null
  if (entry.disposed) return
  if (!answered && entry.detached) {
    // The link is down: reattaching backfills this position afresh (`resume`).
    entry.backfilledAt = null
    return
  }
  if (answered) {
    entry.backfillFailures = 0
  } else if (++entry.backfillFailures < BACKFILL_MAX_ATTEMPTS) {
    entry.backfilledAt = null
    const delay = BACKFILL_RETRY_BASE_MS * 2 ** (entry.backfillFailures - 1)
    const timer = setTimeout(() => {
      entry.backfillRetry = null
      if (!entry.disposed) redrain()
    }, delay)
    timer.unref?.()
    entry.backfillRetry = timer
    return
  } else {
    // Out of tries: the latch stays at this position, so the drain below skips.
    entry.backfillFailures = 0
  }
  redrain()
}

/** Skip an unrecoverable gap up to the lowest parked seq; the lost range, if any. */
function seqGapSkip(entry: SeqGapState): OutputGap | null {
  const lowest = Math.min(...entry.pending.keys())
  if (lowest <= entry.lastSeq + 1) return null
  const gap = { fromSeq: entry.lastSeq + 1, toSeq: lowest - 1 }
  entry.lastSeq = lowest - 1
  return gap
}

/**
 * The caller handles delivery failures. Also record frame-limit refusals to
 * diagnose oversize writes without logging the user's input.
 */
function reportWriteRefused(
  computerId: string,
  sessionId: string,
  chars: number,
  err: unknown
): void {
  if (!isComputerFrameTooLarge(err)) return
  try {
    recordDiagnosticEvent({
      level: 'warn',
      source: 'pty',
      event: 'computer.pty_write_too_large',
      message: `pty ${sessionId} on computer ${computerId}: a ${chars}-char write was refused (${err.message})`,
      payload: { computerId, sessionId, chars }
    })
  } catch {
    // Diagnostics are best-effort.
  }
}

/** One diagnostic per lost range: output the hub can never show. */
function reportOutputGap(
  kind: 'pty' | 'process',
  computerId: string,
  sessionId: string,
  gap: OutputGap
): void {
  try {
    recordDiagnosticEvent({
      level: 'warn',
      source: kind === 'pty' ? 'pty' : 'main',
      event: 'computer.output_gap',
      message: `${kind} ${sessionId} on computer ${computerId}: output seq ${gap.fromSeq}–${gap.toSeq} is lost (the computer no longer holds it)`,
      payload: { computerId, sessionId, kind, ...gap }
    })
  } catch {
    // Diagnostics are best-effort; delivery goes on.
  }
}

class BufferingEmitter<T> {
  private readonly listeners = new Set<(value: T) => void>()
  private buffer: T[] | null = []

  emit(value: T): void {
    if (this.listeners.size > 0) {
      for (const listener of [...this.listeners]) listener(value)
    } else if (this.buffer) {
      this.buffer.push(value)
    }
  }

  on(listener: (value: T) => void): ExecDisposable {
    this.listeners.add(listener)
    if (this.buffer && this.buffer.length > 0) {
      const pending = this.buffer
      this.buffer = null
      for (const value of pending) listener(value)
    } else {
      // Once any listener exists, stop buffering (keep any not-yet-flushed
      // single exit event intact for a late onExit — see finalize* below).
      if (this.buffer && this.buffer.length === 0) this.buffer = null
    }
    return { dispose: () => this.listeners.delete(listener) }
  }
}

/**
 * A one-shot signal every subscriber sees, however late it subscribes — for
 * "the process started" / "the start failed", which several parties await at
 * different times (unlike {@link BufferingEmitter}, which replays to the FIRST only).
 */
class Latch<T> {
  private readonly listeners = new Set<(value: T) => void>()
  private fired: { value: T } | null = null

  fire(value: T): void {
    if (this.fired) return
    this.fired = { value }
    for (const listener of [...this.listeners]) listener(value)
    this.listeners.clear()
  }

  on(listener: (value: T) => void): ExecDisposable {
    if (this.fired) {
      listener(this.fired.value)
      return { dispose: () => undefined }
    }
    this.listeners.add(listener)
    return { dispose: () => this.listeners.delete(listener) }
  }
}

const sessionKey = (computerId: string, sessionId: string): string => `${computerId}:${sessionId}`

/**
 * Did this request fail because the CONNECTION went away, rather than because the
 * computer answered with a refusal?
 *
 * The distinction is the whole point. A refusal is the computer's verdict. A lost
 * connection is no verdict at all: the request may have run, may be running, or
 * may never have arrived — and treating it as a failure is how a dropped socket
 * used to turn a batch of healthy agents into "Process exited with code -1".
 * `unknownComputer` is the gateway's own answer for a computer it has no socket
 * for (the computer never raises it for a spawn).
 */
function isConnectionLoss(err: unknown): boolean {
  if (err instanceof RpcDisposedError) return true
  return err instanceof RpcError && err.code === ComputerTransportErrorCodes.unknownComputer
}

/** A refusal's own words, carried with the exit so the user sees WHY it failed. */
const errorMessage = (err: unknown): string => (err instanceof Error ? err.message : String(err))

const noop = (): void => {
  // Shared rejection sink for the fire-and-forget gateway calls below (write,
  // resize, kill, …). Each is a best-effort nudge at a session that may already
  // be gone; nothing waits on the reply and the authoritative teardown arrives
  // as an exit/close frame regardless. Swallowing here is what keeps a
  // disconnected computer from raising an unhandled rejection in the hub.
}

/**
 * Raised when exec work has no computer to go to.
 *
 * Computers run the agents — there is no in-process spawn path — so an unresolved
 * computer is a hard, visible failure rather than a silent degradation to the hub.
 * The message is user-facing: it says what to do, because the only fix is to
 * enroll or connect a computer.
 */
export class NoComputerAvailableError extends Error {
  constructor(readonly what: string) {
    super(
      `No computer available to run ${what}. Agents, terminals and git work all run on computers — ` +
        `enroll one (Settings → Computers) or wait for the local computer to reconnect.`
    )
    this.name = 'NoComputerAvailableError'
  }
}

/**
 * What a request to a computer is FOR (T-19): the task or agent session it works on,
 * or `null` when a caller names a computer directly with nothing behind it (the
 * directory picker, the file editor) — then it is that caller's own request.
 */
export type ComputerWork = {
  readonly kind: 'task' | 'session'
  readonly id: string
} | null

/**
 * Asked before every request that starts work on, or reads from, a computer: a spawn,
 * a warm adopt, git work for a task, a filesystem read or write. Throws to refuse,
 * and then nothing reaches the computer. The hub decides (a computer works only for
 * its owner — transport `computer-access.ts`); absent, nothing is asked, which is the
 * hub without login (the desktop app's) and every test that predates it.
 */
export type ComputerWorkGate = (computerId: string, work: ComputerWork) => Promise<void>

/**
 * The work a spawn is for: its session (`<taskId>:<tabId>`) — the tab's one owner, so
 * a shared task's member runs it on their own computer and the task's creator on
 * theirs (T-100), whoever (or nothing) asks. Any other key: its task.
 */
function spawnWork(spec: { sessionId: string; taskId: string }): ComputerWork {
  return spec.sessionId.startsWith(`${spec.taskId}:`)
    ? { kind: 'session', id: spec.sessionId }
    : { kind: 'task', id: spec.taskId }
}

// ===========================================================================
// Detach / reattach across a dropped computer connection: ./detach-controller.ts
// ===========================================================================

// ===========================================================================
// Routing pty backend
// ===========================================================================

export interface RoutingPtyBackendOptions {
  gateway: RoutingGateway
  /** Route a spawn to a computerId. `null` throws {@link NoComputerAvailableError} —
   *  there is no in-process fallback. */
  resolveComputerId: (spec: PtySpawnSpec) => string | null
  /** Asked before a spawn (for its task) and an adopt (for its session). */
  gate?: ComputerWorkGate
  /**
   * For a terminal session the computer runs that this backend does not track (a
   * previous hub run's): does the hub's database prove its owner gone — task
   * deleted, archived or done, tab closed? A reconnect ends it only then.
   */
  ownerGone?: OwnerGoneProbe
}

interface PtyEntry extends DetachableEntry, SeqGapState {
  key: string
  /**
   * Ask the computer to start this session next if its spawn is still waiting
   * for an agent-start slot. Set only for a spawn sent with `admission`.
   */
  prioritize?: () => void
  /**
   * Highest contiguously-delivered seq. Starts at **-1**, not 0: the computer's
   * `RingBuffer` numbers its FIRST chunk seq 0 (`nextSeq = 0`), and `ingest`
   * drops `seq <= lastSeq` — so a 0 here silently discarded the opening chunk of
   * every remote pty session, which is where a shell's banner and first prompt
   * live. -1 also makes `getBufferSince(seq: -1)` include seq 0, since that
   * endpoint returns frames with `seq > params.seq`.
   */
  lastSeq: number
  /** Out-of-order frames awaiting a gap fill (seq → data). */
  pending: Map<number, string>
  /**
   * `lastSeq` value the in-flight/last backfill was issued for; `null` = never
   * backfilled. Deliberately NOT a numeric sentinel — `lastSeq` now starts at
   * -1, so a `-1` sentinel would compare equal on the very first gap and
   * suppress the one backfill that could recover seq 0.
   */
  backfilledAt: number | null
  disposed: boolean
  /**
   * The computer went unreachable while this session was live: its outcome is
   * UNKNOWN, not decided. Still tracked, never finalized — resolved on
   * reconnect against the computer's own session list. See
   * {@link joinDetachController} (detach-controller.ts).
   */
  detached: boolean
  /**
   * Withhold delivery until the warm-adopt seed lands (adopt only).
   *
   * The computer starts streaming the instant it rekeys, so live frames can reach
   * the hub BEFORE the `pty.warmAdopt` reply carrying everything the session
   * emitted while warm. Such a frame sits far above the initial `lastSeq` of -1,
   * which reads as a gap and fires a `getBufferSince` on EVERY adopt — a wasted
   * round-trip re-fetching exactly the bytes the adopt reply already carries.
   * Sealing suppresses that; the seed then sets the real `lastSeq` and drains.
   *
   * Ordering does NOT depend on this (a raced frame parks in `pending` either
   * way, since post-adopt seqs are always above the seed's). Pinned by test —
   * removing the seal fails on the backfill count, not on output order.
   */
  sealed: boolean
  dataEmitter: BufferingEmitter<{ data: string; seq: number }>
  exitEmitter: BufferingEmitter<PtyExitEvent>
  /**
   * The computer acknowledged the spawn's `detection`: it detects this session's
   * output and reports `pty-signal`s. Until then the hub detects whatever it is
   * delivered itself.
   */
  detectsOutput: boolean
  /**
   * `lastSeq` at the acknowledgement. Output up to it was delivered while the hub
   * still detected locally, so signals for those seqs are dropped — never twice.
   */
  detectFromSeq: number
  signalEmitter: BufferingEmitter<PtySignal>
  /** What writes a client sent straight to the computer meant (`pty-input`). */
  inputEmitter: BufferingEmitter<PtyInputFacts>
  /** See `ackDetection`: the computer's buffer is the session's only one. */
  ownsOutput: boolean
  /**
   * Signals that arrived before the spawn's reply said whether the computer
   * detects (the reply and the first output race on the hub's side); decided at
   * the reply. Null when no detection was asked for, or once decided.
   */
  preAckSignals: PtySignal[] | null
  /** The relay state last asked for (`setRelay`); re-sent after a reattach. */
  relay?: boolean
  /** Listeners for the computer going away (false) and coming back (true). */
  availability: Set<(available: boolean) => void>
  /** A process the computer was already running, taken over (a previous hub run's). */
  takenOver?: boolean
  setRelay?: (on: boolean) => Promise<void> | void
  /**
   * The computer has no `pty.relay` (it predates it, v0.37.2): it streams every
   * session anyway, so the relay is never asked again (N7).
   */
  relayUnsupported?: boolean
  /**
   * The session exited while a gap in its output was still open (`PTY_EXIT_GAP_WAIT_MS`):
   * the exit waits for the backfill so its tail is not lost.
   */
  exitAfterGap?: {
    exitCode: number | null
    signal: string | null
    reason?: string
    timer: ReturnType<typeof setTimeout>
  }
}

/**
 * A `PtyBackend` that forwards remote spawns over the gateway. Maintains ONE
 * `pty.data` + ONE `pty.exit` gateway listener and a per-session demux Map;
 * out-of-order frames trigger a `pty.getBufferSince` backfill so delivery stays
 * monotonic. Sessions are disposed on `pty.exit` and on computer loss/disconnect.
 */
/** Signals held while a spawn's detection ack is still in flight (see `preAckSignals`). */
const PRE_ACK_SIGNALS_MAX = 256

/** The computer keeps a reaped pty's scrollback this long for a continuing spawn. */
const PTY_CARRY_WINDOW_MS = 60_000

/**
 * Longest an exit waits for a gap in the session's output to be read back. A
 * computer whose link to the hub was backed up sent only its newest chunk, then the
 * exit; the rest is still in its buffer (kept past the exit, exit-tombstones.ts).
 */
export const PTY_EXIT_GAP_WAIT_MS = 5_000

export function createRoutingPtyBackend(options: RoutingPtyBackendOptions): PtyBackend {
  const { gateway, resolveComputerId, gate } = options
  const sessions = new Map<string, PtyEntry>()
  const spawnFlights = new Map<string, Promise<void>>()
  /** The latest spawn attempt per session key, outliving its entry: what a
   *  continuing spawn (`carryOutput`) continues from. */
  const lastSpawnIds = new Map<string, string>()
  /** Each session's highest seq seen, kept past its exit: a continuing spawn starts
   *  after it even when the computer's buffer is gone (M2). Bounded by sessions. */
  const lastSeqs = new Map<string, number>()
  /**
   * Session keys registered in this hub run (spawn, adopt, reattach). A spawn of any
   * other key is the FIRST of its id by this run: the computer may still run it from
   * a previous hub run, and is asked to take it over (`adoptLive`) rather than
   * replace it. Bounded like `lastSeqs` — a cleared key only re-asks a question
   * whose answer, for a session this run started, is "nothing to take over".
   */
  const registeredKeys = new Set<string>()
  /**
   * Live sessions computers run that nothing here tracks (a previous hub run's), as
   * of each computer's latest reconnect list (detach controller `onUntracked`),
   * minus those that exited, were taken over or killed since. computerId →
   * sessionId → listing; bounded by what the computers run.
   */
  const untracked = new Map<string, Map<string, ListedSession>>()
  const untrackedListeners = new Set<() => void>()

  function notifyUntracked(): void {
    for (const cb of [...untrackedListeners]) {
      try {
        cb()
      } catch {
        /* a listener's failure must not stop the others */
      }
    }
  }

  /** Forget an untracked session (exited, taken over, killed, replaced). */
  function dropUntracked(computerId: string, sessionId: string, spawnId?: string): void {
    const bySession = untracked.get(computerId)
    const listed = bySession?.get(sessionId)
    if (!bySession || !listed) return
    if (spawnId !== undefined && listed.spawnId !== undefined && listed.spawnId !== spawnId) return
    bySession.delete(sessionId)
    if (bySession.size === 0) untracked.delete(computerId)
    notifyUntracked()
  }

  /**
   * Ask the computer again what it runs under `sessionId`, and update the untracked
   * snapshot from its answer: an attempt this backend does not track is (still) the
   * one to address; nothing live drops it. Null when the computer cannot answer.
   */
  async function refreshUntracked(
    computerId: string,
    sessionId: string,
    timeoutMs?: number,
    signal?: AbortSignal
  ): Promise<ListedSession | null | undefined> {
    let parsed: ReturnType<typeof ptyListResultSchema.safeParse>
    try {
      parsed = ptyListResultSchema.safeParse(
        await awaitPtyOperation(
          () => gateway.request(computerId, HubToComputerMethods.ptyList, {}, timeoutMs),
          signal
        )
      )
    } catch {
      return undefined
    }
    if (!parsed.success) return undefined
    signal?.throwIfAborted()
    const live = toSessionList(parsed.data).live.get(sessionId) ?? null
    const tracked = sessions.get(sessionKey(computerId, sessionId))
    const bySession = untracked.get(computerId) ?? new Map<string, ListedSession>()
    const before = bySession.get(sessionId)
    if (live && !(tracked && !tracked.disposed)) bySession.set(sessionId, live)
    else bySession.delete(sessionId)
    if (bySession.size === 0) untracked.delete(computerId)
    else untracked.set(computerId, bySession)
    if (before?.spawnId !== bySession.get(sessionId)?.spawnId) notifyUntracked()
    return live
  }

  function recordPty(
    event: string,
    level: 'info' | 'warn',
    message: string,
    payload: Record<string, unknown>
  ): void {
    try {
      recordDiagnosticEvent({ level, source: 'pty', event, message, payload })
    } catch {
      /* diagnostics unavailable — the session must still be handled */
    }
  }

  /** The exit, after the output before it: at once, or once its open gap is read back. */
  function exitAfterOutput(
    entry: PtyEntry,
    exitCode: number | null,
    signal: string | null,
    reason?: string
  ): void {
    if (entry.disposed || entry.exitAfterGap) return
    if (entry.sealed || entry.pending.size === 0) {
      finalize(entry, exitCode, signal, reason)
      return
    }
    const timer = setTimeout(() => {
      flushPending(entry)
      exitWhenDrained(entry)
    }, PTY_EXIT_GAP_WAIT_MS)
    timer.unref?.()
    entry.exitAfterGap = { exitCode, signal, ...(reason ? { reason } : {}), timer }
    drain(entry)
  }

  function exitWhenDrained(entry: PtyEntry): void {
    const exit = entry.exitAfterGap
    if (!exit || entry.pending.size > 0) return
    clearTimeout(exit.timer)
    entry.exitAfterGap = undefined
    finalize(entry, exit.exitCode, exit.signal, exit.reason)
  }

  function drain(entry: PtyEntry): void {
    if (entry.sealed) return
    while (!entry.disposed && entry.pending.has(entry.lastSeq + 1)) {
      const next = entry.lastSeq + 1
      const data = entry.pending.get(next)!
      entry.pending.delete(next)
      entry.lastSeq = next
      entry.dataEmitter.emit({ data, seq: next })
    }
    if (!entry.disposed && entry.pending.size === 0) exitWhenDrained(entry)
    if (entry.disposed || entry.pending.size === 0) return
    if (entry.pending.has(entry.lastSeq + 1)) return // filled by the loop above
    switch (seqGapNext(entry)) {
      case 'wait':
        return
      case 'skip': {
        // The computer answered a backfill at this position without the missing
        // seqs (evicted from its ring buffer, or never sent), or never answered
        // after every retry. Skip forward rather than wait for frames that will
        // never arrive: holding the line would stall the session permanently,
        // which is strictly worse than a visible gap. (Reachable in normal
        // operation now that delivery starts at seq -1: a session whose opening
        // chunk aged out cannot produce seq 0.)
        const gap = seqGapSkip(entry)
        if (gap) {
          reportOutputGap('pty', entry.computerId, entry.sessionId, gap)
          drain(entry)
        }
        return
      }
      case 'backfill':
        void backfill(entry)
    }
  }

  async function backfill(entry: PtyEntry): Promise<void> {
    entry.backfilling = true
    let answered = false
    try {
      const res = await gateway.request(entry.computerId, HubToComputerMethods.ptyGetBufferSince, {
        sessionId: entry.sessionId,
        ...(entry.spawnId ? { spawnId: entry.spawnId } : {}),
        seq: entry.lastSeq
      })
      const parsed = ptyGetBufferSinceResultSchema.safeParse(res)
      if (parsed.success && !entry.disposed) {
        answered = true
        for (const frame of parsed.data.frames) {
          if (frame.seq > entry.lastSeq && !entry.pending.has(frame.seq)) {
            entry.pending.set(frame.seq, frame.data)
          }
        }
      }
    } catch {
      // Says nothing about the frames: retried (seqGapSettle), never skipped on.
    }
    seqGapSettle(entry, answered, () => drain(entry))
  }

  function ingest(entry: PtyEntry, seq: number, data: string): void {
    if (entry.disposed) return
    if (seq <= entry.lastSeq) return // duplicate / already delivered
    entry.pending.set(seq, data)
    drain(entry)
  }

  /** Deliver everything still parked, in seq order, gaps and all — the session is
   *  ending, so there is no later frame left to wait for. */
  function flushPending(entry: PtyEntry): void {
    for (const seq of [...entry.pending.keys()].sort((a, b) => a - b)) {
      if (seq <= entry.lastSeq) continue
      if (seq > entry.lastSeq + 1) {
        reportOutputGap('pty', entry.computerId, entry.sessionId, {
          fromSeq: entry.lastSeq + 1,
          toSeq: seq - 1
        })
      }
      entry.lastSeq = seq
      entry.dataEmitter.emit({ data: entry.pending.get(seq)!, seq })
    }
    entry.pending.clear()
  }

  function finalize(
    entry: PtyEntry,
    exitCode: number | null,
    signal: string | null,
    reason?: string,
    detail?: string
  ): void {
    if (entry.disposed) return
    entry.disposed = true
    if (entry.exitAfterGap) {
      clearTimeout(entry.exitAfterGap.timer)
      entry.exitAfterGap = undefined
    }
    // A spawn ended while its outcome was still unknown (computer restarted, grace
    // expired) leaves `whenSpawned` unsettled ON PURPOSE: this exit is the verdict,
    // and settling it either way makes pty-manager overwrite the exit with a
    // synthetic -1 ("refused" / "confirmed without a pid").
    entry.pendingSpawn = undefined
    entry.spawnInFlight = false
    if (sessions.get(entry.key) === entry) sessions.delete(entry.key)
    if (entry.lastSeq >= 0) {
      if (lastSeqs.size > 10_000) lastSeqs.clear()
      lastSeqs.set(entry.key, entry.lastSeq)
    }
    // A continuing spawn follows an exit at once; past the computer's carry window
    // there is nothing left to continue.
    const { key, spawnId } = entry
    if (spawnId !== undefined) {
      setTimeout(() => {
        if (lastSpawnIds.get(key) === spawnId) lastSpawnIds.delete(key)
      }, PTY_CARRY_WINDOW_MS).unref?.()
    }
    entry.exitEmitter.emit({
      exitCode,
      signal: signal ?? undefined,
      ...(reason ? { reason } : {}),
      ...(detail ? { detail } : {})
    })
  }

  gateway.events.on('pty.data', (payload) => {
    const entry = sessions.get(sessionKey(payload.computerId, payload.sessionId))
    if (entry && (!payload.spawnId || !entry.spawnId || payload.spawnId === entry.spawnId))
      ingest(entry, payload.seq, payload.data)
  })
  gateway.events.on('pty.exit', (payload) => {
    const entry = sessions.get(sessionKey(payload.computerId, payload.sessionId))
    if (entry && (!payload.spawnId || !entry.spawnId || payload.spawnId === entry.spawnId))
      exitAfterOutput(entry, payload.exitCode, payload.signal ?? null, payload.reason)
    // An untracked session (a previous run's) ended on its own.
    else dropUntracked(payload.computerId, payload.sessionId, payload.spawnId)
  })
  /**
   * The computer detects this session's output from what it has delivered on — and
   * owns it outright (its buffer is the only scrollback) when nothing reached the
   * hub before (`fresh`: no frame delivered, or delivery still sealed for a seed /
   * a continued buffer). Otherwise the hub already holds a copy and keeps it.
   */
  function ackDetection(entry: PtyEntry, fresh = entry.lastSeq === -1): void {
    if (entry.detectsOutput) return
    entry.detectsOutput = true
    entry.ownsOutput = fresh
    entry.detectFromSeq = entry.lastSeq
    const early = entry.preAckSignals ?? []
    entry.preAckSignals = null
    for (const signal of early)
      if (signalIsNew(signal, entry.detectFromSeq)) entry.signalEmitter.emit(signal)
  }
  /** The computer's settled detection, as one snapshot signal (reattach / take-over). */
  function emitSnapshot(entry: PtyEntry, detected: PtyDetectedSnapshot | undefined): void {
    if (!entry.detectsOutput || !detected) return
    entry.signalEmitter.emit({
      ...detected,
      seq: entry.lastSeq,
      snapshot: true,
      refreshIdleClock: false,
      preview: '',
      suppressOutput: false
    })
  }

  /**
   * `entry` now IS a process the computer was already running (a previous hub run
   * left it; the computer took it over as `entry.spawnId`). Output up to `seq` is its
   * scrollback, read by replay from the computer's buffer — the session's only one;
   * live delivery starts after it.
   */
  function bindTakenOver(
    entry: PtyEntry,
    taken: { seq: number; detected?: PtyDetectedSnapshot },
    via: 'spawn' | 'reattach' | 'pending'
  ): void {
    entry.spawnInFlight = false
    entry.pendingSpawn = undefined
    entry.prioritize = undefined
    entry.takenOver = true
    entry.lastSeq = Math.max(entry.lastSeq, taken.seq)
    for (const seq of [...entry.pending.keys()]) {
      if (seq <= entry.lastSeq) entry.pending.delete(seq)
    }
    ackDetection(entry, true)
    emitSnapshot(entry, taken.detected)
    entry.sealed = false
    drain(entry)
    dropUntracked(entry.computerId, entry.sessionId)
    recordPty(
      'computer.session_adopted',
      'info',
      'Took over a terminal session the computer was still running from before the hub restarted.',
      {
        computerId: entry.computerId,
        sessionId: entry.sessionId,
        spawnId: entry.spawnId ?? null,
        via
      }
    )
  }

  // A client wrote to the computer directly (docs/direct-link.md): the hub applies
  // what the write meant, as it would for a write it relayed.
  gateway.events.on('event', (event) => {
    if (event.name !== PTY_INPUT_EVENT_NAME) return
    const parsed = ptyInputPayloadSchema.safeParse(event.payload)
    if (!parsed.success) return
    const { sessionId, spawnId, ...facts } = parsed.data
    const entry = sessions.get(sessionKey(event.computerId, sessionId))
    if (!entry || entry.disposed) return
    if (spawnId && entry.spawnId && spawnId !== entry.spawnId) return
    entry.inputEmitter.emit(facts)
  })
  gateway.events.on('event', (event) => {
    if (event.name !== PTY_SIGNAL_EVENT_NAME) return
    const parsed = ptySignalPayloadSchema.safeParse(event.payload)
    if (!parsed.success) return
    const { sessionId, spawnId, ...signal } = parsed.data
    const entry = sessions.get(sessionKey(event.computerId, sessionId))
    if (!entry || entry.disposed) return
    if (spawnId && entry.spawnId && spawnId !== entry.spawnId) return
    if (!entry.detectsOutput) {
      // Bounded: a reply that never comes must not grow it without end.
      if (entry.preAckSignals && entry.preAckSignals.length < PRE_ACK_SIGNALS_MAX)
        entry.preAckSignals.push(signal)
      return
    }
    if (!signalIsNew(signal, entry.detectFromSeq)) return
    entry.signalEmitter.emit(signal)
  })
  const membership = joinDetachController<PtyEntry>({
    gateway,
    sessions,
    kind: 'terminal',
    ...(options.ownerGone ? { ownerGone: options.ownerGone } : {}),
    listMethod: HubToComputerMethods.ptyList,
    killMethod: HubToComputerMethods.ptyKill,
    parseList: (raw) => {
      const parsed = ptyListResultSchema.safeParse(raw)
      return parsed.success ? toSessionList(parsed.data) : null
    },
    finalize: (entry, reason) => finalize(entry, null, null, reason),
    onDetach: (entry) => {
      for (const cb of entry.availability) cb(false)
    },
    onUntracked: (computerId, _epoch, kept) => {
      const before = untracked.get(computerId)
      const next = new Map(kept.map((k) => [k.sessionId, k.listed] as const))
      if (next.size === 0) untracked.delete(computerId)
      else untracked.set(computerId, next)
      const same =
        (before?.size ?? 0) === next.size &&
        [...next].every(([id, l]) => before?.get(id)?.spawnId === l.spawnId)
      if (!same) notifyUntracked()
    },
    resume: (entry, listed) => {
      entry.detached = false
      for (const cb of entry.availability) cb(true)
      // A spawn whose reply was lost and that the computer answered by taking over
      // the session it already ran: settled as that (no start, no deadline).
      const tookOver = listed.adopted === true && entry.pendingSpawn !== undefined
      entry.pendingSpawn?.confirm(listed.pid ?? null, listed.spawnId !== undefined, listed)
      // A continued spawn whose reply was lost: its resume point is unknown, so the
      // backfill below may repeat some scrollback rather than lose output.
      entry.sealed = false
      // A spawn confirmed by listing (its reply was lost) is acknowledged here.
      if (listed.detection) ackDetection(entry)
      // The relay is asked again by the terminal runtime, which hears `available`
      // above and owns that decision (L2); asking here too sent it twice (N7).
      // The computer kept detecting while the hub was away; its signals then went
      // nowhere. Its settled view brings the mirror up to date in one step.
      if (!tookOver) emitSnapshot(entry, listed.detected)
      // Clear the backfill latch: the gap that matters now is whatever the
      // session emitted while the hub was away, which is a different gap from
      // any this entry had already given up on.
      entry.backfilledAt = null
      entry.backfillFailures = 0
      void backfill(entry)
    },
    settleExited: (entry, exit) => {
      // Confirm FIRST, with the pid it really ran under: a spawn left unsettled
      // reads downstream as refused, and that verdict would overwrite the real
      // exit below with a synthetic one.
      entry.pendingSpawn?.confirm(exit.pid ?? null, exit.spawnId !== undefined)
      entry.detached = false
      void (async () => {
        // The computer keeps a reaped session's output with its tombstone; that
        // tail (often the line saying WHY it exited) lands before the exit does.
        await backfill(entry)
        flushPending(entry)
        finalize(entry, exit.exitCode, exit.signal, exit.reason)
      })()
    }
  })

  /**
   * Register a routed session and build its handle. Shared by `spawn` and
   * `adopt`: both end up with an ordinary remote session keyed by
   * `(computerId, sessionId)`; they differ only in the request that starts it and
   * whether delivery is sealed pending a seed.
   */
  function register(
    computerId: string,
    sessionId: string,
    processName: string,
    sealed: boolean,
    /** The gate's answer for a spawn still being decided: input waits behind it (so it
     *  never overtakes the spawn request) and is dropped when it refused. */
    admitted: Promise<void> | null = null
  ): {
    entry: PtyEntry
    handle: PtyHandle
    setPid: (pid: number | null) => void
  } {
    const key = sessionKey(computerId, sessionId)
    if (registeredKeys.size > 10_000) registeredKeys.clear()
    registeredKeys.add(key)
    // Replacing a routed handle must settle its consumers. The computer serializes
    // the actual process replacement and suppresses the old process's exit frame.
    const displaced = sessions.get(key)
    if (displaced && !displaced.disposed) {
      finalize(displaced, null, null, 'replaced')
    }
    const dataEmitter = new BufferingEmitter<{ data: string; seq: number }>()
    const exitEmitter = new BufferingEmitter<PtyExitEvent>()
    const signalEmitter = new BufferingEmitter<PtySignal>()
    const inputEmitter = new BufferingEmitter<PtyInputFacts>()
    const entry: PtyEntry = {
      key,
      computerId,
      sessionId,
      ...seqGapInit(),
      disposed: false,
      detached: false,
      sealed,
      dataEmitter,
      exitEmitter,
      detectsOutput: false,
      detectFromSeq: -1,
      signalEmitter,
      inputEmitter,
      ownsOutput: false,
      preAckSignals: null,
      availability: new Set()
    }
    sessions.set(key, entry)

    const send = (method: string, params: unknown): Promise<unknown> =>
      admitted
        ? admitted.then(() => gateway.request(computerId, method, params))
        : gateway.request(computerId, method, params)

    // `null`, not 0 — the pid is UNKNOWN until the computer replies, and a
    // placeholder that reads as a number invites callers to treat it as one.
    let pid: number | null = null
    let pendingWrite: Promise<boolean> | undefined
    const handle: PtyHandle = {
      get pid(): number | null {
        return pid
      },
      process: processName,
      onData: (listener: (data: string, seq?: number) => void): ExecDisposable =>
        dataEmitter.on((chunk) => listener(chunk.data, chunk.seq)),
      onExit: (
        cb: (e: { exitCode: number; signal?: number; reason?: string; detail?: string }) => void
      ): ExecDisposable =>
        exitEmitter.on((event) =>
          cb({
            exitCode: event.exitCode ?? 1,
            signal: typeof event.signal === 'number' ? event.signal : undefined,
            ...(event.reason ? { reason: event.reason } : {}),
            ...(event.detail ? { detail: event.detail } : {})
          })
        ),
      write: (data: string, opts?: PtyWriteOptions): Promise<boolean> => {
        const params = {
          sessionId,
          ...(entry.spawnId ? { spawnId: entry.spawnId } : {}),
          data,
          ...(opts?.writeId !== undefined ? { writeId: opts.writeId } : {}),
          ...(opts?.watchConversationId && entry.detectsOutput
            ? { watchConversationId: true as const }
            : {})
        }
        const deliver = async (): Promise<boolean> => {
          if (entry.disposed) return false
          const request = () =>
            send(HubToComputerMethods.ptyWrite, params) as Promise<{ ok: boolean } | undefined>
          const reply = await request()
          if (reply?.ok !== false) return true
          // A write can reach the gateway before the spawn passes its async
          // checks. Retry only a refused write, against the same attempt.
          const whenSpawned = handle.whenSpawned
          if (!entry.spawnInFlight || !whenSpawned) return false
          let exitSubscription: ExecDisposable | undefined
          try {
            const exited = new Promise<false>((resolve) => {
              exitSubscription = handle.onExit(() => resolve(false))
            })
            const started = await Promise.race([whenSpawned.then(() => true), exited])
            return started && !entry.disposed && (await request())?.ok !== false
          } finally {
            exitSubscription?.dispose()
          }
        }
        // The gateway keeps a session's writes in the order they reach it, whatever
        // its checks take, and sends them without waiting for replies
        // (request-order.ts). Until the spawn is confirmed a write can be refused and
        // retried: then each waits for the one before it, so a retry never lands
        // behind a later write.
        const serial = entry.spawnInFlight || pendingWrite !== undefined
        const write = serial && pendingWrite ? pendingWrite.then(deliver, deliver) : deliver()
        if (serial) {
          pendingWrite = write
          const clear = () => {
            if (pendingWrite === write) pendingWrite = undefined
          }
          void write.then(clear, clear)
        }
        void write.catch((err: unknown) =>
          reportWriteRefused(computerId, sessionId, data.length, err)
        )
        return write
      },
      get detectsOutput(): boolean {
        return entry.detectsOutput
      },
      get ownsOutput(): boolean {
        return entry.ownsOutput
      },
      computerId,
      onAvailability: (cb: (available: boolean) => void): ExecDisposable => {
        entry.availability.add(cb)
        return { dispose: () => entry.availability.delete(cb) }
      },
      setRelay: (on: boolean): Promise<void> => {
        entry.relay = on
        if (entry.relayUnsupported) return Promise.resolve()
        // Hub-shared state (every watcher's), so the hub's request — never the caller
        // whose watch changed it (L2).
        return runAsSecurityActor(null, () =>
          send(HubToComputerMethods.ptyRelay, {
            sessionId,
            ...(entry.spawnId ? { spawnId: entry.spawnId } : {}),
            on
          }).then((res) => {
            const parsed = ptyRelayResultSchema.safeParse(res)
            if (!on || !parsed.success || entry.disposed) return
            // Frames up to here were never streamed (nobody watched): not a gap to
            // backfill — a watcher reads them as replay. Live delivery resumes after.
            if (parsed.data.seq > entry.lastSeq) {
              entry.lastSeq = parsed.data.seq
              for (const seq of [...entry.pending.keys()]) {
                if (seq <= entry.lastSeq) entry.pending.delete(seq)
              }
            }
            drain(entry)
          })
        ).catch((err: unknown) => {
          if (!isUnknownRelayAnswer(err)) throw err
          // An older computer: it relays everything regardless — what was asked holds.
          entry.relayUnsupported = true
        })
      },
      getReplay: async (afterSeq: number) =>
        ptyGetReplayResultSchema.parse(
          await gateway.request(computerId, HubToComputerMethods.ptyGetReplay, {
            sessionId,
            ...(entry.spawnId ? { spawnId: entry.spawnId } : {}),
            afterSeq
          })
        ),
      clearOutput: async () =>
        ptyClearBufferResultSchema.parse(
          await gateway.request(computerId, HubToComputerMethods.ptyClearBuffer, {
            sessionId,
            ...(entry.spawnId ? { spawnId: entry.spawnId } : {})
          })
        ),
      onSignal: (cb: (signal: PtySignal) => void): ExecDisposable => signalEmitter.on(cb),
      onInput: (cb: (facts: PtyInputFacts) => void): ExecDisposable => inputEmitter.on(cb),
      resize: (cols: number, rows: number): void => {
        void send(HubToComputerMethods.ptyResize, {
          sessionId,
          ...(entry.spawnId ? { spawnId: entry.spawnId } : {}),
          cols,
          rows
        }).catch(noop)
      },
      kill: (signal?: string): void => {
        if (entry.detached) {
          // Unreachable: the kill cannot be delivered, and the session must not be
          // resumed or re-spawned on reconnect either. So stop tracking it, recorded
          // as given up on — the reconnect sweep then ends the computer's copy. Emits
          // nothing: the caller ending it already owns reporting that.
          membership.abandon(entry, 'closed-while-detached')
          entry.disposed = true
          entry.pendingSpawn = undefined
          if (sessions.get(entry.key) === entry) sessions.delete(entry.key)
          return
        }
        void send(HubToComputerMethods.ptyKill, {
          sessionId,
          ...(entry.spawnId ? { spawnId: entry.spawnId } : {}),
          ...(signal ? { signal } : {})
        }).catch(noop)
      }
    }
    entry.setRelay = handle.setRelay
    return { entry, handle, setPid: (next) => (pid = next) }
  }

  return {
    /**
     * Promote a warm session on `computerId` into a real one. No spawn happens —
     * the computer rekeys the existing process, so pid/buffer/seq all carry over.
     */
    async warmSpawn(
      computerId: string,
      spec: {
        warmId: string
        projectId: string
        command: string
        args: string[]
        cwd: string
        env: Record<string, string>
        postSpawnCommand?: string
      }
    ) {
      // No session entry: a warm session has no hub-side identity yet, and the
      // computer streams nothing for it. It becomes routable at `adopt`.
      //
      // Timeout 0 (none): the computer starts a warm agent only once no task's
      // agent is starting (its admission queue's `warm` lane), which after a
      // workspace restore can take a while. A timeout would abandon a warm agent
      // the computer is about to start; a lost connection still rejects.
      const res = await gateway
        .request(
          computerId,
          HubToComputerMethods.ptyWarmSpawn,
          {
            ...spec,
            env: pickHubPtyEnv(spec.env),
            computerShell: true
          },
          0
        )
        .catch((err: unknown) => {
          // The pool holds off a full computer; every other refusal stays as it came.
          if (isWarmPoolFullError(err)) {
            throw new WarmPoolFullError((err as Error).message, { cause: err })
          }
          throw err
        })
      return ptyWarmSpawnResultSchema.parse(res)
    },

    prioritize(sessionId: string) {
      for (const entry of sessions.values()) {
        if (entry.sessionId === sessionId && !entry.disposed) entry.prioritize?.()
      }
    },

    async doctor(computerId: string, ask: { shell: string; binaries: string[] }) {
      try {
        const res = await gateway.request(computerId, HubToComputerMethods.ptyDoctor, ask)
        const { problems, shellExists, binaries } = ptyDoctorResultSchema.parse(res)
        return { problems, shellExists, binaries }
      } catch (err) {
        // A computer that predates the request can never answer: "can't tell".
        if (err instanceof RpcError && err.code === ComputerTransportErrorCodes.unimplemented) {
          return null
        }
        throw err
      }
    },

    async cliVersion(computerId: string, binary: string) {
      try {
        const res = await gateway.request(computerId, HubToComputerMethods.ptyCliVersion, {
          binary
        })
        return ptyCliVersionResultSchema.parse(res).version
      } catch (err) {
        // A computer that predates the request can never answer: "can't tell".
        if (err instanceof RpcError && err.code === ComputerTransportErrorCodes.unimplemented) {
          return null
        }
        throw err
      }
    },

    async probeBackgroundJobs(sessionId: string, jobs: BackgroundJobQuery[]) {
      let computerId: string | null = null
      let spawnId: string | undefined
      for (const entry of sessions.values()) {
        if (entry.sessionId === sessionId && !entry.disposed) {
          computerId = entry.computerId
          spawnId = entry.spawnId
        }
      }
      if (computerId === null) return null
      try {
        const res = await gateway.request(computerId, HubToComputerMethods.ptyBackgroundJobs, {
          sessionId,
          ...(spawnId ? { spawnId } : {}),
          jobs
        })
        const parsed = ptyBackgroundJobsResultSchema.parse(res)
        if (!parsed.supported) return null
        // An older computer sends no `listening`: alive, no ports known.
        return parsed.alive.map((id) => ({ id, listening: parsed.listening?.[id] ?? [] }))
      } catch (err) {
        // A computer that predates the request can never answer: same as "can't tell".
        if (err instanceof RpcError && err.code === ComputerTransportErrorCodes.unimplemented) {
          return null
        }
        throw err
      }
    },

    setTheme(theme) {
      // The hub's own broadcast to every computer, not the saving caller's work on
      // each: run as the hub (the gateway's owner check is for callers' requests).
      runAsSecurityActor(null, () => {
        for (const computer of gateway.listComputers()) {
          // Best-effort: an older computer has no pipeline (method not found).
          void gateway
            .request(computer.computerId, HubToComputerMethods.ptySetTheme, { theme })
            .catch(noop)
        }
      })
    },

    async warmKill(computerId: string, warmId: string) {
      await gateway.request(computerId, HubToComputerMethods.ptyWarmKill, {
        warmId
      })
    },

    async warmList(computerId: string) {
      const res = await gateway.request(computerId, HubToComputerMethods.ptyWarmList, {})
      return ptyWarmListResultSchema.parse(res).warms
    },

    async adopt(
      computerId: string,
      warmId: string,
      sessionId: string,
      processName: string,
      taskId?: string,
      detection?: PtyDetectionSpec,
      relay?: boolean
    ) {
      // Before anything is tracked: a refused adopt leaves no session behind.
      if (gate) await gate(computerId, { kind: 'session', id: sessionId })
      if (sessions.has(sessionKey(computerId, sessionId))) {
        throw new Error(`session ${sessionId} already has a live routed process`)
      }
      const { entry, handle, setPid } = register(computerId, sessionId, processName, true)
      entry.spawnId = warmId
      entry.spawnInFlight = true
      if (detection) entry.preAckSignals = []
      entry.relay = relay
      lastSpawnIds.set(sessionKey(computerId, sessionId), warmId)
      try {
        const res = await gateway.request(computerId, HubToComputerMethods.ptyWarmAdopt, {
          warmId,
          sessionId,
          ...(taskId ? { taskId } : {}),
          ...(detection ? { detection } : {}),
          ...(relay !== undefined ? { relay } : {})
        })
        const parsed = ptyWarmAdoptResultSchema.parse(res)
        entry.spawnInFlight = false
        setPid(parsed.pid)
        // Seed BEFORE unsealing: everything the agent emitted while warm is
        // delivered first, then whatever queued up during the round-trip drains
        // on top of it, in seq order. The seed predates the computer's detection
        // (it starts at adopt), so the hub detects it; detection is acknowledged
        // from the seed's seq on.
        // The seed is everything up to `parsed.seq`, delivered as one chunk under it.
        // Acknowledged first: the seed predates the computer's detection (the hub
        // detects it), but the buffer it came from is the session's only one.
        entry.lastSeq = parsed.seq
        if (detection && parsed.detection) ackDetection(entry, true)
        else entry.preAckSignals = null
        entry.detectFromSeq = parsed.seq
        if (parsed.data) entry.dataEmitter.emit({ data: parsed.data, seq: parsed.seq })
        emitSnapshot(entry, parsed.detected)
        entry.sealed = false
        drain(entry)
        return handle
      } catch (err) {
        // The computer may have rekeyed the warm session before the reply was lost:
        // recorded as given up on, so a reconnect that lists it ends it.
        membership.abandon(entry, 'adopt-failed')
        finalize(entry, null, null, 'adopt-failed', errorMessage(err))
        throw err
      }
    },

    untrackedSessions(): UntrackedPtySession[] {
      const out: UntrackedPtySession[] = []
      for (const [computerId, bySession] of untracked) {
        for (const [sessionId, l] of bySession) {
          out.push({
            computerId,
            sessionId,
            ...(l.spawnId !== undefined ? { spawnId: l.spawnId } : {}),
            ...(l.pid !== undefined ? { pid: l.pid } : {}),
            ...(l.seq !== undefined ? { seq: l.seq } : {}),
            detection: l.detection === true,
            ...(l.mode ? { mode: l.mode } : {}),
            ...(l.startedAt !== undefined ? { startedAt: l.startedAt } : {}),
            ...(l.detected ? { conversationId: l.detected.conversationId } : {})
          })
        }
      }
      return out
    },

    onUntrackedChange(cb: () => void) {
      untrackedListeners.add(cb)
      return { dispose: () => untrackedListeners.delete(cb) }
    },

    async reattach(
      computerId: string,
      sessionId: string,
      fromSpawnId: string,
      opts: {
        processName: string
        taskId?: string
        mode?: string
        relay?: boolean
        signal?: AbortSignal
      }
    ) {
      const refusal = (reason: PtyReattachRefusal, message: string): Error =>
        Object.assign(new Error(message), { reattachRefusal: reason })
      // Before anything is tracked: a refused reattach leaves no session behind.
      if (gate)
        await awaitPtyOperation(
          () => gate(computerId, { kind: 'session', id: sessionId }),
          opts.signal
        )
      opts.signal?.throwIfAborted()
      const key = sessionKey(computerId, sessionId)
      const live = sessions.get(key)
      if (live && !live.disposed) {
        throw refusal('already-tracked', `session ${sessionId} is already tracked by this hub`)
      }
      const firstHere = !registeredKeys.has(key)
      const previous = untracked.get(computerId)?.get(sessionId)
      const { entry, handle, setPid } = register(computerId, sessionId, opts.processName, true)
      const spawnId = randomUUID()
      entry.spawnId = spawnId
      entry.spawnInFlight = true
      entry.relay = opts.relay
      lastSpawnIds.set(key, spawnId)
      let state: 'provisional' | 'committed' | 'released' = 'provisional'
      let known = previous
      let cleanupNeeded = true
      const surfaceKnown = (): void => {
        const current = sessions.get(key)
        if (!known || (current && !current.disposed)) return
        const listed = untracked.get(computerId)?.get(sessionId)
        if (listed?.spawnId && listed.spawnId !== fromSpawnId && listed.spawnId !== spawnId) return
        const rows = untracked.get(computerId) ?? new Map<string, ListedSession>()
        rows.set(sessionId, known)
        untracked.set(computerId, rows)
        notifyUntracked()
      }
      const stopReleasedAttempt = async (): Promise<void> => {
        const deadline = Date.now() + 5_000
        try {
          const reply = ptyKillResultSchema.safeParse(
            await gateway.request(
              computerId,
              HubToComputerMethods.ptyKill,
              { sessionId, spawnId },
              5_000
            )
          )
          if (reply.success && reply.data.killed === true) {
            dropUntracked(computerId, sessionId, spawnId)
            dropUntracked(computerId, sessionId, fromSpawnId)
            return
          }
        } catch {
          // The process may still run. Re-list, or retain its last confirmed identity.
        }
        const live = await refreshUntracked(
          computerId,
          sessionId,
          Math.max(1, deadline - Date.now())
        )
        if (live === undefined) surfaceKnown()
      }
      const cancel = (): void => lease.release()
      const lease: PtyAdoptionLease = {
        commit(registerManager) {
          if (state !== 'provisional') return false
          if (opts.signal?.aborted || entry.disposed || sessions.get(key) !== entry) {
            lease.release()
            return false
          }
          try {
            // No await or callback dispatch between manager registration and transfer.
            registerManager()
            if (
              state !== 'provisional' ||
              opts.signal?.aborted ||
              entry.disposed ||
              sessions.get(key) !== entry
            ) {
              lease.release()
              return false
            }
            state = 'committed'
            opts.signal?.removeEventListener('abort', cancel)
            return true
          } catch (error) {
            lease.release()
            throw error
          }
        },
        release() {
          if (state === 'released') return
          state = 'released'
          opts.signal?.removeEventListener('abort', cancel)
          const ownsRegistration = sessions.get(key) === entry
          finalize(entry, null, null, 'adoption-released')
          if (firstHere && ownsRegistration) registeredKeys.delete(key)
          if (!ownsRegistration) return
          recordPty(
            'computer.adoption_released',
            'warn',
            'Released a terminal adoption abandoned by its manager.',
            { computerId, sessionId, spawnId }
          )
          if (cleanupNeeded) void stopReleasedAttempt().catch(surfaceKnown)
        }
      }
      opts.signal?.addEventListener('abort', cancel, { once: true })
      try {
        const res = await awaitPtyOperation(
          () =>
            gateway.request(computerId, HubToComputerMethods.ptyAdopt, {
              sessionId,
              spawnId,
              fromSpawnId,
              ...(opts.taskId ? { taskId: opts.taskId } : {}),
              ...(opts.mode ? { mode: opts.mode } : {}),
              ...(opts.relay !== undefined ? { relay: opts.relay } : {})
            }),
          opts.signal
        )
        if (entry.disposed || sessions.get(key) !== entry)
          throw refusal('not-adoptable', 'This adoption was superseded.')
        const parsed = ptyAdoptResultSchema.parse(res)
        opts.signal?.throwIfAborted()
        known = {
          ...previous,
          spawnId,
          pid: parsed.pid,
          seq: parsed.seq,
          detection: true,
          mode: opts.mode,
          adopted: true,
          ...(parsed.detected ? { detected: parsed.detected } : {})
        }
        setPid(parsed.pid)
        bindTakenOver(
          entry,
          { seq: parsed.seq, ...(parsed.detected ? { detected: parsed.detected } : {}) },
          'reattach'
        )
        const confirmation: PtySpawnConfirmation = {
          pid: parsed.pid,
          ownsStartupDeadline: true,
          attached: { seq: entry.lastSeq, conversationId: parsed.detected?.conversationId ?? null }
        }
        // The abort listener belongs to the lease, not this RPC's promise lifetime.
        return Object.assign(handle, {
          adoption: lease,
          whenSpawned: Promise.resolve(confirmation)
        })
      } catch (err) {
        const refused =
          err instanceof RpcError &&
          (err.code === ComputerTransportErrorCodes.unimplemented ||
            err.code === ComputerTransportErrorCodes.sessionNotAdoptable)
        if (refused) cleanupNeeded = false
        lease.release()
        if (err instanceof RpcError && err.code === ComputerTransportErrorCodes.unimplemented)
          throw refusal(
            'computer-too-old',
            'This computer cannot take a running session over (it predates pty.adopt).'
          )
        if (err instanceof RpcError && err.code === ComputerTransportErrorCodes.sessionNotAdoptable)
          throw refusal('not-adoptable', err.message)
        throw err
      }
    },

    async killUntracked(
      computerId: string,
      sessionId: string,
      spawnId: string,
      signal?: AbortSignal
    ) {
      // User stop/reset must finish even if this computer's link is stalled.
      // Share one finite budget between the stop and its verification.
      const deadline = Date.now() + 5_000
      const reply = ptyKillResultSchema.safeParse(
        await awaitPtyOperation(
          () =>
            gateway.request(
              computerId,
              HubToComputerMethods.ptyKill,
              { sessionId, spawnId },
              5_000
            ),
          signal
        )
      )
      if (reply.success && reply.data.killed === true) {
        signal?.throwIfAborted()
        dropUntracked(computerId, sessionId, spawnId)
        return { stopped: true }
      }
      // Nothing matched (or an older computer that does not say): find out what runs
      // there now. Gone = stopped; another attempt = NOT stopped (it is listed instead).
      const live = await refreshUntracked(
        computerId,
        sessionId,
        Math.max(1, deadline - Date.now()),
        signal
      )
      if (live === undefined) return { stopped: false }
      return { stopped: live === null }
    },

    spawn(spec: PtySpawnSpec): PtyHandle | Promise<PtyHandle> {
      const computerId = resolveComputerId(spec)
      if (computerId == null)
        throw new NoComputerAvailableError(`terminal session ${spec.sessionId}`)

      const key = sessionKey(computerId, spec.sessionId)
      const start = (): PtyHandle => {
        // `pid` is null until the remote `pty.spawn` reply lands (remote ptys key by
        // sessionId, not pid). The handle exposes it via a getter so it stays a
        // valid `readonly pid` under the terminal `PtyHandle` seam. `onExit` adapts
        // the wider remote `PtyExitEvent` (exitCode may be null on signal death /
        // computer-loss; signal may be a string like 'computer-lost') to the seam's
        // `{ exitCode: number; signal?: number }` — lossless for pty-manager, which
        // only reads `exitCode`.
        // The gate's answer for this spawn's task. The handle still comes back
        // synchronously (pty-manager's local path needs that); the spawn request — and
        // any input written meanwhile — waits behind it, and a refusal rejects
        // `whenSpawned` without anything reaching the computer.
        const admitted = gate ? gate(computerId, spawnWork(spec)) : null
        // A continuing spawn's buffer already holds the previous process's frames:
        // sealed until the reply says where its seqs resume, or a backfill from -1
        // would deliver that scrollback a second time.
        const continuesFrom = spec.carryOutput ? lastSpawnIds.get(key) : undefined
        const live = sessions.get(key)
        // Asked before `register` files the key: is this the first spawn of the id here?
        const takeOverLive =
          spec.takeOver !== false &&
          !registeredKeys.has(key) &&
          spec.detection !== undefined &&
          !spec.carryOutput
        const continuesAfter = spec.carryOutput
          ? Math.max(live && !live.disposed ? live.lastSeq : -1, lastSeqs.get(key) ?? -1)
          : -1
        const { entry, handle, setPid } = register(
          computerId,
          spec.sessionId,
          spec.file,
          spec.carryOutput !== undefined,
          admitted
        )

        // One key per spawn ATTEMPT, re-sent unchanged if the reply is lost — see
        // `spawnIdField` in frames.ts.
        const spawnId = randomUUID()
        entry.spawnId = spawnId
        entry.spawnInFlight = true
        lastSpawnIds.set(key, spawnId)
        entry.relay = spec.relay
        if (spec.detection) entry.preAckSignals = []
        // The startup deadline travels with the spawn: the computer sees the output
        // directly, so only it can tell a silent session from one whose output is
        // merely still in flight to a stalled hub.
        const requestsDeadline = spec.startupTimeoutMs !== undefined
        const params = {
          sessionId: spec.sessionId,
          ...(spec.taskId ? { taskId: spec.taskId } : {}),
          spawnId,
          ...(requestsDeadline ? { startupTimeoutMs: spec.startupTimeoutMs } : {}),
          // An agent start waits on the computer for an admission slot; the reply
          // (and the computer's startup deadline) come when it has really started.
          ...(spec.admission ? { admission: spec.admission } : {}),
          // Detection runs where the output is; acknowledged in the reply.
          ...(spec.detection ? { detection: spec.detection } : {}),
          ...(spec.relay !== undefined ? { relay: spec.relay } : {}),
          // A previous hub run may have left this session running: take it over
          // rather than replace (kill) it — see `adoptLive` in frames.ts.
          ...(takeOverLive && spec.detection ? { adoptLive: { mode: spec.detection.mode } } : {}),
          ...(spec.carryOutput
            ? {
                carryOutput: {
                  ...(continuesFrom !== undefined ? { fromSpawnId: continuesFrom } : {}),
                  preamble: spec.carryOutput.preamble,
                  ...(continuesAfter >= 0 ? { afterSeq: continuesAfter } : {})
                }
              }
            : {}),
          command: spec.file,
          args: spec.args,
          ...(!spec.transport
            ? {
                computerShell: true,
                computerShellCommand: spec.computerShellCommand
              }
            : {}),
          // Send cwd only when there IS one — an empty string used to travel as a
          // "path" and land the agent in the computer's launch directory. Absent,
          // the computer resolves the project's own checkout from `projectId`,
          // which is the only side that knows where it is.
          ...(spec.options.cwd ? { cwd: spec.options.cwd } : {}),
          ...(spec.projectId ? { projectId: spec.projectId } : {}),
          env: pickHubPtyEnv(spec.options.env),
          cols: spec.options.cols,
          rows: spec.options.rows
        }
        // Timeout 0 (none): latency here is unbounded in practice — a computer
        // restoring dozens of sessions at once, or one across a real network — and
        // whether the computer is still there is the heartbeat's question, not this
        // request's. A per-request deadline turned a slow spawn into a refused one.
        const requestSpawn = () =>
          gateway.request(computerId, HubToComputerMethods.ptySpawn, params, 0)
        if (spec.admission) {
          const requestPrioritize = () =>
            gateway.request(computerId, HubToComputerMethods.ptyPrioritize, {
              sessionId: spec.sessionId,
              spawnId
            })
          // Behind the gate like the spawn itself, so it can never overtake it. A
          // computer that predates admission answers `unimplemented`: nothing to do.
          entry.prioritize = () => {
            void (admitted ? admitted.then(requestPrioritize) : requestPrioritize()).catch(noop)
          }
        }

        // Handed to the caller as `whenSpawned`: the round-trip IS the readiness
        // signal, so anything that needs to know the session really started awaits
        // this rather than sampling `pid` on a timer.
        const whenSpawned = new Promise<PtySpawnConfirmation>((resolve, reject) => {
          const confirm = (spawnedPid: number | null, ownsStartupDeadline: boolean): void => {
            entry.pendingSpawn = undefined
            entry.spawnInFlight = false
            // Started: nothing left to move up the admission queue.
            entry.prioritize = undefined
            setPid(spawnedPid)
            // The computer replaced whatever ran under the id: nothing untracked left there.
            dropUntracked(computerId, spec.sessionId)
            resolve({ pid: spawnedPid, ownsStartupDeadline })
          }
          // No process started: the computer took the one it already ran over.
          const attach = (
            spawnedPid: number | null,
            taken: { seq: number; detected?: PtyDetectedSnapshot },
            via: 'spawn' | 'pending'
          ): void => {
            setPid(spawnedPid)
            bindTakenOver(entry, taken, via)
            resolve({
              pid: spawnedPid,
              ownsStartupDeadline: true,
              attached: {
                seq: entry.lastSeq,
                conversationId: taken.detected?.conversationId ?? null
              }
            })
          }
          const attempt = (): void => {
            void (admitted ? admitted.then(requestSpawn) : requestSpawn()).then(
              (res) => {
                const parsed = ptySpawnResultSchema.safeParse(res)
                if (parsed.success && parsed.data.adopted) {
                  attach(parsed.data.pid, parsed.data.adopted, 'spawn')
                  return
                }
                if (parsed.success && parsed.data.replacedLive) {
                  const replaced = parsed.data.replacedLive
                  recordPty(
                    'computer.orphan_replaced',
                    'warn',
                    `A terminal session the computer was still running (from before the hub ` +
                      `restarted) was replaced by a new start in its tab (${replaced.reason}).`,
                    {
                      computerId,
                      sessionId: spec.sessionId,
                      spawnId: replaced.spawnId ?? null,
                      reason: replaced.reason,
                      mode: spec.detection?.mode ?? null
                    }
                  )
                }
                const acked = spec.detection && parsed.success && parsed.data.detection === true
                if (entry.sealed) {
                  // Continued: frames up to the reply's seq are the scrollback this
                  // session already has. An older computer started fresh (no seq).
                  if (parsed.success && parsed.data.seq !== undefined)
                    entry.lastSeq = Math.max(entry.lastSeq, parsed.data.seq)
                  // Nothing was delivered yet: the continued buffer is the only one.
                  if (acked) ackDetection(entry, true)
                  entry.sealed = false
                  drain(entry)
                }
                if (acked) ackDetection(entry)
                else entry.preAckSignals = null
                confirm(
                  parsed.success ? parsed.data.pid : null,
                  requestsDeadline && parsed.success && parsed.data.startupDeadline === true
                )
              },
              (err: unknown) => {
                // Closed while its outcome was unknown: nothing tracks it any more.
                if (entry.disposed) return
                if (isConnectionLoss(err)) {
                  // No verdict — the computer may already be running it. Keep the
                  // session and settle it on reconnect (detach controller): resume
                  // if the computer holds it, report its real exit if it reaped it,
                  // send it again if it never arrived. Deliberately NOT a timer.
                  entry.pendingSpawn = {
                    resend: attempt,
                    confirm: (listedPid, listedBySpawnId, listed) =>
                      listed?.adopted
                        ? attach(
                            listedPid,
                            {
                              seq: listed.seq ?? entry.lastSeq,
                              ...(listed.detected ? { detected: listed.detected } : {})
                            },
                            'pending'
                          )
                        : confirm(listedPid, requestsDeadline && listedBySpawnId)
                  }
                  // A disconnect already detached every entry it could see; this
                  // one was sent after it, to a computer with no socket.
                  if (!entry.detached) membership.detach(entry)
                  return
                }
                // The computer refused the spawn: finalize (which emits the exit
                // through the buffering emitter, so a not-yet-subscribed caller still
                // gets it) AND propagate, so a caller awaiting confirmation sees the
                // failure rather than a promise that never settles.
                // A project with no folder on that computer, or a task folder deleted
                // there, is its own reason: the fix is the folder, not the computer.
                finalize(
                  entry,
                  null,
                  null,
                  isProjectNotPlacedError(err)
                    ? 'project-not-placed'
                    : isCwdMissingError(err)
                      ? 'cwd-missing'
                      : 'spawn-failed',
                  errorMessage(err)
                )
                reject(err)
              }
            )
          }
          attempt()
        })
        // Keep the rejection handled here too — `whenSpawned` is optional in the
        // seam, so a backend consumer that ignores it must not trip an unhandled
        // rejection. Attaching this does not consume it for anyone else.
        void whenSpawned.catch(noop)

        // Object.assign, NOT a spread: `pid` is a getter that tracks `setPid`, and
        // spreading would evaluate it once — freezing the handle's pid at its
        // pre-reply `null` for the life of the session.
        return Object.assign(handle, { whenSpawned })
      }

      const preceding = spawnFlights.get(key)
      if (sessions.has(key) || preceding) {
        const replacement = (preceding ?? Promise.resolve()).catch(noop).then(async () => {
          const old = sessions.get(key)
          if (old && !old.disposed && old.takenOver) {
            // Never silent: this ends an agent the hub took over after a restart.
            recordPty(
              'computer.adopted_replaced',
              'warn',
              'A new start replaced a terminal session taken over from before the hub restarted.',
              { computerId, sessionId: spec.sessionId, spawnId: old.spawnId ?? null }
            )
          }
          if (old && !old.disposed) {
            await gateway.request(
              computerId,
              HubToComputerMethods.ptyKill,
              {
                sessionId: spec.sessionId,
                ...(old.spawnId ? { spawnId: old.spawnId } : {})
              },
              0
            )
            finalize(old, null, null, 'replaced')
          }
          const handle = start()
          await handle.whenSpawned
          return handle
        })
        const flight = replacement.then(
          () => undefined,
          () => undefined
        )
        spawnFlights.set(key, flight)
        void flight.finally(() => {
          if (spawnFlights.get(key) === flight) spawnFlights.delete(key)
        })
        return replacement
      }
      const handle = start()
      if (handle.whenSpawned) {
        const flight = handle.whenSpawned.then(
          () => undefined,
          () => undefined
        )
        spawnFlights.set(key, flight)
        void flight.finally(() => {
          if (spawnFlights.get(key) === flight) spawnFlights.delete(key)
        })
      }
      return handle
    }
  }
}

// ===========================================================================
// Routing process backend
// ===========================================================================

export interface RoutingProcessBackendOptions {
  gateway: RoutingGateway
  /** Route a spawn to a computerId. `null` throws {@link NoComputerAvailableError}.
   *  Sync by necessity: the process manager's `doSpawn` is synchronous (also driven
   *  by restart timers), so it cannot await a reconnect. */
  resolveComputerId: (spec: ProcSpawnSpec) => string | null
  /**
   * Override how a spec becomes `proc.spawn` params. Default: treat
   * `spec.command` as a shell STRING (`shell: true`, no argv) — correct for the
   * process domain, whose commands are `pnpm dev`-style lines.
   *
   * The routed CHAT backend supplies its own: an agent spawn is a resolved
   * binary + argv that must reach execve UNSPLIT, so it passes `args` and leaves
   * `shell` unset. Without this seam the chat spawn inherited the shell-string
   * behavior and its argv was silently dropped.
   */
  buildSpawnParams?: (spec: ProcSpawnSpec) => Record<string, unknown>
  /**
   * Runs this backend does not track that their owner holds — the process manager's
   * runs adopted after a hub restart (orphaned, reached by session). A reconnect's
   * stray sweep leaves them alone.
   */
  keepUntracked?: (computerId: string, sessionId: string) => boolean
  /**
   * For a run the computer holds that this backend does not track (a previous hub
   * run's, not adopted): does the hub's database prove its owner gone — its process
   * row deleted? A reconnect ends it only then.
   */
  ownerGone?: OwnerGoneProbe
}

interface ProcEntry extends DetachableEntry, SeqGapState {
  key: string
  /** Highest contiguously-delivered stdout seq. Starts at **-1** for the same
   *  reason as {@link PtyEntry.lastSeq}: the computer's RingBuffer numbers its
   *  FIRST chunk 0, and `ingest` drops `seq <= lastSeq`, so a 0 here would
   *  silently discard the opening chunk of every routed session — which for a
   *  chat agent is its protocol handshake. */
  lastSeq: number
  /** Out-of-order stdout frames awaiting a gap fill (seq → data). */
  pending: Map<number, string>
  /** `lastSeq` the in-flight/last backfill was issued for; `null` = never. */
  backfilledAt: number | null
  disposed: boolean
  /** Computer unreachable, outcome unknown — see {@link joinDetachController} (detach-controller.ts). */
  detached: boolean
  dataEmitter: BufferingEmitter<{ chunk: string; stream: 'stdout' | 'stderr' }>
  /** stdout lost for good, in order with `dataEmitter` (emitted just before the frame after it). */
  gapEmitter: BufferingEmitter<OutputGap>
  /** The computer acked a write without confirming it (an older release): fired once. */
  unconfirmedWrites: Latch<{ computerId: string }>
  exitEmitter: BufferingEmitter<{ code: number | null; signal: string | null }>
  /** The computer confirmed the process runs (its `proc.spawn` reply carried a pid). */
  spawned: Latch<{ pid: number }>
  /** Set by `finalize` before the exit is emitted: why it ended, in the computer's words. */
  outcome?: ProcOutcome
}

/** How a routed process ended, beyond its code — for a caller that must say why. */
interface ProcOutcome {
  /** `spawn-failed`, `superseded`, a detach outcome (`reattach-timeout`, …). */
  reason?: string
  /** The computer's own message (its refusal, or the OS error it reported). */
  detail?: string
  /** A refused `proc.spawn`: its JSON-RPC code + `data` (e.g. `binary-not-found`). */
  refusal?: { code: number; data?: unknown }
}

/** A routed process with the extras the chat channel needs beyond `ProcHandle`. */
interface RoutedProc extends ProcHandle {
  readonly entry: ProcEntry
  onSpawned(cb: (e: { pid: number }) => void): ExecDisposable
  /** stdout the computer no longer holds was skipped (see {@link SeqGapState}). */
  onGap(cb: (gap: OutputGap) => void): ExecDisposable
  /** Its computer acks writes without confirming them (older release); once per process. */
  onWritesUnconfirmed(cb: (info: { computerId: string }) => void): ExecDisposable
  write(data: string, opts?: ChatWriteOptions): Promise<void>
}

/** Same shape `chatWriteError` (terminal chat-proc-handle) builds; duck-typed across the seam. */
function writeError(code: ChatWriteFailureCode, message: string): ChatWriteError {
  return Object.assign(new Error(message), {
    name: 'ChatWriteError',
    code
  }) as ChatWriteError
}

/** Same shape `chatSpawnError` builds. */
function spawnError(
  code: ChatSpawnFailureCode,
  message: string,
  binary?: string,
  path?: string
): ChatSpawnError {
  return Object.assign(new Error(message), {
    name: 'ChatSpawnError',
    code,
    ...(binary ? { binary } : {}),
    ...(path ? { path } : {})
  }) as ChatSpawnError
}

/** A request that may have run: link loss, disposal, or no reply in time. */
function outcomeUnknown(err: unknown): boolean {
  return isConnectionLoss(err) || err instanceof RpcTimeoutError
}

/**
 * A `ProcessBackend` analogous to {@link createRoutingPtyBackend}, including the
 * same ordering guarantees: stdout carries a monotonic per-session `seq`, gaps
 * trigger a `proc.getBufferSince` backfill, and delivery to the consumer stays
 * contiguous. That matters because this backend now also carries routed CHAT
 * agents, whose stdout is an NDJSON protocol stream — a dropped or reordered
 * chunk desynchronizes the driver's request correlation irrecoverably.
 *
 * stderr is diagnostic, unsequenced, and passed through in arrival order.
 *
 * The process manager's `ProcSpawnSpec` keys by `id` (the session id here) and
 * carries a single `command` string; the routing spawn forwards those to the
 * `proc.spawn` frame.
 */
export function createRoutingProcessBackend(options: RoutingProcessBackendOptions): ProcessBackend {
  return createRoutingProcessChannel(options).backend
}

/** Computers already reported for unconfirmed write replies — once each per hub run. */
const unconfirmedWrites = new Set<string>()

/**
 * One gateway subscription + one detach participant for every process it routes —
 * the routed CHAT backend shares a single channel across all its agents (it used to
 * build a backend, i.e. a listener pair and a participant, per spawn).
 */
function createRoutingProcessChannel(options: RoutingProcessBackendOptions): {
  backend: ProcessBackend
  spawnRouted(spec: ProcSpawnSpec, params?: Record<string, unknown>): RoutedProc
  /**
   * The channel's owner is done with it: leave the detach controller (runs still
   * live count as given up on). Every channel today lives as long as its gateway,
   * so nothing calls this yet — it is the explicit end a per-owner channel needs.
   */
  dispose(): void
} {
  const { gateway, resolveComputerId } = options
  const sessions = new Map<string, ProcEntry>()

  function finalize(
    entry: ProcEntry,
    code: number | null,
    signal: string | null,
    outcome?: ProcOutcome
  ): void {
    if (entry.disposed) return
    entry.disposed = true
    entry.pendingSpawn = undefined
    entry.spawnInFlight = false
    // A replaced entry is no longer the map's; never delete its successor.
    if (sessions.get(entry.key) === entry) sessions.delete(entry.key)
    if (outcome) entry.outcome = outcome
    entry.exitEmitter.emit({ code, signal })
  }

  /** Deliver every parked stdout frame in seq order — the process is ending. */
  function flushPending(entry: ProcEntry): void {
    for (const seq of [...entry.pending.keys()].sort((a, b) => a - b)) {
      if (seq <= entry.lastSeq) continue
      if (seq > entry.lastSeq + 1) lostOutput(entry, { fromSeq: entry.lastSeq + 1, toSeq: seq - 1 })
      entry.lastSeq = seq
      entry.dataEmitter.emit({
        chunk: entry.pending.get(seq)!,
        stream: 'stdout'
      })
    }
    entry.pending.clear()
  }

  function drain(entry: ProcEntry): void {
    while (!entry.disposed && entry.pending.has(entry.lastSeq + 1)) {
      const next = entry.lastSeq + 1
      const data = entry.pending.get(next)!
      entry.pending.delete(next)
      entry.lastSeq = next
      entry.dataEmitter.emit({ chunk: data, stream: 'stdout' })
    }
    if (entry.disposed || entry.pending.size === 0) return
    if (entry.pending.has(entry.lastSeq + 1)) return // filled by the loop above
    switch (seqGapNext(entry)) {
      case 'wait':
        return
      case 'skip': {
        // Unrecoverable (see SeqGapState): skip to the lowest pending seq rather
        // than stall the session forever — a visible gap beats a permanent hang.
        // The consumer is told (`onGap`): the bytes on either side are halves of
        // different lines, which a line reader must not join.
        const gap = seqGapSkip(entry)
        if (gap) {
          lostOutput(entry, gap)
          drain(entry)
        }
        return
      }
      case 'backfill':
        void backfill(entry)
    }
  }

  function lostOutput(entry: ProcEntry, gap: OutputGap): void {
    reportOutputGap('process', entry.computerId, entry.sessionId, gap)
    entry.gapEmitter.emit(gap)
  }

  async function backfill(entry: ProcEntry): Promise<void> {
    entry.backfilling = true
    let answered = false
    try {
      const res = await gateway.request(entry.computerId, HubToComputerMethods.procGetBufferSince, {
        sessionId: entry.sessionId,
        seq: entry.lastSeq
      })
      const parsed = procGetBufferSinceResultSchema.safeParse(res)
      if (parsed.success && !entry.disposed) {
        answered = true
        for (const frame of parsed.data.frames) {
          if (frame.seq > entry.lastSeq && !entry.pending.has(frame.seq)) {
            entry.pending.set(frame.seq, frame.data)
          }
        }
      }
    } catch {
      // Says nothing about the frames: retried (seqGapSettle), never skipped on.
    }
    seqGapSettle(entry, answered, () => drain(entry))
  }

  /** A frame from another spawn attempt under the same session id (a replaced process). */
  const foreign = (entry: ProcEntry, spawnId: string | undefined): boolean =>
    spawnId !== undefined && entry.spawnId !== undefined && spawnId !== entry.spawnId

  gateway.events.on('proc.data', (payload) => {
    const entry = sessions.get(sessionKey(payload.computerId, payload.sessionId))
    if (!entry || entry.disposed || foreign(entry, payload.spawnId)) return
    const stream = payload.stream ?? 'stdout'
    // stderr (and any legacy unsequenced frame) bypasses the ordering machinery.
    if (stream === 'stderr' || typeof payload.seq !== 'number') {
      entry.dataEmitter.emit({ chunk: payload.data, stream })
      return
    }
    if (payload.seq <= entry.lastSeq) return // duplicate / already delivered
    entry.pending.set(payload.seq, payload.data)
    drain(entry)
  })
  gateway.events.on('proc.exit', (payload) => {
    const entry = sessions.get(sessionKey(payload.computerId, payload.sessionId))
    if (!entry || foreign(entry, payload.spawnId)) return
    finalize(
      entry,
      payload.exitCode,
      payload.signal ?? null,
      payload.error || payload.reason
        ? {
            ...(payload.reason ? { reason: payload.reason } : {}),
            ...(payload.error ? { detail: payload.error } : {})
          }
        : undefined
    )
  })
  const membership = joinDetachController<ProcEntry>({
    gateway,
    sessions,
    kind: 'process',
    ...(options.ownerGone ? { ownerGone: options.ownerGone } : {}),
    listMethod: HubToComputerMethods.procList,
    killMethod: HubToComputerMethods.procKill,
    ...(options.keepUntracked ? { keepUntracked: options.keepUntracked } : {}),
    parseList: (raw) => {
      const parsed = procListResultSchema.safeParse(raw)
      return parsed.success ? toSessionList(parsed.data) : null
    },
    finalize: (entry, reason) => finalize(entry, null, reason, { reason }),
    resume: (entry, listed) => {
      entry.detached = false
      entry.pendingSpawn?.confirm(listed.pid ?? null, listed.spawnId !== undefined)
      entry.backfilledAt = null
      entry.backfillFailures = 0
      void backfill(entry)
    },
    settleExited: (entry, exit) => {
      entry.pendingSpawn?.confirm(exit.pid ?? null, exit.spawnId !== undefined)
      entry.detached = false
      void (async () => {
        await backfill(entry)
        flushPending(entry)
        finalize(entry, exit.exitCode, exit.signal)
      })()
    }
  })

  function spawnRouted(spec: ProcSpawnSpec, overrideParams?: Record<string, unknown>): RoutedProc {
    const computerId = resolveComputerId(spec)
    if (computerId == null) throw new NoComputerAvailableError(`process ${spec.id}`)

    const key = sessionKey(computerId, spec.id)
    const dataEmitter = new BufferingEmitter<{
      chunk: string
      stream: 'stdout' | 'stderr'
    }>()
    const exitEmitter = new BufferingEmitter<{
      code: number | null
      signal: string | null
    }>()
    const spawned = new Latch<{ pid: number }>()
    const entry: ProcEntry = {
      key,
      computerId,
      sessionId: spec.id,
      ...seqGapInit(),
      disposed: false,
      detached: false,
      dataEmitter,
      gapEmitter: new BufferingEmitter<OutputGap>(),
      unconfirmedWrites: new Latch<{ computerId: string }>(),
      exitEmitter,
      spawned
    }
    // A previous attempt still tracked under this id was given up on by its
    // owner (it is being replaced): end it, so it cannot claim the new one's frames.
    const previous = sessions.get(key)
    if (previous && previous !== entry) {
      finalize(previous, null, null, { reason: 'superseded' })
    }
    sessions.set(key, entry)

    let pid: number | undefined
    const handle: RoutedProc = {
      entry,
      get pid(): number | undefined {
        return pid
      },
      onData: (cb: (chunk: string, stream: 'stdout' | 'stderr') => void): ExecDisposable =>
        dataEmitter.on((v) => cb(v.chunk, v.stream)),
      // `finalize` records the outcome before it emits, so the computer's own reason
      // (a refusal, the OS error) travels with the exit.
      onExit: (
        cb: (e: { code: number | null; signal: string | null; detail?: string }) => void
      ): ExecDisposable =>
        exitEmitter.on((e) =>
          cb(entry.outcome?.detail ? { ...e, detail: entry.outcome.detail } : e)
        ),
      onSpawned: (cb) => spawned.on(cb),
      onGap: (cb) => entry.gapEmitter.on(cb),
      onWritesUnconfirmed: (cb) => entry.unconfirmedWrites.on(cb),
      /**
       * Write to the routed child's stdin. Beyond the `ProcessBackend` seam
       * (background processes never needed stdin), but the routed CHAT backend
       * built on this channel does — so the capability lives on the handle
       * rather than forcing callers to reach for the gateway directly.
       *
       * CONFIRMED: resolves when the computer reports the bytes reached the
       * process; rejects `link-down` (unreachable now, safe to retry with the
       * same `writeId`) or `not-delivered` (gone, replaced, stdin closed).
       */
      write: (data: string, opts?: ChatWriteOptions): Promise<void> => {
        if (entry.disposed) {
          return Promise.reject(writeError('not-delivered', `process ${spec.id} has ended`))
        }
        if (entry.detached) {
          return Promise.reject(
            writeError('link-down', `computer ${computerId} is unreachable; ${spec.id} not written`)
          )
        }
        return gateway
          .request(computerId, HubToComputerMethods.procWrite, {
            sessionId: spec.id,
            ...(entry.spawnId ? { spawnId: entry.spawnId } : {}),
            ...(opts?.writeId ? { writeId: opts.writeId } : {}),
            data
          })
          .then(
            (res) => {
              const parsed = procWriteResultSchema.safeParse(res)
              const confirmed = parsed.success && parsed.data.delivered === true
              // The chat on this process is told (once): delivery there is unconfirmed.
              if (!confirmed) entry.unconfirmedWrites.fire({ computerId })
              if (!confirmed && !unconfirmedWrites.has(computerId)) {
                // A computer older than confirmed writes acks everything — even a
                // write it dropped. Say so once; the chat still works, unconfirmed.
                unconfirmedWrites.add(computerId)
                try {
                  recordDiagnosticEvent({
                    level: 'warn',
                    source: 'main',
                    event: 'chat.write_unconfirmed',
                    message: `computer ${computerId} does not confirm writes (older release); chat delivery is unconfirmed there`,
                    payload: { computerId }
                  })
                } catch {
                  // Diagnostics are best-effort; the write itself succeeded.
                }
              }
            },
            (err: unknown) => {
              const message = err instanceof Error ? err.message : String(err)
              throw outcomeUnknown(err)
                ? writeError('link-down', message)
                : writeError('not-delivered', message)
            }
          )
      },
      kill: (signal?: string): Promise<boolean> => {
        if (entry.detached) {
          // Same rule as the pty handle: undeliverable now, and must not be
          // resumed or re-spawned later — stop tracking, recorded as given up on;
          // the reconnect sweep ends the computer's copy.
          membership.abandon(entry, 'closed-while-detached')
          entry.disposed = true
          entry.pendingSpawn = undefined
          if (sessions.get(entry.key) === entry) sessions.delete(entry.key)
          return Promise.resolve(false)
        }
        // Resolves once the computer reports the tree gone (it waits out SIGTERM,
        // then SIGKILLs survivors); an older computer replies at once with no verdict.
        return gateway
          .request(
            computerId,
            HubToComputerMethods.procKill,
            {
              sessionId: spec.id,
              // Only THIS attempt: a late kill must never reach a replacement.
              ...(entry.spawnId ? { spawnId: entry.spawnId } : {}),
              ...(signal ? { signal } : {})
            },
            PROC_KILL_TIMEOUT_MS
          )
          .then(
            (reply) => (reply as { clean?: unknown } | null)?.clean !== false,
            () => false
          )
      }
    }

    // Default: `ProcSpawnSpec.command` is a shell command STRING (e.g.
    // `pnpm dev`), so ask the computer to run it through a shell. `shell: true` —
    // NOT a hub-side `buildShellInvocation` — because that helper resolves the
    // HUB's `$SHELL`, a path that need not exist on the computer's machine (the
    // same hub-local assumption that makes `whichBinary` wrong for a routed
    // spawn). The computer wraps with ITS own shell. Overridable via
    // `buildSpawnParams` (the chat backend needs literal argv).
    const spawnId = randomUUID()
    entry.spawnId = spawnId
    const params = {
      ...(overrideParams ??
        options.buildSpawnParams?.(spec) ?? {
          sessionId: spec.id,
          command: spec.command,
          shell: true,
          // Same rule as pty.spawn: an absent cwd lets the computer resolve the
          // project's checkout, rather than an empty string travelling as a path.
          ...(spec.cwd ? { cwd: spec.cwd } : {}),
          // The user's own folder for the process (B3): a root of this spawn.
          ...(spec.cwd && spec.declaredCwd ? { declaredCwd: true } : {}),
          ...(spec.projectId ? { projectId: spec.projectId } : {}),
          env: spec.env,
          // A background process's computer sweeps its group when it exits on
          // its own (the hub used to, against its own pids).
          reapGroupOnExit: true,
          // No task, no project: a GLOBAL process, declared so — the computer
          // starts it in the machine bound as before §9 Phase 7c, where it refuses
          // any other spawn that names no scope.
          ...(!spec.taskId && !spec.projectId ? { global: true } : {})
        }),
      ...(spec.taskId ? { taskId: spec.taskId } : {}),
      // After the override: the idempotency key is the transport's, not the
      // caller's — see `spawnIdField` in frames.ts.
      spawnId
    }
    const setSpawnedPid = (next: number | null): void => {
      entry.pendingSpawn = undefined
      entry.spawnInFlight = false
      // `pid` is nullable on the wire (immediate spawn failure); the handle
      // exposes `number | undefined`, so map null → undefined.
      pid = next ?? undefined
      // A pid-less reply is NOT a start: the computer's exit (with its error) follows.
      if (next != null && !entry.disposed) spawned.fire({ pid: next })
    }
    // No request timeout, and a lost reply is UNKNOWN rather than failed — the
    // same rules and reasons as the pty spawn above.
    // The path scope the spawn was started in (the hub's authorized task/project,
    // platform/path-scope) is the spawn's own: a re-send after a lost reply runs
    // outside that request, yet must reach the computer with the same scope.
    const spawnScope = currentPathScope()
    const send = (): Promise<unknown> =>
      spawnScope
        ? runInPathScope(spawnScope, () =>
            gateway.request(computerId, HubToComputerMethods.procSpawn, params, 0)
          )
        : gateway.request(computerId, HubToComputerMethods.procSpawn, params, 0)
    const attempt = (): void => {
      void send().then(
        (res) => {
          const parsed = procSpawnResultSchema.safeParse(res)
          if (parsed.success) setSpawnedPid(parsed.data.pid)
          else {
            entry.pendingSpawn = undefined
            entry.spawnInFlight = false
          }
        },
        (err: unknown) => {
          if (entry.disposed) return
          if (isConnectionLoss(err)) {
            entry.pendingSpawn = {
              resend: attempt,
              confirm: (listedPid) => setSpawnedPid(listedPid)
            }
            if (!entry.detached) membership.detach(entry)
            return
          }
          finalize(entry, null, 'spawn-failed', {
            reason: 'spawn-failed',
            detail: errorMessage(err),
            ...(err instanceof RpcError ? { refusal: { code: err.code, data: err.data } } : {})
          })
        }
      )
    }
    entry.spawnInFlight = true
    attempt()

    return handle
  }

  return {
    spawnRouted,
    dispose: () => membership.leave(),
    backend: {
      spawn: (spec: ProcSpawnSpec): ProcHandle => spawnRouted(spec),
      // Crash-reap (process-manager.ts's reapStaleIfNeeded) is a local-backend-only
      // feature: it depends on inspecting/killing a bare OS pid, and a routed
      // session only ever exposes the computer's own sessionId/key, not one the hub
      // can act on independently. `getCommandLine` -> null is the same "can't
      // verify, so don't touch it" signal `localProcessBackend` returns on win32.
      getCommandLine(): Promise<string | null> {
        return Promise.resolve(null)
      },
      killByPid(): void {
        // Nothing to kill: same reasoning as `getCommandLine` above — the pid a
        // routed session reports belongs to the computer's machine, so the hub has
        // no process of its own to signal.
      },
      /** cpu/memory + title, asked of each process's own computer. */
      async stats(ids: string[]) {
        const byComputer = new Map<string, string[]>()
        for (const id of ids) {
          const entry = [...sessions.values()].find((e) => e.sessionId === id && !e.disposed)
          if (!entry) continue
          const list = byComputer.get(entry.computerId) ?? []
          list.push(id)
          byComputer.set(entry.computerId, list)
        }
        const merged: Record<string, { cpu: number; rss: number; title: string | null }> = {}
        await Promise.all(
          [...byComputer].map(async ([computerId, sessionIds]) => {
            try {
              const res = await gateway.request(computerId, HubToComputerMethods.procStats, {
                sessionIds
              })
              Object.assign(merged, procStatsResultSchema.parse(res).stats)
            } catch {
              // Unreachable or older computer: no numbers for its processes this tick.
            }
          })
        )
        return merged
      },
      /**
       * Runs `computerId` holds that no entry here tracks — a previous hub's (it
       * restarted; the computer kept them). The computer is the authority.
       */
      async listSessions(computerId: string) {
        const listed = procListResultSchema.parse(
          await gateway.request(computerId, HubToComputerMethods.procList, {})
        )
        return listed.sessions
          .filter((l) => {
            const entry = sessions.get(sessionKey(computerId, l.sessionId))
            return !entry || entry.disposed
          })
          .map((l) => ({ sessionId: l.sessionId, ...(l.pid !== undefined ? { pid: l.pid } : {}) }))
      },
      /** End such a run on its computer (the computer tree-kills it). */
      async killSession(computerId: string, sessionId: string) {
        const reply = await gateway.request(
          computerId,
          HubToComputerMethods.procKill,
          { sessionId },
          PROC_KILL_TIMEOUT_MS
        )
        if ((reply as { clean?: unknown } | null)?.clean === false) {
          throw new Error('part of the run outlived SIGKILL on its computer')
        }
      }
    }
  }
}

// ===========================================================================
// Routing chat backend
// ===========================================================================

export interface RoutingChatBackendOptions {
  gateway: RoutingGateway
  /** Route a spawn to a computerId. `null` throws {@link NoComputerAvailableError}. */
  resolveComputerId: (spec: ChatSpawnSpec) => string | null
  /** Asked before a spawn, for its task. */
  gate?: ComputerWorkGate
  /** In-process computer/host bridge: generation-scoped pipe backpressure, no RPC wait. */
  outputFlow?(sessionId: string, spawnId: string | undefined, paused: boolean): void
  onPhysicalExit?(sessionId: string, spawnId: string | undefined, cb: () => void): ExecDisposable
}

/**
 * A `ChatBackend` that forwards remote spawns over the gateway, so a chat-mode
 * agent runs on a computer exactly as a terminal (pty) agent already does.
 *
 * Rides the SAME sequenced duplex `proc.*` channel as
 * {@link createRoutingProcessBackend} — no `chat.*` namespace. A chat agent is
 * just a child process whose stdout happens to be NDJSON; giving it a private
 * namespace would mean two wire contracts to keep ordered and duplex-correct.
 *
 * Line framing is NOT done here: raw chunks are handed to the transport, which
 * reassembles lines hub-side (`createLineSplitter`) and feeds its
 * `ChatSessionDriver`. So the computer stays a byte pipe and all protocol state —
 * handshake, request correlation — remains on the hub.
 */
export function createRoutingChatBackend(options: RoutingChatBackendOptions): ChatBackend {
  const { gateway, resolveComputerId, gate } = options
  // ONE channel for every agent: one gateway listener pair and one detach
  // participant, however many agents run (a channel per spawn leaked both).
  const channel = createRoutingProcessChannel({
    gateway,
    resolveComputerId: (procSpec) => procSpec.computerId ?? null
  })

  /** Why the start failed, from the computer's refusal or the exit it reported. */
  function toSpawnError(spec: ChatSpawnSpec, outcome: ProcOutcome | undefined): ChatSpawnError {
    const detail = outcome?.detail ?? 'the process ended before it started'
    const data = outcome?.refusal?.data as
      | { reason?: unknown; binary?: unknown; path?: unknown }
      | undefined
    if (data?.reason === ProcRefusalReasons.cwdMissing) {
      return spawnError(
        'cwd-missing',
        detail,
        undefined,
        typeof data.path === 'string' ? data.path : spec.cwd
      )
    }
    if (data?.reason === ProcRefusalReasons.binaryNotFound) {
      return spawnError(
        'cli-not-installed',
        detail,
        typeof data.binary === 'string' ? data.binary : spec.binaryName
      )
    }
    // A computer older than the `cwd-missing` refusal: Node's bare ENOENT is either a
    // missing binary or a missing cwd, and the binary was already found there.
    if (/\bENOENT\b/.test(detail)) return spawnError('cli-not-installed', detail, spec.binaryName)
    if (outcome?.refusal?.code === ComputerTransportErrorCodes.refusedByComputer) {
      return spawnError('spawn-refused', detail)
    }
    return spawnError('spawn-failed', detail)
  }

  /** Where each session's agent is waiting to start: `prioritize` asks there. */
  const queuedOn = new Map<string, string>()

  return {
    prioritize(sessionId: string): void {
      const computerId = queuedOn.get(sessionId)
      if (computerId == null) return
      // A computer that predates `proc.prioritize` answers `unimplemented`: FIFO.
      void gateway
        .request(computerId, HubToComputerMethods.procPrioritize, { sessionId })
        .catch(() => undefined)
    },
    async spawn(spec: ChatSpawnSpec): Promise<ChatProcHandle> {
      const computerId = resolveComputerId(spec)
      if (computerId == null) throw new NoComputerAvailableError(`chat agent ${spec.binaryName}`)
      queuedOn.set(spec.sessionId, computerId)
      if (gate) await gate(computerId, spawnWork(spec))

      const procHandle = channel.spawnRouted(
        {
          id: spec.sessionId,
          taskId: spec.taskId,
          projectId: spec.projectId ?? null,
          computerId,
          // The binary NAME, resolved against the COMPUTER's PATH — never a
          // hub-resolved absolute path, which would not exist there.
          command: spec.binaryName,
          cwd: spec.cwd,
          env: spec.env
        } as never,
        {
          sessionId: spec.sessionId,
          // An agent spawn is a binary + argv, NOT a shell string: `shell` stays
          // unset so `sh <script>` remains two argv entries and the computer looks
          // the binary up (refusing with its name when it is missing).
          command: spec.binaryName,
          args: spec.args,
          // Same rule as pty/proc: absent rather than empty, so the computer
          // resolves the project's checkout instead of taking '' as a path.
          ...(spec.cwd ? { cwd: spec.cwd } : {}),
          ...(spec.projectId ? { projectId: spec.projectId } : {}),
          env: spec.env,
          // Agent starts queue on the computer (a restore must not start them all at once).
          admission: spec.admission ?? 'foreground'
        }
      )

      // `onSpawn` = the computer's `proc.spawn` reply carried a pid: only then is
      // there a process to talk to. (It used to fire a tick after the request was
      // SENT, so a message written right away met a driver that was not started.)
      let started = false
      procHandle.onSpawned(() => {
        started = true
        // Started: nothing left to move up the queue.
        if (queuedOn.get(spec.sessionId) === computerId) queuedOn.delete(spec.sessionId)
      })
      const failed = new Latch<Error>()
      procHandle.onExit(() => {
        // Ended without ever starting: the start failed — say why.
        if (!started) failed.fire(toSpawnError(spec, procHandle.entry.outcome))
      })

      return {
        get pid(): number {
          return procHandle.pid ?? 0
        },
        onSpawn: (cb) => procHandle.onSpawned(() => cb()),
        onStdout: (cb) =>
          procHandle.onData((chunk, stream) => {
            if (stream !== 'stderr') cb(chunk)
          }),
        onStderr: (cb) =>
          procHandle.onData((chunk, stream) => {
            if (stream === 'stderr') cb(chunk)
          }),
        onGap: (cb) => procHandle.onGap(cb),
        onWritesUnconfirmed: (cb) => procHandle.onWritesUnconfirmed(cb),
        onExit: (cb) => procHandle.onExit((e) => cb({ code: e.code, signal: e.signal })),
        onError: (cb) => failed.on(cb),
        ...(options.outputFlow
          ? {
              setOutputPaused: (paused: boolean) =>
                options.outputFlow!(spec.sessionId, procHandle.entry.spawnId, paused)
            }
          : {}),
        ...(options.onPhysicalExit
          ? {
              onPhysicalExit: (cb: () => void) =>
                options.onPhysicalExit!(spec.sessionId, procHandle.entry.spawnId, cb)
            }
          : {}),
        write: (data, opts) => procHandle.write(data, opts),
        kill: (signal) => procHandle.kill(signal)
      }
    }
  }
}

// ===========================================================================
// Remote worktree adapters
// ===========================================================================

export interface RemoteWorktreeAdaptersOptions {
  gateway: RoutingGateway
  /** In-process adapters. Used ONLY for the ops that are hub-owned by design —
   *  the `<ROOT>/storage` artifact paths (see docs/exec-boundary.md). Every
   *  workspace op requires a computer. */
  local: Pick<WorktreeExecAdapters, 'hubPathExists' | 'removeArtifactDir'>
  /**
   * The computer a given TASK's worktree work belongs to, or null for hub-local.
   * Takes the taskId because that is the only thing a computer can be resolved
   * from (`resolveTaskComputerId`). Previously argument-less, which is why the
   * composition root had to pin it to `() => null` and every method degraded to
   * local — so a task whose agent ran on a computer got its worktree on the hub.
   */
  resolveComputerId: (taskId: string) => string | null | Promise<string | null>
  /**
   * The computer that HOLDS a task's worktree — where `removeWorktree` goes. It can
   * differ from {@link resolveComputerId}: an unbound task's computer is whichever is
   * the default NOW, the worktree stays on the one that made it. Omitted: the task's
   * computer.
   */
  resolveWorktreeComputerId?: (taskId: string) => string | null | Promise<string | null>
  /** Asked before every routed op, for its task. */
  gate?: ComputerWorkGate
}

/**
 * A COMPLETE `WorktreeExecAdapters` that forwards git/fs work to a computer.
 */
/**
 * Request limits for a task's worktree steps — never the gateway's 30 s default, as
 * the git panel's ops (`gitOpTimeoutMs`). Create / remove / ignored-file copy can
 * be slow on a big repo, and the setup script runs up to 5 min on the computer:
 * the request outlives it, so its result arrives rather than a timeout while it runs.
 */
const WORKTREE_LONG_STEP_TIMEOUT_MS = 15 * 60_000
/** Probes (repo? branch? path?). */
const WORKTREE_PROBE_TIMEOUT_MS = 2 * 60_000

export function createRemoteWorktreeAdapters(
  options: RemoteWorktreeAdaptersOptions
): WorktreeExecAdapters {
  const { gateway, local, gate } = options
  /** The task's computer, admitted by the gate before any op reaches it. */
  const admitted = async (
    taskId: string,
    resolve: (taskId: string) => string | null | Promise<string | null>
  ): Promise<string | null> => {
    const computerId = await resolve(taskId)
    if (computerId != null && gate) await gate(computerId, { kind: 'task', id: taskId })
    return computerId
  }
  const resolveComputerId = (taskId: string) => admitted(taskId, options.resolveComputerId)
  const resolveWorktreeComputerId = (taskId: string) =>
    admitted(taskId, options.resolveWorktreeComputerId ?? options.resolveComputerId)

  return {
    async createWorktree(taskId, repoPath, worktreePath, branch, sourceBranch) {
      const computerId = await resolveComputerId(taskId)
      if (computerId == null)
        throw new NoComputerAvailableError(`worktree create for task ${taskId}`)
      if (!branch) {
        // An existing branch, checked out as is: `git.createWorktree` requires a new
        // branch, so this goes as the git panel's own `addWorktree` op ("Use existing
        // branch"), which every computer answers.
        await gateway.request(
          computerId,
          HubToComputerMethods.gitOp,
          {
            op: 'addWorktree',
            input: { repoPath, targetPath: worktreePath, sourceBranch },
            mutates: true
          },
          WORKTREE_LONG_STEP_TIMEOUT_MS
        )
        return { computerId }
      }
      await gateway.request(
        computerId,
        HubToComputerMethods.gitCreateWorktree,
        { repoPath, worktreePath, branch, sourceBranch },
        WORKTREE_LONG_STEP_TIMEOUT_MS
      )
      return { computerId }
    },

    async removeWorktree(taskId, projectPath, worktreePath) {
      const computerId = await resolveWorktreeComputerId(taskId)
      if (computerId == null)
        throw new NoComputerAvailableError(`worktree remove for task ${taskId}`)
      const res = await gateway.request(
        computerId,
        HubToComputerMethods.gitRemoveWorktree,
        { projectPath, worktreePath },
        WORKTREE_LONG_STEP_TIMEOUT_MS
      )
      return gitRemoveWorktreeResultSchema.parse(res)
    },

    async runWorktreeSetupScript(taskId, worktreePath, repoPath, sourceBranch) {
      const computerId = await resolveComputerId(taskId)
      if (computerId == null)
        throw new NoComputerAvailableError(`worktree setup for task ${taskId}`)
      const res = await gateway.request(
        computerId,
        HubToComputerMethods.gitRunWorktreeSetupScript,
        {
          worktreePath,
          repoPath,
          sourceBranch
        },
        WORKTREE_LONG_STEP_TIMEOUT_MS
      )
      return gitRunWorktreeSetupScriptResultSchema.parse(res)
    },

    async copyIgnoredFiles(taskId, repoPath, worktreePath, behavior, customPaths) {
      const computerId = await resolveComputerId(taskId)
      if (computerId == null)
        throw new NoComputerAvailableError(`ignored-file copy for task ${taskId}`)
      await gateway.request(
        computerId,
        HubToComputerMethods.gitCopyIgnoredFiles,
        { repoPath, worktreePath, behavior, customPaths },
        WORKTREE_LONG_STEP_TIMEOUT_MS
      )
    },

    async getCurrentBranch(taskId, repoPath) {
      const computerId = await resolveComputerId(taskId)
      if (computerId == null)
        throw new NoComputerAvailableError(`git branch read for task ${taskId}`)
      const res = await gateway.request(
        computerId,
        HubToComputerMethods.gitGetCurrentBranch,
        { repoPath },
        WORKTREE_PROBE_TIMEOUT_MS
      )
      return gitGetCurrentBranchResultSchema.parse(res).branch
    },

    async isGitRepo(taskId, path) {
      const computerId = await resolveComputerId(taskId)
      if (computerId == null)
        throw new NoComputerAvailableError(`git repo probe for task ${taskId}`)
      const res = await gateway.request(
        computerId,
        HubToComputerMethods.gitIsGitRepo,
        { path },
        WORKTREE_PROBE_TIMEOUT_MS
      )
      return gitIsGitRepoResultSchema.parse(res).isGitRepo
    },

    // WORKSPACE path probe → routed (the workspace lives on the computer).
    async pathExists(taskId, path) {
      const computerId = await resolveComputerId(taskId)
      if (computerId == null) throw new NoComputerAvailableError(`path probe for task ${taskId}`)
      const res = await gateway.request(
        computerId,
        HubToComputerMethods.fsPathExists,
        { path },
        WORKTREE_PROBE_TIMEOUT_MS
      )
      return fsPathExistsResultSchema.parse(res).exists
    },

    // HUB-storage ops: always local, never routed, and never require a computer.
    // Artifacts live under the hub's own <ROOT>/storage — that directory does not
    // exist on a computer, and routing these made archiving a task impossible
    // whenever no computer was connected.
    hubPathExists(absPath) {
      return local.hubPathExists(absPath)
    },

    removeArtifactDir(absDir) {
      return local.removeArtifactDir(absDir)
    }
  }
}

// ===========================================================================
// Workspace filesystem adapters
// ===========================================================================

export interface RemoteFsAdaptersOptions {
  gateway: RoutingGateway
  /**
   * In-process filesystem, used ONLY when `computerId` is null — i.e. this hub has
   * no computer to ask. See the note on `WorkspaceFsAdapters`: that is a boundary
   * condition (standalone/fork sidecar, or before the local computer enrolls), not
   * a preference for the hub's disk. Whenever a computer is connected the caller's
   * resolver returns it and nothing here touches local. On a hub with
   * `SLAYZONE_HUB_ENABLE_PROCESSES=0` every `createLocalWorkspaceFs` op refuses
   * (`NO_COMPUTER_CONNECTED`), so there the null branch is "connect a computer".
   */
  local: LocalWorkspaceFs
  /** Mint a correlation id for a watch. Injected so tests are deterministic. */
  newWatchId?: () => string
  // No gate of its own: whether the caller may use the computer is the gateway's one
  // owner check (`authorizeRequest`, G2), asked for every request it sends.
}

let watchSeq = 0

/**
 * `WorkspaceFsAdapters` that forward filesystem work to a computer's `fs.*` frames.
 *
 * Every method takes the computer explicitly rather than deriving it from a taskId
 * (as the worktree adapters do). The directory picker is the reason: it has to
 * describe a machine's disk BEFORE a project — let alone a task — exists, so
 * there is nothing to resolve from. Callers that do have a task resolve it once,
 * with the same `resolveExecComputer` the pty backend uses, and pass the result.
 */
export function createRemoteFsAdapters(options: RemoteFsAdaptersOptions): WorkspaceFsAdapters {
  const { gateway, local } = options
  const newWatchId = options.newWatchId ?? (() => `w${++watchSeq}`)

  const req = async <T>(
    computerId: string,
    method: string,
    params: unknown,
    schema: { parse: (v: unknown) => T }
  ): Promise<T> => {
    return gateway.request(computerId, method, params).then((res) => schema.parse(res))
  }

  return {
    async listRoots(computerId) {
      if (computerId == null) return local.listRoots()
      return req(computerId, HubToComputerMethods.fsListRoots, {}, fsListRootsResultSchema)
    },

    async listDir(computerId, path, opts) {
      if (computerId == null) return local.listDir(path, opts)
      return req(
        computerId,
        HubToComputerMethods.fsListDir,
        { path, dirsOnly: opts?.dirsOnly, includeHidden: opts?.includeHidden },
        fsListDirResultSchema
      )
    },

    async mkdir(computerId, path) {
      if (computerId == null) return local.mkdir(path)
      return req(computerId, HubToComputerMethods.fsMkdir, { path }, fsMkdirResultSchema)
    },

    async pathExists(computerId, path) {
      if (computerId == null) return local.pathExists(path)
      const res = await req(
        computerId,
        HubToComputerMethods.fsPathExists,
        { path },
        fsPathExistsResultSchema
      )
      return res.exists
    },

    async setAllowedRoots(computerId, roots) {
      if (computerId == null) return local.setAllowedRoots(roots)
      return req(
        computerId,
        HubToComputerMethods.computerSetAllowedRoots,
        { roots },
        computerSetAllowedRootsResultSchema
      )
    },

    async resolveProjectPath(computerId, projectId) {
      if (computerId == null) return local.resolveProjectPath(projectId)
      return req(
        computerId,
        HubToComputerMethods.projectResolvePath,
        { projectId },
        projectResolvePathResultSchema
      )
    },

    async setProjectPath(computerId, projectId, path) {
      if (computerId == null) return local.setProjectPath(projectId, path)
      return req(
        computerId,
        HubToComputerMethods.projectSetPath,
        { projectId, path },
        projectSetPathResultSchema
      )
    },

    async forgetProjectPath(computerId, projectId) {
      if (computerId == null) return local.forgetProjectPath(projectId)
      await req(computerId, HubToComputerMethods.projectForgetPath, { projectId }, fsOkResultSchema)
    },

    async discoverRepos(computerId, rootPath, maxDepth) {
      if (computerId == null) return local.discoverRepos(rootPath, maxDepth)
      const res = await req(
        computerId,
        HubToComputerMethods.fsDiscoverRepos,
        { rootPath, maxDepth },
        fsDiscoverReposResultSchema
      )
      return res.repos
    },

    async readDir(computerId, rootPath, dirPath) {
      if (computerId == null) return local.readDir(rootPath, dirPath)
      const res = await req(
        computerId,
        HubToComputerMethods.fsReadDir,
        { rootPath, dirPath },
        fsReadDirResultSchema
      )
      return res.entries
    },

    async readFile(computerId, rootPath, filePath, force, revision) {
      if (computerId == null) return local.readFile(rootPath, filePath, force, revision)
      return req(
        computerId,
        HubToComputerMethods.fsReadFile,
        { rootPath, filePath, force, ...(revision ? { revision } : {}) },
        fsReadFileResultSchema
      )
    },

    async readBytes(computerId, rootPath, filePath, offset, length) {
      if (computerId == null) return local.readBytes(rootPath, filePath, offset, length)
      const res = await req(
        computerId,
        HubToComputerMethods.fsReadBytes,
        { rootPath, filePath, offset, length },
        fsReadBytesResultSchema
      ).catch((err: unknown) => {
        throw asFsErrnoError(err)
      })
      return {
        bytes: Buffer.from(res.data, 'base64'),
        size: res.size,
        mtimeMs: res.mtimeMs,
        eof: res.eof
      }
    },

    async writeFile(computerId, rootPath, filePath, content) {
      if (computerId == null) return local.writeFile(rootPath, filePath, content)
      const result = await req(
        computerId,
        HubToComputerMethods.fsWriteFile,
        { rootPath, filePath, ...(typeof content === 'string' ? { content } : { edit: content }) },
        fsWriteFileResultSchema
      )
      return result.revision
    },

    async createFile(computerId, rootPath, filePath) {
      if (computerId == null) return local.createFile(rootPath, filePath)
      await req(
        computerId,
        HubToComputerMethods.fsCreateFile,
        { rootPath, filePath },
        fsOkResultSchema
      )
    },

    async createDir(computerId, rootPath, dirPath) {
      if (computerId == null) return local.createDir(rootPath, dirPath)
      await req(
        computerId,
        HubToComputerMethods.fsCreateDir,
        { rootPath, dirPath },
        fsOkResultSchema
      )
    },

    async rename(computerId, rootPath, oldPath, newPath) {
      if (computerId == null) return local.rename(rootPath, oldPath, newPath)
      await req(
        computerId,
        HubToComputerMethods.fsRename,
        { rootPath, oldPath, newPath },
        fsOkResultSchema
      )
    },

    async delete(computerId, rootPath, targetPath) {
      if (computerId == null) return local.delete(rootPath, targetPath)
      await req(
        computerId,
        HubToComputerMethods.fsDelete,
        { rootPath, targetPath },
        fsOkResultSchema
      )
    },

    async copyIn(computerId, rootPath, absoluteSrc, targetDir) {
      if (computerId == null) return local.copyIn(rootPath, absoluteSrc, targetDir)
      const res = await req(
        computerId,
        HubToComputerMethods.fsCopyIn,
        { rootPath, absoluteSrc, targetDir },
        fsCopyInResultSchema
      )
      return res.path
    },

    async copy(computerId, rootPath, srcPath, destPath) {
      if (computerId == null) return local.copy(rootPath, srcPath, destPath)
      await req(
        computerId,
        HubToComputerMethods.fsCopy,
        { rootPath, srcPath, destPath },
        fsOkResultSchema
      )
    },

    async gitStatus(computerId, rootPath) {
      if (computerId == null) return local.gitStatus(rootPath)
      return req(
        computerId,
        HubToComputerMethods.fsGitStatus,
        { rootPath },
        fsGitStatusResultSchema
      )
    },

    async searchFiles(computerId, rootPath, query, opts) {
      if (computerId == null) return local.searchFiles(rootPath, query, opts)
      return req(
        computerId,
        HubToComputerMethods.fsSearchFiles,
        { rootPath, query, options: opts },
        fsSearchFilesResultSchema
      )
    },

    async listAllFiles(computerId, rootPath) {
      if (computerId == null) return local.listAllFiles(rootPath)
      return req(
        computerId,
        HubToComputerMethods.fsListAllFiles,
        { rootPath },
        fsListAllFilesResultSchema
      )
    },

    /**
     * Routed watch.
     *
     * Returns its disposer SYNCHRONOUSLY (callers are tRPC `observable()` bodies,
     * which must hand back a teardown before any await) while the `fs.watchStart`
     * round-trip runs in the background. Disposing before that lands sets
     * `stopped`, so the late `then` sends `fs.watchStop` immediately instead of
     * leaving an orphan watcher running on the computer forever.
     *
     * A computer disconnect COMPLETES the stream rather than silently going quiet:
     * the client must learn its view may be stale and resubscribe, and a watcher
     * that stops emitting is indistinguishable from a directory that stopped
     * changing.
     */
    watch(computerId, rootPath, listener) {
      if (computerId == null) return local.watch(rootPath, listener)

      const watchId = newWatchId()
      let stopped = false

      const onChange = (e: {
        computerId: string
        watchId: string
        type: 'changed' | 'deleted'
        relPath: string
      }): void => {
        if (e.computerId !== computerId || e.watchId !== watchId) return
        listener({ type: e.type, root: rootPath, relPath: e.relPath })
      }
      const onDisconnected = (e: { computerId: string }): void => {
        if (e.computerId === computerId) stop()
      }

      gateway.events.on('fs.change', onChange)
      gateway.events.on('computer-disconnected', onDisconnected)
      gateway.events.on('computer-lost', onDisconnected)

      // A watch the gateway refuses never starts (recorded like any other failure
      // below); its stop is refused the same way.
      const started = gateway.request(computerId, HubToComputerMethods.fsWatchStart, {
        watchId,
        rootPath
      })
      void started
        .then(() => {
          if (stopped) {
            void gateway
              .request(computerId, HubToComputerMethods.fsWatchStop, {
                watchId
              })
              .catch(() => {
                /* computer gone — its watcher died with the connection */
              })
          }
        })
        .catch((err) => {
          recordDiagnosticEvent({
            level: 'warn',
            source: 'server',
            event: 'fs.watch_start_failed',
            message: err instanceof Error ? err.message : String(err),
            payload: { computerId, rootPath }
          })
        })

      function stop(): void {
        if (stopped) return
        stopped = true
        gateway.events.off('fs.change', onChange)
        gateway.events.off('computer-disconnected', onDisconnected)
        gateway.events.off('computer-lost', onDisconnected)
        // Sent at once; a stop that overtakes a still-pending start is sent again
        // once the start is answered (above).
        void gateway
          .request(computerId!, HubToComputerMethods.fsWatchStop, { watchId })
          .catch(() => {
            /* already gone, or refused like its start */
          })
      }
      return stop
    }
  }
}

/**
 * The computer's own fs answer (`data.errno`, see `fsErrnoErrorDataSchema`) as the
 * error an in-process read throws — `code: 'ENOENT'` etc. — so callers handle routed
 * and local reads alike. Anything else (a refusal, a lost connection) passes as is.
 */
function asFsErrnoError(err: unknown): unknown {
  if (!(err instanceof RpcError)) return err
  const data = fsErrnoErrorDataSchema.safeParse(err.data)
  if (!data.success) return err
  return Object.assign(new Error(err.message), { code: data.data.errno })
}

/** A computer's answer that it has no `pty.relay` (see {@link ComputerUpdatePendingError}). */
function isUnknownRelayAnswer(err: unknown): boolean {
  if (err instanceof ComputerUpdatePendingError) return err.method === HubToComputerMethods.ptyRelay
  if (!(err instanceof RpcError)) return false
  return (
    err.code === -32601 ||
    (err.code === ComputerTransportErrorCodes.unimplemented &&
      err.message === `unimplemented: ${HubToComputerMethods.ptyRelay}`)
  )
}

/**
 * Whether the hub has not already detected what a signal reports. Output-derived parts
 * up to `detectFromSeq` were detected hub-side before the computer took over; an exit
 * error is about the exit, not output — kept whatever its seq (M1: one sent before any
 * output, at seq -1, was dropped and the "session expired" overlay never showed).
 */
function signalIsNew(signal: { seq: number; error?: unknown }, detectFromSeq: number): boolean {
  return signal.seq > detectFromSeq || signal.error != null
}
