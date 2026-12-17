import { chmodSync, existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { ComputerConfig } from '../config'
import { type AdmissionSlot, createSpawnAdmission } from '../spawn-admission'
import { createPtyHandlers, PTY_OUTPUT_MERGE_MAX_CHARS, PTY_OUTPUT_MERGE_MS } from './pty'
import type { ComputerDialer } from './types'
import { ComputerTransportErrorCodes, RpcError } from '@slayzone/computer-transport/shared'
import type * as nodePty from 'node-pty'

interface Notify {
  method: string
  params: Record<string, unknown>
}

function controlledPty(pid: number) {
  let onExit: ((event: { exitCode: number; signal: number }) => void) | undefined
  let onData: ((data: string) => void) | undefined
  const proc = {
    pid,
    kill: vi.fn(),
    write: vi.fn(),
    resize: vi.fn(),
    onData: (listener: typeof onData) => {
      onData = listener
      return { dispose() {} }
    },
    onExit: (listener: typeof onExit) => {
      onExit = listener
      return { dispose() {} }
    }
  } as unknown as nodePty.IPty
  return {
    proc,
    /** The process prints `data`: delivered to the handler's onData, synchronously. */
    emit: (data: string) => onData?.(data),
    exit: () => onExit?.({ exitCode: 0, signal: 0 })
  }
}

describe('remote session ownership', () => {
  it('warm adoption checks and records the task independently of its pooled id', async () => {
    const { ctx } = makeCtx(),
      child = controlledPty(9994)
    let paused = true
    const pty = createPtyHandlers(ctx, undefined, {
      spawnPty: (() => child.proc) as typeof nodePty.spawn,
      assertTaskActive: () => {
        if (paused) throw new Error('Task paused')
      }
    })
    await pty.handlers['pty.warmSpawn']({
      projectId: 'p1',
      warmId: 'warm',
      command: 'cat',
      cwd: process.cwd()
    })
    expect(() =>
      pty.handlers['pty.warmAdopt']({ warmId: 'warm', sessionId: 'opaque', taskId: 'task' })
    ).toThrow('Task paused')
    paused = false
    await pty.handlers['pty.warmAdopt']({ warmId: 'warm', sessionId: 'opaque', taskId: 'task' })
    expect(pty.hasTaskWork('task')).toBe(true)
    child.exit()
    pty.disposeAll()
  })
  it('checks task state again after a queued start is admitted', async () => {
    const { ctx } = makeCtx()
    const admission = createSpawnAdmission({ concurrency: 1, startCapMs: 60000 })
    let holder!: { release(): void },
      paused = false
    admission.enqueue('foreground', (slot) => {
      holder = slot
    })
    const spawnPty = vi.fn(() => controlledPty(9991).proc) as unknown as typeof nodePty.spawn
    const pty = createPtyHandlers(ctx, undefined, {
      admission,
      spawnPty,
      assertTaskActive: (taskId) => {
        expect(taskId).toBe('task')
        if (paused) throw new Error('Task paused')
      }
    })
    const work = Promise.resolve(
      pty.handlers['pty.spawn']({
        sessionId: 'opaque-pool-id',
        taskId: 'task',
        admission: 'background',
        command: 'cat',
        cwd: process.cwd()
      })
    )
    expect(pty.hasTaskWork('task')).toBe(true)
    paused = true
    holder.release()
    await expect(work).rejects.toThrow('Task paused')
    expect(spawnPty).not.toHaveBeenCalled()
    expect(pty.hasTaskWork('task')).toBe(false)
    pty.disposeAll()
  })

  it('a working folder that no longer exists is refused, naming it — nothing spawned', async () => {
    const { ctx } = makeCtx()
    const spawnPty = vi.fn()
    const pty = createPtyHandlers(ctx, undefined, { spawnPty: spawnPty as never })
    const gone = join(tmpdir(), `slz-deleted-worktree-${process.pid}`)
    const err = await Promise.resolve()
      .then(() =>
        pty.handlers['pty.spawn']({ sessionId: 'gone', taskId: 'task', command: 'cat', cwd: gone })
      )
      .then(
        () => null,
        (e: unknown) => e
      )
    expect(err).toBeInstanceOf(RpcError)
    expect((err as RpcError).code).toBe(ComputerTransportErrorCodes.refusedByComputer)
    expect((err as RpcError).data).toMatchObject({ reason: 'cwd-missing' })
    expect((err as RpcError).message).toContain('no longer exists')
    expect(spawnPty).not.toHaveBeenCalled()
    pty.disposeAll()
  })

  it('task stop awaits its opaque native session exit and preserves other tasks', async () => {
    const { ctx } = makeCtx(),
      first = controlledPty(9992),
      other = controlledPty(9993)
    const pty = createPtyHandlers(ctx, undefined, {
      spawnPty: vi.fn().mockReturnValueOnce(first.proc).mockReturnValueOnce(other.proc)
    })
    await pty.handlers['pty.spawn']({
      sessionId: 'pool-one',
      taskId: 'task',
      command: 'cat',
      cwd: process.cwd()
    })
    await pty.handlers['pty.spawn']({
      sessionId: 'pool-two',
      taskId: 'other',
      command: 'cat',
      cwd: process.cwd()
    })
    expect(pty.hasTaskWork('task')).toBe(true)
    let stopped = false
    const stopping = pty.stopTask('task').then(() => {
      stopped = true
    })
    await Promise.resolve()
    expect(stopped).toBe(false)
    expect(first.proc.kill).toHaveBeenCalled()
    expect(other.proc.kill).not.toHaveBeenCalled()
    first.exit()
    await stopping
    expect(pty.hasTaskWork('task')).toBe(false)
    expect(pty.hasTaskWork('other')).toBe(true)
    other.exit()
    pty.disposeAll()
  })
  it('acknowledges kill only after the process exits', async () => {
    const { ctx } = makeCtx()
    const child = controlledPty(9001)
    const pty = createPtyHandlers(ctx, undefined, {
      spawnPty: (() => child.proc) as typeof nodePty.spawn
    })
    await pty.handlers['pty.spawn']({
      sessionId: 's',
      spawnId: 'one',
      command: 'cat',
      cwd: process.cwd()
    })
    let acknowledged = false
    const killed = Promise.resolve(
      pty.handlers['pty.kill']({ sessionId: 's', spawnId: 'one' })
    ).then(() => {
      acknowledged = true
    })
    await Promise.resolve()
    expect(acknowledged).toBe(false)
    child.exit()
    await killed
    expect(acknowledged).toBe(true)
  })

  it('waits for a warm process to exit before acknowledging warmKill', async () => {
    const { ctx } = makeCtx()
    const child = controlledPty(9002)
    const pty = createPtyHandlers(ctx, undefined, {
      spawnPty: (() => child.proc) as typeof nodePty.spawn
    })
    await pty.handlers['pty.warmSpawn']({
      projectId: 'p1',
      warmId: 'warm-one',
      command: 'cat',
      cwd: process.cwd()
    })
    let acknowledged = false
    const killed = Promise.resolve(pty.handlers['pty.warmKill']({ warmId: 'warm-one' })).then(
      () => {
        acknowledged = true
      }
    )
    await Promise.resolve()
    expect(acknowledged).toBe(false)
    child.exit()
    await killed
    expect(acknowledged).toBe(true)
  })

  it('only unused warm terminals allow an automatic upgrade restart', async () => {
    const { ctx } = makeCtx()
    const child = controlledPty(9005)
    const pty = createPtyHandlers(ctx, undefined, {
      spawnPty: (() => child.proc) as typeof nodePty.spawn
    })
    try {
      await pty.handlers['pty.warmSpawn']({
        projectId: 'p1',
        warmId: 'warm-upgrade',
        command: 'cat',
        cwd: process.cwd()
      })
      expect(pty.hasWork()).toBe(false)
      await pty.handlers['pty.warmAdopt']({ warmId: 'warm-upgrade', sessionId: 'adopted-upgrade' })
      expect(pty.hasWork()).toBe(true)
    } finally {
      pty.disposeAll()
    }
  })

  it('ignores a late write and resize for the previous start', async () => {
    const { ctx } = makeCtx()
    const first = controlledPty(9003)
    const second = controlledPty(9004)
    const children = [first, second]
    const pty = createPtyHandlers(ctx, undefined, {
      spawnPty: (() => children.shift()!.proc) as typeof nodePty.spawn
    })
    await pty.handlers['pty.spawn']({
      sessionId: 's',
      spawnId: 'one',
      command: 'cat',
      cwd: process.cwd()
    })
    const replacement = Promise.resolve(
      pty.handlers['pty.spawn']({
        sessionId: 's',
        spawnId: 'two',
        command: 'cat',
        cwd: process.cwd()
      })
    )
    first.exit()
    await replacement
    await pty.handlers['pty.write']({ sessionId: 's', spawnId: 'one', data: 'late' })
    await pty.handlers['pty.resize']({ sessionId: 's', spawnId: 'one', cols: 99, rows: 31 })
    expect(second.proc.write).not.toHaveBeenCalled()
    expect(second.proc.resize).not.toHaveBeenCalled()
    second.exit()
  })
})

/** `online: false` models a computer whose hub connection is down — every
 *  notification is recorded but reported undelivered, as the real dialer does. */
function makeCtx({ online = true }: { online?: boolean } = {}) {
  const notifies: Notify[] = []
  const waiters = new Set<() => void>()
  const dialer: ComputerDialer = {
    notify: (method, params) => {
      notifies.push({
        method,
        params: (params ?? {}) as Record<string, unknown>
      })
      for (const waiter of [...waiters]) waiter()
      return online
    }
  }
  /** Resolves on the notification that makes `pred` true — awaits the event, never polls. */
  const until = (pred: () => boolean): Promise<void> =>
    new Promise((resolve) => {
      if (pred()) return resolve()
      const waiter = () => {
        if (!pred()) return
        waiters.delete(waiter)
        resolve()
      }
      waiters.add(waiter)
    })
  const config: ComputerConfig = {
    hubUrl: 'ws://localhost:0/computers',
    name: 'test',
    // process.cwd() is where these spawns run; a spawn cwd must be inside the jail (T-27).
    allowedRoots: [tmpdir(), process.cwd()],
    capabilities: ['pty']
  }
  return { notifies, until, ctx: { dialer, config, log: () => {} } }
}

async function waitFor(pred: () => boolean, timeoutMs = 8000): Promise<void> {
  const start = Date.now()
  while (!pred()) {
    if (Date.now() - start > timeoutMs) throw new Error('waitFor timed out')
    await new Promise((r) => setTimeout(r, 10))
  }
}

function dataParams(notifies: Notify[]): Array<{ seq: number; data: string }> {
  return notifies
    .filter((n) => n.method === 'pty.data')
    .map((n) => ({
      seq: n.params.seq as number,
      data: n.params.data as string
    }))
}

describe('createPtyHandlers', () => {
  it('streams monotonic pty.data, replays a gap via getBufferSince, then emits pty.exit', async () => {
    const { notifies, ctx } = makeCtx()
    const pty = createPtyHandlers(ctx)
    const sessionId = 'sess-1'

    // `cat` echoes stdin back through the pty and stays alive until killed —
    // deterministic control over when frames arrive.
    const spawned = (await pty.handlers['pty.spawn']({
      sessionId,
      command: 'cat',
      cwd: process.cwd()
    })) as { pid: number }
    expect(spawned.pid).toBeGreaterThan(0)

    await pty.handlers['pty.write']({ sessionId, data: 'alpha\n' })
    await waitFor(() =>
      dataParams(notifies)
        .map((f) => f.data)
        .join('')
        .includes('alpha')
    )
    await pty.handlers['pty.write']({ sessionId, data: 'bravo\n' })
    await waitFor(() =>
      dataParams(notifies)
        .map((f) => f.data)
        .join('')
        .includes('bravo')
    )

    const frames = dataParams(notifies)
    expect(frames.length).toBeGreaterThan(1)
    // Seq is monotonic and dense from 0 (one append per emitted frame).
    frames.forEach((f, i) => expect(f.seq).toBe(i))

    // Gap replay: the hub says "I have up to seq N, give me the rest".
    const sinceSeq = frames[0].seq
    const replay = (await pty.handlers['pty.getBufferSince']({
      sessionId,
      seq: sinceSeq
    })) as {
      frames: Array<{ seq: number; data: string }>
    }
    const expected = frames.filter((f) => f.seq > sinceSeq)
    expect(replay.frames.map((f) => f.seq)).toEqual(expected.map((f) => f.seq))
    expect(replay.frames.map((f) => f.data).join('')).toBe(expected.map((f) => f.data).join(''))

    // Kill → exit notification, and the session is cleaned up afterwards.
    await pty.handlers['pty.kill']({ sessionId })
    await waitFor(() => notifies.some((n) => n.method === 'pty.exit'))
    const exit = notifies.find((n) => n.method === 'pty.exit')!.params
    expect(exit.sessionId).toBe(sessionId)

    const afterExit = (await pty.handlers['pty.getBufferSince']({
      sessionId,
      seq: 0
    })) as {
      frames: unknown[]
    }
    expect(afterExit.frames).toEqual([])

    pty.disposeAll()
  })

  it('live frame N and buffered frame N are byte-identical (hub mixes the two sources per seq)', async () => {
    // The hub's `ingest` keeps whichever copy of a seq ARRIVES FIRST and drops
    // the other (`if (seq <= entry.lastSeq) return`), so a stream can be assembled
    // from live frame 3 + backfilled frame 4 + live frame 5. That makes the two
    // sources interchangeable BY CONTRACT: any per-seq divergence corrupts the
    // assembled stream — dropping bytes in one ordering and stranding a torn
    // escape prefix in the other. So the computer must never emit a frame whose
    // buffered bytes differ from its live bytes.
    const { notifies, ctx } = makeCtx()
    const pty = createPtyHandlers(ctx)
    const sessionId = 'sess-parity'

    // Emit output torn mid-query across two pty reads, then stay alive so the
    // buffer is still queryable.
    await pty.handlers['pty.spawn']({
      sessionId,
      command: 'sh',
      args: [
        '-c',
        'printf "one\\n"; sleep 0.3; printf "two\\033[?6"; sleep 0.3; printf "nthree\\n"; exec tail -f /dev/null'
      ],
      cwd: process.cwd()
    })
    await waitFor(() =>
      dataParams(notifies)
        .map((f) => f.data)
        .join('')
        .includes('three')
    )

    const replay = (await pty.handlers['pty.getBufferSince']({
      sessionId,
      seq: 0
    })) as {
      frames: Array<{ seq: number; data: string }>
    }
    const bufferedBySeq = new Map(replay.frames.map((f) => [f.seq, f.data]))
    for (const frame of dataParams(notifies)) {
      if (!bufferedBySeq.has(frame.seq)) continue // evicted, not divergent
      expect(bufferedBySeq.get(frame.seq)).toBe(frame.data)
    }

    await pty.handlers['pty.kill']({ sessionId })
    await waitFor(() => notifies.some((n) => n.method === 'pty.exit'))
    pty.disposeAll()
  })

  it('warm session buffers silently, then adopt rekeys it with pid + seq continuity', async () => {
    const { notifies, ctx } = makeCtx()
    const pty = createPtyHandlers(ctx)

    const warm = (await pty.handlers['pty.warmSpawn']({
      projectId: 'p1',
      warmId: 'warm-1',
      command: 'cat',
      cwd: process.cwd()
    })) as { pid: number }
    expect(warm.pid).toBeGreaterThan(0)

    // Output produced BEFORE adoption must not be streamed: the hub has no
    // session to route it to, and adopt hands the whole buffer over instead.
    await pty.handlers['pty.write']({ sessionId: 'warm-1', data: 'preboot\n' })
    await waitFor(
      () => (pty.handlers['pty.warmList']({}) as { warms: unknown[] }).warms.length === 1
    )
    await new Promise((r) => setTimeout(r, 150))
    expect(dataParams(notifies)).toEqual([])

    const listed = (await pty.handlers['pty.warmList']({})) as {
      warms: Array<{ warmId: string; pid: number; cwd: string }>
    }
    expect(listed.warms[0]).toMatchObject({ warmId: 'warm-1', pid: warm.pid })

    const adopted = (await pty.handlers['pty.warmAdopt']({
      warmId: 'warm-1',
      sessionId: 'sess-warm'
    })) as { pid: number; data: string; seq: number }

    // SAME process — adoption rekeys, it never respawns.
    expect(adopted.pid).toBe(warm.pid)
    expect(adopted.data).toContain('preboot')
    expect(adopted.seq).toBeGreaterThanOrEqual(0)

    // No longer warm, and now streaming under the REAL session id.
    expect((pty.handlers['pty.warmList']({}) as { warms: unknown[] }).warms).toEqual([])
    await pty.handlers['pty.write']({
      sessionId: 'sess-warm',
      data: 'after\n'
    })
    await waitFor(() =>
      dataParams(notifies)
        .map((f) => f.data)
        .join('')
        .includes('after')
    )
    const live = notifies.filter((n) => n.method === 'pty.data')
    expect(live.every((n) => n.params.sessionId === 'sess-warm')).toBe(true)

    // Seq CONTINUES past the handover rather than restarting — the whole reason
    // adoption rekeys the buffer instead of replaying a seed into a fresh one.
    expect(dataParams(notifies)[0].seq).toBeGreaterThan(adopted.seq)

    // ...and backfill spanning the boundary still resolves against that buffer.
    const replay = (await pty.handlers['pty.getBufferSince']({
      sessionId: 'sess-warm',
      seq: -1
    })) as { frames: Array<{ seq: number; data: string }> }
    expect(replay.frames.map((f) => f.data).join('')).toContain('preboot')

    pty.disposeAll()
  })

  it('uses computer login shell for normal and warm PTYs; kill reaches adopted agent', async () => {
    const { ctx, notifies } = makeCtx()
    const pty = createPtyHandlers(ctx)
    const cold = (await pty.handlers['pty.spawn']({
      sessionId: 'local-shell',
      command: '/usr/sbin/nologin',
      args: [],
      computerShell: true,
      computerShellCommand: 'printf COMPUTER_SHELL_OK',
      cwd: process.cwd()
    })) as SpawnResult
    expect(cold.pid).toBeGreaterThan(0)
    await waitFor(() => dataParams(notifies).some((f) => f.data.includes('COMPUTER_SHELL_OK')))

    const warm = (await pty.handlers['pty.warmSpawn']({
      projectId: 'p1',
      warmId: 'warm-kill',
      command: '/usr/sbin/nologin',
      computerShell: true,
      cwd: process.cwd()
    })) as SpawnResult
    const adopted = (await pty.handlers['pty.warmAdopt']({
      warmId: 'warm-kill',
      sessionId: 'adopt-kill'
    })) as SpawnResult
    expect(adopted.pid).toBe(warm.pid)
    await pty.handlers['pty.kill']({
      sessionId: 'adopt-kill',
      spawnId: 'warm-kill'
    })
    await waitFor(() =>
      notifies.some((n) => n.method === 'pty.exit' && n.params.sessionId === 'adopt-kill')
    )
    expect((pty.handlers['pty.list']({}) as ListResult).sessions).not.toContainEqual(
      expect.objectContaining({ sessionId: 'adopt-kill' })
    )
    pty.disposeAll()
  })

  it('warm exit before adoption stays silent; adopting an unknown warm throws', async () => {
    const { notifies, ctx } = makeCtx()
    const pty = createPtyHandlers(ctx)

    await pty.handlers['pty.warmSpawn']({
      projectId: 'p1',
      warmId: 'warm-dies',
      command: 'sh',
      args: ['-c', 'exit 0'],
      cwd: process.cwd()
    })
    // The hub holds no session for a warm id, so a pre-adopt death must not
    // surface as pty.exit — it would tear down a session that never existed.
    await waitFor(
      () => (pty.handlers['pty.warmList']({}) as { warms: unknown[] }).warms.length === 0
    )
    expect(notifies.some((n) => n.method === 'pty.exit')).toBe(false)

    expect(() => pty.handlers['pty.warmAdopt']({ warmId: 'warm-dies', sessionId: 's' })).toThrow(
      /no warm session/
    )

    pty.disposeAll()
  })

  it('warmKill reaps an unclaimed warm (orphan reconcile) and is idempotent', async () => {
    const { ctx } = makeCtx()
    const pty = createPtyHandlers(ctx)

    await pty.handlers['pty.warmSpawn']({
      projectId: 'p1',
      warmId: 'warm-orphan',
      command: 'cat',
      cwd: process.cwd()
    })
    expect((pty.handlers['pty.warmList']({}) as { warms: unknown[] }).warms).toHaveLength(1)

    await pty.handlers['pty.warmKill']({ warmId: 'warm-orphan' })
    expect((pty.handlers['pty.warmList']({}) as { warms: unknown[] }).warms).toEqual([])
    // Idempotent: the hub reconciles against a list that may already be stale.
    await pty.handlers['pty.warmKill']({ warmId: 'warm-orphan' })

    pty.disposeAll()
  })

  // Final review M2: a recovery shell whose agent's tombstone was gone (computer
  // restarted, carry window over) got a fresh buffer at seq 0 — below what the
  // terminal had already shown, so it dropped everything the shell printed. The hub
  // says where the session's seqs reached; a fresh carried buffer continues there.
  const carryFresh = {
    sessionId: 'carry-fresh',
    spawnId: 'spawn-2',
    carryOutput: { fromSpawnId: 'spawn-gone', preamble: '[recovered]\r\n', afterSeq: 41 },
    command: 'sh',
    args: ['-c', 'printf shell'],
    cwd: process.cwd()
  }
  it('a continuing spawn with no tombstone continues after the seq the hub names', async () => {
    const { notifies, ctx } = makeCtx()
    const child = controlledPty(9101)
    const pty = createPtyHandlers(ctx, undefined, {
      spawnPty: (() => child.proc) as typeof nodePty.spawn
    })
    try {
      const reply = (await pty.handlers['pty.spawn'](carryFresh)) as { seq?: number }
      expect(reply.seq).toBe(42)
      // The shell prints whenever it prints: every frame it produces still lands
      // after what the terminal already showed.
      child.emit('shell')
      child.emit(' more\r\n')
      await vi.waitFor(() =>
        expect(
          dataParams(notifies)
            .map((d) => d.data)
            .join('')
        ).toBe('shell more\r\n')
      )
      const frames = dataParams(notifies)
      expect(Math.min(...frames.map((d) => d.seq))).toBeGreaterThan(41)
    } finally {
      child.exit()
      pty.disposeAll()
    }
  })

  it('a continuing spawn with no tombstone continues after the seq the hub names (real pty)', async () => {
    const { notifies, until, ctx } = makeCtx()
    const pty = createPtyHandlers(ctx)
    try {
      const reply = (await pty.handlers['pty.spawn'](carryFresh)) as { seq?: number }
      expect(reply.seq).toBe(42)
      await until(() =>
        dataParams(notifies)
          .map((d) => d.data)
          .join('')
          .includes('shell')
      )
      expect(Math.min(...dataParams(notifies).map((d) => d.seq))).toBeGreaterThan(41)
    } finally {
      pty.disposeAll()
    }
  })

  it('emits pty.exit with exitCode 0 for a short-lived command', async () => {
    const { notifies, ctx } = makeCtx()
    const pty = createPtyHandlers(ctx)
    await pty.handlers['pty.spawn']({
      sessionId: 's2',
      command: 'sh',
      args: ['-c', 'printf hi'],
      cwd: process.cwd()
    })
    await waitFor(() => notifies.some((n) => n.method === 'pty.exit'))
    const exit = notifies.find((n) => n.method === 'pty.exit')!.params
    expect(exit.exitCode).toBe(0)
    pty.disposeAll()
  })

  it('re-spawning the same sessionId does not let the old pty tear down the replacement', async () => {
    const { notifies, ctx } = makeCtx()
    const pty = createPtyHandlers(ctx)
    const sessionId = 'dup'

    await pty.handlers['pty.spawn']({
      sessionId,
      command: 'cat',
      cwd: process.cwd()
    })
    // Replace it with a fresh pty under the SAME id (kills the first).
    await pty.handlers['pty.spawn']({
      sessionId,
      command: 'cat',
      cwd: process.cwd()
    })
    // Give the killed original time to fire its (now-superseded) exit.
    await new Promise((r) => setTimeout(r, 250))
    expect(notifies.some((n) => n.method === 'pty.exit')).toBe(false)

    // The replacement is alive and streaming.
    await pty.handlers['pty.write']({ sessionId, data: 'ping\n' })
    await waitFor(() =>
      dataParams(notifies)
        .map((f) => f.data)
        .join('')
        .includes('ping')
    )

    // Exactly one exit fires — for the active session only.
    await pty.handlers['pty.kill']({ sessionId })
    await waitFor(() => notifies.filter((n) => n.method === 'pty.exit').length === 1)
    await new Promise((r) => setTimeout(r, 100))
    expect(notifies.filter((n) => n.method === 'pty.exit').length).toBe(1)

    pty.disposeAll()
  })

  it('getBufferSince accepts seq -1 and replays from seq 0 (opening-chunk recovery)', async () => {
    const { notifies, ctx } = makeCtx()
    const pty = createPtyHandlers(ctx)
    const sessionId = 'sess-from-start'

    await pty.handlers['pty.spawn']({
      sessionId,
      command: 'cat',
      cwd: process.cwd()
    })
    await pty.handlers['pty.write']({ sessionId, data: 'first\n' })
    await waitFor(() =>
      dataParams(notifies)
        .map((f) => f.data)
        .join('')
        .includes('first')
    )

    // -1 is what the hub sends when the chunk it is missing is seq 0 itself: its
    // gap detector starts at lastSeq = -1. Rejecting it (the old `nonnegative()`
    // bound) made the caller's best-effort catch swallow the failure and the
    // session lose its opening output permanently.
    const replay = (await pty.handlers['pty.getBufferSince']({
      sessionId,
      seq: -1
    })) as {
      frames: Array<{ seq: number; data: string }>
    }
    expect(replay.frames[0]?.seq).toBe(0)
    expect(replay.frames.map((f) => f.data).join('')).toContain('first')

    await pty.handlers['pty.kill']({ sessionId })
    pty.disposeAll()
  })

  it('getBufferSince on an unknown session returns no frames', async () => {
    const { ctx } = makeCtx()
    const pty = createPtyHandlers(ctx)
    const res = (await pty.handlers['pty.getBufferSince']({
      sessionId: 'nope',
      seq: 0
    })) as {
      frames: unknown[]
    }
    expect(res.frames).toEqual([])
  })

  it('overlays the computer loopback SLAYZONE_AGENT_HOOK_URL and strips any hub token', async () => {
    // The agent must ALWAYS post its hook to the computer's OWN loopback relay —
    // never to a hub URL the hub baked in. The computer overlays the URL at spawn
    // and strips any stray SLAYZONE_HUB_TOKEN so no per-agent bearer leaks into
    // the subprocess env.
    const { ctx } = makeCtx()
    const hookUrl = 'http://127.0.0.1:54999/api/agent-hook'
    const pty = createPtyHandlers({ ...ctx, agentHookUrl: hookUrl })
    const sessionId = 'env-check'

    // Spawn `env` and capture its output to inspect the child's environment.
    let out = ''
    const dialer: ComputerDialer = {
      notify: (method, params) => {
        if (method === 'pty.data') out += (params as { data: string }).data
        return true
      }
    }
    const pty2 = createPtyHandlers({ ...ctx, dialer, agentHookUrl: hookUrl })
    await pty2.handlers['pty.spawn']({
      sessionId,
      command: 'sh',
      args: ['-c', 'echo HOOK=$SLAYZONE_AGENT_HOOK_URL; echo TOKEN=[$SLAYZONE_HUB_TOKEN]'],
      cwd: process.cwd(),
      env: {
        // The hub baked in a (now-wrong) hub hook URL + a bearer; the computer
        // must override the URL and drop the token.
        SLAYZONE_AGENT_HOOK_URL: 'https://hub.example:8443/api/agent-hook',
        SLAYZONE_HUB_TOKEN: 'should-be-stripped',
        SLAYZONE_AGENT_ID: 'claude-code'
      }
    })
    await waitFor(() => out.includes('HOOK=') && out.includes('TOKEN='))
    expect(out).toContain(`HOOK=${hookUrl}`)
    expect(out).toContain('TOKEN=[]')
    pty2.disposeAll()
    pty.disposeAll()
  })

  it('overlays SLAYZONE_HUB_ADDRESS with the hub this connection dials', async () => {
    // `slay` inside a task terminal must talk to the hub that spawned it, never to
    // whatever `slay hub use/login` stored on this machine. The computer is the one
    // side that knows how THIS box reaches that hub (it dials it), so it sets the
    // address — overriding anything the hub sent, which is the hub's own view.
    const { ctx } = makeCtx()
    let out = ''
    const dialer: ComputerDialer = {
      notify: (method, params) => {
        if (method === 'pty.data') out += (params as { data: string }).data
        return true
      }
    }
    const pty = createPtyHandlers({
      ...ctx,
      dialer,
      hubAddress: '127.0.0.1:51101'
    })
    await pty.handlers['pty.spawn']({
      sessionId: 'hub-address',
      command: 'sh',
      args: ['-c', 'echo ADDR=[$SLAYZONE_HUB_ADDRESS]'],
      cwd: process.cwd(),
      env: {
        SLAYZONE_HUB_ADDRESS: 'hub-view.example:9',
        SLAYZONE_TASK_ID: 'task-1'
      }
    })
    await waitFor(() => out.includes('ADDR='))
    expect(out).toContain('ADDR=[127.0.0.1:51101]')
    pty.disposeAll()
  })

  it('sanitizes the inherited process.env base: strips infra/secret/identity + non-prefixed infra, keeps PATH', async () => {
    // The computer inherits its parent (supervisor) process.env, which carries
    // SlayZone infra/secret/identity vars. NONE of those may leak into a spawned
    // agent's env — a computer-hosted `slay` reinterpreting an inherited
    // SLAYZONE_HUB_ADDRESS/HUB_TOKEN/TASK_ID is the exact leak this closes. The
    // user env (PATH/HOME/toolchains) MUST survive. This is the BASE channel
    // (process.env), distinct from the hub-passed override channel tested above.
    const saved: Record<string, string | undefined> = {}
    const inject: Record<string, string> = {
      SLAYZONE_HUB_ADDRESS: 'hub.example:8443', // infra
      SLAYZONE_HUB_TOKEN: 'inherited-secret', // secret
      SLAYZONE_HUB_REQUIRE_LOGIN: '1', // infra
      SLAYZONE_TASK_ID: 'inherited-task', // identity (overlay would re-add correct)
      SLAYZONE_FUTURE_UNLISTED: 'fail-closed', // unmanifested → fail closed
      ELECTRON_RUN_AS_NODE: '1' // non-prefixed infra
    }
    for (const [k, v] of Object.entries(inject)) {
      saved[k] = process.env[k]
      process.env[k] = v
    }
    try {
      const { ctx } = makeCtx()
      let out = ''
      const dialer: ComputerDialer = {
        notify: (method, params) => {
          if (method === 'pty.data') out += (params as { data: string }).data
          return true
        }
      }
      const pty = createPtyHandlers({ ...ctx, dialer })
      await pty.handlers['pty.spawn']({
        sessionId: 'base-sanitize',
        command: 'sh',
        args: [
          '-c',
          'echo ADDR=[$SLAYZONE_HUB_ADDRESS]; echo TOK=[$SLAYZONE_HUB_TOKEN]; ' +
            'echo LOGIN=[$SLAYZONE_HUB_REQUIRE_LOGIN]; echo TASK=[$SLAYZONE_TASK_ID]; ' +
            'echo FUT=[$SLAYZONE_FUTURE_UNLISTED]; echo ERAN=[$ELECTRON_RUN_AS_NODE]; ' +
            'echo PATHSET=[${PATH:+yes}]'
        ],
        cwd: process.cwd(),
        env: {}
      })
      await waitFor(() => out.includes('PATHSET='))
      expect(out).toContain('ADDR=[]')
      expect(out).toContain('TOK=[]')
      expect(out).toContain('LOGIN=[]')
      expect(out).toContain('TASK=[]')
      expect(out).toContain('FUT=[]')
      expect(out).toContain('ERAN=[]')
      expect(out).toContain('PATHSET=[yes]')
      pty.disposeAll()
    } finally {
      for (const [k, v] of Object.entries(saved)) {
        if (v === undefined) delete process.env[k]
        else process.env[k] = v
      }
    }
  })

  it('WITHOUT agentHookUrl, still rejects hub secret and hook URL', async () => {
    const { ctx } = makeCtx()
    let out = ''
    const dialer: ComputerDialer = {
      notify: (method, params) => {
        if (method === 'pty.data') out += (params as { data: string }).data
        return true
      }
    }
    const pty = createPtyHandlers({ ...ctx, dialer }) // NOTE: no agentHookUrl
    const sessionId = 'passthrough'
    await pty.handlers['pty.spawn']({
      sessionId,
      command: 'sh',
      args: ['-c', 'echo HOOK=$SLAYZONE_AGENT_HOOK_URL; echo TOKEN=[$SLAYZONE_HUB_TOKEN]'],
      cwd: process.cwd(),
      env: {
        SLAYZONE_AGENT_HOOK_URL: 'https://hub.example:8443/api/agent-hook',
        SLAYZONE_HUB_TOKEN: 'kept-as-is',
        SLAYZONE_AGENT_ID: 'claude-code'
      }
    })
    await waitFor(() => out.includes('HOOK=') && out.includes('TOKEN='))
    expect(out).toContain('HOOK=')
    expect(out).not.toContain('https://hub.example')
    expect(out).toContain('TOKEN=[]')
    pty.disposeAll()
  })
})

// ===========================================================================
// Session lifecycle owned by the computer
// ===========================================================================
//
// The computer is the only side that sees a session's output directly, and the
// only side whose view survives a dropped hub connection. So it owns the startup
// deadline (the hub judged silence across a socket and, after a hub stall, killed
// agents whose output was already waiting), it remembers exits (a hub that was
// away used to guess "code 1"), and it answers a repeated spawn of the same
// attempt with the process it already started (the hub re-sends spawns whose
// reply was lost).

type SpawnResult = { pid: number; startupDeadline?: true }
type ListResult = {
  sessions: Array<{
    sessionId: string
    spawnId?: string
    pid: number
    seq: number
  }>
  exited?: Array<{
    sessionId: string
    spawnId?: string
    pid?: number
    exitCode: number | null
    signal: string | null
    reason?: string
  }>
}

const exitOf = (notifies: Notify[], sessionId: string): Record<string, unknown> | undefined =>
  notifies.find((n) => n.method === 'pty.exit' && n.params.sessionId === sessionId)?.params

describe('computer-owned session lifecycle', () => {
  afterEach(() => {
    vi.useRealTimers()
  })

  it('startup deadline: a session that prints nothing is killed, and the exit says why', async () => {
    const { notifies, ctx } = makeCtx()
    const pty = createPtyHandlers(ctx)

    const spawned = (await pty.handlers['pty.spawn']({
      sessionId: 'silent',
      spawnId: 'attempt-1',
      command: 'sleep',
      args: ['30'],
      cwd: process.cwd(),
      startupTimeoutMs: 300
    })) as SpawnResult
    // Acknowledged, so the hub knows not to run a second deadline of its own.
    expect(spawned.startupDeadline).toBe(true)

    await waitFor(() => exitOf(notifies, 'silent') !== undefined)
    expect(exitOf(notifies, 'silent')!.reason).toBe('startup-timeout')
    pty.disposeAll()
  })

  it('startup deadline: any output clears it for good', async () => {
    vi.useFakeTimers()
    const { notifies, ctx } = makeCtx()
    const child = controlledPty(9401)
    const pty = createPtyHandlers(ctx, undefined, {
      spawnPty: (() => child.proc) as typeof nodePty.spawn
    })
    try {
      await pty.handlers['pty.spawn']({
        sessionId: 'talks',
        spawnId: 'attempt-1',
        command: 'sh',
        args: ['-c', 'printf ready; exec sleep 30'],
        cwd: process.cwd(),
        startupTimeoutMs: 300
      })
      await vi.advanceTimersByTimeAsync(100)
      child.emit('ready')
      // Three times the deadline after the output: never judged hung.
      await vi.advanceTimersByTimeAsync(900)
      expect(child.proc.kill).not.toHaveBeenCalled()
      expect(exitOf(notifies, 'talks')).toBeUndefined()
    } finally {
      child.exit()
      pty.disposeAll()
    }
  })

  it('startup deadline: any output clears it for good (real pty)', async () => {
    const { notifies, until, ctx } = makeCtx()
    const pty = createPtyHandlers(ctx)
    try {
      await pty.handlers['pty.spawn']({
        sessionId: 'talks',
        spawnId: 'attempt-1',
        command: 'sh',
        args: ['-c', 'printf ready; exec cat'],
        cwd: process.cwd(),
        // Generous on purpose: this proves the real wiring (output marks the
        // deadline); the timing is proven above with a controlled pty.
        startupTimeoutMs: 60_000
      })
      await until(() =>
        dataParams(notifies)
          .map((d) => d.data)
          .join('')
          .includes('ready')
      )
      // A deadline kill would stamp the exit 'startup-timeout'; ours does not.
      await pty.handlers['pty.kill']({ sessionId: 'talks' })
      await until(() => exitOf(notifies, 'talks') !== undefined)
      expect(exitOf(notifies, 'talks')!.reason).toBeUndefined()
    } finally {
      pty.disposeAll()
    }
  })

  // P2 (product check): "under load, the startup deadline can fire before the
  // operating system delivers the first output". The deadline's timer only OPENS
  // the verdict; the verdict is delivered after the loop has read the output that
  // was already waiting (`@slayzone/platform/startup-deadline`). In fake time an
  // immediate queued by a timer runs on the next advance — the window between
  // the timer firing and the verdict, where pending output is read.
  const deadlineOnControlledPty = async (ctx: ReturnType<typeof makeCtx>['ctx']) => {
    const child = controlledPty(9301)
    const pty = createPtyHandlers(ctx, undefined, {
      spawnPty: (() => child.proc) as typeof nodePty.spawn
    })
    await pty.handlers['pty.spawn']({
      sessionId: 'late',
      command: 'sh',
      cwd: process.cwd(),
      startupTimeoutMs: 300
    })
    return { child, pty }
  }

  it('startup deadline (P2): output read after the deadline timer fired, before its verdict, keeps the session', async () => {
    vi.useFakeTimers()
    const { notifies, ctx } = makeCtx()
    const { child, pty } = await deadlineOnControlledPty(ctx)
    try {
      await vi.advanceTimersByTimeAsync(300)
      // The deadline timer has fired; its verdict waits for pending I/O.
      expect(child.proc.kill).not.toHaveBeenCalled()
      // The output that was waiting is read now — the first output, seconds late.
      child.emit('first output')
      await vi.advanceTimersByTimeAsync(10_000)
      expect(child.proc.kill).not.toHaveBeenCalled()
      expect(exitOf(notifies, 'late')).toBeUndefined()
    } finally {
      child.exit()
      pty.disposeAll()
    }
  })

  it('startup deadline (P2): with no output waiting, the verdict right after the timer kills it', async () => {
    vi.useFakeTimers()
    const { notifies, ctx } = makeCtx()
    const { child, pty } = await deadlineOnControlledPty(ctx)
    try {
      await vi.advanceTimersByTimeAsync(300)
      expect(child.proc.kill).not.toHaveBeenCalled()
      await vi.advanceTimersByTimeAsync(1)
      expect(child.proc.kill).toHaveBeenCalledWith('SIGKILL')
      child.exit()
      expect(exitOf(notifies, 'late')).toMatchObject({ reason: 'startup-timeout' })
    } finally {
      pty.disposeAll()
    }
  })

  // The same on a real pty and a real event loop: the loop is stalled (as a
  // starved computer's is) until the child HAS written its first output and the
  // deadline is overdue. The stall runs in the check phase, so the loop resumes
  // with a new turn: Node runs the due deadline timer BEFORE it polls the pty —
  // the exact order P2 describes. Never a race: the marker is created only after
  // `printf` returned, so the output is in the pty's kernel buffer, and the pty
  // master is polled on the loop thread itself (libuv kqueue/epoll; on macOS
  // node-pty's tty gets no select() helper thread — one extra thread per pty, its
  // exit watcher), so it is read in the poll phase between timer and verdict.
  it('startup deadline (P2): a real pty whose output waits while the loop is stalled past the deadline is not killed', async () => {
    const { notifies, until, ctx } = makeCtx()
    const dir = mkdtempSync(join(tmpdir(), 'pty-p2-'))
    const marker = join(dir, 'printed')
    const pty = createPtyHandlers(ctx)
    try {
      await new Promise<void>((resolve, reject) =>
        setImmediate(() => {
          try {
            pty.handlers['pty.spawn']({
              sessionId: 'stalled',
              command: 'sh',
              args: ['-c', `printf alive; : > '${marker}'; exec cat`],
              cwd: process.cwd(),
              startupTimeoutMs: 50
            })
            const armedBy = Date.now()
            // Busy-wait: the event loop is stuck. Bounded only so a child that
            // never starts fails the test instead of hanging it.
            while (!existsSync(marker) || Date.now() - armedBy < 100) {
              if (Date.now() - armedBy > 20_000) throw new Error('child never printed')
            }
            resolve()
          } catch (err) {
            reject(err)
          }
        })
      )
      await until(() =>
        dataParams(notifies)
          .map((d) => d.data)
          .join('')
          .includes('alive')
      )
      // The deadline has decided by now either way (its verdict lands in the
      // turn that read the output). End it ourselves: a deadline kill would
      // have stamped the exit 'startup-timeout'.
      await pty.handlers['pty.kill']({ sessionId: 'stalled' })
      await until(() => exitOf(notifies, 'stalled') !== undefined)
      expect(exitOf(notifies, 'stalled')!.reason).toBeUndefined()
    } finally {
      pty.disposeAll()
      rmSync(dir, { recursive: true, force: true })
    }
  }, 30_000)

  it('no startupTimeoutMs ⇒ no deadline and no acknowledgement (an older hub runs its own)', async () => {
    const { notifies, ctx } = makeCtx()
    const pty = createPtyHandlers(ctx)

    const spawned = (await pty.handlers['pty.spawn']({
      sessionId: 'legacy',
      command: 'sleep',
      args: ['30'],
      cwd: process.cwd()
    })) as SpawnResult
    await new Promise((r) => setTimeout(r, 500))

    expect(spawned.startupDeadline).toBeUndefined()
    expect(exitOf(notifies, 'legacy')).toBeUndefined()
    pty.disposeAll()
  })

  it('a repeated spawn of the SAME attempt returns the running process instead of a second one', async () => {
    const { ctx } = makeCtx()
    const pty = createPtyHandlers(ctx)
    const params = {
      sessionId: 'dup',
      spawnId: 'attempt-1',
      command: 'cat',
      cwd: process.cwd()
    }

    const first = (await pty.handlers['pty.spawn'](params)) as SpawnResult
    const again = (await pty.handlers['pty.spawn'](params)) as SpawnResult

    expect(again.pid).toBe(first.pid)
    const listed = (await pty.handlers['pty.list']({})) as ListResult
    expect(listed.sessions).toEqual([
      {
        sessionId: 'dup',
        spawnId: 'attempt-1',
        pid: first.pid,
        seq: expect.any(Number)
      }
    ])
    pty.disposeAll()
  })

  it('a DIFFERENT attempt under the same session id still replaces the old process', async () => {
    const { ctx } = makeCtx()
    const pty = createPtyHandlers(ctx)

    const first = (await pty.handlers['pty.spawn']({
      sessionId: 'reused',
      spawnId: 'attempt-1',
      command: 'cat',
      cwd: process.cwd()
    })) as SpawnResult
    const second = (await pty.handlers['pty.spawn']({
      sessionId: 'reused',
      spawnId: 'attempt-2',
      command: 'cat',
      cwd: process.cwd()
    })) as SpawnResult

    expect(second.pid).not.toBe(first.pid)
    expect(() => process.kill(first.pid, 0)).toThrow()
    // A delayed kill for the first attempt must not take down the replacement.
    await pty.handlers['pty.kill']({
      sessionId: 'reused',
      spawnId: 'attempt-1'
    })
    const listed = (await pty.handlers['pty.list']({})) as ListResult
    expect(listed.sessions.map((s) => s.spawnId)).toEqual(['attempt-2'])
    pty.disposeAll()
  })

  it('an exit is remembered: pty.list reports the REAL code as a tombstone', async () => {
    const { notifies, ctx } = makeCtx()
    const pty = createPtyHandlers(ctx)

    const spawned = (await pty.handlers['pty.spawn']({
      sessionId: 'quits',
      spawnId: 'attempt-1',
      command: 'sh',
      args: ['-c', 'exit 3'],
      cwd: process.cwd()
    })) as SpawnResult
    await waitFor(() => exitOf(notifies, 'quits') !== undefined)

    const listed = (await pty.handlers['pty.list']({})) as ListResult
    expect(listed.sessions).toEqual([])
    // Byte-for-byte the exit that was reported live (node-pty's signal included),
    // so the hub settles a missed exit exactly as it would have the live one.
    const delivered = exitOf(notifies, 'quits')!
    expect(listed.exited).toEqual([
      {
        sessionId: 'quits',
        spawnId: 'attempt-1',
        pid: spawned.pid,
        exitCode: 3,
        signal: delivered.signal
      }
    ])
    pty.disposeAll()
  })

  it('re-spawning an attempt that already ran and exited is refused, never run twice', async () => {
    const { notifies, ctx } = makeCtx()
    const pty = createPtyHandlers(ctx)
    const params = {
      sessionId: 'once',
      spawnId: 'attempt-1',
      command: 'sh',
      args: ['-c', 'exit 0'],
      cwd: process.cwd()
    }
    await pty.handlers['pty.spawn'](params)
    await waitFor(() => exitOf(notifies, 'once') !== undefined)

    await expect(Promise.resolve().then(() => pty.handlers['pty.spawn'](params))).rejects.toThrow(
      /already ran/
    )
    pty.disposeAll()
  })

  it('an exit the hub could NOT receive keeps its output for replay', async () => {
    // The hub is away: the exit and the output before it were never delivered.
    // On reconnect the hub backfills from its last seq, so the tombstone keeps
    // the buffer — the tail is often the line saying WHY the agent exited.
    const { ctx } = makeCtx({ online: false })
    const pty = createPtyHandlers(ctx)

    await pty.handlers['pty.spawn']({
      sessionId: 'offline',
      spawnId: 'attempt-1',
      command: 'sh',
      args: ['-c', 'printf "bye from the agent"; exit 4'],
      cwd: process.cwd()
    })
    await waitFor(() => {
      const listed = pty.handlers['pty.list']({}) as ListResult
      return listed.sessions.length === 0
    })

    const replay = (await pty.handlers['pty.getBufferSince']({
      sessionId: 'offline',
      seq: -1
    })) as { frames: Array<{ seq: number; data: string }> }
    expect(replay.frames.map((f) => f.data).join('')).toContain('bye from the agent')
    const listed = (await pty.handlers['pty.list']({})) as ListResult
    expect(listed.exited?.[0]).toMatchObject({
      sessionId: 'offline',
      exitCode: 4
    })
    pty.disposeAll()
  })

  it('tombstones expire after the hub could have stopped waiting for them', async () => {
    const { notifies, ctx } = makeCtx()
    const pty = createPtyHandlers(ctx)
    await pty.handlers['pty.spawn']({
      sessionId: 'old',
      spawnId: 'attempt-1',
      command: 'sh',
      args: ['-c', 'exit 0'],
      cwd: process.cwd()
    })
    await waitFor(() => exitOf(notifies, 'old') !== undefined)
    expect(((await pty.handlers['pty.list']({})) as ListResult).exited).toHaveLength(1)

    // Past the hub's 10-minute detach grace: no hub can still be waiting on it.
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(Date.now() + 11 * 60_000)

    expect(((await pty.handlers['pty.list']({})) as ListResult).exited).toEqual([])
    pty.disposeAll()
  })
})

// ===========================================================================
// Agent-start admission
// ===========================================================================
//
// Restoring a workspace used to start every open tab's agent at once; under that
// contention each took ~10s to print anything and many hit the startup deadline.
// A spawn sent with `admission` now waits for a slot in the computer's admission
// queue. Everything the hub does with the session meanwhile must still land.

describe('agent-start admission', () => {
  const cwd = process.cwd()
  /** One slot, held until first output (no cap in test time), quick warm quiet. */
  const oneSlot = () =>
    createSpawnAdmission({
      concurrency: 1,
      startCapMs: 60_000,
      warmQuietMs: 50
    })
  const outputOf = (notifies: Notify[], sessionId: string): string =>
    notifies
      .filter((n) => n.method === 'pty.data' && n.params.sessionId === sessionId)
      .map((n) => n.params.data as string)
      .join('')
  /** Holds the only slot until it prints `ready` (after `delayS`). */
  const holder = (sessionId: string, delayS = 0.4) => ({
    sessionId,
    admission: 'background',
    command: 'sh',
    args: ['-c', `sleep ${String(delayS)}; printf ready; exec cat`],
    cwd
  })
  const settled = (p: Promise<unknown>) => {
    const state = {
      done: false,
      value: undefined as unknown,
      error: undefined as unknown
    }
    p.then(
      (v) => Object.assign(state, { done: true, value: v }),
      (e) => Object.assign(state, { done: true, error: e })
    )
    return state
  }

  it('a queued spawn starts when the slot frees, and gets the input sent while it waited', async () => {
    const { notifies, ctx } = makeCtx()
    const pty = createPtyHandlers(ctx, undefined, { admission: oneSlot() })

    const first = settled(pty.handlers['pty.spawn'](holder('first')) as Promise<unknown>)
    const second = settled(
      pty.handlers['pty.spawn']({
        sessionId: 'second',
        admission: 'foreground',
        command: 'cat',
        cwd
      }) as Promise<unknown>
    )
    await waitFor(() => first.done)
    expect((first.value as SpawnResult).pid).toBeGreaterThan(0)

    // Waiting: no process, not listed, but input is kept rather than dropped.
    await pty.handlers['pty.write']({
      sessionId: 'second',
      data: 'typed-while-queued\n'
    })
    await new Promise((r) => setTimeout(r, 100))
    expect(second.done).toBe(false)
    const listed = (await pty.handlers['pty.list']({})) as ListResult
    expect(listed.sessions.map((s) => s.sessionId)).toEqual(['first'])

    // First output frees the slot; the queued spawn starts and the input lands.
    await waitFor(() => second.done)
    expect(outputOf(notifies, 'first')).toContain('ready')
    expect((second.value as SpawnResult).pid).toBeGreaterThan(0)
    await waitFor(() => outputOf(notifies, 'second').includes('typed-while-queued'))
    pty.disposeAll()
  })

  it('delivers Enter to the replacement agent while the old process is exiting', async () => {
    const { ctx } = makeCtx()
    const previous = controlledPty(9995)
    const replacement = controlledPty(9996)
    const stopping = new Promise<void>((resolve) => {
      vi.mocked(previous.proc.kill).mockImplementation(() => resolve())
    })
    const admission = oneSlot()
    const pty = createPtyHandlers(ctx, undefined, {
      admission,
      spawnPty: vi.fn().mockReturnValueOnce(previous.proc).mockReturnValueOnce(replacement.proc)
    })
    const spec = {
      sessionId: 'agent',
      taskId: 'task',
      command: 'cat',
      cwd,
      admission: 'foreground'
    }
    let starting: Promise<unknown> | undefined
    try {
      await pty.handlers['pty.spawn']({ ...spec, spawnId: 'previous' })
      starting = Promise.resolve(pty.handlers['pty.spawn']({ ...spec, spawnId: 'replacement' }))
      expect(admission.stats().queued).toBe(1)
      await pty.handlers['pty.write']({
        sessionId: spec.sessionId,
        spawnId: 'replacement',
        data: 'review this change',
        writeId: 'prompt'
      })
      previous.emit('ready')
      // The replacement has its slot but cannot start until the old PTY exits.
      await stopping
      await pty.handlers['pty.write']({
        sessionId: spec.sessionId,
        spawnId: 'replacement',
        data: '\r',
        writeId: 'enter'
      })
      previous.exit()
      await starting

      expect(previous.proc.write).not.toHaveBeenCalled()
      const stdin = vi
        .mocked(replacement.proc.write)
        .mock.calls.map(([data]) => data)
        .join('')
      expect(stdin).toContain('review this change')
      expect(stdin).toBe('review this change\r')
    } finally {
      previous.exit()
      replacement.exit()
      pty.disposeAll()
      await starting?.catch(() => undefined)
    }
  })

  it('a keystroke sent DIRECT to a session still waiting for its slot is queued, once, not dropped', async () => {
    const { notifies, ctx } = makeCtx()
    const pty = createPtyHandlers(ctx, undefined, { admission: oneSlot() })
    const first = settled(pty.handlers['pty.spawn'](holder('first')) as Promise<unknown>)
    const second = settled(
      pty.handlers['pty.spawn']({
        sessionId: 'second',
        admission: 'foreground',
        command: 'cat',
        cwd
      }) as Promise<unknown>
    )
    await waitFor(() => first.done)
    expect(pty.direct.write('second', 'direct-while-queued\n', 'w1')).toBe(true)
    // The same write retried through the hub is not queued twice.
    await pty.handlers['pty.write']({
      sessionId: 'second',
      data: 'direct-while-queued\n',
      writeId: 'w1'
    })
    await waitFor(() => second.done)
    // cat echoes once per line written: typed echo + cat's output, for ONE write.
    const count = () => outputOf(notifies, 'second').split('direct-while-queued').length - 1
    await waitFor(() => count() >= 2)
    // A second copy would echo twice more.
    await new Promise((r) => setTimeout(r, 500))
    expect(count()).toBe(2)
    pty.disposeAll()
  })

  // The hub turns relaying on (someone opened the tab) while the spawn still waits
  // for its slot. Lost, the session never streamed: the hub already counts it on
  // and never asks again (mobile / web tabs whose start was queued).
  it('relay turned on while queued: the session streams once it starts', async () => {
    const { notifies, ctx } = makeCtx()
    const pty = createPtyHandlers(ctx, undefined, { admission: oneSlot() })
    void pty.handlers['pty.spawn'](holder('holder', 0.4))
    const queued = settled(
      pty.handlers['pty.spawn']({
        sessionId: 'quiet',
        spawnId: 'attempt-1',
        admission: 'foreground',
        relay: false,
        command: 'sh',
        args: ['-c', 'printf hello-relay; exec cat'],
        cwd
      }) as Promise<unknown>
    )
    await new Promise((r) => setTimeout(r, 50))
    expect(queued.done, 'still waiting for the slot').toBe(false)
    await pty.handlers['pty.relay']({ sessionId: 'quiet', spawnId: 'attempt-1', on: true })
    await waitFor(() => queued.done)
    await waitFor(() => outputOf(notifies, 'quiet').includes('hello-relay'), 3000)
    pty.disposeAll()
  })

  /**
   * The sole slot held by the test itself (not by a sleeping process), and one
   * queued agent with a 300ms startup deadline whose pty the test drives.
   */
  const queuedBehindHeldSlot = (ctx: ReturnType<typeof makeCtx>['ctx']) => {
    const admission = oneSlot()
    let holder!: AdmissionSlot
    admission.enqueue('foreground', (slot) => {
      holder = slot
    })
    const child = controlledPty(9201)
    const spawnPty = vi.fn(() => child.proc) as unknown as typeof nodePty.spawn
    const pty = createPtyHandlers(ctx, undefined, { admission, spawnPty })
    const reply = pty.handlers['pty.spawn']({
      sessionId: 'queued',
      admission: 'background',
      startupTimeoutMs: 300,
      command: 'sh',
      args: ['-c', 'printf alive; exec cat'],
      cwd
    }) as Promise<SpawnResult>
    return { holder, child, spawnPty, pty, reply: settled(reply), replyPromise: reply }
  }

  it('the startup deadline counts from the start, not from the queue', async () => {
    vi.useFakeTimers()
    const { notifies, ctx } = makeCtx()
    const q = queuedBehindHeldSlot(ctx)
    try {
      // Queued for 1s, over three times its 300ms deadline: counted from the queue,
      // it would be killed before it ever ran.
      await vi.advanceTimersByTimeAsync(1_000)
      expect(q.spawnPty).not.toHaveBeenCalled()
      expect(q.reply.done).toBe(false)
      expect(exitOf(notifies, 'queued')).toBeUndefined()

      q.holder.release()
      expect((await q.replyPromise).startupDeadline).toBe(true)
      expect(q.spawnPty).toHaveBeenCalledTimes(1)
      // The deadline starts now: 299ms of silence is still inside it.
      await vi.advanceTimersByTimeAsync(299)
      expect(q.child.proc.kill).not.toHaveBeenCalled()
      q.child.emit('alive')
      // Output clears it for good.
      await vi.advanceTimersByTimeAsync(10_000)
      expect(q.child.proc.kill).not.toHaveBeenCalled()
      expect(exitOf(notifies, 'queued')).toBeUndefined()
      expect(outputOf(notifies, 'queued')).toBe('alive')
    } finally {
      q.child.exit()
      q.pty.disposeAll()
      vi.useRealTimers()
    }
  })

  it('a queued agent silent past its deadline after its start is killed as a startup timeout', async () => {
    vi.useFakeTimers()
    const { notifies, ctx } = makeCtx()
    const q = queuedBehindHeldSlot(ctx)
    try {
      await vi.advanceTimersByTimeAsync(1_000)
      q.holder.release()
      await q.replyPromise
      await vi.advanceTimersByTimeAsync(299)
      expect(q.child.proc.kill).not.toHaveBeenCalled()
      // Past the deadline (+1ms for the verdict, which is delivered after pending
      // output has been read: see the P2 guard below).
      await vi.advanceTimersByTimeAsync(2)
      expect(q.child.proc.kill).toHaveBeenCalledWith('SIGKILL')
      q.child.exit()
      expect(exitOf(notifies, 'queued')).toMatchObject({ reason: 'startup-timeout' })
    } finally {
      q.pty.disposeAll()
      vi.useRealTimers()
    }
  })

  it('a queued agent with a startup deadline runs once admitted (real pty)', async () => {
    const { notifies, until, ctx } = makeCtx()
    const admission = oneSlot()
    let holder!: AdmissionSlot
    admission.enqueue('foreground', (slot) => {
      holder = slot
    })
    const pty = createPtyHandlers(ctx, undefined, { admission })
    try {
      const reply = settled(
        pty.handlers['pty.spawn']({
          sessionId: 'queued',
          admission: 'background',
          // Generous on purpose: this smoke proves the real wiring (armed at the
          // start, cleared by real output); the timing is proven above.
          startupTimeoutMs: 60_000,
          command: 'sh',
          args: ['-c', 'printf alive; exec cat'],
          cwd
        }) as Promise<unknown>
      )
      // Every microtask settled: nothing but the slot holds it back.
      await new Promise((r) => setImmediate(r))
      expect(reply.done).toBe(false)
      holder.release()
      await until(() => reply.done)
      expect((reply.value as SpawnResult).startupDeadline).toBe(true)
      await until(() => outputOf(notifies, 'queued').includes('alive'))
      await pty.handlers['pty.kill']({ sessionId: 'queued' })
      await until(() => exitOf(notifies, 'queued') !== undefined)
      expect(exitOf(notifies, 'queued')!.reason).toBeUndefined()
    } finally {
      pty.disposeAll()
    }
  })

  it('a resize while queued sets the size it starts at', async () => {
    const { notifies, ctx } = makeCtx()
    const pty = createPtyHandlers(ctx, undefined, { admission: oneSlot() })
    void pty.handlers['pty.spawn'](holder('holder'))
    const sized = pty.handlers['pty.spawn']({
      sessionId: 'sized',
      admission: 'background',
      command: 'sh',
      args: ['-c', 'stty size; exec cat'],
      cwd,
      cols: 80,
      rows: 24
    }) as Promise<SpawnResult>
    await pty.handlers['pty.resize']({
      sessionId: 'sized',
      cols: 133,
      rows: 41
    })
    await sized
    await waitFor(() => outputOf(notifies, 'sized').includes('41 133'))
    pty.disposeAll()
  })

  it('a kill while queued: it never runs, and ends with an exit like a killed process', async () => {
    const { notifies, ctx } = makeCtx()
    const pty = createPtyHandlers(ctx, undefined, { admission: oneSlot() })
    void pty.handlers['pty.spawn'](holder('holder'))
    const doomed = settled(
      pty.handlers['pty.spawn']({
        sessionId: 'doomed',
        spawnId: 'attempt-1',
        admission: 'background',
        command: 'cat',
        cwd
      }) as Promise<unknown>
    )
    await pty.handlers['pty.kill']({ sessionId: 'doomed' })
    expect(exitOf(notifies, 'doomed')).toMatchObject({
      exitCode: null,
      reason: 'killed-before-start'
    })
    await waitFor(() => doomed.done)
    expect(doomed.error).toBeInstanceOf(Error)
    // Remembered like any exit, so a hub that missed it settles it on reconnect.
    const listed = (await pty.handlers['pty.list']({})) as ListResult
    expect(listed.exited).toContainEqual(
      expect.objectContaining({ sessionId: 'doomed', spawnId: 'attempt-1' })
    )
    await waitFor(() => outputOf(notifies, 'holder').includes('ready'))
    await new Promise((r) => setTimeout(r, 100))
    expect(listed.sessions.map((s) => s.sessionId)).not.toContain('doomed')
    expect(
      ((await pty.handlers['pty.list']({})) as ListResult).sessions.map((s) => s.sessionId)
    ).toEqual(['holder'])
    pty.disposeAll()
  })

  it('prioritize: the revealed tab starts next', async () => {
    const { notifies, ctx } = makeCtx()
    const pty = createPtyHandlers(ctx, undefined, { admission: oneSlot() })
    void pty.handlers['pty.spawn'](holder('holder'))
    const order: string[] = []
    for (const id of ['bg-1', 'bg-2']) {
      void (
        pty.handlers['pty.spawn']({
          sessionId: id,
          admission: 'background',
          command: 'sh',
          args: ['-c', `printf ${id}; exec cat`],
          cwd
        }) as Promise<unknown>
      ).then(() => order.push(id))
    }
    expect(await pty.handlers['pty.prioritize']({ sessionId: 'bg-2' })).toEqual({
      ok: true,
      queued: true
    })
    await waitFor(() => order.length === 2)
    expect(order).toEqual(['bg-2', 'bg-1'])
    // Started already: nothing to move.
    expect(await pty.handlers['pty.prioritize']({ sessionId: 'bg-2' })).toEqual({
      ok: true,
      queued: false
    })
    await waitFor(() => outputOf(notifies, 'bg-1').includes('bg-1'))
    pty.disposeAll()
  })

  it('the hub re-sending a queued attempt (lost reply) is answered by the one start', async () => {
    const { ctx } = makeCtx()
    const pty = createPtyHandlers(ctx, undefined, { admission: oneSlot() })
    void pty.handlers['pty.spawn'](holder('holder'))
    const spec = {
      sessionId: 'dup',
      spawnId: 'a1',
      admission: 'background',
      command: 'cat',
      cwd
    }
    const a = pty.handlers['pty.spawn'](spec) as Promise<SpawnResult>
    const b = pty.handlers['pty.spawn'](spec) as Promise<SpawnResult>
    const [ra, rb] = await Promise.all([a, b])
    expect(ra.pid).toBe(rb.pid)
    pty.disposeAll()
  })

  it('a hub disconnect drops queued spawns: they never run (the hub re-sends what it still wants)', async () => {
    const { ctx } = makeCtx()
    const pty = createPtyHandlers(ctx, undefined, { admission: oneSlot() })
    void pty.handlers['pty.spawn'](holder('holder', 0.2))
    const lost = settled(
      pty.handlers['pty.spawn']({
        sessionId: 'lost',
        admission: 'background',
        command: 'cat',
        cwd
      }) as Promise<unknown>
    )
    pty.dropQueued('hub disconnected')
    await waitFor(() => lost.done)
    expect(lost.error).toBeInstanceOf(Error)
    await new Promise((r) => setTimeout(r, 400))
    expect(
      ((await pty.handlers['pty.list']({})) as ListResult).sessions.map((s) => s.sessionId)
    ).toEqual(['holder'])
    pty.disposeAll()
  })

  it('a spawn WITHOUT admission (plain shell, older hub) starts at once, even with the queue full', async () => {
    const { ctx } = makeCtx()
    const pty = createPtyHandlers(ctx, undefined, { admission: oneSlot() })
    const holderStart = pty.handlers['pty.spawn'](holder('holder'))
    const shell = pty.handlers['pty.spawn']({
      sessionId: 'shell',
      command: 'cat',
      cwd
    })
    expect((shell as SpawnResult).pid).toBeGreaterThan(0)
    await holderStart
    pty.disposeAll()
  })

  it('the warm pool waits until no agent is starting', async () => {
    const { ctx } = makeCtx()
    const pty = createPtyHandlers(ctx, undefined, { admission: oneSlot() })
    void pty.handlers['pty.spawn'](holder('agent', 0.3))
    const warm = settled(
      pty.handlers['pty.warmSpawn']({
        projectId: 'p1',
        warmId: 'warm-1',
        command: 'cat',
        cwd
      }) as Promise<unknown>
    )
    await new Promise((r) => setTimeout(r, 150))
    expect(warm.done).toBe(false)
    expect((pty.handlers['pty.warmList']({}) as { warms: unknown[] }).warms).toEqual([])
    // Agent prints (t≈300ms) → slot free → quiet period (50ms) → warm boots.
    await waitFor(() => warm.done)
    expect((warm.value as { pid: number }).pid).toBeGreaterThan(0)
    expect((pty.handlers['pty.warmList']({}) as { warms: unknown[] }).warms).toHaveLength(1)
    pty.disposeAll()
  })

  it("warm agents boot one at a time: a warm start keeps its slot past its shell's first output", async () => {
    // The shell prints first; the agent it execs boots after that. Releasing on
    // that first output would let the whole pool boot at once.
    const { ctx } = makeCtx()
    const admission = createSpawnAdmission({
      concurrency: 4,
      startCapMs: 400,
      warmQuietMs: 0
    })
    const pty = createPtyHandlers(ctx, undefined, { admission })
    const spec = (warmId: string) => ({
      warmId,
      projectId: 'p1',
      command: 'sh',
      args: ['-c', 'printf prompt; exec cat'],
      cwd
    })
    const t0 = Date.now()
    await pty.handlers['pty.warmSpawn'](spec('w1'))
    await pty.handlers['pty.warmSpawn'](spec('w2'))
    expect(Date.now() - t0).toBeGreaterThanOrEqual(380)
    pty.disposeAll()
  })

  it('a full warm pool refuses with its own error code, not the generic one', async () => {
    const { ctx } = makeCtx()
    const admission = createSpawnAdmission({
      resources: () => ({ cap: 10, warmPoolSize: 0, pressure: false })
    })
    const pty = createPtyHandlers(ctx, undefined, { admission })
    const refused = await Promise.resolve(
      pty.handlers['pty.warmSpawn']({ projectId: 'p1', warmId: 'warm-full', command: 'cat', cwd })
    ).catch((e: unknown) => e)
    expect(refused).toBeInstanceOf(RpcError)
    expect((refused as RpcError).code).toBe(ComputerTransportErrorCodes.warmPoolFull)
    pty.disposeAll()
  })

  it('warmKill of a still-queued warm agent: it never boots', async () => {
    const { ctx } = makeCtx()
    const pty = createPtyHandlers(ctx, undefined, { admission: oneSlot() })
    void pty.handlers['pty.spawn'](holder('agent', 0.2))
    const warm = settled(
      pty.handlers['pty.warmSpawn']({
        projectId: 'p1',
        warmId: 'warm-x',
        command: 'cat',
        cwd
      }) as Promise<unknown>
    )
    await pty.handlers['pty.warmKill']({ warmId: 'warm-x' })
    await waitFor(() => warm.done)
    expect(warm.error).toBeInstanceOf(Error)
    await new Promise((r) => setTimeout(r, 500))
    expect((pty.handlers['pty.warmList']({}) as { warms: unknown[] }).warms).toEqual([])
    pty.disposeAll()
  })
})

describe('a spawn node-pty cannot start', () => {
  // node-pty says only "posix_spawnp failed." — it cannot exec its own
  // spawn-helper. The usual cause is an install that skipped its scripts and left
  // the helper non-executable, so the refusal carries what the install check finds.
  const refuse = (): never => {
    throw new Error('posix_spawnp failed.')
  }
  const helperProblem = {
    check: 'spawn-helper',
    detail: '/nm/node-pty/prebuilds/darwin-arm64/spawn-helper is not executable.',
    fix: "chmod +x '/nm/node-pty/prebuilds/darwin-arm64/spawn-helper'"
  }

  it('is refused with the install problem and its fix', () => {
    const { ctx } = makeCtx()
    const pty = createPtyHandlers(ctx, undefined, {
      spawnPty: refuse,
      nodePtyInstallProblems: () => [helperProblem]
    })
    let message = ''
    try {
      pty.handlers['pty.spawn']({
        sessionId: 's-refused',
        command: 'cat',
        cwd: process.cwd()
      })
    } catch (err) {
      message = (err as Error).message
    }
    expect(message).toBe(`posix_spawnp failed. ${helperProblem.detail} Fix: ${helperProblem.fix}`)
  })

  it("keeps node-pty's own message when the install is fine", () => {
    const { ctx } = makeCtx()
    const pty = createPtyHandlers(ctx, undefined, {
      spawnPty: refuse,
      nodePtyInstallProblems: () => []
    })
    expect(() =>
      pty.handlers['pty.spawn']({
        sessionId: 's-refused',
        command: 'cat',
        cwd: process.cwd()
      })
    ).toThrow(/^posix_spawnp failed\.$/)
  })

  it('a warm spawn is explained the same way', async () => {
    const { ctx } = makeCtx()
    const pty = createPtyHandlers(ctx, undefined, {
      spawnPty: refuse,
      nodePtyInstallProblems: () => [helperProblem]
    })
    await expect(
      pty.handlers['pty.warmSpawn']({
        projectId: 'p1',
        warmId: 'w-refused',
        command: 'cat',
        cwd: process.cwd()
      })
    ).rejects.toThrow(/Fix: chmod \+x/)
  })
})

describe('pty.doctor', () => {
  // Doctor's facts about THIS computer: the agent starts here, so its binary must
  // be on this PATH and its own resolved shell must exist here.
  it('reports the install problems, the shell and each binary on this PATH', async () => {
    const { ctx } = makeCtx()
    const problem = {
      check: 'Install scripts ran',
      detail: 'pnpm skipped …',
      fix: 'pnpm rebuild'
    }
    const pty = createPtyHandlers(ctx, undefined, {
      nodePtyInstallProblems: () => [problem]
    })
    const res = await pty.handlers['pty.doctor']({
      shell: '/bin/sh',
      binaries: ['sh', 'slz-no-such-binary']
    })
    expect(res).toEqual({
      ok: true,
      problems: [problem],
      shellExists: true,
      binaries: [
        { binary: 'sh', path: expect.stringMatching(/\/sh$/) },
        { binary: 'slz-no-such-binary', path: null }
      ]
    })
  })

  it('looks binaries up on the PATH spawns get: the bin override dir wins', async () => {
    const { ctx } = makeCtx()
    const binDir = mkdtempSync(join(tmpdir(), 'slz-bin-override-'))
    try {
      const fake = join(binDir, 'sh')
      writeFileSync(fake, '#!/bin/sh\n')
      chmodSync(fake, 0o755)
      const pty = createPtyHandlers(
        { ...ctx, config: { ...ctx.config, binOverrideDir: binDir } },
        undefined,
        { nodePtyInstallProblems: () => [] }
      )
      const res = (await pty.handlers['pty.doctor']({
        shell: '/bin/sh',
        binaries: ['sh']
      })) as {
        binaries: { binary: string; path: string | null }[]
      }
      expect(res.binaries).toEqual([{ binary: 'sh', path: fake }])
    } finally {
      rmSync(binDir, { recursive: true, force: true })
    }
  })

  it('ignores hub shell when checking the computer shell', async () => {
    const { ctx } = makeCtx()
    const pty = createPtyHandlers(ctx, undefined, {
      nodePtyInstallProblems: () => []
    })
    const res = (await pty.handlers['pty.doctor']({
      shell: '/slz/no/such/shell',
      binaries: []
    })) as { shellExists: boolean }
    expect(res.shellExists).toBe(true)
  })

  it('looks binaries up only once the login-shell PATH is adopted', async () => {
    const { ctx } = makeCtx()
    let adopt!: () => void
    const pathReady = new Promise<void>((r) => {
      adopt = r
    })
    const pty = createPtyHandlers(ctx, undefined, {
      nodePtyInstallProblems: () => [],
      pathReady
    })
    let done = false
    const res = Promise.resolve(
      pty.handlers['pty.doctor']({ shell: '/bin/sh', binaries: ['sh'] })
    ).then(() => {
      done = true
    })
    await new Promise((r) => setTimeout(r, 50))
    expect(done, 'answered before PATH adoption').toBe(false)
    adopt()
    await res
    expect(done).toBe(true)
  })

  it('refuses a binary name that is not a plain name', async () => {
    const { ctx } = makeCtx()
    const pty = createPtyHandlers(ctx, undefined, {
      nodePtyInstallProblems: () => []
    })
    await expect(
      Promise.resolve().then(() =>
        pty.handlers['pty.doctor']({
          shell: '/bin/sh',
          binaries: ['../bin/sh']
        })
      )
    ).rejects.toThrow()
  })

  it('finds the node-pty this computer loads: this checkout is healthy', async () => {
    const { ctx } = makeCtx()
    const pty = createPtyHandlers(ctx)
    const res = (await pty.handlers['pty.doctor']({
      shell: '/bin/sh',
      binaries: []
    })) as {
      problems: unknown[]
    }
    expect(res.problems).toEqual([])
  })
})

describe('pty.cliVersion', () => {
  // The hub gates version-dependent agent launch flags (codex --no-daemon) on the
  // CLI version of the machine the agent starts on — this one.
  const fakeCli = (dir: string, name: string, out: string): string => {
    const file = join(dir, name)
    writeFileSync(file, `#!/bin/sh\nif [ "$1" = "--version" ]; then echo '${out}'; fi\n`)
    chmodSync(file, 0o755)
    return file
  }
  const withBinDir = async (fn: (dir: string) => Promise<void>): Promise<void> => {
    const dir = mkdtempSync(join(tmpdir(), 'slz-cli-version-'))
    try {
      await fn(dir)
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  }

  it('reports the version of the binary a spawn here would run', async () => {
    await withBinDir(async (dir) => {
      fakeCli(dir, 'slz-fake-cli', 'codex-cli 0.167.0')
      const { ctx } = makeCtx()
      const pty = createPtyHandlers(
        { ...ctx, config: { ...ctx.config, binOverrideDir: dir } },
        undefined,
        { nodePtyInstallProblems: () => [] }
      )
      await expect(
        Promise.resolve(pty.handlers['pty.cliVersion']({ binary: 'slz-fake-cli' }))
      ).resolves.toEqual({ ok: true, version: '0.167.0' })
    })
  })

  it('re-reads after the binary is replaced (an upgrade in place)', async () => {
    await withBinDir(async (dir) => {
      const file = fakeCli(dir, 'slz-fake-cli', 'codex-cli 0.150.0')
      const { ctx } = makeCtx()
      const pty = createPtyHandlers(
        { ...ctx, config: { ...ctx.config, binOverrideDir: dir } },
        undefined,
        { nodePtyInstallProblems: () => [] }
      )
      const ask = () => Promise.resolve(pty.handlers['pty.cliVersion']({ binary: 'slz-fake-cli' }))
      await expect(ask()).resolves.toEqual({ ok: true, version: '0.150.0' })
      rmSync(file)
      fakeCli(dir, 'slz-fake-cli', 'codex-cli 0.167.1')
      await expect(ask()).resolves.toEqual({ ok: true, version: '0.167.1' })
    })
  })

  it('not on PATH, or no version in its output → null', async () => {
    await withBinDir(async (dir) => {
      fakeCli(dir, 'slz-fake-cli', 'no version here')
      const { ctx } = makeCtx()
      const pty = createPtyHandlers(
        { ...ctx, config: { ...ctx.config, binOverrideDir: dir } },
        undefined,
        { nodePtyInstallProblems: () => [] }
      )
      await expect(
        Promise.resolve(pty.handlers['pty.cliVersion']({ binary: 'slz-fake-cli' }))
      ).resolves.toEqual({ ok: true, version: null })
      await expect(
        Promise.resolve(pty.handlers['pty.cliVersion']({ binary: 'slz-no-such-binary' }))
      ).resolves.toEqual({ ok: true, version: null })
    })
  })

  it('refuses a binary name that is not a plain name', async () => {
    const { ctx } = makeCtx()
    const pty = createPtyHandlers(ctx, undefined, { nodePtyInstallProblems: () => [] })
    await expect(
      Promise.resolve().then(() => pty.handlers['pty.cliVersion']({ binary: '../bin/sh' }))
    ).rejects.toThrow()
  })
})

// Starting an agent somewhere else (the computer's launch directory, its home)
// would look like it worked while running in the wrong tree.
describe('pty.spawn for a project this computer has no folder for', () => {
  it('is refused with project_not_placed, so the UI can offer to pick one', async () => {
    const { ctx } = makeCtx()
    const pty = createPtyHandlers(ctx, () => ({ get: () => null }))
    const err = await Promise.resolve()
      .then(() =>
        pty.handlers['pty.spawn']({
          sessionId: 's-np',
          command: 'cat',
          projectId: 'p-x'
        })
      )
      .then(
        () => null,
        (e: unknown) => e
      )
    expect(err).toBeInstanceOf(RpcError)
    expect((err as RpcError).code).toBe(ComputerTransportErrorCodes.projectNotPlaced)
    pty.disposeAll()
  })
})

it.each(['kill', 'dispose'] as const)(
  'late task authority cannot start PTY after %s',
  async (ending) => {
    const { ctx } = makeCtx()
    let release!: () => void, entered!: () => void
    const pending = new Promise<void>((resolve) => {
      release = resolve
    })
    const checking = new Promise<void>((resolve) => {
      entered = resolve
    })
    const spawnPty = vi.fn()
    const releasePermit = vi.fn()
    const pty = createPtyHandlers(ctx, undefined, {
      spawnPty,
      taskAdmission: {
        acquire: async () => {
          entered()
          await pending
          return { assert() {}, release: releasePermit }
        }
      }
    })
    const work = Promise.resolve(
      pty.handlers['pty.spawn']({
        sessionId: 'late',
        spawnId: 'one',
        taskId: 't',
        command: 'cat',
        cwd: process.cwd()
      })
    )
    const failed = expect(work).rejects.toThrow(/killed|disposed/)
    await checking
    expect(pty.hasTaskWork('t')).toBe(true)
    if (ending === 'kill')
      expect(await pty.handlers['pty.kill']({ sessionId: 'late', spawnId: 'one' })).toMatchObject({
        ok: true
      })
    else pty.disposeAll()
    release()
    await failed
    expect(spawnPty).not.toHaveBeenCalled()
    expect(releasePermit).toHaveBeenCalledTimes(1)
    expect(pty.hasTaskWork('t')).toBe(false)
    pty.disposeAll()
  }
)

describe('warm hook origin (whose hook is a warm agent’s)', () => {
  const HOOK_CTX = JSON.stringify({ v: 1, agentId: 'claude-code', taskId: 'boot-task' })
  async function warmUp(warmId = 'warm:1') {
    const { ctx } = makeCtx()
    const child = controlledPty(9101)
    const spawnPty = vi.fn((() => child.proc) as typeof nodePty.spawn)
    const pty = createPtyHandlers(ctx, undefined, { spawnPty })
    await pty.handlers['pty.warmSpawn']({
      projectId: 'p1',
      warmId,
      command: 'cat',
      cwd: process.cwd(),
      env: { SLAYZONE_AGENT_HOOK_CONTEXT: HOOK_CTX }
    })
    return { pty, child, spawnPty }
  }
  const hook = (over: { warmId?: string; taskId?: string } = {}) => ({
    warmId: 'warm:1',
    taskId: 'boot-task',
    ...over
  })

  it('stamps the warm process id into the agent’s hook context', async () => {
    const { pty, spawnPty } = await warmUp()
    try {
      const env = (spawnPty.mock.calls[0]![2] as { env: Record<string, string> }).env
      expect(JSON.parse(env.SLAYZONE_AGENT_HOOK_CONTEXT!)).toMatchObject({
        taskId: 'boot-task',
        warmId: 'warm:1'
      })
    } finally {
      pty.disposeAll()
    }
  })

  it('a live unadopted warm agent (e.g. one that outlived a hub restart) is warm', async () => {
    const { pty } = await warmUp()
    try {
      expect(pty.warmHookOrigin(hook())).toBe('warm:1')
      // Another task id, or another process, is not.
      expect(pty.warmHookOrigin(hook({ taskId: 'someone-else' }))).toBeNull()
      expect(pty.warmHookOrigin(hook({ warmId: 'warm:2' }))).toBeNull()
    } finally {
      pty.disposeAll()
    }
  })

  it('a killed warm agent stays warm for its SessionEnd, which fires after the kill', async () => {
    const { pty, child } = await warmUp()
    const killed = Promise.resolve(pty.handlers['pty.warmKill']({ warmId: 'warm:1' }))
    child.exit()
    await killed
    expect(pty.warmHookOrigin(hook())).toBe('warm:1')
  })

  it('an adopted one is its task’s: not warm, also after it exits', async () => {
    const { pty, child } = await warmUp()
    await pty.handlers['pty.warmAdopt']({ warmId: 'warm:1', sessionId: 'task:tab' })
    expect(pty.warmHookOrigin(hook())).toBeNull()
    child.exit()
    expect(pty.warmHookOrigin(hook())).toBeNull()
  })

  it('computer shutdown (host restart): warm agents killed by dispose stay warm for their last hooks', async () => {
    const { pty } = await warmUp()
    pty.disposeAll()
    expect(pty.warmHookOrigin(hook())).toBe('warm:1')
  })
})

describe('pty.write batches', () => {
  it('applies a batch in order, each write once by its own id', async () => {
    const { ctx, notifies } = makeCtx()
    const child = controlledPty(9981)
    const pty = createPtyHandlers(ctx, undefined, {
      spawnPty: (() => child.proc) as typeof nodePty.spawn
    })
    await pty.handlers['pty.spawn']({ sessionId: 'b1', command: 'cat', cwd: process.cwd() })
    expect(
      await pty.handlers['pty.write']({
        sessionId: 'b1',
        data: 'ls',
        writeId: 'w1',
        more: [{ data: ' -la', writeId: 'w2' }, { data: '\r', writeId: 'w3' }, { data: 'raw' }]
      })
    ).toEqual({ ok: true })
    // A late copy of w2 (a direct write retried through the hub) is not applied again.
    await pty.handlers['pty.write']({ sessionId: 'b1', data: ' -la', writeId: 'w2' })
    const written = (child.proc.write as unknown as { mock: { calls: string[][] } }).mock.calls.map(
      (c) => c[0]
    )
    expect(written).toEqual(['ls', ' -la', '\r', 'raw'])
    // The submit Enter inside the batch was seen as one (input facts reported).
    const submits = notifies.filter(
      (n) => n.method === 'event' && (n.params.payload as { submitted?: unknown })?.submitted
    )
    expect(submits).toHaveLength(1)
    child.exit()
    pty.disposeAll()
  })
})

describe('pty output merging', () => {
  async function start() {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] })
    const { ctx, notifies } = makeCtx()
    const child = controlledPty(9971)
    const pty = createPtyHandlers(ctx, undefined, {
      spawnPty: (() => child.proc) as typeof nodePty.spawn
    })
    await pty.handlers['pty.spawn']({ sessionId: 'm1', command: 'cat', cwd: process.cwd() })
    return { pty, child, notifies }
  }
  afterEach(() => {
    vi.useRealTimers()
  })

  it('the first chunk after a quiet spell goes at once; a burst goes as one frame per window', async () => {
    const { pty, child, notifies } = await start()
    child.emit('a')
    expect(dataParams(notifies)).toEqual([{ seq: 0, data: 'a' }])
    child.emit('b')
    child.emit('c')
    vi.advanceTimersByTime(2)
    child.emit('d')
    expect(dataParams(notifies)).toHaveLength(1)
    vi.advanceTimersByTime(PTY_OUTPUT_MERGE_MS)
    expect(dataParams(notifies)).toEqual([
      { seq: 0, data: 'a' },
      { seq: 1, data: 'bcd' }
    ])
    // The buffer holds the same frames under the same seqs (byte-identical contract).
    const since = pty.handlers['pty.getBufferSince']({ sessionId: 'm1', seq: -1 }) as {
      frames: Array<{ seq: number; data: string }>
    }
    expect(since.frames).toEqual([
      { seq: 0, data: 'a' },
      { seq: 1, data: 'bcd' }
    ])
    // Quiet again: the next chunk is not delayed.
    vi.advanceTimersByTime(PTY_OUTPUT_MERGE_MS)
    child.emit('e')
    expect(dataParams(notifies).at(-1)).toEqual({ seq: 2, data: 'e' })
    child.exit()
    pty.disposeAll()
  })

  it('a burst past the size cap goes at once', async () => {
    const { pty, child, notifies } = await start()
    child.emit('a')
    const big = 'x'.repeat(PTY_OUTPUT_MERGE_MAX_CHARS)
    child.emit(big)
    expect(dataParams(notifies).map((d) => d.data)).toEqual(['a', big])
    child.exit()
    pty.disposeAll()
  })

  it('reads and the exit see output still being merged', async () => {
    const { pty, child, notifies } = await start()
    child.emit('a')
    child.emit('b')
    const since = pty.handlers['pty.getBufferSince']({ sessionId: 'm1', seq: 0 }) as {
      frames: Array<{ seq: number; data: string }>
    }
    expect(since.frames).toEqual([{ seq: 1, data: 'b' }])
    child.emit('c')
    child.exit()
    expect(
      notifies
        .filter((n) => n.method === 'pty.data' || n.method === 'pty.exit')
        .map((n) => (n.method === 'pty.exit' ? 'exit' : n.params.data))
    ).toEqual(['a', 'b', 'c', 'exit'])
    pty.disposeAll()
  })
})
