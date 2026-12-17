import type { ChatTaskAdmission, ChatTaskPermit } from '@slayzone/chat-runtime/server'
/**
 * Computer-side pty exec handlers. Spawns node-pty processes on the computer
 * machine and streams their output back to the hub as `pty.data` notifications,
 * each carrying a MONOTONIC per-session sequence number (assigned by a
 * per-session {@link RingBuffer}). The hub detects gaps and replays them via
 * `pty.getBufferSince`; on process exit the computer emits `pty.exit`.
 *
 * This mirrors the terminal domain's pty-manager seq/buffer semantics, scoped
 * down to the exec surface the computer protocol exposes.
 *
 * The computer also OWNS each session's lifecycle verdicts, because it is the only
 * side that sees the output directly and the only side whose view survives a
 * dropped hub connection:
 *   - the startup deadline (`startupTimeoutMs`): no output at all in time ⇒ killed,
 *     with `pty.exit` saying `reason: 'startup-timeout'`;
 *   - exits, remembered as tombstones and reported by `pty.list`, so a hub that
 *     was away settles them with the real code;
 *   - spawn idempotency (`spawnId`): a repeat of the same attempt — the hub
 *     re-sending a spawn whose reply it lost — returns the running process.
 *   - agent-start admission (`admission`): an agent spawn waits for a slot in the
 *     computer-wide queue (spawn-admission.ts) before it is started; the reply and
 *     the startup deadline both begin when it LEAVES the queue. Input, resizes and
 *     kills sent meanwhile apply to the queued start — see {@link QueuedSpawn}.
 *
 * @module computer/handlers/pty
 */

import {
  HubToComputerMethods,
  ptyBackgroundJobsParamsSchema,
  type PtyBackgroundJobsResult,
  ptyGetBufferSinceParamsSchema,
  ptyKillParamsSchema,
  type PtyListResult,
  type PtyDetectedSnapshot,
  ptyPrioritizeParamsSchema,
  type PtySpawnParams,
  type PtyWarmSpawnParams,
  ptyResizeParamsSchema,
  ptyDoctorParamsSchema,
  ptyCliVersionParamsSchema,
  ptyForgetParamsSchema,
  type PtyCliVersionResult,
  type PtyDoctorResult,
  ptySpawnParamsSchema,
  ptyWarmAdoptParamsSchema,
  ptyAdoptParamsSchema,
  ptyWarmKillParamsSchema,
  ptyWarmSpawnParamsSchema,
  ptyWriteParamsSchema,
  type PtyDetectionParams,
  type PtyTheme,
  ptySetThemeParamsSchema,
  ptyGetReplayParamsSchema,
  type PtyGetReplayResult,
  ptyClearBufferParamsSchema,
  type PtyClearBufferResult,
  ptyRelayParamsSchema,
  type PtyRelayResult,
  PTY_SIGNAL_EVENT_NAME,
  PTY_INPUT_EVENT_NAME,
  type PtyInputPayload,
  RpcError,
  ComputerNotificationMethods,
  ComputerTransportErrorCodes,
  cwdMissingError,
  projectNotPlacedError,
  warmPoolFullError
} from '@slayzone/computer-transport/shared'
import { writeSync } from 'node:fs'
import { createRequire } from 'node:module'
import * as path from 'node:path'
import type * as pty from 'node-pty'
import { spawnNodePty } from '../node-pty'
import { findOnPath, getShellStartupArgs, resolveUserShell, shellExists } from '@slayzone/platform'
import {
  nodePtyInstallProblems as readNodePtyInstallProblems,
  type NodePtyInstallProblem
} from '@slayzone/platform/node-pty-install'
import { armStartupDeadline, type StartupDeadline } from '@slayzone/platform/startup-deadline'
import { probeBackgroundJobs } from '../background-jobs'
import { createCliVersionProbe } from '../cli-version'
import { restoredPrefix, type PtyHistory, type PtyHistoryTracker } from '../pty-history'
import { isExistingFolder, spawnCwd } from '../path-jail'
import { CARRY_WINDOW_MS, ExitTombstones } from '../exit-tombstones'
import { WarmHookOrigins } from '../warm-hook-origins'
import {
  analyzePtyInput,
  DEFAULT_SESSION_ID_COMMAND,
  filterBufferData,
  RingBuffer,
  SESSION_ERROR_WINDOW_MS
} from '@slayzone/terminal/pty-detection'
import { stampWarmHookContext, type BufferSinceResult } from '@slayzone/terminal-contracts'
import { pageChunks } from '@slayzone/transport/direct'
import {
  createSpawnAdmission,
  type AdmittedAgent,
  type AdmissionLane,
  type AdmissionSlot,
  type AdmissionTicket,
  type SpawnAdmission
} from '../spawn-admission'
import { buildPtySpawnEnv } from './spawn-env'
import { createPtySessionSignals, type PtySessionSignals } from '../pty-signals'
import type { HandlerContext, HubMethodHandler, HubMethodTable } from './types'

/** Matches the terminal domain's per-session buffer cap (750 KiB). */
const MAX_BUFFER_SIZE = 750 * 1024

/**
 * Largest chunk this computer adds to a buffer itself (restored output, a carried
 * preamble). A backfill page holds whole chunks, and one direct-link message is
 * capped at 1 MiB (docs/direct-link.md): a 750 KiB scrollback in one chunk can
 * serialise past it. Process output already arrives in chunks this small.
 */
const APPENDED_PIECE_CHARS = 16 * 1024

/**
 * Output merging. A process writing fast hands node-pty many small chunks; each
 * was one buffer entry, one `pty.data` frame and one direct-link message. Chunks
 * arriving within this window of the previous one are merged (before the buffer
 * append, so a seq still names one byte-identical chunk everywhere). The first
 * chunk after a quiet spell goes at once: an echoed keystroke is never delayed.
 */
export const PTY_OUTPUT_MERGE_MS = 6
/** Merged output this large goes at once, whatever the window. */
export const PTY_OUTPUT_MERGE_MAX_CHARS = 32 * 1024

/** `text` as pieces of at most {@link APPENDED_PIECE_CHARS}. */
function inPieces(text: string): string[] {
  const pieces: string[] = []
  let at = 0
  while (at < text.length) {
    let end = Math.min(at + APPENDED_PIECE_CHARS, text.length)
    // Never split a surrogate pair across chunks.
    const code = text.charCodeAt(end - 1)
    if (end < text.length && code >= 0xd800 && code <= 0xdbff) end--
    pieces.push(text.slice(at, end))
    at = end
  }
  return pieces
}

/** `text` into `buffer` as chunks of at most {@link APPENDED_PIECE_CHARS}. */
function appendInPieces(buffer: RingBuffer, text: string): void {
  for (const piece of inPieces(text)) buffer.append(piece)
}

/**
 * After a startup-timeout SIGKILL, how long to wait for node-pty's own exit before
 * reaping the session here — so a process whose exit is never reported cannot sit
 * in `pty.list` as live forever. The same net the hub used to run.
 */
const STARTUP_KILL_REAP_MS = 2_000

/** One direct-link client streaming a session (docs/direct-link.md). */
interface DirectWatcher {
  onData(chunk: { seq: number; data: string }): void
  /** `exit`: the process ended; `replaced`: a new process took the session id. */
  onEnd(reason: 'exit' | 'replaced' | 'disposed'): void
}

/**
 * What a direct-link client reaches on this computer: the session's ONLY
 * scrollback and its live output, independent of whether the hub relays it.
 */
export interface DirectPtyService {
  /**
   * Cold attach (`afterSeq` -1) or reattach; `size` null when no live process.
   * `maxChars` pages the buffer (`more`); the first page keeps the prelude.
   */
  attach(
    sessionId: string,
    afterSeq: number,
    maxChars?: number
  ): {
    exists: boolean
    size: { cols: number; rows: number } | null
    buffer: BufferSinceResult & { more: boolean }
  }
  /** Replay after `afterSeq` (a cold `-1` includes the eviction prelude), paged by `maxChars`. */
  getBufferSince(
    sessionId: string,
    afterSeq: number,
    maxChars?: number
  ): BufferSinceResult & { more: boolean }
  /**
   * A client's keystrokes, written to the process. Submits and Esc presses are
   * reported to the hub as a journaled `pty-input` event, so the hub's input
   * effects (attention, turn tracking, running) match a write it relayed. False
   * when there is no live session.
   */
  write(sessionId: string, data: string, writeId?: string): boolean
  /** Stream a live session's output; null when there is none. Returns unsubscribe. */
  watch(
    sessionId: string,
    onData: DirectWatcher['onData'],
    onEnd: DirectWatcher['onEnd']
  ): (() => void) | null
}

/** How many recent client write ids a session remembers (a retry follows within seconds). */
const CLIENT_WRITE_ID_WINDOW = 1024

