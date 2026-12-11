import type { ChatTaskAdmission, ChatTaskPermit } from '@slayzone/chat-runtime/server'
/**
 * Computer-side child-process exec handlers. Spawns non-pty processes on the computer
 * and streams their stdout/stderr back to the hub as `proc.data` notifications,
 * emitting `proc.exit` on completion. Sessions are tracked in a Map keyed by the
 * hub-assigned `sessionId` and cleaned up on exit.
 *
 * The frame contract is the SHARED one (`@slayzone/computer-transport/shared`) —
 * imported, not mirrored. It used to be re-declared locally with `id` as the key
 * while the hub sent `sessionId`, so every routed `proc.spawn` threw a zod error
 * and every `proc.data` notification was dropped on validation. That went
 * unnoticed because `ProcSpawnSpec.computerId` was hardcoded null, so the routing
 * backend always fell through to a local spawn. Importing the schemas makes that
 * divergence unrepresentable.
 *
 * stdout is SEQUENCED through a per-session {@link RingBuffer} (same as
 * `handlers/pty.ts`): the hub detects gaps and replays via
 * `proc.getBufferSince`. Required because a routed chat agent's stdout is an
 * NDJSON protocol stream — one dropped or reordered chunk desynchronizes the
 * driver. stderr is diagnostic and streamed unsequenced.
 *
 * stdin is PIPED and writable via `proc.write`, which is what makes this channel
 * usable by a bidirectional agent protocol at all. A write is CONFIRMED: the reply
 * comes only once the bytes reached the child's stdin, and a write that cannot be
 * delivered (unknown session, replaced attempt, closed pipe) is refused with a
 * `ProcRefusalReasons` code — never acked. A retried write (same `writeId`) is
 * written once.
 *
 * Output is decoded with one `StringDecoder` per stream: a multi-byte character
 * split across two reads stays intact (per-chunk `toString()` turned it into
 * U+FFFD, which corrupted the agent's NDJSON text).
 *
 * Same lifecycle rules as `handlers/pty.ts`: a repeat of the same spawn attempt
 * (`spawnId`) returns the running process, and exits are remembered as tombstones
 * that `proc.list` reports — see `exit-tombstones.ts`.
 *
 * The working directory always lies inside `allowedRoots` (T-27, {@link spawnCwd}):
 * a supplied one passes the containment guard, an absent one becomes the first
 * allowed root. The command binary itself is NOT root-constrained (it typically
 * lives in /usr/bin etc.); containment is enforced on the directory the process
 * starts in — and only there, see `spawnCwd`.
 *
 * @module computer/handlers/proc
 */

import { type ChildProcess, spawn } from 'node:child_process'
import { StringDecoder } from 'node:string_decoder'
import { buildShellInvocation, killPidTree, PROCESS_TREE_DETACHED } from '@slayzone/platform'
import {
  ComputerTransportErrorCodes,
  HubToComputerMethods,
  procGetBufferSinceParamsSchema,
  type ProcListResult,
  procKillParamsSchema,
  ProcRefusalReasons,
  type ProcSpawnParams,
  procSpawnParamsSchema,
  procPrioritizeParamsSchema,
  type ProcPrioritizeResult,
  procStatsParamsSchema,
  type ProcStatsResult,
  type ProcWriteResult,
  procWriteParamsSchema,
  ComputerNotificationMethods,
  RpcError,
  projectNotPlacedError,
  cwdMissingError
} from '@slayzone/computer-transport/shared'
import { isExistingFolder, spawnCwd } from '../path-jail'
import { createProcGroupLedger, type LedgerOwner } from '../proc-group-ledger'
import { ExitTombstones } from '../exit-tombstones'
import { RingBuffer } from '@slayzone/terminal/pty-detection'
import { collectProcessStats, collectProcessTitles } from '@slayzone/processes/pid-stats'
import {
  createSpawnAdmission,
  type AdmissionSlot,
  type AdmissionTicket,
  type SpawnAdmission
} from '../spawn-admission'
import { terminateTree } from '../terminate-tree'
import { resolveCommand } from '@slayzone/platform'
import { buildSpawnEnv } from './spawn-env'
import type { HandlerContext, HubMethodTable } from './types'

