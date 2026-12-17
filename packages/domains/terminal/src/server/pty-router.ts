import { z } from 'zod'
import { observable } from '@trpc/server/observable'
import { getAuthGate, router, publicProcedure } from '@slayzone/trpc-server'
import { recordDiagnosticEvent } from '@slayzone/diagnostics/server'
import { getPtyDeps } from './pty-router-deps'
import { createPtyWriteOrder } from './pty-write-order'
import { TRPCError } from '@trpc/server'
import { PtyOutputUnavailableError } from './runtime/pty-output-unavailable'
import type {
  AgentWaitingOn,
  BackgroundServer,
  BackgroundWorkDetail
} from '@slayzone/terminal-contracts'

/** A read of scrollback held by an offline computer: SERVICE_UNAVAILABLE, not a crash. */
async function scrollback<T>(read: () => Promise<T> | T): Promise<T> {
  try {
    return await read()
  } catch (err) {
    if (err instanceof PtyOutputUnavailableError)
      throw new TRPCError({ code: 'SERVICE_UNAVAILABLE', message: err.message, cause: err })
    throw err
  }
}
import { pauseTaskAgent, stopTaskAgents } from './task-events'
import { agentStarts, type AgentStartEntry } from './runtime/agent-starts'

// PTY router (IPC → tRPC migration, slice 3 / P17). Mirrors the `pty:*` /
// `agents*` / `session:*` / `chat:list` IPC handlers 1:1 plus the
// `webContents.send('pty:*')` event surface as subscriptions. Ops + the event
// emitter are injected via `setPtyDeps()` (electron + node-pty coupled). The
// renderer is still on IPC until slice 5; the same ops/emitter back both
// transports (dual-emit in pty-manager).
const anyInput = z.unknown()
const ops = (): ReturnType<typeof getPtyDeps>['ops'] => getPtyDeps().ops

/** A client socket backlog (bytes) above which live output to a gap-filling client stops. */
export const PTY_CLIENT_BACKLOG_HIGH_BYTES = 1024 * 1024
/** ...and below which it resumes. */
export const PTY_CLIENT_BACKLOG_LOW_BYTES = 256 * 1024
const PTY_CLIENT_BACKLOG_POLL_MS = 16

/**
 * Backpressure for one gap-filling `pty.onData` subscriber. Above the high mark
 * nothing more is queued on a socket that cannot drain: each session's chunks are
 * dropped but the newest, which goes once the backlog is under the low mark. Its seq
 * is past the dropped ones, so the client reads the gap back from the hub
 * (`pty.getBufferSince`, pty-delivery.ts). A slow phone stops costing the hub memory
 * for bytes it will read faster as one backfill page.
 */
function holdWhileBackedUp(
  backlog: () => number,
  send: (sessionId: string, data: string, seq: number) => void
): { offer: (sessionId: string, data: string, seq: number) => boolean; dispose: () => void } {
  const newest = new Map<string, { data: string; seq: number }>()
  let timer: ReturnType<typeof setInterval> | null = null
  let stats = { since: 0, peakBytes: 0, chunks: 0, chars: 0 }
  const stop = (): void => {
    if (timer) clearInterval(timer)
    timer = null
    newest.clear()
  }
  const poll = (): void => {
    const bytes = backlog()
    stats.peakBytes = Math.max(stats.peakBytes, bytes)
    if (bytes > PTY_CLIENT_BACKLOG_LOW_BYTES) return
    const release = [...newest]
    const paused = stats
    stop()
    for (const [sessionId, chunk] of release) send(sessionId, chunk.data, chunk.seq)
    recordDiagnosticEvent({
      level: 'info',
      source: 'pty',
      event: 'pty.client_backpressure',
      payload: {
        pausedMs: Date.now() - paused.since,
        peakBufferedAmount: paused.peakBytes,
        resumedAt: bytes,
        sessions: release.length,
        heldChunks: paused.chunks,
        heldChars: paused.chars
      }
    })
  }
  return {
    offer(sessionId, data, seq) {
      if (timer === null) {
        const bytes = backlog()
        if (bytes <= PTY_CLIENT_BACKLOG_HIGH_BYTES) return false
        stats = { since: Date.now(), peakBytes: bytes, chunks: 0, chars: 0 }
        timer = setInterval(poll, PTY_CLIENT_BACKLOG_POLL_MS)
        timer.unref?.()
      }
      newest.set(sessionId, { data, seq })
      stats.chunks += 1
      stats.chars += data.length
      return true
    },
    dispose: stop
  }
}