interface PtySession {
  /** What client writes typed since their last submit (see `analyzePtyInput`). */
  directInput: string
  /** Recent client write ids, oldest first (see `applyClientWrite`). */
  clientWriteIds: Set<string>
  /** Direct-link clients streaming this session; independent of {@link relay}. */
  directWatchers: Set<DirectWatcher>
  /**
   * A stale-resume error was detected inside the session-error window: like the
   * hub (pty-manager's `suppressOutput`), direct watchers do not see the raw
   * error line before the exit overlay. Released when the window closes.
   */
  suppressDirect?: boolean
  revokeCli?: () => void
  proc: pty.IPty
  buffer: RingBuffer
  /**
   * Output detection the hub asked for (`detection` on spawn/adopt): what the
   * output says goes to the hub as `pty-signal` events. Absent: the hub detects.
   */
  signals?: PtySessionSignals
  /** Stream output to the hub (`pty.data`); off while nobody watches (`pty.relay`). */
  relay: boolean
  /** Where and when the process started (disk conversation-id detection matches on it). */
  cwd: string
  startedAt: number
  /**
   * The key this session is currently filed under, read by its own onData/onExit.
   *
   * MUTABLE and read live, not captured: `pty.warmAdopt` promotes a warm session
   * by rekeying it (`warmId` → real `sessionId`) so the process, pid, buffer and
   * seq counter all survive. Closures that had captured the spawn-time id would
   * keep emitting under the dead `warmId` after that swap.
   */
  id: string
  taskId?: string
  /** Set for a warm (unadopted) session; cleared on adopt. */
  warm?: { cwd: string; startedAt: number }
  /** The hub's idempotency key for the spawn attempt that started this process. */
  spawnId?: string
  /** Present iff the spawn asked for a startup deadline; the first output clears it. */
  deadline?: StartupDeadline
  /** Why the COMPUTER ended this session (`startup-timeout`); absent otherwise. */
  exitReason?: string
  /** The agent-start slot this session holds until its first output (admitted spawns only). */
  admissionSlot?: AdmissionSlot
  admittedAgent?: AdmittedAgent
  /** Settled by node-pty onExit even after this object has been superseded. */
  exited: Promise<void>
  resolveExit: () => void
  replacing?: boolean
  stopping?: Promise<void>
  /** Keeps a task terminal's output on disk (see pty-history.ts). */
  history?: PtyHistoryTracker
  /** The terminal mode its detection runs as (`pty.list`: a restarted hub adopts by it). */
  mode?: string
  /** A later attempt took this process over (`pty.adopt` / `adoptLive`): see `takeOver`. */
  adopted?: boolean
  /** When its last chunk arrived (output merging, {@link PTY_OUTPUT_MERGE_MS}). */
  lastOutputAt?: number
  /** Chunks being merged, not yet in the buffer; see `mergeOutput`. */
  pendingOutput?: string[]
  pendingChars?: number
  outputTimer?: ReturnType<typeof setTimeout>
}

interface PendingPtyInput {
  writes: Array<{ data: string; writeId?: string }>
  watchConversationId?: boolean
}

/**
 * A spawn waiting for an agent-start slot. The hub already holds a handle for it
 * and talks to it like any session, so whatever it sends meanwhile is applied
 * here: input is kept and written right after the spawn (where it would have
 * landed had the spawn been immediate), a resize updates the size it starts at,
 * a kill cancels it. Never listed by `pty.list` — it has no process yet; a hub
 * that loses its reply re-sends it (same `spawnId`), which re-attaches here.
 */
interface QueuedSpawn extends PendingPtyInput {
  /** Session key (`sessionId`, or `warmId` for a warm spawn). */
  id: string
  taskId?: string
  spawnId?: string
  ticket: AdmissionTicket
  cols?: number
  rows?: number
  /** Starts the process once admitted; returns the reply. */
  run: (slot: AdmissionSlot) => unknown
  promise: Promise<unknown>
  resolve: (value: unknown) => void
  reject: (err: unknown) => void
}

export interface PtyHandlers {
  /** What direct-link clients reach (docs/direct-link.md). */
  direct: DirectPtyService
  hasWork(): boolean
  /** Pids of this hub's live pty processes (stall reports name only a hub's own). */
  ownedPids(): number[]
  hasTaskWork(taskId: string): boolean
  hasFolderWork(contains: (cwd: string) => boolean): boolean
  /** End the task's terminals; `deleted` (purged) also forgets their saved output. */
  stopTask(taskId: string, state?: 'paused' | 'deleted'): Promise<void>
  handlers: HubMethodTable
  /** Kill every live pty (called on computer shutdown). */
  disposeAll(): void
  /**
   * The warm (unadopted) process a hook came from, or null — so the relay can tell
   * the hub, which may no longer know it (see warm-hook-origins.ts).
   */
  warmHookOrigin(hook: { warmId?: string; taskId?: string }): string | null
  /**
   * The hub connection went away: drop spawns still waiting for a slot. Their
   * replies can no longer be delivered, and the hub settles each lost spawn on
   * reconnect against `pty.list` — re-sending it if nothing holds it — so a start
   * that ran anyway would only be a process nothing tracks.
   */
  dropQueued(reason: string): void
}

export interface PtyHandlerOptions {
  /** Rechecked at the actual start/adoption, after admission waits. */
  assertTaskActive?(taskId: string): void
  taskAdmission?: ChatTaskAdmission
  /**
   * Agent-start admission queue. Production passes ONE instance shared by every
   * hub connection (the contention is the machine's); absent, this handler set
   * gets a private one.
   */
  admission?: SpawnAdmission
  /** node-pty's `spawn`; replaced in tests to model a spawn it refuses. */
  spawnPty?: typeof pty.spawn
  /** Why the node-pty install can't start processes; defaults to reading it off disk. */
  nodePtyInstallProblems?: () => NodePtyInstallProblem[]
  /**
   * Settles once the login-shell PATH is adopted into `process.env` (computer
   * main). Spawns never wait for it — a pty's login shell builds its own PATH —
   * but Doctor's binary lookups read `process.env.PATH`, so they do.
   */
  pathReady?: Promise<unknown>
  /** Where task terminals' output outlives this process. Absent: memory only. */
  history?: PtyHistory
}

/**
 * The node-pty package this computer loads, resolved as its import is: `require`
 * in the CJS bundle (relative to the bundle, like the external it keeps); from the
 * entry script under unbundled ESM (tests), where `import.meta` is off limits —
 * the bundle compiles this file too and would empty it.
 */
function nodePtyDir(): string {
  const resolve =
    typeof require === 'function'
      ? require.resolve
      : createRequire(process.argv[1] ?? path.join(process.cwd(), 'index.js')).resolve
  return path.dirname(resolve('node-pty/package.json'))
}

const installProblemsOnDisk = (): NodePtyInstallProblem[] =>
  readNodePtyInstallProblems(nodePtyDir())

/**
 * Build the pty handler table. Sessions are tracked in a Map keyed by
 * `sessionId` and cleaned up on process exit.
 */
/**
 * `getProjectPaths` lets a cwd-less spawn resolve its own directory. The hub no
 * longer knows where a project lives on this machine — it held one path column
 * covering every computer — so `pty.spawn` may arrive carrying `projectId` instead
 * of `cwd`, and this side does the lookup.
 */