/** Matches the pty handler's per-session buffer cap (750 KiB). */
const MAX_BUFFER_SIZE = 750 * 1024

/** Re-exported for tests + main.ts wiring. Values come from the shared contract. */
export const ProcMethods = {
  procSpawn: HubToComputerMethods.procSpawn,
  procPrioritize: HubToComputerMethods.procPrioritize,
  procKill: HubToComputerMethods.procKill,
  procWrite: HubToComputerMethods.procWrite,
  procGetBufferSince: HubToComputerMethods.procGetBufferSince,
  procList: HubToComputerMethods.procList,
  procStats: HubToComputerMethods.procStats
} as const

export const ProcNotifications = {
  procData: ComputerNotificationMethods.procData,
  procExit: ComputerNotificationMethods.procExit
} as const

/** After an exit sweep's SIGTERM, how long survivors get before SIGKILL. */
const REAP_ESCALATE_MS = 2_000

/** How many recent `writeId`s a session remembers for retry dedupe. */
const WRITE_ID_MEMORY = 256

interface ProcSession {
  admitted: boolean
  cwd: string
  taskId?: string
  erased?: boolean
  revokeCli?: () => void
  child: ChildProcess
  /** stdout only — the replayable stream. */
  buffer: RingBuffer
  /** The hub's idempotency key for the spawn attempt that started this process. */
  spawnId?: string
  /** Set once stdin errored (EPIPE …): later writes are refused, not attempted. */
  stdinBroken: string | null
  /** Recent `writeId`s, oldest first (bounded by {@link WRITE_ID_MEMORY}). */
  writeIds: string[]
  /** Agent-start slot held until first output or exit (admitted spawns only). */
  slot: AdmissionSlot | null
  /** The hub asked it to stop (`proc.kill` / replacement): no exit sweep after. */
  stopping?: boolean
}

/** An admitted spawn waiting for its start slot. */
interface QueuedProcSpawn {
  taskId?: string
  spawnId?: string
  ticket: AdmissionTicket
  promise: Promise<{ pid: number | null }>
  resolve: (value: { pid: number | null } | Promise<{ pid: number | null }>) => void
  reject: (err: unknown) => void
}

export interface ProcHandlers {
  /** Internal chat bridge only. An old generation cannot resume its replacement's pipes. */
  setOutputPaused(sessionId: string, spawnId: string | undefined, paused: boolean): void
  onPhysicalExit(
    sessionId: string,
    spawnId: string | undefined,
    cb: () => void
  ): { dispose(): void }
  hasFolderWork(contains: (cwd: string) => boolean): boolean
  hasTaskWork(taskId: string): boolean
  stopTask(taskId: string): Promise<void>
  hasWork(): boolean
  /** Pids of this hub's live processes (stall reports name only a hub's own). */
  ownedPids(): number[]
  handlers: HubMethodTable
  /** Kill every live process (called on computer shutdown). */
  disposeAll(): void
  /** Resolves once the groups a crashed host left behind are ended (M5). */
  orphansReaped: Promise<void>
  /** Resolves once every ledger write so far is on disk (awaited on shutdown). */
  groupsRecorded(): Promise<void>
}

export interface ProcHandlerOptions {
  assertTaskActive?: (taskId: string) => void | Promise<void>
  taskAdmission?: ChatTaskAdmission
  /** The computer-wide agent-start queue (see spawn-admission.ts); tests get a private one. */
  admission?: SpawnAdmission
  /**
   * Where spawned process groups are recorded, so the next host ends what a
   * crashed one left running (final review M5; `proc-group-ledger.ts`). Unset: no
   * ledger (tests that do not exercise it).
   */
  groupLedgerPath?: string
  /** Tests only: the host identity entries are recorded under. */
  ledgerOwner?: LedgerOwner
  /** Tests only: starts the child process (default: `child_process.spawn`). */
  spawnProcess?: typeof spawn
}

function refuse(reason: string, message: string, data: Record<string, unknown> = {}): RpcError {
  return new RpcError(ComputerTransportErrorCodes.refusedByComputer, message, {
    reason,
    ...data
  })
}