/** Numbered writes, per client stream and session, in typing order (`pty-write-order`). */
const ptyWriteOrder = createPtyWriteOrder()

export const ptyRouter = router({
  // Agent definitions CRUD
  agentsList: publicProcedure.query(() => ops().agentsList()),
  agentsTest: publicProcedure
    .input(z.object({ command: z.string() }))
    .query(({ input }) => ops().agentsTest(input.command)),
  agentsGet: publicProcedure
    .input(z.object({ id: z.string() }))
    .query(({ input }) => ops().agentsGet(input.id)),
  agentsCreate: publicProcedure
    .input(anyInput)
    .mutation(({ input }) => ops().agentsCreate(input as never)),
  agentsUpdate: publicProcedure
    .input(z.object({ id: z.string(), updates: anyInput }))
    .mutation(({ input }) => ops().agentsUpdate(input.id, input.updates as never)),
  agentsDelete: publicProcedure
    .input(z.object({ id: z.string() }))
    .mutation(({ input }) => ops().agentsDelete(input.id)),
  /** One CCS profile sync on the caller's computer (`ccs-agents.ts`). */
  agentsSyncCcs: publicProcedure.mutation(() => ops().agentsSyncCcs()),
  agentsRestoreDefaults: publicProcedure.mutation(() => ops().agentsRestoreDefaults()),
  agentsResetToDefaultState: publicProcedure.mutation(() => ops().agentsResetToDefaultState()),

  // PTY ops
  create: publicProcedure.input(anyInput).mutation(({ input }) => {
    // `attach` is hub-internal (adopting a session a previous hub run left): a client
    // never asks for it.
    const { attach: _hubOnly, ...opts } = (input ?? {}) as Record<string, unknown>
    return ops().ptyCreate(opts as never)
  }),
  // Test-only (PLAYWRIGHT): capture createPty opts at the spawn chokepoint (no spawn).
  testSetPtyCreateCapture: publicProcedure
    .input(z.object({ enabled: z.boolean() }))
    .mutation(({ input }) => {
      if (process.env.PLAYWRIGHT !== '1') throw new Error('test-only handler unavailable')
      ops().setCreateCapture(input.enabled)
      return { ok: true }
    }),
  // Test-only (PLAYWRIGHT): warm-pool state per project ('booting' | 'ready' |
  // 'reserved'). A `pooled` ledger row exists from spawn, so it cannot tell a
  // booting agent (not reservable) from a ready one.
  testWarmStatus: publicProcedure.query(() => {
    if (process.env.PLAYWRIGHT !== '1') throw new Error('test-only handler unavailable')
    return ops().warmStatus()
  }),
  testTakePtyCreateOpts: publicProcedure.query(() => {
    if (process.env.PLAYWRIGHT !== '1') throw new Error('test-only handler unavailable')
    return ops().takeCreateOpts()
  }),
  // Test-only (PLAYWRIGHT): kill calls recorded while the create capture is on —
  // lifecycle specs assert reset/restart killed the (stubbed) session.
  testTakePtyKillCalls: publicProcedure.query(() => {
    if (process.env.PLAYWRIGHT !== '1') throw new Error('test-only handler unavailable')
    return ops().takeKillCalls()
  }),
  // Test-only (PLAYWRIGHT). Unlike its five siblings above, this one had NO env
  // gate at all — it takes `anyInput` and reaches `execFile('ssh'|'docker', …)`
  // with caller-controlled `context.target`/`context.container`
  // (pty-manager.ts's `ptyTestExecutionContext`), so an ungated `full` (or,
  // before scopes existed, ANY) principal could invoke arbitrary ssh/docker exec
  // in production. Gated now, matching the pattern every sibling already follows.
  testExecutionContext: publicProcedure.input(anyInput).query(({ input }) => {
    if (process.env.PLAYWRIGHT !== '1') throw new Error('test-only handler unavailable')
    return ops().ptyTestExecutionContext(input as never)
  }),
  write: publicProcedure
    .input(
      z.object({
        sessionId: z.string(),
        data: z.string(),
        // A client's id for this write: applied once on any path (docs/direct-link.md).
        writeId: z.string().min(1).max(100).optional(),
        // Its place in the client's stream of writes to this session (`pty-write-order`):
        // applied after the stream's earlier ones, whatever order the checks let them in.
        order: z
          .object({ stream: z.string().min(1).max(100), seq: z.number().int().nonnegative() })
          .optional()
      })
    )
    .mutation(({ input, ctx }) => {
      const write = () => ops().ptyWrite(input.sessionId, input.data, input.writeId)
      if (!input.order) return write()
      // Per account too: one user's stream id never orders another's writes.
      const key = `${ctx.principal?.userId ?? ''}\0${input.order.stream}\0${input.sessionId}`
      return ptyWriteOrder.admit(key, input.order.seq, write)
    }),
  submit: publicProcedure
    .input(z.object({ sessionId: z.string(), text: z.string() }))
    .mutation(({ input }) => ops().ptySubmit(input.sessionId, input.text)),
  resize: publicProcedure
    .input(z.object({ sessionId: z.string(), cols: z.number(), rows: z.number() }))
    .mutation(({ input }) => ops().ptyResize(input.sessionId, input.cols, input.rows)),
  kill: publicProcedure
    .input(z.object({ sessionId: z.string() }))
    .mutation(({ input }) => ops().ptyKill(input.sessionId)),
  // Every terminal + chat agent of one task, wherever it runs (closing a scratch
  // terminal's tab). The task and its conversations stay.
  killTask: publicProcedure
    .input(z.object({ taskId: z.string() }))
    .mutation(({ input }) => stopTaskAgents(input.taskId)),
  // Pause the task's main agent (terminal or chat, wherever it runs): hibernate it
  // now; it resumes on open. Rejects with why it did not pause.
  pauseTask: publicProcedure
    .input(z.object({ taskId: z.string() }))
    .mutation(({ input }) => pauseTaskAgent(input.taskId)),
  touch: publicProcedure
    .input(z.object({ sessionId: z.string() }))
    .mutation(({ input }) => ops().ptyTouch(input.sessionId)),
  interrupt: publicProcedure
    .input(z.object({ sessionId: z.string() }))
    .mutation(({ input }) => ops().ptyInterrupt(input.sessionId)),
  // The tab showing this session was revealed: if its agent is still waiting for
  // an agent-start slot on its computer, start it next. No-op otherwise.
  prioritize: publicProcedure
    .input(z.object({ sessionId: z.string() }))
    .mutation(({ input }) => ops().ptyPrioritize(input.sessionId)),
  // The pane runs the session in `cwd` (its task's folder now): `ready` = restart it
  // there now; `pending` = work runs, `onMoveReady` says when. `now`: Move now.
  requestMove: publicProcedure
    .input(z.object({ sessionId: z.string(), cwd: z.string(), now: z.boolean().optional() }))
    .mutation(({ input }) => ops().ptyRequestMove(input.sessionId, input.cwd, input.now)),
  // Renderer→main ensure-alive ACK — resolves the pending requestEnsureAlive
  // waiter by reqId. Mirrors the legacy `pty:ensure-alive:ack` IPC.
  ackEnsureAlive: publicProcedure
    .input(z.object({ reqId: z.number(), result: z.enum(['ok', 'already-alive', 'error']) }))
    .mutation(({ input }) => ops().ptyAckEnsureAlive(input.reqId, input.result)),
  exists: publicProcedure
    .input(z.object({ sessionId: z.string() }))
    .query(({ input }) => ops().ptyExists(input.sessionId)),
  getBuffer: publicProcedure
    .input(z.object({ sessionId: z.string() }))
    .query(({ input }) => scrollback(() => ops().ptyGetBuffer(input.sessionId))),
  clearBuffer: publicProcedure
    .input(z.object({ sessionId: z.string() }))
    .mutation(({ input }) => scrollback(() => ops().ptyClearBuffer(input.sessionId))),
  getBufferSince: publicProcedure
    .input(z.object({ sessionId: z.string(), afterSeq: z.number() }))
    .query(({ input }) =>
      scrollback(() => ops().ptyGetBufferSince(input.sessionId, input.afterSeq))
    ),
  // One-round-trip attach for a terminal (re)mounting onto its session:
  // exists + state + the buffer after `afterSeq`, read back-to-back on the
  // server. Replaces three serial renderer→server round trips (exists → getState
  // → getBufferSince) per terminal — ~50 of them on a renderer boot. `buffer` is
  // read whether or not the PTY is live, exactly as `getBufferSince` would answer.
  // `size`: the session's terminal size now (null = no session), for a client that
  // renders it without resizing it (the phone; changes follow on `onResize`).
  attach: publicProcedure
    .input(z.object({ sessionId: z.string(), afterSeq: z.number() }))
    .query(async ({ input }) => {
      const exists = await ops().ptyExists(input.sessionId)
      const state = await ops().ptyGetState(input.sessionId)
      const size = await ops().ptyGetSize(input.sessionId)
      try {
        const buffer = await ops().ptyGetBufferSince(input.sessionId, input.afterSeq)
        return { exists, state, buffer, size }
      } catch (err) {
        if (!(err instanceof PtyOutputUnavailableError)) throw err
        // Its computer is offline: say so (the terminal shows it and re-attaches
        // on `onOutputAvailability`), rather than fail or hang the attach.
        return { exists, state, buffer: null, size, unavailable: 'computer-offline' as const }
      }
    }),
  list: publicProcedure.query(() => ops().ptyList()),
  /**
   * Terminal sessions a computer still runs from a previous hub run that could not
   * be adopted into their tabs (runtime/unattached-sessions), with the reason — and
   * the user's two actions on one: attach it again, or stop it.
   */
  unattachedList: publicProcedure.query(() => ops().unattachedList()),
  unattachedAttach: publicProcedure
    .input(z.object({ computerId: z.string().min(1), sessionId: z.string().min(1) }))
    .mutation(({ input }) => ops().unattachedAttach(input.computerId, input.sessionId)),
  unattachedKill: publicProcedure
    .input(z.object({ computerId: z.string().min(1), sessionId: z.string().min(1) }))
    .mutation(({ input }) => ops().unattachedKill(input.computerId, input.sessionId)),
  /**
   * The unattached list: the current snapshot on subscribe, then one per change
   * (each subscriber's cut is owner-filtered, so another user's change shows as
   * nothing).
   */
  onUnattachedChange: publicProcedure.subscription(() =>
    observable<ReturnType<ReturnType<typeof getPtyDeps>['ops']['unattachedList']>>((emit) => {
      emit.next(ops().unattachedList())
      return ops().onUnattachedChange(() => emit.next(ops().unattachedList()))
    })
  ),

  chatList: publicProcedure.query(() => ops().chatList()),
  getState: publicProcedure
    .input(z.object({ sessionId: z.string() }))
    .query(({ input }) => ops().ptyGetState(input.sessionId)),
  sessionList: publicProcedure.query(() => ops().sessionList()),
  sessionGetState: publicProcedure
    .input(z.object({ sessionId: z.string() }))
    .query(({ input }) => ops().sessionGetState(input.sessionId)),
  setTheme: publicProcedure
    .input(anyInput)
    .mutation(({ input }) => ops().ptySetTheme(input as never)),
  validate: publicProcedure
    .input(z.object({ mode: z.string(), taskId: z.string().optional() }))
    .query(({ input }) => ops().ptyValidate(input.mode as never, input.taskId)),
  setShellOverride: publicProcedure
    .input(z.object({ value: z.string().nullable() }))
    .mutation(({ input }) => ops().ptySetShellOverride(input.value)),
  // Warm-process gate: this window's full per-project open-task-tab snapshot,
  // keyed by ctx.windowId (same webContents id the IPC path reads off
  // event.sender). Window-close cleanup: the hub clears it once the window's last
  // socket stays closed (apps/hub warm-window-sockets.ts). `focusedProjectId`: the
  // project of the window's active task tab, which ranks projects for a computer
  // whose warm pool cannot hold them all (absent from renderers before it).
  warmSetProjectTabCounts: publicProcedure
    .input(
      z.object({
        counts: z.record(z.string(), z.number()),
        focusedProjectId: z.string().min(1).nullable().optional()
      })
    )
    .mutation(({ ctx, input }) => {
      if (ctx.windowId == null) throw new Error('windowId required')
      ops().warmSetProjectTabCounts(ctx.windowId, input.counts, input.focusedProjectId)
    }),

  // Streaming subscriptions — mirror the dual-emitted pty events (pty-manager
  // `ptyEvents`). High-frequency `onData` rides the observable's internal queue
  // for backpressure; cleanup unsubscribes on teardown.
  //
  // `sessionIds` is an OPTIONAL server-side filter, added for the web client:
  // this subscription is otherwise a firehose — every byte of every live
  // session on the hub, filtered only client-side today (PtyContext.tsx). That
  // is fine on a LAN desktop; it is a real bandwidth (and, on a scoped `read`
  // session, a real "every terminal" exposure — see scopes.ts) problem over
  // cellular. Omitting the field (every existing desktop caller passes
  // `undefined`) reproduces today's unfiltered behavior EXACTLY — this is
  // additive, not a breaking change to the subscription's shape.
  //
  // On a hub with login the unfiltered form is refused: it would have every session on
  // every computer stream through the hub for one subscriber (the owner gate then cuts
  // what reaches them, after the hub carried it all). Every app since v0.39 names its
  // sessions. Without login (the desktop app's own hub) it still works, reported while
  // it lasts (`pty.watch_all_active`).
  //
  // `gapFill`: the client reads a seq gap back (`pty.getBufferSince`; the app since
  // v0.39, mobile). For such a client, output is held while its socket is backed up
  // (`holdWhileBackedUp`). Others get every chunk, as before.
  onData: publicProcedure
    .input(
      z
        .object({ sessionIds: z.array(z.string()).optional(), gapFill: z.boolean().optional() })
        .optional()
    )
    .subscription(({ input, ctx }) => {
      if (!input?.sessionIds && getAuthGate()) {
        throw new TRPCError({
          code: 'BAD_REQUEST',
          message:
            'pty.onData needs sessionIds on a hub with login; update the app to watch terminals here'
        })
      }
      return observable<{ sessionId: string; data: string; seq: number }>((emit) => {
        const filter = input?.sessionIds
        const send = (sessionId: string, data: string, seq: number): void =>
          emit.next({ sessionId, data, seq })
        const backlog = input?.gapFill ? ctx.outboundBytes : undefined
        const held = backlog ? holdWhileBackedUp(backlog, send) : null
        const handler = (sessionId: string, data: string, seq: number): void => {
          if (filter && !filter.includes(sessionId)) return
          if (held?.offer(sessionId, data, seq)) return
          send(sessionId, data, seq)
        }
        const { events: ev, ops: o } = getPtyDeps()
        ev.on('data', handler)
        // Watching is what makes a session's owner stream its bytes here at all.
        const unwatch = o?.ptyWatchOutput?.(filter ?? 'all')
        return () => {
          ev.off('data', handler)
          held?.dispose()
          unwatch?.()
        }
      })
    }),
  /** A session's computer went offline / came back (its output + scrollback). */
  onOutputAvailability: publicProcedure.subscription(() =>
    observable<{ sessionId: string; available: boolean }>((emit) => {
      const handler = (sessionId: string, available: boolean): void =>
        emit.next({ sessionId, available })
      const ev = getPtyDeps().events
      ev.on('output-availability', handler)
      return () => ev.off('output-availability', handler)
    })
  ),
  onStateChange: publicProcedure.subscription(() =>
    observable<{ sessionId: string; newState: string; oldState: string }>((emit) => {
      const handler = (sessionId: string, newState: string, oldState: string): void =>
        emit.next({ sessionId, newState, oldState })
      const ev = getPtyDeps().events
      ev.on('state-change', handler)
      return () => ev.off('state-change', handler)
    })
  ),
  /** Claude background-job count per session (Bash run_in_background / Monitor),
   *  plus the jobs among them listening on TCP (`servers`; absent = none), the
   *  Monitors among them (`monitors`) and the background subagents still working
   *  (`subagents`; both absent = none — `BackgroundWorkPush`). */
  onBackgroundJobs: publicProcedure.subscription(() =>
    observable<{
      sessionId: string
      count: number
      servers?: BackgroundServer[]
      monitors?: number
      subagents?: number
    }>((emit) => {
      const handler = (
        sessionId: string,
        count: number,
        servers?: BackgroundServer[],
        detail?: BackgroundWorkDetail
      ): void =>
        emit.next({
          sessionId,
          count,
          ...(servers?.length ? { servers } : {}),
          ...(detail?.monitors ? { monitors: detail.monitors } : {}),
          ...(detail?.subagents ? { subagents: detail.subagents } : {})
        })
      const ev = getPtyDeps().events
      ev.on('background-jobs', handler)
      return () => ev.off('background-jobs', handler)
    })
  ),
  /** What a session waits on the user for: claude's `waitingOn` (pending
   *  permission / elicitation, waiting subagents, last notification; absent =
   *  nothing) and the hook's `awaitingUser` (a question / permission prompt, any
   *  hook-driven provider; absent = false). Each event is the full current pair.
   *  Snapshot: `sessionList` carries the same per session. */
  onWaitingOn: publicProcedure.subscription(() =>
    observable<{ sessionId: string; waitingOn?: AgentWaitingOn; awaitingUser?: true }>((emit) => {
      const handler = (
        sessionId: string,
        waitingOn: AgentWaitingOn | undefined,
        awaitingUser: boolean
      ): void =>
        emit.next({
          sessionId,
          ...(waitingOn ? { waitingOn } : {}),
          ...(awaitingUser ? { awaitingUser: true as const } : {})
        })
      const ev = getPtyDeps().events
      ev.on('waiting-on', handler)
      return () => ev.off('waiting-on', handler)
    })
  ),
  /** A session's terminal size changed (`pty.resize`): what `attach.size` reports now. */
  onResize: publicProcedure.subscription(() =>
    observable<{ sessionId: string; cols: number; rows: number }>((emit) => {
      const handler = (sessionId: string, cols: number, rows: number): void =>
        emit.next({ sessionId, cols, rows })
      const ev = getPtyDeps().events
      ev.on('resize', handler)
      return () => ev.off('resize', handler)
    })
  ),
  onTitleChange: publicProcedure.subscription(() =>
    observable<{ sessionId: string; title: string }>((emit) => {
      const handler = (sessionId: string, title: string): void => emit.next({ sessionId, title })
      const ev = getPtyDeps().events
      ev.on('title-change', handler)
      return () => ev.off('title-change', handler)
    })
  ),
  onExit: publicProcedure.subscription(() =>
    observable<{
      sessionId: string
      exitCode: number | null
      errorCode: string | null
      /** Lifecycle cause (`startup-timeout`, `computer-restarted`, …); null when none. */
      exitReason: string | null
      /** The owner's own words for it (a spawn refusal's message); null when none. */
      exitDetail: string | null
    }>((emit) => {
      const handler = (
        sessionId: string,
        exitCode: number | null,
        errorCode: string | null,
        exitReason?: string | null,
        exitDetail?: string | null
      ): void =>
        emit.next({
          sessionId,
          exitCode,
          errorCode,
          exitReason: exitReason ?? null,
          exitDetail: exitDetail ?? null
        })
      const ev = getPtyDeps().events
      ev.on('exit', handler)
      return () => ev.off('exit', handler)
    })
  ),
  onPrompt: publicProcedure.subscription(() =>
    observable<{ sessionId: string; prompt: unknown }>((emit) => {
      const handler = (sessionId: string, prompt: unknown): void => emit.next({ sessionId, prompt })
      const ev = getPtyDeps().events
      ev.on('prompt', handler)
      return () => ev.off('prompt', handler)
    })
  ),
  onSessionDetected: publicProcedure.subscription(() =>
    observable<{ sessionId: string; conversationId: string }>((emit) => {
      const handler = (sessionId: string, conversationId: string): void =>
        emit.next({ sessionId, conversationId })
      const ev = getPtyDeps().events
      ev.on('session-detected', handler)
      return () => ev.off('session-detected', handler)
    })
  ),
  // Test-only: emit a `session-detected` event as the side-car's PTY adapter
  // does when it parses a session id out of `/status` (codex) / `/stats`
  // (gemini) output. Specs can't run a real CLI, so they fire this to drive the
  // renderer's onSessionDetected → persist path. PLAYWRIGHT-gated (menu.testEmit
  // pattern). Replaces the legacy host `pty:session-detected` IPC mock that the
  // tRPC cutover orphaned.
  testEmitSessionDetected: publicProcedure
    .input(z.object({ sessionId: z.string(), conversationId: z.string() }))
    .mutation(({ input }) => {
      if (process.env.PLAYWRIGHT !== '1') throw new Error('test-only handler unavailable')
      getPtyDeps().events.emit('session-detected', input.sessionId, input.conversationId)
      return { ok: true }
    }),
  // Test-only: emit a `pty:exit` on the shared emitter (e.g. errorCode
  // SESSION_NOT_FOUND to drive the stale-session "Start fresh" overlay, or
  // exitReason `spawn-failed` + the computer's refusal as exitDetail). Specs run
  // against the stubbed createPty capture, so there is no real process to exit.
  // PLAYWRIGHT-gated (menu.testEmit pattern).
  testEmitExit: publicProcedure
    .input(
      z.object({
        sessionId: z.string(),
        exitCode: z.number().nullable(),
        errorCode: z.string().nullable(),
        exitReason: z.string().nullable().optional(),
        exitDetail: z.string().nullable().optional()
      })
    )
    .mutation(({ input }) => {
      if (process.env.PLAYWRIGHT !== '1') throw new Error('test-only handler unavailable')
      getPtyDeps().events.emit(
        'exit',
        input.sessionId,
        input.exitCode,
        input.errorCode,
        input.exitReason ?? null,
        input.exitDetail ?? null
      )
      return { ok: true }
    }),
  onDevServerDetected: publicProcedure.subscription(() =>
    observable<{ sessionId: string; url: string }>((emit) => {
      const handler = (sessionId: string, url: string): void => emit.next({ sessionId, url })
      const ev = getPtyDeps().events
      ev.on('dev-server-detected', handler)
      return () => ev.off('dev-server-detected', handler)
    })
  ),
  onRespawnSuggested: publicProcedure.subscription(() =>
    observable<{ taskId: string }>((emit) => {
      const handler = (taskId: string): void => emit.next({ taskId })
      const ev = getPtyDeps().events
      ev.on('respawn-suggested', handler)
      return () => ev.off('respawn-suggested', handler)
    })
  ),
  onEnsureAlive: publicProcedure.subscription(() =>
    observable<{ taskId: string; reqId: number; force: boolean }>((emit) => {
      const handler = (taskId: string, reqId: number, force: boolean): void =>
        emit.next({ taskId, reqId, force })
      const ev = getPtyDeps().events
      ev.on('ensure-alive', handler)
      return () => ev.off('ensure-alive', handler)
    })
  ),
  onHibernateWarn: publicProcedure.subscription(() =>
    observable<{ sessionId: string; graceSecs: number }>((emit) => {
      const handler = (sessionId: string, graceSecs: number): void =>
        emit.next({ sessionId, graceSecs })
      const ev = getPtyDeps().events
      ev.on('hibernate-warn', handler)
      return () => ev.off('hibernate-warn', handler)
    })
  ),
  onHibernateCancelled: publicProcedure.subscription(() =>
    observable<{ sessionId: string }>((emit) => {
      const handler = (sessionId: string): void => emit.next({ sessionId })
      const ev = getPtyDeps().events
      ev.on('hibernate-cancelled', handler)
      return () => ev.off('hibernate-cancelled', handler)
    })
  ),
  onMoveReady: publicProcedure.subscription(() =>
    observable<{ sessionId: string; to: string }>((emit) => {
      const handler = (sessionId: string, to: string): void => emit.next({ sessionId, to })
      const ev = getPtyDeps().events
      ev.on('move-ready', handler)
      return () => ev.off('move-ready', handler)
    })
  ),
  onHibernated: publicProcedure.subscription(() =>
    observable<{ sessionId: string }>((emit) => {
      const handler = (sessionId: string): void => emit.next({ sessionId })
      const ev = getPtyDeps().events
      ev.on('hibernated', handler)
      return () => ev.off('hibernated', handler)
    })
  ),
  /**
   * Agents starting right now — `queued` (waiting for a start slot on their
   * computer) or `booting` (launched, no output yet). The current snapshot on
   * subscribe, then one per burst of changes. Drives the sidebar's startup card.
   */
  onAgentStarts: publicProcedure.subscription(() =>
    observable<AgentStartEntry[]>((emit) => {
      emit.next(agentStarts.snapshot())
      return agentStarts.subscribe((entries) => emit.next(entries))
    })
  ),
  // Per-process CPU/RSS sampler (host poller). Mirrors the legacy `pty:stats` send.
  onStats: publicProcedure.subscription(() =>
    observable<Record<string, { cpu: number; rss: number }>>((emit) => {
      const handler = (stats: Record<string, { cpu: number; rss: number }>): void =>
        emit.next(stats)
      const ev = getPtyDeps().events
      ev.on('stats', handler)
      return () => ev.off('stats', handler)
    })
  ),
  // Renderer re-fit request. Mirrors the legacy `pty:resize-needed` send.
  onResizeNeeded: publicProcedure.subscription(() =>
    observable<{ sessionId: string }>((emit) => {
      const handler = (sessionId: string): void => emit.next({ sessionId })
      const ev = getPtyDeps().events
      ev.on('resize-needed', handler)
      return () => ev.off('resize-needed', handler)
    })
  )
})

export type PtyRouter = typeof ptyRouter
/** The key api mounts `ptyRouter` at; a client calling `pty.*` types against this. */
export type PtyMounts = { pty: PtyRouter }