export function createPtyHandlers(
  ctx: HandlerContext,
  getProjectPaths?: () => {
    get(projectId: string): { path: string } | null
  } | null,
  options: PtyHandlerOptions = {}
): PtyHandlers {
  const sessions = new Map<string, PtySession>()
  /** Which task each session id belonged to, for a kill that arrives after its exit. */
  const taskOfSession = new Map<string, string>()
  /** The hub's terminal theme, as last pushed (`pty.setTheme`); new pipelines start with it. */
  let theme: PtyTheme | undefined
  const tombstones = new ExitTombstones()
  const warmOrigins = new WarmHookOrigins()
  const admission = options.admission ?? createSpawnAdmission()
  // node-pty loads at the first spawn: a missing one fails terminals, not the computer.
  const spawnPty = options.spawnPty ?? spawnNodePty
  const installProblems = options.nodePtyInstallProblems ?? installProblemsOnDisk
  /** Spawns waiting for an agent-start slot, keyed like `sessions`. */
  const queued = new Map<string, QueuedSpawn>()
  const starts = new Map<
    string,
    {
      spawnId?: string
      taskId?: string
      promise: Promise<unknown>
      cancelled: boolean
      input: PendingPtyInput | null
    }
  >()
  /**
   * `pty.relay` for an attempt that has no session yet (queued for a slot, or
   * waiting out a replacement): applied when it starts, so a change made while it
   * waited is not lost — the hub never sends it again.
   */
  const relayBeforeStart = new Map<string, { spawnId?: string; on: boolean }>()
  // History a tab deleted while this computer was offline left behind.
  void options.history?.sweep().catch(() => {
    // Best-effort: a file it could not remove is swept next start.
  })

  let disposed = false
  /** Sessions with output still being merged: settled before any buffer read. */
  const merging = new Set<PtySession>()

  function serializeStart<T>(
    id: string,
    spawnId: string | undefined,
    taskId: string | undefined,
    run: (assertActive: () => void) => Promise<T>,
    input: PendingPtyInput = { writes: [] }
  ): Promise<T> {
    const prior = starts.get(id)?.promise ?? Promise.resolve()
    const record = {
      spawnId,
      taskId,
      promise: undefined as unknown as Promise<T>,
      cancelled: false,
      input: input as PendingPtyInput | null
    }
    const assertActive = (): void => {
      if (disposed) throw new Error(`pty ${id}: handler disposed`)
      if (record.cancelled) throw new Error(`pty ${id}: spawn killed before start`)
    }
    const current = prior
      .catch(() => {
        // A refused predecessor must not block a later attempt.
      })
      .then(async () => {
        let permit: ChatTaskPermit | undefined
        try {
          assertActive()
          if (taskId && options.taskAdmission) permit = await options.taskAdmission.acquire(taskId)
          assertActive()
          permit?.assert()
          const result = await run(() => {
            assertActive()
            permit?.assert()
          })
          // The process now exists. Drain before yielding so a subsequent write
          // cannot overtake input buffered during admission or replacement.
          record.input = null
          const session = sessions.get(id)
          if (session && session.spawnId === spawnId) flushPendingInput(session, input)
          return result
        } finally {
          permit?.release()
        }
      })
    record.promise = current
    starts.set(id, record)
    void current
      .finally(() => {
        if (starts.get(id)?.promise === current) starts.delete(id)
      })
      .catch(() => {
        // Rejection belongs to caller; cleanup still ran.
      })
    return current
  }

  async function waitForExit(session: PtySession, timeoutMs: number): Promise<boolean> {
    let timer: ReturnType<typeof setTimeout> | undefined
    try {
      return await Promise.race([
        session.exited.then(() => true),
        new Promise<false>((resolve) => {
          timer = setTimeout(() => resolve(false), timeoutMs)
          timer.unref?.()
        })
      ])
    } finally {
      if (timer) clearTimeout(timer)
    }
  }

  function stopPty(session: PtySession, signal?: string): Promise<void> {
    if (session.stopping) return session.stopping
    session.stopping = (async () => {
      try {
        session.proc.kill(signal)
      } catch {
        // Exit may already be in flight.
      }
      if (await waitForExit(session, 2_000)) return
      try {
        session.proc.kill('SIGKILL')
      } catch {
        // Exit may already be in flight.
      }
      if (!(await waitForExit(session, 2_000))) {
        throw new Error(`pty ${session.id}: process ${session.proc.pid} did not exit`)
      }
    })()
    void session.stopping.catch(() => {
      // A later kill may retry when the process did not exit.
      session.stopping = undefined
    })
    return session.stopping
  }

  /**
   * Stop the session a new spawn replaces. Answers its buffer when its output was
   * being saved: the next start restores from it — the file is up to a flush behind
   * (its final write is still in flight).
   */
  async function stopBeforeReplacement(id: string): Promise<RingBuffer | undefined> {
    const old = sessions.get(id)
    if (!old) return undefined
    old.replacing = true
    try {
      await stopPty(old)
    } catch (err) {
      old.replacing = false
      throw err
    }
    return old.history ? old.buffer : undefined
  }

  /**
   * An explicit `cwd` wins: it is either a worktree this computer created or a
   * `task.base_dir` the user set, never a hub guess about someone else's disk.
   * Otherwise resolve the project's own checkout here.
   *
   * A project with no mapping fails LOUDLY. Falling back to the computer's launch
   * directory would start the agent in the wrong tree and look like it worked,
   * which is the exact failure this whole seam removes.
   *
   * Either way the result passes the jail (T-27, `spawnCwd`): a cwd outside
   * `allowedRoots` is refused, never started. A folder deleted under the task (a
   * removed worktree) is refused by name, not left to fail as a bare ENOENT.
   */
  function resolveCwd(opts: { cwd?: string; projectId?: string }): string {
    const cwd = opts.cwd ? spawnCwd(opts.cwd, ctx.config.allowedRoots) : projectCwd(opts.projectId)
    if (!isExistingFolder(cwd)) throw cwdMissingError(cwd)
    return cwd
  }

  function projectCwd(projectId: string | undefined): string {
    if (!projectId) throw new Error('pty.spawn needs either cwd or projectId')
    const entry = getProjectPaths?.()?.get(projectId)
    if (!entry) throw projectNotPlacedError(projectId)
    return spawnCwd(entry.path, ctx.config.allowedRoots)
  }

  /**
   * Spawn a pty and file it under `id`. Shared by `pty.spawn` and
   * `pty.warmSpawn` so a warm session is byte-for-byte an ordinary session —
   * same buffering, same seq assignment, same exit handling — differing only in
   * the key it is filed under and (until adopted) the `warm` marker.
   */
  /** A task terminal's output goes to disk too (never a warm one: no task yet). */
  function trackHistory(session: PtySession): void {
    if (!options.history || session.warm || !session.taskId || session.history) return
    const buffer = session.buffer
    session.history = options.history.track(session.taskId, session.id, buffer) ?? undefined
  }

  /** Stop saving a session's output and delete what was saved. */
  async function forgetHistory(sessionId: string, taskId: string | undefined): Promise<void> {
    if (!options.history) return
    const live = sessions.get(sessionId)
    await live?.history?.cancel()
    if (live) live.history = undefined
    const owner = taskId ?? live?.taskId ?? taskOfSession.get(sessionId)
    if (owner) await options.history.forget(owner, sessionId)
  }

  function spawnSession(
    id: string,
    opts: {
      command: string
      args?: string[]
      cwd?: string
      env?: Record<string, string>
      cols?: number
      rows?: number
      projectId?: string
      warm?: { cwd: string; startedAt: number }
      spawnId?: string
      startupTimeoutMs?: number
      taskId?: string
      detection?: PtyDetectionParams
      relay?: boolean
      admissionSlot?: AdmissionSlot
      /** A continued buffer (`carryOutput`); absent = a fresh one. */
      buffer?: RingBuffer
    }
  ): PtySession {
    if (disposed) throw new Error('PTY handler disposed')
    ctx.assertWorkAllowed?.()
    if (opts.taskId && !options.taskAdmission) options.assertTaskActive?.(opts.taskId)
    if (opts.taskId && !opts.warm) taskOfSession.set(id, opts.taskId)
    const cwd = resolveCwd(opts)
    if (sessions.has(id)) throw new Error(`pty ${id}: old process still live`)

    const capability = ctx.cliRelay?.issue()
    let launch
    let proc: pty.IPty
    try {
      launch = opts.admissionSlot ? ctx.launchAgent?.(opts.command, opts.args ?? []) : undefined
      proc = spawnPty(launch?.file ?? opts.command, launch?.args ?? opts.args ?? [], {
        name: 'xterm-color',
        cwd,
        env: buildPtySpawnEnv(ctx, opts.env, capability),
        cols: opts.cols ?? 80,
        rows: opts.rows ?? 24
      })
    } catch (err) {
      launch?.close()
      capability?.revoke()
      throw explainSpawnFailure(err)
    }
    launch?.started(proc.pid)

    const buffer = opts.buffer ?? new RingBuffer(MAX_BUFFER_SIZE)
    let resolveExit!: () => void
    const exited = new Promise<void>((resolve) => (resolveExit = resolve))
    const session: PtySession = {
      directInput: '',
      clientWriteIds: new Set(),
      directWatchers: new Set(),
      revokeCli: capability?.revoke,
      proc,
      buffer,
      id,
      admissionSlot: opts.admissionSlot,
      admittedAgent: opts.admissionSlot?.track(
        proc.pid,
        opts.warm
          ? () => {
              void warmKill({ warmId: id }).catch((error) => {
                ctx.log('warm agent eviction failed', { warmId: id, error: String(error) })
              })
            }
          : undefined
      ),
      relay: relayAtStart(id, opts.spawnId, opts.relay),
      cwd,
      startedAt: Date.now(),
      ...(opts.taskId ? { taskId: opts.taskId } : {}),
      exited,
      resolveExit,
      ...(opts.warm ? { warm: opts.warm } : {}),
      ...(opts.spawnId !== undefined ? { spawnId: opts.spawnId } : {})
    }
    sessions.set(id, session)
    trackHistory(session)
    if (opts.detection && !opts.warm) attachSignals(session, opts.detection)
    if (opts.startupTimeoutMs !== undefined) {
      // Armed at the REAL spawn, on the machine that sees the output — see the
      // module doc. Its verdict reads pending output first (drain-before-verdict).
      session.deadline = armStartupDeadline({
        timeoutMs: opts.startupTimeoutMs,
        onExpire: () => expireStartup(session)
      })
    }

    proc.onData((data) => {
      // Ignore output from a session that has since been superseded/disposed.
      // `session.id` is read LIVE so a rekey (warm adopt) redirects the stream.
      if (sessions.get(session.id) !== session) return
      session.deadline?.markOutput()
      // An agent's first output means it is past its expensive start. Not so for a
      // warm session: its first output is the SHELL's, and the agent it then execs
      // boots after that — so a warm start keeps its slot until the cap, exit or
      // adoption, and the pool's agents boot one at a time.
      if (!session.warm) releaseAdmission(session)
      mergeOutput(session, data)
    })

    proc.onExit(({ exitCode, signal }) => {
      launch?.close()
      capability?.revoke()
      session.resolveExit()
      reap(
        session,
        typeof exitCode === 'number' ? exitCode : null,
        signal != null ? String(signal) : null
      )
      session.admittedAgent?.exit()
    })

    return session
  }

  /** Merge a chunk into the session's pending output, or emit it at once after quiet. */
  function mergeOutput(session: PtySession, data: string): void {
    const now = Date.now()
    const quiet =
      session.lastOutputAt === undefined || now - session.lastOutputAt >= PTY_OUTPUT_MERGE_MS
    session.lastOutputAt = now
    if (!session.pendingOutput && quiet) {
      emitOutput(session, data)
      return
    }
    ;(session.pendingOutput ??= []).push(data)
    session.pendingChars = (session.pendingChars ?? 0) + data.length
    if (session.pendingChars >= PTY_OUTPUT_MERGE_MAX_CHARS) {
      flushOutput(session)
      return
    }
    if (session.outputTimer) return
    merging.add(session)
    session.outputTimer = setTimeout(() => flushOutput(session), PTY_OUTPUT_MERGE_MS)
    session.outputTimer.unref?.()
  }

  /** Emit what a session is still merging (a superseded session's is dropped, as before). */
  function flushOutput(session: PtySession): void {
    if (session.outputTimer) clearTimeout(session.outputTimer)
    session.outputTimer = undefined
    merging.delete(session)
    const pending = session.pendingOutput
    if (!pending) return
    session.pendingOutput = undefined
    session.pendingChars = 0
    if (sessions.get(session.id) !== session) return
    emitOutput(session, pending.length === 1 ? pending[0] : pending.join(''))
  }

  /** Every session's merging output into its buffer (and out): before any buffer read. */
  function settleOutput(): void {
    for (const session of [...merging]) flushOutput(session)
  }

  /** A hub handler that reads buffers: it sees all output received so far. */
  function settled(handler: HubMethodHandler): HubMethodHandler {
    return (...args) => {
      settleOutput()
      return handler(...args)
    }
  }

  /** One (merged) chunk of a session's output: processed, buffered, streamed. */
  function emitOutput(session: PtySession, data: string): void {
    // Output is buffered and streamed BYTE-IDENTICALLY, deliberately. The two
    // are interchangeable by contract, not redundant: the hub's demux keeps
    // whichever copy of a seq arrives first and drops the other, then emits that
    // seq exactly once, so a stream can be assembled from live frame 3 +
    // backfilled frame 4 + live frame 5. Any per-seq divergence corrupts the
    // result. So whatever transforms a chunk runs ONCE, before the append, and
    // the same string is both buffered and streamed.
    //
    // For a session the hub asked to run the output pipeline (`detection`), that
    // transform happens here: terminal queries answered at once, detection run,
    // the replay filter applied (`pty-signals.ts`, stateless per chunk). Without
    // it (an older hub) the raw bytes go out and the hub's own pty onData answers
    // and filters them, as it always did.
    const processed = session.signals?.process(data)
    const out = processed ? processed.clean : data
    const seq = session.buffer.append(out)
    session.history?.changed()
    // A WARM session buffers but does not stream: the hub has no session to
    // route it to yet, and `pty.warmAdopt` hands the whole buffer over at
    // adopt. Emitting under a `warmId` the hub never registered would be
    // dropped anyway — and would burn a seq the adopt handover then replays.
    if (session.warm) return
    // What the chunk says goes FIRST: a stale-resume error suppresses this very
    // chunk on the hub, which must know before the bytes arrive.
    if (processed) session.signals?.report(processed.detection, seq)
    // Direct-link clients first, whatever the hub relays: the same bytes, the same seq.
    if (processed?.detection?.suppressOutput) session.suppressDirect = true
    if (session.suppressDirect && Date.now() >= session.startedAt + SESSION_ERROR_WINDOW_MS)
      session.suppressDirect = false
    if (!session.suppressDirect) {
      for (const watcher of session.directWatchers) watcher.onData({ seq, data: out })
    }
    // Nobody watches it: buffered and detected, not streamed (the hub reads the
    // buffer when someone attaches, and turns relay on).
    if (!session.relay) return
    ctx.dialer.notify(ComputerNotificationMethods.ptyData, {
      sessionId: session.id,
      ...(session.spawnId ? { spawnId: session.spawnId } : {}),
      seq,
      data: out
    })
  }

  /** Start output detection for a session; ids are read live (warm adopt rekeys). */
  function attachSignals(session: PtySession, detection: PtyDetectionParams): void {
    session.signals?.dispose()
    session.mode = detection.mode
    session.signals = createPtySessionSignals({
      // The latest theme the hub pushed wins over the one it spawned with.
      params: { ...detection, ...(theme ? { theme } : {}) },
      ids: { sessionId: () => session.id, spawnId: () => session.spawnId },
      emit: (payload) => {
        if (sessions.get(session.id) !== session) return
        ctx.dialer.notify(ComputerNotificationMethods.event, {
          name: PTY_SIGNAL_EVENT_NAME,
          payload
        })
      },
      // Synchronously when the pty exposes its fd, so the answer reaches the program
      // in the same read loop iteration (as the hub did); else node-pty's write.
      respond: (answer) => {
        const fd = (session.proc as unknown as { fd?: number }).fd
        try {
          if (typeof fd !== 'number') throw new Error('no fd')
          writeSync(fd, answer)
        } catch {
          session.proc.write(answer)
        }
      },
      disk: { cwd: session.cwd, startedAt: session.startedAt },
      size: { cols: session.proc.cols, rows: session.proc.rows }
    })
  }

  /**
   * node-pty refused to start a process. Its message names no cause ("posix_spawnp
   * failed." means it could not exec its own spawn-helper), so append whatever the
   * install check finds, each with its fix. This text is what the hub shows under
   * "The computer couldn't start the agent.".
   */
  function explainSpawnFailure(err: unknown): Error {
    const original = err instanceof Error ? err : new Error(String(err))
    let problems: NodePtyInstallProblem[]
    try {
      problems = installProblems()
    } catch {
      return original // The check is a diagnosis; it must never mask the refusal.
    }
    if (problems.length === 0) return original
    const why = problems.map((p) => `${p.detail} Fix: ${p.fix}`).join(' ')
    return new Error(`${original.message} ${why}`, { cause: original })
  }

  /** Report a session's exit and remember it. Idempotent per session object. */
  function endDirectWatchers(session: PtySession, reason: 'exit' | 'replaced' | 'disposed'): void {
    const watchers = [...session.directWatchers]
    session.directWatchers.clear()
    for (const watcher of watchers) watcher.onEnd(reason)
  }

  function reap(session: PtySession, exitCode: number | null, signal: string | null): void {
    // Only the CURRENTLY-active session for this id may clear the map and
    // emit exit — a superseded/disposed pty exiting must stay silent, else it
    // would tear down the replacement and confuse the hub.
    if (sessions.get(session.id) !== session) return
    // Its last output goes before its exit, as it arrived.
    flushOutput(session)
    endDirectWatchers(session, session.replacing ? 'replaced' : 'exit')
    // A failed resume's cause rides a signal that lands just before the exit frame.
    if (!session.replacing && !session.warm)
      session.signals?.exited(exitCode, session.buffer.toString())
    sessions.delete(session.id)
    session.signals?.dispose()
    session.deadline?.cancel()
    releaseAdmission(session)
    // The last of its output, kept for the session's next start.
    void session.history?.close()
    if (session.replacing) {
      tombstones.add(session.id, {
        taskId: session.taskId,
        spawnId: session.spawnId,
        pid: session.proc.pid,
        exitCode,
        signal,
        reason: 'replaced'
      })
      return
    }
    // A warm session dying before adoption is the computer's business: the hub
    // holds no session for it. It re-warms on its own reconcile.
    if (session.warm) {
      warmOrigins.ended(session.id)
      ctx.log('warm pty exited before adoption', { warmId: session.id })
      return
    }
    const reason = session.exitReason
    const delivered = ctx.dialer.notify(ComputerNotificationMethods.ptyExit, {
      sessionId: session.id,
      ...(session.spawnId ? { spawnId: session.spawnId } : {}),
      exitCode,
      signal,
      ...(reason ? { reason } : {})
    })
    tombstones.add(session.id, {
      taskId: session.taskId,
      spawnId: session.spawnId,
      pid: session.proc.pid,
      exitCode,
      signal,
      reason,
      // The hub never got this exit, so it may be missing output too. A piped
      // session's buffer is the ONLY copy: kept briefly for a continuing spawn.
      ...(delivered
        ? session.signals
          ? { buffer: session.buffer, bufferUntil: Date.now() + CARRY_WINDOW_MS }
          : {}
        : { buffer: session.buffer })
    })
  }

  /** No output at all within the spawn's `startupTimeoutMs`: the session is hung. */
  function expireStartup(session: PtySession): void {
    if (sessions.get(session.id) !== session) return
    session.exitReason = 'startup-timeout'
    ctx.log('pty startup deadline expired with no output — killing', {
      sessionId: session.id,
      pid: session.proc.pid
    })
    try {
      session.proc.kill('SIGKILL')
    } catch {
      // Already gone — its exit (or the net below) reports it.
    }
    const net = setTimeout(() => reap(session, null, null), STARTUP_KILL_REAP_MS)
    net.unref?.()
  }

  /** Hand back a session's agent-start slot (first output, exit, replacement). */
  function releaseAdmission(session: PtySession): void {
    const slot = session.admissionSlot
    if (!slot) return
    session.admissionSlot = undefined
    slot.release()
  }

  type SpawnReply = {
    pid: number
    startupDeadline?: true
    detection?: true
    seq?: number
    adopted?: { seq: number; detected?: PtyDetectedSnapshot }
    replacedLive?: { spawnId?: string; reason: string }
  }

  /**
   * `replaced`: the buffer of the session this spawn replaced, when its output was
   * being saved (see {@link stopBeforeReplacement}).
   */
  function startSession(
    params: PtySpawnParams,
    replaced?: RingBuffer,
    slot?: AdmissionSlot
  ): SpawnReply {
    const shell = params.computerShell ? resolveUserShell() : params.command
    const args = params.computerShell
      ? [
          ...getShellStartupArgs(shell),
          ...(params.computerShellCommand ? ['-c', params.computerShellCommand] : [])
        ]
      : params.args
    // What this session showed last: the replaced process's buffer, else the saved file.
    const previousOutput = (): string | null => {
      if (!params.taskId || !options.history) return null
      if (replaced) return replaced.toString() || null
      return options.history.load(params.taskId, params.sessionId)
    }
    // A continuing spawn keeps the session's scrollback: the reaped attempt's
    // buffer (seq continues), then the hub's preamble, then the new process.
    let carried: RingBuffer | undefined
    if (params.carryOutput) {
      const { fromSpawnId, afterSeq } = params.carryOutput
      carried =
        (fromSpawnId ? tombstones.takeBuffer(params.sessionId, fromSpawnId) : null) ?? undefined
      if (!carried) {
        carried = new RingBuffer(MAX_BUFFER_SIZE)
        // No buffer left to continue (this computer restarted, the carry window
        // closed): the saved output stands in for it — else the scrollback is only
        // the preamble, and the next save overwrites the file with that. It takes
        // the seqs up to `afterSeq`, which the hub already has: never streamed to a
        // terminal still showing it, never in a backfill after it, yet in every
        // replay. History with more pieces than that runs on past `afterSeq`, still
        // within the seq the reply names (output the hub treats as delivered).
        const saved = previousOutput()
        if (saved) {
          const pieces = inPieces(restoredPrefix(saved))
          if (afterSeq !== undefined) carried.continueAfter(afterSeq - pieces.length)
          for (const piece of pieces) carried.append(piece)
        }
      }
      // Numbering continues where the hub's reached (M2).
      if (afterSeq !== undefined) carried.continueAfter(afterSeq)
      if (params.carryOutput.preamble) appendInPieces(carried, params.carryOutput.preamble)
    }
    // A fresh start of a task terminal begins with what it showed last time (the
    // computer restarted since, or the process was replaced). Never for a continuing
    // spawn — handled above — nor an agent resume, which reprints its own conversation.
    let restored: RingBuffer | undefined
    if (!carried && !params.detection?.resuming) {
      const saved = previousOutput()
      if (saved) {
        restored = new RingBuffer(MAX_BUFFER_SIZE)
        appendInPieces(restored, restoredPrefix(saved))
      }
    }
    const session = spawnSession(params.sessionId, {
      ...params,
      command: shell,
      args,
      admissionSlot: slot,
      ...(carried ? { buffer: carried } : restored ? { buffer: restored } : {})
    })
    ctx.log('pty spawned', {
      sessionId: params.sessionId,
      pid: session.proc.pid,
      command: shell
    })
    return {
      pid: session.proc.pid,
      ...(session.deadline ? { startupDeadline: true as const } : {}),
      ...(session.signals ? { detection: true as const } : {}),
      ...(carried ? { seq: carried.getCurrentSeq() } : {})
    }
  }

  /**
   * Queue `run` behind an agent-start slot under `id`. A start already queued
   * under the same id is the same attempt when its `spawnId` matches (the hub
   * re-sent a request whose reply it lost: answer both with the one start), and
   * is superseded otherwise — exactly as a live session is replaced by a new
   * spawn for its id. The superseded request is answered with the replacement's
   * reply, never an error: it did not fail, it was replaced.
   */
  function enqueueSpawn(
    id: string,
    lane: AdmissionLane,
    spec: { spawnId?: string; taskId?: string; cols?: number; rows?: number },
    run: (slot: AdmissionSlot, item: QueuedSpawn) => unknown
  ): Promise<unknown> {
    const prior = queued.get(id)
    if (prior && spec.spawnId !== undefined && prior.spawnId === spec.spawnId) {
      return prior.promise
    }
    let resolve!: (value: unknown) => void
    let reject!: (err: unknown) => void
    const promise = new Promise<unknown>((res, rej) => {
      resolve = res
      reject = rej
    })
    const item: QueuedSpawn = {
      id,
      ...(spec.taskId ? { taskId: spec.taskId } : {}),
      ...(spec.spawnId !== undefined ? { spawnId: spec.spawnId } : {}),
      ...(spec.cols !== undefined ? { cols: spec.cols } : {}),
      ...(spec.rows !== undefined ? { rows: spec.rows } : {}),
      writes: [],
      ticket: undefined as unknown as AdmissionTicket,
      run: (slot) => run(slot, item),
      promise,
      resolve,
      reject
    }
    if (prior) {
      admission.cancel(prior.ticket)
      prior.resolve(promise)
    }
    queued.set(id, item)
    const enqueuedAt = Date.now()
    item.ticket = admission.enqueue(
      lane,
      (slot) => {
        // Cancelled or superseded while the slot was being granted: hand it back.
        if (queued.get(id) !== item) {
          slot.release()
          return
        }
        queued.delete(id)
        let reply: unknown
        try {
          reply = item.run(slot)
        } catch (err) {
          slot.release()
          item.reject(err)
          return
        }
        const waitedMs = Date.now() - enqueuedAt
        if (waitedMs >= 1_000)
          ctx.log('agent start admitted after queueing', { id, lane, waitedMs })
        Promise.resolve(reply).then(item.resolve, (err) => {
          slot.release()
          item.reject(err)
        })
      },
      () => lane !== 'warm' && sessions.get(id)?.admittedAgent !== undefined
    )
    return promise
  }

  function spawn(rawParams: unknown): SpawnReply | Promise<unknown> {
    const params = ptySpawnParamsSchema.parse(rawParams)
    if (
      params.taskId &&
      params.env?.SLAYZONE_TASK_ID &&
      params.taskId !== params.env.SLAYZONE_TASK_ID
    )
      throw new Error('PTY task identity mismatch')
    params.taskId ??= params.env?.SLAYZONE_TASK_ID
    if (params.taskId && !options.taskAdmission) options.assertTaskActive?.(params.taskId)
    const starting = starts.get(params.sessionId)
    if (starting && params.spawnId !== undefined && starting.spawnId === params.spawnId) {
      return starting.promise
    }
    if (params.spawnId !== undefined) {
      const live = sessions.get(params.sessionId)
      if (live && !live.warm && live.spawnId === params.spawnId) {
        // The hub re-sent an attempt whose reply it lost. This process IS that
        // attempt — answer with it rather than killing it to start a twin.
        return {
          pid: live.proc.pid,
          ...(live.deadline ? { startupDeadline: true as const } : {}),
          ...(live.signals ? { detection: true as const } : {}),
          ...(live.adopted ? { adopted: adoptedView(live) } : {})
        }
      }
      if (tombstones.ran(params.sessionId, params.spawnId)) {
        // Unreachable by the hub's reconcile order (it reads `pty.list` first and
        // settles a reaped attempt from its tombstone). Refused rather than run
        // twice should that ever not hold.
        throw new Error(
          `pty.spawn ${params.sessionId}: attempt ${params.spawnId} already ran and exited — not starting it twice`
        )
      }
    }
    // A restarted hub's first spawn of a session this computer still runs from its
    // previous run: take the running process over rather than replace (kill) it.
    let replacedLive: SpawnReply['replacedLive']
    if (params.adoptLive && params.spawnId !== undefined) {
      const live = sessions.get(params.sessionId)
      if (live && !live.warm && live.spawnId !== params.spawnId) {
        const refusal = adoptRefusal(live, {
          taskId: params.taskId,
          mode: params.adoptLive.mode
        })
        if (!refusal) {
          takeOver(live, params.spawnId, params.relay)
          return { pid: live.proc.pid, detection: true, adopted: adoptedView(live) }
        }
        replacedLive = { ...(live.spawnId ? { spawnId: live.spawnId } : {}), reason: refusal }
        ctx.log('pty adoptLive refused: replacing', {
          sessionId: params.sessionId,
          reason: refusal
        })
      }
    }
    const reply = startOrReplace(params)
    if (!replacedLive) return reply
    const said = replacedLive
    return Promise.resolve(reply).then((r) => ({ ...(r as SpawnReply), replacedLive: said }))
  }

  /** Why `live` cannot be taken over by a new attempt (null: it can). */
  function adoptRefusal(
    live: PtySession,
    want: { taskId?: string; mode?: string; fromSpawnId?: string }
  ): string | null {
    if (live.warm || live.replacing || live.stopping) return 'not-running'
    // Another start for the id is already on its way: that one replaces it.
    if (starts.has(live.id) || queued.has(live.id)) return 'start-in-flight'
    if (want.fromSpawnId !== undefined && live.spawnId !== want.fromSpawnId) return 'not-running'
    if (want.taskId && live.taskId && want.taskId !== live.taskId) return 'task-mismatch'
    if (!live.signals) return 'no-detection'
    if (want.mode && live.mode && want.mode !== live.mode) return 'mode-mismatch'
    return null
  }

  /**
   * The process answers to `spawnId` from now on — writes, kills, its output and
   * signals (all read the session's ids live) — exactly like a warm adopt's rekey.
   * Nothing starts or stops; its buffer, seq and detection carry on.
   */
  function takeOver(live: PtySession, spawnId: string, relay: boolean | undefined): void {
    // Output that arrived under the previous attempt goes out under it.
    flushOutput(live)
    const previous = live.spawnId
    live.spawnId = spawnId
    live.adopted = true
    if (relay !== undefined) live.relay = relay
    ctx.log('pty taken over by a new attempt', {
      sessionId: live.id,
      pid: live.proc.pid,
      previousSpawnId: previous ?? null,
      spawnId
    })
  }

  function adoptedView(live: PtySession): { seq: number; detected?: PtyDetectedSnapshot } {
    flushOutput(live)
    return {
      seq: live.buffer.getCurrentSeq(),
      ...(live.signals ? { detected: live.signals.snapshot() } : {})
    }
  }

  /** `pty.adopt`: see `ptyAdoptParamsSchema`. */
  function adopt(rawParams: unknown) {
    const params = ptyAdoptParamsSchema.parse(rawParams)
    if (!params.taskId || !options.taskAdmission) return adoptNow(rawParams)
    return options.taskAdmission.acquire(params.taskId).then((permit) => {
      try {
        if (disposed) throw new Error('PTY handler disposed')
        permit.assert()
        return adoptNow(rawParams)
      } finally {
        permit.release()
      }
    })
  }
  function adoptNow(rawParams: unknown): {
    pid: number
    seq: number
    detection: true
    detected?: PtyDetectedSnapshot
  } {
    const params = ptyAdoptParamsSchema.parse(rawParams)
    if (params.taskId && !options.taskAdmission) options.assertTaskActive?.(params.taskId)
    const live = sessions.get(params.sessionId)
    if (live && !live.warm && live.spawnId === params.spawnId) {
      // A re-sent adopt whose reply was lost: already this attempt.
      return { pid: live.proc.pid, detection: true, ...adoptedView(live) }
    }
    const refusal = live
      ? adoptRefusal(live, {
          taskId: params.taskId,
          mode: params.mode,
          fromSpawnId: params.fromSpawnId
        })
      : 'not-running'
    if (refusal || !live) {
      const why: Record<string, string> = {
        'not-running': `attempt ${params.fromSpawnId} is not running`,
        'start-in-flight': 'another start of it is in flight',
        'task-mismatch': 'it belongs to another task',
        'no-detection': 'it runs no output detection',
        'mode-mismatch': `it runs as mode ${live?.mode ?? '?'}, not ${params.mode ?? '?'}`
      }
      throw new RpcError(
        ComputerTransportErrorCodes.sessionNotAdoptable,
        `pty.adopt ${params.sessionId}: ${why[refusal ?? 'not-running'] ?? refusal ?? 'refused'}`
      )
    }
    takeOver(live, params.spawnId, params.relay)
    return { pid: live.proc.pid, detection: true, ...adoptedView(live) }
  }

  function startOrReplace(params: PtySpawnParams): SpawnReply | Promise<unknown> {
    if (params.admission === undefined) {
      // Not an agent start (or an older hub): start now. A start still queued
      // under this id is superseded by this one, like a live session would be.
      const prior = queued.get(params.sessionId)
      const reply =
        sessions.has(params.sessionId) || starts.has(params.sessionId) || !!options.taskAdmission
          ? serializeStart(
              params.sessionId,
              params.spawnId,
              params.taskId,
              async (assertActive) => {
                const replaced = await stopBeforeReplacement(params.sessionId)
                assertActive()
                return startSession(params, replaced)
              }
            )
          : startSession(params)
      if (prior) {
        queued.delete(params.sessionId)
        admission.cancel(prior.ticket)
        prior.resolve(reply)
      }
      return reply
    }
    return enqueueSpawn(params.sessionId, params.admission, params, (slot, item) =>
      serializeStart(
        params.sessionId,
        params.spawnId,
        params.taskId,
        async (assertActive) => {
          const replaced = await stopBeforeReplacement(params.sessionId)
          assertActive()
          return startSession(
            {
              ...params,
              ...(item.cols !== undefined ? { cols: item.cols } : {}),
              ...(item.rows !== undefined ? { rows: item.rows } : {})
            },
            replaced,
            slot
          )
        },
        item
      )
    )
  }

  function startWarm(
    params: PtyWarmSpawnParams,
    slot: AdmissionSlot,
    cols?: number,
    rows?: number
  ): PtySession {
    const shell = params.computerShell ? resolveUserShell() : params.command
    // The agent's hooks carry this process's key, so they stay attributable to it
    // after the hub has forgotten it (see warm-hook-origins.ts).
    const { env, bootTaskId } = stampWarmHookContext(params.env, params.warmId)
    const session = spawnSession(params.warmId, {
      ...params,
      admissionSlot: slot,
      ...(env ? { env } : {}),
      command: shell,
      args: params.computerShell ? getShellStartupArgs(shell) : params.args,
      ...(cols !== undefined ? { cols } : {}),
      ...(rows !== undefined ? { rows } : {}),
      warm: { cwd: params.cwd, startedAt: Date.now() }
    })
    // Pre-boot the agent inside the warm shell. Written to stdin rather than
    // spawned directly so the shell's rc init (PATH, toolchain shims) has already
    // run — the whole point of warming.
    if (params.postSpawnCommand) session.proc.write(`${params.postSpawnCommand}\r`)
    warmOrigins.spawned(params.warmId, bootTaskId)
    ctx.log('warm pty spawned', {
      warmId: params.warmId,
      pid: session.proc.pid
    })
    return session
  }

  /**
   * A warm agent is an agent start like any other, so it goes through admission —
   * in the `warm` lane, which waits until no task's agent is starting. The pool is
   * a speed-up for the next task; it must never slow down the ones being opened.
   */
  function warmSpawn(rawParams: unknown): Promise<unknown> {
    const params = ptyWarmSpawnParamsSchema.parse(rawParams)
    const live = sessions.get(params.warmId)
    if (live?.warm) return Promise.resolve({ pid: live.proc.pid })
    const waiting = queued.get(params.warmId)
    if (waiting) return waiting.promise
    if (admission.acceptsWarm?.() === false) {
      return Promise.reject(warmPoolFullError(admission.warmPool?.().size ?? 0))
    }
    return enqueueSpawn(params.warmId, 'warm', params, (slot, item) => {
      const session = startWarm(params, slot, item.cols, item.rows)
      for (const w of item.writes) session.proc.write(w.data)
      return { pid: session.proc.pid }
    })
  }

  /** Remove a still-queued start, answering its request. True when one was queued. */
  function cancelQueued(id: string, reason: string): QueuedSpawn | null {
    const item = queued.get(id)
    if (!item) return null
    queued.delete(id)
    admission.cancel(item.ticket)
    item.reject(new Error(`${id}: ${reason} before it started`))
    return item
  }

  function prioritize(rawParams: unknown): { ok: true; queued: boolean } {
    const params = ptyPrioritizeParamsSchema.parse(rawParams)
    const item = queued.get(params.sessionId)
    return {
      ok: true,
      queued:
        item && (params.spawnId === undefined || item.spawnId === params.spawnId)
          ? admission.prioritize(item.ticket)
          : false
    }
  }

  /** Which of claude's background jobs still run under this session's process
   *  (claude fires no hook when one exits — see background-jobs.ts). A session
   *  this computer no longer holds has none. */
  async function backgroundJobs(rawParams: unknown): Promise<PtyBackgroundJobsResult> {
    const params = ptyBackgroundJobsParamsSchema.parse(rawParams)
    const session = sessions.get(params.sessionId)
    const pid =
      session && (params.spawnId === undefined || session.spawnId === params.spawnId)
        ? session.proc.pid
        : undefined
    if (pid === undefined) return { ok: true, supported: true, alive: [] }
    const live = await probeBackgroundJobs(pid, params.jobs)
    if (live === null) return { ok: true, supported: false, alive: [] }
    const listening: Record<string, number[]> = {}
    for (const job of live) if (job.listening.length > 0) listening[job.id] = job.listening
    return { ok: true, supported: true, alive: live.map((j) => j.id), listening }
  }

  /** Doctor's facts about this computer (see `ptyDoctorResultSchema`). */
  async function doctor(rawParams: unknown): Promise<PtyDoctorResult> {
    const params = ptyDoctorParamsSchema.parse(rawParams)
    await options.pathReady
    // The env a spawn gets (bin override dir first), so the answer is the binary
    // an agent started here would run.
    const env = buildPtySpawnEnv(ctx)
    const binaries = await Promise.all(
      params.binaries.map(async (binary) => ({
        binary,
        path: await findOnPath(binary, env)
      }))
    )
    return {
      ok: true,
      problems: installProblems(),
      shellExists: shellExists(resolveUserShell()),
      binaries
    }
  }

  /** The hub deleted a tab: its terminal's saved output goes (live or not). */
  async function forget(rawParams: unknown): Promise<{ ok: true }> {
    const params = ptyForgetParamsSchema.parse(rawParams)
    await forgetHistory(params.sessionId, params.taskId)
    return { ok: true }
  }

  const cliVersions = createCliVersionProbe()
  /** One agent CLI's version here (see `ptyCliVersionResultSchema`). */
  async function cliVersion(rawParams: unknown): Promise<PtyCliVersionResult> {
    const params = ptyCliVersionParamsSchema.parse(rawParams)
    await options.pathReady
    // The env a spawn gets (bin override dir first): the version of the binary an
    // agent started here would run.
    return { ok: true, version: await cliVersions.versionOf(params.binary, buildPtySpawnEnv(ctx)) }
  }

  function dropQueued(reason: string): void {
    for (const id of [...queued.keys()]) cancelQueued(id, reason)
  }

  function warmAdopt(rawParams: unknown) {
    const params = ptyWarmAdoptParamsSchema.parse(rawParams)
    if (!params.taskId || !options.taskAdmission) return warmAdoptNow(rawParams)
    return options.taskAdmission.acquire(params.taskId).then((permit) => {
      try {
        if (disposed) throw new Error('PTY handler disposed')
        permit.assert()
        return warmAdoptNow(rawParams)
      } finally {
        permit.release()
      }
    })
  }
  function warmAdoptNow(rawParams: unknown): {
    pid: number
    data: string
    seq: number
    detection?: true
  } {
    const params = ptyWarmAdoptParamsSchema.parse(rawParams)
    if (params.taskId && !options.taskAdmission) options.assertTaskActive?.(params.taskId)
    const adopted = sessions.get(params.sessionId)
    if (adopted?.taskId && params.taskId && adopted.taskId !== params.taskId)
      throw new Error('PTY task identity mismatch')
    if (adopted?.spawnId === params.warmId) {
      return {
        pid: adopted.proc.pid,
        data: adopted.buffer.toString(),
        seq: adopted.buffer.getCurrentSeq(),
        ...(adopted.signals ? { detection: true as const } : {})
      }
    }
    const session = sessions.get(params.warmId)
    if (!session || !session.warm || session.stopping) {
      throw new RpcError(
        ComputerTransportErrorCodes.unknownComputer,
        `no warm session ${params.warmId} to adopt`
      )
    }
    // Rekey in place. The process, pid, RingBuffer and seq counter all carry
    // over, so the hub's gap detection continues across the boundary instead of
    // restarting under a stream it is already tracking.
    // Leak diagnostics: adopting onto a session id that already has a live
    // process silently orphans that process (it keeps running, its output is
    // dropped by the identity check in onData). Should never happen — log it.
    const displaced = sessions.get(params.sessionId)
    if (displaced) {
      throw new RpcError(
        ComputerTransportErrorCodes.unknownComputer,
        `session ${params.sessionId} already has live process ${displaced.proc.pid}`
      )
    }
    sessions.delete(params.warmId)
    warmOrigins.adopted(params.warmId)
    session.id = params.sessionId
    session.taskId = params.taskId
    delete session.warm
    session.admittedAgent?.adopt()
    session.spawnId = params.warmId
    sessions.set(params.sessionId, session)
    if (params.taskId) taskOfSession.set(params.sessionId, params.taskId)
    trackHistory(session)
    releaseAdmission(session)
    if (params.relay !== undefined) session.relay = params.relay
    if (params.detection) {
      attachSignals(session, params.detection)
      // What the warm output said, so the hub's mirror starts from it — read raw,
      // THEN replay-filtered in place like everything after it. Safe to rewrite: a
      // warm session never streamed, so no seq of it has reached anyone.
      session.signals?.absorb(session.buffer.toString())
      session.buffer.rewriteUnstreamed(filterBufferData)
      session.history?.rewritten()
    }
    // `getCurrentSeq()` is -1 on an empty buffer — the same "nothing seen yet"
    // sentinel the hub's gap detector starts from, so an adopt with no output
    // needs no special case.
    const data = session.buffer.toString()
    const seq = session.buffer.getCurrentSeq()
    ctx.log('warm pty adopted', {
      warmId: params.warmId,
      sessionId: params.sessionId,
      pid: session.proc.pid
    })
    return {
      pid: session.proc.pid,
      data,
      seq,
      ...(session.signals ? { detection: true as const, detected: session.signals.snapshot() } : {})
    }
  }

  async function warmKill(rawParams: unknown): Promise<{ ok: true }> {
    const params = ptyWarmKillParamsSchema.parse(rawParams)
    // A warm start still waiting for its slot never runs.
    cancelQueued(params.warmId, 'killed')
    const session = sessions.get(params.warmId)
    if (!session) return { ok: true }
    await stopPty(session)
    return { ok: true }
  }

  function warmList(): {
    warms: Array<{
      warmId: string
      cwd: string
      pid: number
      startedAt: number
    }>
  } {
    const warms: Array<{
      warmId: string
      cwd: string
      pid: number
      startedAt: number
    }> = []
    for (const [id, session] of sessions) {
      if (!session.warm) continue
      warms.push({
        warmId: id,
        cwd: session.warm.cwd,
        pid: session.proc.pid,
        startedAt: session.warm.startedAt
      })
    }
    return { warms }
  }

  async function kill(rawParams: unknown): Promise<{ ok: true; killed: boolean }> {
    const params = ptyKillParamsSchema.parse(rawParams)
    const starting = starts.get(params.sessionId)
    if (starting && (params.spawnId === undefined || starting.spawnId === params.spawnId)) {
      starting.cancelled = true
    }
    const live = sessions.get(params.sessionId)
    const pending = queued.get(params.sessionId)
    if (pending && (params.spawnId === undefined || pending.spawnId === params.spawnId)) {
      relayBeforeStart.delete(params.sessionId)
      // Killed while waiting for its slot: it never runs, and ends exactly as a
      // killed process would — with an exit the hub's session settles on. The
      // exit goes out BEFORE the spawn's (error) reply, so the hub has already
      // closed the session when that reply lands and ignores it.
      const delivered = ctx.dialer.notify(ComputerNotificationMethods.ptyExit, {
        sessionId: params.sessionId,
        ...(pending.spawnId ? { spawnId: pending.spawnId } : {}),
        exitCode: null,
        signal: params.signal ?? 'SIGHUP',
        reason: 'killed-before-start'
      })
      tombstones.add(params.sessionId, {
        taskId: pending.taskId,
        spawnId: pending.spawnId,
        exitCode: null,
        signal: params.signal ?? 'SIGHUP',
        reason: 'killed-before-start'
      })
      if (!delivered)
        ctx.log('kill of a queued start not delivered', {
          sessionId: params.sessionId
        })
      cancelQueued(params.sessionId, 'killed')
      // A generation-scoped kill cancels only that queued start. Legacy
      // session-wide kills also stop any older process still running.
      if (live && params.spawnId === undefined) {
        await forgetHistory(params.sessionId, live.taskId)
        await stopPty(live, params.signal)
      }
      return { ok: true, killed: true }
    }
    if (!live || (params.spawnId !== undefined && live.spawnId !== params.spawnId)) {
      // Idempotent: the session may already have exited (network race). Its saved
      // output goes all the same: the hub ended the session (closed, restarted).
      if (!live) await forgetHistory(params.sessionId, undefined)
      ctx.log('pty kill on unknown session', { sessionId: params.sessionId })
      // Nothing stopped: the hub learns that the attempt it named is not what runs
      // here (exited, or taken over by another attempt meanwhile).
      return { ok: true, killed: false }
    }
    // The hub ended it (a closed tab, a restart): its output goes, as in memory.
    await forgetHistory(params.sessionId, live.taskId)
    await stopPty(live, params.signal)
    return { ok: true, killed: true }
  }

  function resize(rawParams: unknown): { ok: true } {
    const params = ptyResizeParamsSchema.parse(rawParams)
    const waiting = queued.get(params.sessionId)
    if (waiting) {
      if (params.spawnId !== undefined && waiting.spawnId !== params.spawnId) return { ok: true }
      // Starts at the size the terminal has by then.
      waiting.cols = params.cols
      waiting.rows = params.rows
      return { ok: true }
    }
    const session = sessions.get(params.sessionId)
    if (session && params.spawnId !== undefined && session.spawnId !== params.spawnId)
      return { ok: true }
    if (!session) {
      ctx.log('pty resize on unknown session', { sessionId: params.sessionId })
      return { ok: true }
    }
    session.proc.resize(params.cols, params.rows)
    session.signals?.resize(params.cols, params.rows)
    return { ok: true }
  }

  function setTheme(rawParams: unknown): { ok: true } {
    theme = ptySetThemeParamsSchema.parse(rawParams).theme
    for (const session of sessions.values()) session.signals?.setTheme(theme)
    return { ok: true }
  }

  /**
   * A client's keystrokes, from the direct link or relayed by the hub with its id
   * (docs/direct-link.md). An id already applied is dropped: a direct write that was
   * late is also sent through the hub, and must land once. The input facts (submit,
   * Esc, `/status`) are reported to the hub from here, once, for either path.
   */
  function applyClientWrite(session: PtySession, data: string, writeId?: string): void {
    if (writeId !== undefined && session.clientWriteIds.has(writeId)) return
    const { buffer, facts } = analyzePtyInput(
      session.directInput,
      data,
      session.signals?.sessionIdCommand() ?? DEFAULT_SESSION_ID_COMMAND
    )
    session.proc.write(data)
    session.directInput = buffer
    if (writeId !== undefined) {
      session.clientWriteIds.add(writeId)
      // A bounded window: a retry follows its original within seconds.
      if (session.clientWriteIds.size > CLIENT_WRITE_ID_WINDOW) {
        const oldest = session.clientWriteIds.values().next().value
        if (oldest !== undefined) session.clientWriteIds.delete(oldest)
      }
    }
    // What a relayed write tells this computer with `watchConversationId`.
    if (facts.statusCommand) session.signals?.watchConversationId()
    if (facts.esc || facts.submitted !== null || facts.interrupt) {
      const payload: PtyInputPayload = {
        sessionId: session.id,
        ...(session.spawnId ? { spawnId: session.spawnId } : {}),
        submitted: facts.submitted,
        esc: facts.esc,
        statusCommand: facts.statusCommand,
        ...(facts.interrupt ? { interrupt: true } : {})
      }
      ctx.dialer.notify(ComputerNotificationMethods.event, {
        name: PTY_INPUT_EVENT_NAME,
        payload
      })
    }
  }

  /**
   * Input for a session still waiting for its slot: queued, not lost, and written
   * right after the spawn (see `QueuedSpawn`). A client write arriving twice (direct,
   * then through the hub with the same id) is queued once.
   */
  function queueWrite(waiting: PendingPtyInput, data: string, writeId?: string): void {
    if (writeId !== undefined && waiting.writes.some((w) => w.writeId === writeId)) return
    waiting.writes.push({ data, ...(writeId !== undefined ? { writeId } : {}) })
  }

  function flushPendingInput(session: PtySession, input: PendingPtyInput): void {
    for (const write of input.writes) {
      if (write.writeId !== undefined) applyClientWrite(session, write.data, write.writeId)
      else session.proc.write(write.data)
    }
    if (input.watchConversationId) session.signals?.watchConversationId()
  }

  function writeInput(
    params: {
      sessionId: string
      spawnId?: string
      data: string
      writeId?: string
      watchConversationId?: boolean
      /** A batch: further writes, applied right after `data` in order. */
      more?: ReadonlyArray<{ data: string; writeId?: string }>
    },
    direct = false
  ): boolean {
    const writes = [
      { data: params.data, ...(params.writeId !== undefined ? { writeId: params.writeId } : {}) },
      ...(params.more ?? [])
    ]
    const waiting = queued.get(params.sessionId)
    const starting = starts.get(params.sessionId)
    const input = waiting ?? starting?.input
    if (input) {
      const spawnId = waiting ? waiting.spawnId : starting?.spawnId
      if (!waiting && starting?.cancelled) return false
      if (params.spawnId !== undefined && spawnId !== params.spawnId) return false
      for (const write of writes) queueWrite(input, write.data, write.writeId)
      if (params.watchConversationId) input.watchConversationId = true
      return true
    }

    const session = sessions.get(params.sessionId)
    if (!session || session.stopping || (direct && session.warm)) return false
    if (params.spawnId !== undefined && session.spawnId !== params.spawnId) return false
    for (const write of writes) {
      // A client's write relayed by the hub: once, with its facts reported from here.
      if (direct || write.writeId !== undefined)
        applyClientWrite(session, write.data, write.writeId)
      else session.proc.write(write.data)
    }
    if (params.watchConversationId && !direct && writes.some((w) => w.writeId === undefined))
      session.signals?.watchConversationId()
    return true
  }

  function write(rawParams: unknown): { ok: boolean } {
    return { ok: writeInput(ptyWriteParamsSchema.parse(rawParams)) }
  }

  /**
   * Every live session this computer still holds, for hub reattach after a
   * dropped connection. The computer is the authority here — the hub's registry
   * is only a belief about this list, and a disconnect lets the two diverge in
   * both directions (sessions the hub gave up on that are still running;
   * sessions it still tracks that have since exited).
   *
   * Warm sessions are excluded by design: the hub holds no identity for one
   * until `pty.warmAdopt`, so offering it here would invent a session the hub
   * never had. They keep their own reconcile path.
   */
  function list(): PtyListResult {
    const live: PtyListResult['sessions'] = []
    for (const [id, session] of sessions) {
      if (session.warm) continue
      live.push({
        sessionId: id,
        ...(session.spawnId !== undefined ? { spawnId: session.spawnId } : {}),
        pid: session.proc.pid,
        // -1 on an empty buffer — the same "nothing seen yet" sentinel the hub's
        // gap detector starts from, so a session that has emitted nothing needs
        // no special case on either side.
        seq: session.buffer.getCurrentSeq(),
        ...(session.signals
          ? {
              detection: true as const,
              detected: session.signals.snapshot(),
              // What a restarted hub needs to adopt it into the right tab.
              ...(session.mode ? { mode: session.mode } : {}),
              startedAt: session.startedAt
            }
          : {}),
        ...(session.adopted ? { adopted: true as const } : {})
      })
    }
    return { sessions: live, exited: tombstones.list() }
  }

  /** The buffer for `sessionId` + attempt `spawnId`: live, else a reaped one still kept. */
  function bufferFor(sessionId: string, spawnId: string | undefined): RingBuffer | undefined {
    const live = sessions.get(sessionId)
    if (live && (spawnId === undefined || live.spawnId === spawnId)) return live.buffer
    const exited = tombstones.get(sessionId)
    if (exited && (spawnId === undefined || exited.spawnId === spawnId)) return exited.buffer
    return undefined
  }

  function replayOf(buffer: RingBuffer | undefined, afterSeq: number): BufferSinceResult {
    if (!buffer) return { chunks: [], prelude: '', currentSeq: -1 }
    const { chunks, prelude } = buffer.getReplaySince(afterSeq)
    return {
      chunks: chunks.map((c) => ({ seq: c.seq, data: c.data })),
      prelude,
      currentSeq: buffer.getCurrentSeq()
    }
  }

  /** Replay for a hub client (fresh terminal or reattach): this buffer is the only one. */
  function getReplay(rawParams: unknown): PtyGetReplayResult {
    const params = ptyGetReplayParamsSchema.parse(rawParams)
    const buffer = bufferFor(params.sessionId, params.spawnId)
    if (!buffer) return { chunks: [], prelude: '', currentSeq: -1 }
    const { chunks, prelude } = buffer.getReplaySince(params.afterSeq)
    return {
      chunks: chunks.map((c) => ({ seq: c.seq, data: c.data })),
      prelude,
      currentSeq: buffer.getCurrentSeq()
    }
  }

  /** The relay a new session starts with: a change made while it waited wins. */
  function relayAtStart(id: string, spawnId: string | undefined, requested?: boolean): boolean {
    const early = relayBeforeStart.get(id)
    relayBeforeStart.delete(id)
    if (early && (early.spawnId === undefined || early.spawnId === spawnId)) return early.on
    return requested !== false
  }

  function relay(rawParams: unknown): PtyRelayResult {
    const params = ptyRelayParamsSchema.parse(rawParams)
    const id = params.sessionId
    const matches = (spawnId: string | undefined) =>
      params.spawnId === undefined || spawnId === params.spawnId
    // Not started yet (queued for a slot, or replacing a session): remembered.
    const waiting = queued.get(id) ?? starts.get(id)
    if (waiting && matches(waiting.spawnId)) {
      relayBeforeStart.set(id, {
        ...(waiting.spawnId !== undefined ? { spawnId: waiting.spawnId } : {}),
        on: params.on
      })
    }
    const session = sessions.get(id)
    if (!session || !matches(session.spawnId)) return { seq: -1 }
    session.relay = params.on
    return { seq: session.buffer.getCurrentSeq() }
  }

  function clearBuffer(rawParams: unknown): PtyClearBufferResult {
    const params = ptyClearBufferParamsSchema.parse(rawParams)
    const buffer = bufferFor(params.sessionId, params.spawnId)
    if (!buffer) return { clearedSeq: -1 }
    const clearedSeq = buffer.getCurrentSeq()
    buffer.clear()
    const history = sessions.get(params.sessionId)?.history
    history?.rewritten()
    history?.changed()
    return { clearedSeq }
  }

  function getBufferSince(rawParams: unknown): {
    frames: Array<{ seq: number; data: string }>
  } {
    const params = ptyGetBufferSinceParamsSchema.parse(rawParams)
    // A reaped session's output is still served when its exit never reached the
    // hub — the tail it missed while away (see exit-tombstones.ts).
    const live = sessions.get(params.sessionId)
    const exited = tombstones.get(params.sessionId)
    const buffer =
      live && (params.spawnId === undefined || live.spawnId === params.spawnId)
        ? live.buffer
        : exited && (params.spawnId === undefined || exited.spawnId === params.spawnId)
          ? exited.buffer
          : undefined
    if (!buffer) return { frames: [] }
    const frames = buffer.getChunksSince(params.seq).map((c) => ({ seq: c.seq, data: c.data }))
    return { frames }
  }

  function disposeAll(): void {
    disposed = true
    for (const record of starts.values()) record.cancelled = true
    dropQueued('computer shutting down')
    for (const [sessionId, session] of sessions) {
      // Its exit is never finalized (the map is cleared below), yet its last hooks
      // may still reach this process before it stops listening.
      if (session.warm) warmOrigins.ended(sessionId)
      flushOutput(session)
      endDirectWatchers(session, 'disposed')
      // Output still waiting for its throttled write is saved before the process goes.
      session.history?.flushSync()
      void session.history?.cancel()
      session.revokeCli?.()
      session.signals?.dispose()
      session.deadline?.cancel()
      releaseAdmission(session)
      try {
        session.proc.kill()
      } catch {
        // ignore
      }
      ctx.log('pty disposed on shutdown', { sessionId })
    }
    sessions.clear()
  }

  const handlers: HubMethodTable = {
    [HubToComputerMethods.ptySpawn]: spawn,
    [HubToComputerMethods.ptyKill]: kill,
    [HubToComputerMethods.ptyResize]: resize,
    [HubToComputerMethods.ptyWrite]: write,
    [HubToComputerMethods.ptySetTheme]: setTheme,
    [HubToComputerMethods.ptyGetReplay]: settled(getReplay),
    [HubToComputerMethods.ptyClearBuffer]: settled(clearBuffer),
    [HubToComputerMethods.ptyRelay]: settled(relay),
    [HubToComputerMethods.ptyGetBufferSince]: settled(getBufferSince),
    [HubToComputerMethods.ptyList]: settled(list),
    [HubToComputerMethods.ptyPrioritize]: prioritize,
    [HubToComputerMethods.ptyBackgroundJobs]: backgroundJobs,
    [HubToComputerMethods.ptyDoctor]: doctor,
    [HubToComputerMethods.ptyCliVersion]: cliVersion,
    [HubToComputerMethods.ptyForget]: forget,
    [HubToComputerMethods.ptyWarmSpawn]: warmSpawn,
    [HubToComputerMethods.ptyWarmAdopt]: settled(warmAdopt),
    [HubToComputerMethods.ptyAdopt]: settled(adopt),
    [HubToComputerMethods.ptyWarmKill]: warmKill,
    [HubToComputerMethods.ptyWarmList]: warmList
  }

  const belongsToTask = (id: string, taskId: string, recordedTask?: string) =>
    recordedTask ? recordedTask === taskId : id === taskId || id.startsWith(taskId + ':')
  /** One page of a direct backfill (`maxChars`); the first page keeps the prelude. */
  function directPage(buffer: RingBuffer | undefined, afterSeq: number, maxChars?: number) {
    const all = replayOf(buffer, afterSeq)
    const page = pageChunks(all.chunks, maxChars)
    return { ...all, chunks: page.chunks, more: page.more }
  }

  const direct: DirectPtyService = {
    attach(sessionId, afterSeq, maxChars) {
      settleOutput()
      const live = sessions.get(sessionId)
      const isLive = live !== undefined && !live.warm
      const buffer = isLive ? live.buffer : tombstones.get(sessionId)?.buffer
      return {
        exists: isLive,
        size: isLive ? { cols: live.proc.cols, rows: live.proc.rows } : null,
        buffer: directPage(buffer, afterSeq, maxChars)
      }
    },
    getBufferSince(sessionId, afterSeq, maxChars) {
      settleOutput()
      const live = sessions.get(sessionId)
      return directPage(
        live && !live.warm ? live.buffer : tombstones.get(sessionId)?.buffer,
        afterSeq,
        maxChars
      )
    },
    write(sessionId, data, writeId) {
      return writeInput({ sessionId, data, writeId }, true)
    },
    watch(sessionId, onData, onEnd) {
      settleOutput()
      const session = sessions.get(sessionId)
      if (!session || session.warm) return null
      const watcher: DirectWatcher = { onData, onEnd }
      session.directWatchers.add(watcher)
      return () => {
        session.directWatchers.delete(watcher)
      }
    }
  }

  return {
    direct,
    hasWork: () =>
      [...sessions.values()].some((session) => !session.warm) || queued.size > 0 || starts.size > 0,
    ownedPids: () =>
      [...sessions.values()]
        .map((session) => session.proc.pid)
        .filter((pid): pid is number => typeof pid === 'number'),
    hasFolderWork: (contains) => [...sessions.values()].some((session) => contains(session.cwd)),
    hasTaskWork: (taskId: string) =>
      [...sessions.values(), ...queued.values()].some((s) =>
        belongsToTask(s.id, taskId, s.taskId)
      ) || [...starts.entries()].some(([id, s]) => belongsToTask(id, taskId, s.taskId)),
    async stopTask(taskId, state) {
      const waiting = [...starts.entries()].filter(([id, s]) => belongsToTask(id, taskId, s.taskId))
      for (const [, s] of waiting) s.cancelled = true
      for (const s of [...queued.values()])
        if (belongsToTask(s.id, taskId, s.taskId)) cancelQueued(s.id, 'task-paused')
      // Purged (not trashed): its terminals' saved output goes with it — stopped
      // first, so their exits write nothing back.
      const purge = state === 'deleted' && options.history
      if (purge)
        for (const s of sessions.values())
          if (belongsToTask(s.id, taskId, s.taskId)) {
            await s.history?.cancel()
            s.history = undefined
          }
      const stopping = [...sessions.values()].filter((s) => belongsToTask(s.id, taskId, s.taskId))
      await Promise.all(stopping.map((s) => stopPty(s)))
      // Trashed: stopped once their last output is on disk (the exit started that
      // write), so a restore — or a shutdown right after — finds all of it.
      await Promise.all(stopping.map((s) => s.history?.close()))
      await Promise.allSettled(waiting.map(([, s]) => s.promise))
      if (purge) await options.history?.forgetTask(taskId)
      if (state === 'deleted') tombstones.forgetTask(taskId)
    },
    handlers,
    disposeAll,
    warmHookOrigin: (hook) => warmOrigins.originOf(hook),
    dropQueued
  }
}