/**
 * `getProjectPaths` lets a cwd-less spawn resolve its own directory — the hub no
 * longer knows where a project lives on this machine. See `pty.ts`.
 */
export function createProcHandlers(
  ctx: HandlerContext,
  getProjectPaths?: () => { get(projectId: string): { path: string } | null } | null,
  options: ProcHandlerOptions = {}
): ProcHandlers {
  const procs = new Map<string, ProcSession>()
  const tombstones = new ExitTombstones()
  const admission = options.admission ?? createSpawnAdmission()
  const spawnProcess = options.spawnProcess ?? spawn
  const queued = new Map<string, QueuedProcSpawn>()
  type Starting = {
    taskId?: string
    spawnId?: string
    cancelled: boolean
    promise: Promise<{ pid: number | null }>
    resolve(value: { pid: number | null } | PromiseLike<{ pid: number | null }>): void
  }
  const starting = new Map<string, Starting>()
  let disposed = false
  const ledger =
    options.groupLedgerPath && PROCESS_TREE_DETACHED
      ? createProcGroupLedger(options.groupLedgerPath, ctx.log, options.ledgerOwner)
      : null
  // Before any spawn of ours is recorded: a dead host's groups only.
  const orphansReaped: Promise<void> = ledger
    ? ledger.reapOrphans().then(
        (ended) => {
          if (ended > 0) ctx.log('reaped orphaned process groups', { count: ended })
        },
        (err) => ctx.log('orphaned process group reap failed', { error: String(err) })
      )
    : Promise.resolve()
  let reapDone = !ledger
  void orphansReaped.then(() => {
    reapDone = true
  })

  /**
   * Kill a spawned process AND everything it started. Signalling only the direct
   * child left a shell-wrapped command's descendants running with the stdout pipe
   * open, so its exit never arrived — on Linux even for `sh -c 'sleep 30'`, since
   * dash forks rather than execs a lone command. Same mechanism as the hub-local
   * process backend.
   */
  function killTree(child: ChildProcess, signal: NodeJS.Signals = 'SIGTERM'): void {
    if (typeof child.pid === 'number') killPidTree(child.pid, signal)
    // Never got a pid (spawn failed): nothing to signal; `error` reports it.
  }

  function releaseSlot(session: ProcSession): void {
    const slot = session.slot
    session.slot = null
    slot?.release()
  }

  function procSpawn(rawParams: unknown): { pid: number | null } | Promise<{ pid: number | null }> {
    const params = procSpawnParamsSchema.parse(rawParams)
    // A restart right after a crash must not start beside the group it replaces
    // (its port is still taken) — wait for the reap.
    if (!reapDone) return orphansReaped.then(() => procSpawn(rawParams))
    if (!params.admission) return startProc(params, null)
    const live = procs.get(params.sessionId)
    if (live && params.spawnId !== undefined && live.spawnId === params.spawnId)
      return { pid: live.child.pid ?? null }
    // An agent start: wait for a slot in the computer-wide queue (restoring many
    // chat tabs must not start every agent at once). The reply waits with it.
    const prior = queued.get(params.sessionId)
    if (prior && params.spawnId !== undefined && prior.spawnId === params.spawnId) {
      return prior.promise
    }
    let resolve!: QueuedProcSpawn['resolve']
    let reject!: QueuedProcSpawn['reject']
    const promise = new Promise<{ pid: number | null }>((res, rej) => {
      resolve = res
      reject = rej
    })
    const item: QueuedProcSpawn = {
      taskId: params.taskId ?? params.env?.SLAYZONE_TASK_ID,
      ...(params.spawnId !== undefined ? { spawnId: params.spawnId } : {}),
      ticket: undefined as unknown as AdmissionTicket,
      promise,
      resolve,
      reject
    }
    if (prior) {
      // Superseded while waiting: it did not fail, it was replaced — same reply.
      admission.cancel(prior.ticket)
      prior.resolve(promise)
    }
    queued.set(params.sessionId, item)
    item.ticket = admission.enqueue(
      params.admission,
      (slot) => {
        if (queued.get(params.sessionId) !== item) {
          slot.release()
          return
        }
        queued.delete(params.sessionId)
        try {
          item.resolve(startProc(params, slot))
        } catch (err) {
          slot.release()
          item.reject(err)
        }
      },
      () => procs.get(params.sessionId)?.admitted === true
    )
    return promise
  }

  /**
   * Someone is waiting on this agent now: a spawn still queued for an agent-start
   * slot goes next (the chat counterpart of `pty.prioritize`).
   */
  function procPrioritize(rawParams: unknown): ProcPrioritizeResult {
    const { sessionId } = procPrioritizeParamsSchema.parse(rawParams)
    const item = queued.get(sessionId)
    return { ok: true, queued: item ? admission.prioritize(item.ticket) : false }
  }

  function startProc(
    params: ProcSpawnParams,
    slot: AdmissionSlot | null
  ): { pid: number | null } | Promise<{ pid: number | null }> {
    if (disposed) throw new Error('Process controller is closed')
    ctx.assertWorkAllowed?.()
    const taskId = params.taskId ?? params.env?.SLAYZONE_TASK_ID
    const check = taskId && !options.taskAdmission ? options.assertTaskActive?.(taskId) : undefined
    if (!taskId || (!options.taskAdmission && !(check && typeof check.then === 'function')))
      return startProcNow(params, slot)
    const prior = starting.get(params.sessionId)
    if (prior && params.spawnId !== undefined && prior.spawnId === params.spawnId) {
      slot?.release()
      return prior.promise
    }
    let resolve!: (value: { pid: number | null } | PromiseLike<{ pid: number | null }>) => void
    let reject!: (error: unknown) => void
    const promise = new Promise<{ pid: number | null }>((res, rej) => {
      resolve = res
      reject = rej
    })
    const item: Starting = { taskId, spawnId: params.spawnId, cancelled: false, promise, resolve }
    starting.set(params.sessionId, item)
    if (prior) {
      prior.cancelled = true
      prior.resolve(promise)
    }
    void (async () => {
      let permit: ChatTaskPermit | undefined
      try {
        if (options.taskAdmission) permit = await options.taskAdmission.acquire(taskId)
        else await check
        if (disposed || item.cancelled || starting.get(params.sessionId) !== item)
          throw new Error('Process start was cancelled')
        permit?.assert()
        resolve(startProcNow(params, slot))
      } catch (error) {
        slot?.release()
        reject(error)
      } finally {
        permit?.release()
        if (starting.get(params.sessionId) === item) starting.delete(params.sessionId)
      }
    })()
    return promise
  }

  function startProcNow(
    params: ProcSpawnParams,
    slot: AdmissionSlot | null
  ): { pid: number | null } {
    ctx.assertWorkAllowed?.()
    const taskId = params.taskId ?? params.env?.SLAYZONE_TASK_ID
    if (params.spawnId !== undefined) {
      const live = procs.get(params.sessionId)
      // The hub re-sent an attempt whose reply it lost: this process IS it.
      if (live && live.spawnId === params.spawnId) {
        slot?.release()
        return { pid: live.child.pid ?? null }
      }
      if (tombstones.ran(params.sessionId, params.spawnId)) {
        throw new Error(
          `proc.spawn ${params.sessionId}: attempt ${params.spawnId} already ran and exited — not starting it twice`
        )
      }
    }
    // An explicit cwd wins (a worktree, or a task.base_dir the user set). Else
    // resolve the project's folder here — and a project with none is refused, like
    // a terminal agent: starting it elsewhere would look like it worked while
    // running in the wrong tree. No project and no cwd (a plain process) → the first
    // allowed root, never the computer's own launch directory (T-27: a hub-started
    // process always starts inside the jail).
    let resolved = params.cwd || undefined
    if (!resolved && params.projectId) {
      resolved = getProjectPaths?.()?.get(params.projectId)?.path
      if (!resolved) throw projectNotPlacedError(params.projectId)
    }
    const cwd = spawnCwd(resolved, ctx.config.allowedRoots)
    // A folder deleted under the task (a removed worktree): Node would answer
    // `spawn <cmd> ENOENT`, indistinguishable from a missing binary. Say which.
    if (!isExistingFolder(cwd)) throw cwdMissingError(cwd)

    // Replace any pre-existing process with the same sessionId.
    const existing = procs.get(params.sessionId)
    if (existing) {
      existing.revokeCli?.()
      existing.stopping = true
      killTree(existing.child)
      procs.delete(params.sessionId)
    }

    // Shell wrapping is OPT-IN per spawn (`params.shell`), resolved with THIS
    // machine's shell — the hub's `$SHELL` may not exist here. A process-domain
    // spawn sets it (its command is a shell string like `pnpm dev`); an agent
    // spawn does not, so its resolved binary + argv reach execve untouched and a
    // missing binary still reports ENOENT via `error` (null exitCode + message)
    // rather than being flattened to a shell's exit 127.
    const capability = ctx.cliRelay?.issue()
    const env = buildSpawnEnv(ctx, params.env, capability)
    // A literal command is looked up first, so a missing one is refused with its
    // name (the hub shows "Claude Code isn't installed") instead of a bare exit.
    if (!params.shell && resolveCommand(params.command, env, cwd) === null) {
      capability?.revoke()
      throw refuse(
        ProcRefusalReasons.binaryNotFound,
        `${params.command} was not found on this computer's PATH`,
        { binary: params.command }
      )
    }
    const invocation = params.shell
      ? buildShellInvocation(params.command)
      : { file: params.command, args: params.args ?? [] }
    let launch
    let child: ChildProcess
    try {
      launch = slot ? ctx.launchAgent?.(invocation.file, invocation.args) : undefined
      child = spawnProcess(launch?.file ?? invocation.file, launch?.args ?? invocation.args, {
        ...(cwd ? { cwd } : {}),
        env,
        // stdin PIPED (was 'ignore') so `proc.write` can reach the child.
        stdio: ['pipe', 'pipe', 'pipe'],
        // Its own process group, so a kill reaches everything it started (`pnpm dev`
        // → node → …), not just the shell — see `killTree`.
        detached: PROCESS_TREE_DETACHED
      })
    } catch (error) {
      launch?.close()
      capability?.revoke()
      throw error
    }
    if (child.pid !== undefined) launch?.started(child.pid)
    const buffer = new RingBuffer(MAX_BUFFER_SIZE)
    const session: ProcSession = {
      cwd,
      taskId,
      revokeCli: capability?.revoke,
      child,
      admitted: slot !== null && child.pid !== undefined,
      buffer,
      ...(params.spawnId !== undefined ? { spawnId: params.spawnId } : {}),
      stdinBroken: null,
      writeIds: [],
      slot
    }
    procs.set(params.sessionId, session)
    const tag = params.spawnId !== undefined ? { spawnId: params.spawnId } : {}
    // Without a listener a broken pipe (the child closed stdin, or died) is an
    // unhandled 'error' event — it would take the whole computer down.
    child.stdin?.on('error', (err) => {
      session.stdinBroken = err.message
      ctx.log('proc stdin error', { sessionId: params.sessionId, error: err.message })
    })

    // Emit proc.exit at most once, and only for the CURRENTLY-tracked process
    // for this sessionId. This dedupes the error+close double-fire on a failed
    // spawn (ENOENT emits both) and prevents a superseded process from tearing
    // down its replacement.
    const agent = child.pid === undefined ? undefined : slot?.track(child.pid)
    let groupForgotten = false
    let settled = false
    if (ledger && typeof child.pid === 'number') void ledger.record(child.pid)
    const settle = (payload: {
      exitCode: number | null
      signal: string | null
      error?: string
    }): void => {
      if (settled) return
      settled = true
      launch?.close()
      capability?.revoke()
      releaseSlot(session)
      if (typeof child.pid === 'number' && !groupForgotten) {
        groupForgotten = true
        // A group leader that exits can leave its group running (`reapGroupOnExit`
        // sweeps that), but the exit is reported: the hub can Start again.
        ledger?.forget(child.pid)
      }
      if (procs.get(params.sessionId) !== session) {
        agent?.exit()
        return
      }
      procs.delete(params.sessionId)
      if (session.erased) {
        agent?.exit()
        return
      }
      const delivered = ctx.dialer.notify(ProcNotifications.procExit, {
        sessionId: params.sessionId,
        ...tag,
        ...payload
      })
      tombstones.add(params.sessionId, {
        taskId: session.taskId,
        spawnId: session.spawnId,
        ...(typeof child.pid === 'number' ? { pid: child.pid } : {}),
        exitCode: payload.exitCode,
        signal: payload.signal,
        // The hub never got this exit, so it may be missing stdout too.
        ...(delivered ? {} : { buffer: session.buffer })
      })
      agent?.exit()
    }

    const stdoutDecoder = new StringDecoder('utf8')
    const stderrDecoder = new StringDecoder('utf8')
    const emitStdout = (data: string): void => {
      // A chunk that ended mid-character decodes to '' until the rest arrives.
      if (!data || session.erased || procs.get(params.sessionId) !== session) return
      // Buffer + stream the SAME text under the same seq: the hub's demux keeps
      // whichever copy of a seq arrives first (live or backfilled) and emits it
      // once, so any per-seq divergence would make output depend on timing.
      const seq = buffer.append(data)
      ctx.dialer.notify(ProcNotifications.procData, {
        sessionId: params.sessionId,
        ...tag,
        seq,
        stream: 'stdout',
        data
      })
    }
    const emitStderr = (data: string): void => {
      if (!data || session.erased || procs.get(params.sessionId) !== session) return
      // Unsequenced: stderr is diagnostic, never protocol, and is not replayable.
      ctx.dialer.notify(ProcNotifications.procData, {
        sessionId: params.sessionId,
        ...tag,
        stream: 'stderr',
        data
      })
    }
    child.stdout?.on('data', (d: Buffer) => {
      // First output: the agent got past its expensive start — free the slot.
      releaseSlot(session)
      emitStdout(stdoutDecoder.write(d))
    })
    child.stderr?.on('data', (d: Buffer) => {
      releaseSlot(session)
      emitStderr(stderrDecoder.write(d))
    })
    child.on('close', (code, signal) => {
      emitStdout(stdoutDecoder.end())
      emitStderr(stderrDecoder.end())
      settle({
        exitCode: typeof code === 'number' ? code : null,
        signal: signal != null ? String(signal) : null
      })
    })
    child.on('error', (err) => {
      settle({ exitCode: null, signal: null, error: err.message })
    })
    // A process-domain leader exiting on its own can leave its group running
    // (the server `pnpm dev` started): sweep it, so a restart does not collide.
    if (params.reapGroupOnExit && typeof child.pid === 'number') {
      const leader = child.pid
      child.on('exit', () => {
        if (session.stopping) return
        try {
          killPidTree(leader, 'SIGTERM')
        } catch {
          // Nothing left in the group.
        }
        setTimeout(() => {
          try {
            killPidTree(leader, 'SIGKILL')
          } catch {
            // Already gone.
          }
        }, REAP_ESCALATE_MS).unref()
      })
    }

    ctx.log('proc spawned', {
      sessionId: params.sessionId,
      pid: child.pid,
      command: params.command
    })
    return { pid: child.pid ?? null }
  }

  /**
   * Stop a run: the reply waits until its whole tree is gone (SIGTERM, then
   * SIGKILL for what survives — {@link terminateTree}), so the hub marks it
   * stopped, or starts it again, only once its port is free. `clean: false`: part
   * of the tree outlived SIGKILL. An explicit other signal is just sent.
   */
  async function procKill(rawParams: unknown): Promise<{ ok: true; clean: boolean }> {
    const params = procKillParamsSchema.parse(rawParams)
    const waiting = queued.get(params.sessionId)
    if (waiting && (params.spawnId === undefined || waiting.spawnId === params.spawnId)) {
      queued.delete(params.sessionId)
      admission.cancel(waiting.ticket)
      waiting.reject(new Error('Process start was cancelled'))
    }
    const pending = starting.get(params.sessionId)
    if (pending && (params.spawnId === undefined || params.spawnId === pending.spawnId))
      pending.cancelled = true
    const session = procs.get(params.sessionId)
    if (!session) {
      // Idempotent: the process may already have exited (network race).
      ctx.log('proc kill on unknown session', { sessionId: params.sessionId })
      return { ok: true, clean: true }
    }
    if (params.spawnId !== undefined && session.spawnId !== params.spawnId) {
      // Meant for a process this session no longer runs: that one is already gone.
      ctx.log('proc kill for a replaced attempt', { sessionId: params.sessionId })
      return { ok: true, clean: true }
    }
    session.stopping = true
    const signal = params.signal as NodeJS.Signals | undefined
    const leader = session.child.pid
    if ((signal && signal !== 'SIGTERM') || typeof leader !== 'number') {
      killTree(session.child, signal ?? 'SIGTERM')
      return { ok: true, clean: true }
    }
    const clean = await terminateTree(leader)
    if (!clean)
      ctx.log('proc kill: part of the tree survived SIGKILL', { sessionId: params.sessionId })
    return { ok: true, clean }
  }

  function procWrite(rawParams: unknown): Promise<ProcWriteResult> {
    const params = procWriteParamsSchema.parse(rawParams)
    const session = procs.get(params.sessionId)
    if (!session) {
      ctx.log('proc write on unknown session', { sessionId: params.sessionId })
      return Promise.reject(
        refuse(ProcRefusalReasons.unknownSession, `proc.write: no process ${params.sessionId}`)
      )
    }
    if (params.spawnId !== undefined && session.spawnId !== params.spawnId) {
      return Promise.reject(
        refuse(
          ProcRefusalReasons.staleSpawn,
          `proc.write: ${params.sessionId} now runs a different process`
        )
      )
    }
    if (params.writeId !== undefined && session.writeIds.includes(params.writeId)) {
      return Promise.resolve({ ok: true, delivered: true, duplicate: true })
    }
    const stdin = session.child.stdin
    if (!stdin || session.stdinBroken !== null || stdin.destroyed || stdin.writableEnded) {
      return Promise.reject(
        refuse(
          ProcRefusalReasons.stdinClosed,
          `proc.write: ${params.sessionId} stdin is closed${
            session.stdinBroken ? ` (${session.stdinBroken})` : ''
          }`
        )
      )
    }
    if (params.writeId !== undefined) {
      session.writeIds.push(params.writeId)
      if (session.writeIds.length > WRITE_ID_MEMORY) session.writeIds.shift()
    }
    return new Promise((resolve, reject) => {
      const fail = (err: unknown): void => {
        // Not delivered: forget the id so a retry is attempted, not deduped.
        if (params.writeId !== undefined) {
          session.writeIds = session.writeIds.filter((id) => id !== params.writeId)
        }
        const message = err instanceof Error ? err.message : String(err)
        session.stdinBroken ??= message
        ctx.log('proc write failed', { sessionId: params.sessionId, error: message })
        reject(
          refuse(ProcRefusalReasons.stdinClosed, `proc.write: ${params.sessionId}: ${message}`)
        )
      }
      try {
        // The callback fires once the chunk is handed to the OS pipe (or failed).
        stdin.write(params.data, (err) =>
          err ? fail(err) : resolve({ ok: true, delivered: true })
        )
      } catch (err) {
        fail(err)
      }
    })
  }

  function procGetBufferSince(rawParams: unknown): {
    frames: Array<{ seq: number; data: string }>
  } {
    const params = procGetBufferSinceParamsSchema.parse(rawParams)
    // An exited process's stdout is still served when its exit never reached the hub.
    const buffer = procs.get(params.sessionId)?.buffer ?? tombstones.get(params.sessionId)?.buffer
    if (!buffer) return { frames: [] }
    const frames = buffer.getChunksSince(params.seq).map((c) => ({ seq: c.seq, data: c.data }))
    return { frames }
  }

  /**
   * Every live child process this computer still holds, for hub reattach after a
   * dropped connection. The `proc.list` twin of the pty handler's `list` — the
   * computer is the authority on what survived, the hub's registry is only a
   * belief about it.
   */
  function procList(): ProcListResult {
    const sessions: ProcListResult['sessions'] = []
    for (const [sessionId, session] of procs) {
      sessions.push({
        sessionId,
        ...(session.spawnId !== undefined ? { spawnId: session.spawnId } : {}),
        ...(typeof session.child.pid === 'number' ? { pid: session.child.pid } : {}),
        seq: session.buffer.getCurrentSeq()
      })
    }
    return { sessions, exited: tombstones.list() }
  }

  function disposeAll(): void {
    disposed = true
    for (const item of starting.values()) item.cancelled = true
    for (const item of queued.values()) {
      admission.cancel(item.ticket)
      item.reject(new Error('computer shutting down'))
    }
    queued.clear()
    for (const [sessionId, session] of procs) {
      session.revokeCli?.()
      releaseSlot(session)
      killTree(session.child)
      ctx.log('proc disposed on shutdown', { sessionId })
    }
    procs.clear()
    // Their groups were just ended: a clean quit leaves nothing to reap (R2-1).
    ledger?.close()
  }

  /** cpu/memory + title for the asked live sessions (the hub's processes panel). */
  async function procStats(rawParams: unknown): Promise<ProcStatsResult> {
    const params = procStatsParamsSchema.parse(rawParams)
    const pids = new Map<string, number>()
    for (const id of params.sessionIds) {
      const pid = procs.get(id)?.child.pid
      if (typeof pid === 'number') pids.set(id, pid)
    }
    if (process.platform === 'win32' || pids.size === 0) return { stats: {} }
    const [usage, titles] = await Promise.all([
      collectProcessStats(pids),
      collectProcessTitles(pids)
    ])
    const stats: ProcStatsResult['stats'] = {}
    for (const id of pids.keys()) {
      if (!usage[id] && !titles[id]) continue
      stats[id] = { cpu: usage[id]?.cpu ?? 0, rss: usage[id]?.rss ?? 0, title: titles[id] ?? null }
    }
    return { stats }
  }

  const handlers: HubMethodTable = {
    [ProcMethods.procSpawn]: procSpawn,
    [ProcMethods.procPrioritize]: procPrioritize,
    [ProcMethods.procKill]: procKill,
    [ProcMethods.procWrite]: procWrite,
    [ProcMethods.procGetBufferSince]: procGetBufferSince,
    [ProcMethods.procList]: procList,
    [ProcMethods.procStats]: procStats
  }

  return {
    onPhysicalExit(sessionId, spawnId, cb) {
      const session = procs.get(sessionId)
      if (!session || session.spawnId !== spawnId)
        return {
          dispose() {
            // No listener was installed for an absent or superseded generation.
          }
        }
      const child = session.child
      let active = true
      const notify = () => {
        if (active) cb()
      }
      if (child.exitCode != null || child.signalCode != null) queueMicrotask(notify)
      else child.once('exit', notify)
      return {
        dispose() {
          active = false
          child.off('exit', notify)
        }
      }
    },
    setOutputPaused(sessionId, spawnId, paused) {
      const session = procs.get(sessionId)
      if (!session || session.spawnId !== spawnId) return
      for (const stream of [session.child.stdout, session.child.stderr]) {
        if (paused) stream?.pause?.()
        else stream?.resume?.()
      }
    },
    async stopTask(taskId: string) {
      for (const item of starting.values()) if (item.taskId === taskId) item.cancelled = true
      for (const [id, item] of queued)
        if (item.taskId === taskId) {
          admission.cancel(item.ticket)
          queued.delete(id)
          item.reject(new Error('Task was permanently erased'))
        }
      for (const [id, session] of procs)
        if (session.taskId === taskId) {
          session.erased = true
          const result = await procKill({ sessionId: id, spawnId: session.spawnId })
          if (!result.clean) throw new Error('Task process could not be stopped')
          if (procs.get(id) === session) procs.delete(id)
          session.buffer = new RingBuffer(MAX_BUFFER_SIZE)
        }
      tombstones.forgetTask(taskId)
    },
    hasTaskWork: (taskId: string) =>
      [...starting.values()].some((item) => item.taskId === taskId) ||
      [...procs.values(), ...queued.values()].some((s) => s.taskId === taskId),
    hasFolderWork: (contains) => [...procs.values()].some((session) => contains(session.cwd)),
    hasWork: () => procs.size > 0 || queued.size > 0 || starting.size > 0,
    ownedPids: () =>
      [...procs.values()]
        .map((session) => session.child.pid)
        .filter((pid): pid is number => typeof pid === 'number'),
    handlers,
    disposeAll,
    orphansReaped,
    groupsRecorded: () => ledger?.settled() ?? Promise.resolve()
  }
}
