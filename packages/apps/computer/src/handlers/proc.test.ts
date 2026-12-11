import { type ChildProcess, spawn } from 'node:child_process'
import { EventEmitter } from 'node:events'
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { delimiter, join } from 'node:path'
import { PassThrough } from 'node:stream'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ComputerConfig } from '../config'
import { ComputerTransportErrorCodes, RpcError } from '@slayzone/computer-transport/shared'
import { createSpawnAdmission } from '../spawn-admission'
import { createProcHandlers, ProcMethods, ProcNotifications } from './proc'
import type { ComputerDialer } from './types'

interface Notify {
  method: string
  params: Record<string, unknown>
}

function makeCtx(
  roots: string[],
  { online = true, config: extra = {} }: { online?: boolean; config?: Partial<ComputerConfig> } = {}
) {
  const notifies: Notify[] = []
  const waiters = new Set<() => void>()
  const dialer: ComputerDialer = {
    notify: (method, params) => {
      notifies.push({ method, params: (params ?? {}) as Record<string, unknown> })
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
    allowedRoots: roots,
    capabilities: ['proc'],
    ...extra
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

function dataFor(notifies: Notify[], id: string, stream: 'stdout' | 'stderr'): string {
  return notifies
    .filter(
      (n) =>
        n.method === ProcNotifications.procData &&
        n.params.sessionId === id &&
        n.params.stream === stream
    )
    .map((n) => n.params.data as string)
    .join('')
}

function exitFor(notifies: Notify[], id: string): Record<string, unknown> | undefined {
  return notifies.find((n) => n.method === ProcNotifications.procExit && n.params.sessionId === id)
    ?.params
}

let dir: string
let roots: string[]

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'computer-proc-'))
  roots = [realpathSync(tmpdir())]
})

afterEach(() => {
  rmSync(dir, { recursive: true, force: true })
})

it('task erasure stops its processes and clears buffers while preserving another task', async () => {
  const { ctx } = makeCtx(roots)
  const proc = createProcHandlers(ctx)
  try {
    for (const id of ['alice', 'bob'])
      await proc.handlers[ProcMethods.procSpawn]({
        sessionId: id,
        taskId: id,
        command: process.execPath,
        args: ['-e', 'setInterval(()=>{},1000)'],
        cwd: dir
      })
    await proc.stopTask('alice')
    const result = (await proc.handlers[ProcMethods.procList]({})) as {
      sessions: Array<{ sessionId: string }>
    }
    expect(result.sessions.map((s) => s.sessionId)).toEqual(['bob'])
  } finally {
    proc.disposeAll()
  }
})

it('chat bridge fences output holds by generation and keeps physical stop independent of pipe drain', async () => {
  const { notifies, until, ctx } = makeCtx(roots)
  const proc = createProcHandlers(ctx)
  const id = 'flow-control',
    attempt = 'current-attempt'
  try {
    await proc.handlers[ProcMethods.procSpawn]({
      sessionId: id,
      spawnId: attempt,
      command: process.execPath,
      args: [
        '-e',
        "process.stdout.write('one'); setTimeout(() => process.stdout.write('two'), 50); setInterval(() => {}, 1000)"
      ],
      cwd: dir,
      env: { ELECTRON_RUN_AS_NODE: '1' }
    })
    await until(() => dataFor(notifies, id, 'stdout') === 'one')
    proc.setOutputPaused(id, attempt, true)
    await new Promise((resolve) => setTimeout(resolve, 120))
    proc.setOutputPaused(id, 'stale-attempt', false)
    await new Promise((resolve) => setImmediate(resolve))
    expect(dataFor(notifies, id, 'stdout')).toBe('one')
    const stopped = new Promise<void>((resolve) => proc.onPhysicalExit(id, attempt, resolve))
    expect(
      await proc.handlers[ProcMethods.procKill]({ sessionId: id, spawnId: attempt })
    ).toMatchObject({ clean: true })
    await stopped
    // Node may auto-drain stdio after native exit. When the exit notification
    // arrives, every tail byte must already have reached the bridge.
    if (exitFor(notifies, id)) expect(dataFor(notifies, id, 'stdout')).toBe('onetwo')
    proc.setOutputPaused(id, attempt, false)
    await until(() => exitFor(notifies, id) !== undefined)
    expect(dataFor(notifies, id, 'stdout')).toBe('onetwo')
  } finally {
    proc.setOutputPaused(id, attempt, false)
    proc.disposeAll()
  }
})

describe('createProcHandlers — proc.spawn streaming', () => {
  it('streams stdout then emits proc.exit(0) for a short-lived command', async () => {
    const { notifies, ctx } = makeCtx(roots)
    const proc = createProcHandlers(ctx)
    const id = 'p1'
    const res = (await proc.handlers[ProcMethods.procSpawn]({
      sessionId: id,
      command: 'sh',
      args: ['-c', 'printf hello']
    })) as { pid: number | null }
    expect(res.pid).toBeGreaterThan(0)

    await waitFor(() => exitFor(notifies, id) !== undefined)
    expect(dataFor(notifies, id, 'stdout')).toBe('hello')
    expect(exitFor(notifies, id)).toMatchObject({ exitCode: 0, signal: null })
    proc.disposeAll()
  })

  it('sanitizes the inherited process.env base: strips SlayZone infra/secret, keeps PATH', async () => {
    // A computer-hosted background process must not inherit the computer's own
    // SlayZone infra/secret env (it would leak creds + confuse any nested slay).
    // User env (PATH) survives.
    const saved: Record<string, string | undefined> = {}
    const inject: Record<string, string> = {
      SLAYZONE_HUB_TOKEN: 'inherited-secret',
      SLAYZONE_HUB_ADDRESS: 'hub.example:8443',
      SLAYZONE_FUTURE_UNLISTED: 'fail-closed',
      ELECTRON_RUN_AS_NODE: '1'
    }
    for (const [k, v] of Object.entries(inject)) {
      saved[k] = process.env[k]
      process.env[k] = v
    }
    try {
      const { notifies, ctx } = makeCtx(roots)
      const proc = createProcHandlers(ctx)
      const id = 'p-sanitize'
      await proc.handlers[ProcMethods.procSpawn]({
        sessionId: id,
        command: 'sh',
        args: [
          '-c',
          'echo TOK=[$SLAYZONE_HUB_TOKEN]; echo ADDR=[$SLAYZONE_HUB_ADDRESS]; ' +
            'echo FUT=[$SLAYZONE_FUTURE_UNLISTED]; echo ERAN=[$ELECTRON_RUN_AS_NODE]; ' +
            'echo PATHSET=[${PATH:+yes}]'
        ]
      })
      await waitFor(() => exitFor(notifies, id) !== undefined)
      const out = dataFor(notifies, id, 'stdout')
      expect(out).toContain('TOK=[]')
      expect(out).toContain('ADDR=[]')
      expect(out).toContain('FUT=[]')
      expect(out).toContain('ERAN=[]')
      expect(out).toContain('PATHSET=[yes]')
      proc.disposeAll()
    } finally {
      for (const [k, v] of Object.entries(saved)) {
        if (v === undefined) delete process.env[k]
        else process.env[k] = v
      }
    }
  })

  it('captures stderr separately from stdout', async () => {
    const { notifies, ctx } = makeCtx(roots)
    const proc = createProcHandlers(ctx)
    const id = 'p-err'
    await proc.handlers[ProcMethods.procSpawn]({
      sessionId: id,
      command: 'sh',
      args: ['-c', 'printf out; printf err 1>&2']
    })
    await waitFor(() => exitFor(notifies, id) !== undefined)
    expect(dataFor(notifies, id, 'stdout')).toBe('out')
    expect(dataFor(notifies, id, 'stderr')).toBe('err')
    proc.disposeAll()
  })

  it('propagates a non-zero exit code', async () => {
    const { notifies, ctx } = makeCtx(roots)
    const proc = createProcHandlers(ctx)
    const id = 'p-fail'
    await proc.handlers[ProcMethods.procSpawn]({
      sessionId: id,
      command: 'sh',
      args: ['-c', 'exit 3']
    })
    await waitFor(() => exitFor(notifies, id) !== undefined)
    expect(exitFor(notifies, id)).toMatchObject({ exitCode: 3 })
    proc.disposeAll()
  })

  it('refuses a missing binary up front, saying which — no process, no exit', async () => {
    const { notifies, ctx } = makeCtx(roots)
    const proc = createProcHandlers(ctx)
    const id = 'p-enoent'
    const err = await Promise.resolve()
      .then(() =>
        proc.handlers[ProcMethods.procSpawn]({
          sessionId: id,
          command: 'definitely-not-a-real-binary-xyz'
        })
      )
      .then(
        () => null,
        (e: unknown) => e
      )
    expect(err).toBeInstanceOf(RpcError)
    expect((err as RpcError).code).toBe(ComputerTransportErrorCodes.refusedByComputer)
    expect((err as RpcError).message).toContain('definitely-not-a-real-binary-xyz')
    expect((err as RpcError).data).toMatchObject({
      reason: 'binary-not-found',
      binary: 'definitely-not-a-real-binary-xyz'
    })
    await new Promise((r) => setTimeout(r, 100))
    expect(exitFor(notifies, id)).toBeUndefined()
    proc.disposeAll()
  })

  it('refuses a working folder that no longer exists, naming it — not as a missing binary', async () => {
    // Node reports a missing cwd as `spawn <cmd> ENOENT`, which read as "not installed".
    const { notifies, ctx } = makeCtx(roots)
    const proc = createProcHandlers(ctx)
    const id = 'p-cwd-gone'
    const gone = join(realpathSync(roots[0]!), 'deleted-worktree')
    const err = await Promise.resolve()
      .then(() => proc.handlers[ProcMethods.procSpawn]({ sessionId: id, command: 'sh', cwd: gone }))
      .then(
        () => null,
        (e: unknown) => e
      )
    expect(err).toBeInstanceOf(RpcError)
    expect((err as RpcError).code).toBe(ComputerTransportErrorCodes.refusedByComputer)
    expect((err as RpcError).data).toMatchObject({ reason: 'cwd-missing', path: gone })
    expect((err as RpcError).message).toContain(gone)
    await new Promise((r) => setTimeout(r, 50))
    expect(exitFor(notifies, id)).toBeUndefined()
    proc.disposeAll()
  })

  it('a shell spawn is not pre-resolved (the shell reports its own 127)', async () => {
    const { notifies, ctx } = makeCtx(roots)
    const proc = createProcHandlers(ctx)
    const id = 'p-shell-missing'
    await proc.handlers[ProcMethods.procSpawn]({
      sessionId: id,
      command: 'definitely-not-a-real-binary-xyz',
      shell: true
    })
    await waitFor(() => exitFor(notifies, id) !== undefined)
    expect(exitFor(notifies, id)?.exitCode).not.toBe(0)
    proc.disposeAll()
  })

  // A multi-byte character split across two stdout reads must not become U+FFFD:
  // each chunk used to be decoded on its own (`d.toString()`).
  it('keeps a UTF-8 character split across two output chunks intact', async () => {
    const { notifies, ctx } = makeCtx(roots)
    const proc = createProcHandlers(ctx)
    const id = 'p-utf8'
    await proc.handlers[ProcMethods.procSpawn]({
      sessionId: id,
      command: 'sh',
      args: [
        '-c',
        "printf 'h\\303'; sleep 0.2; printf '\\251llo'; printf '\\360\\237'; sleep 0.2; printf '\\230\\200'; " +
          "printf 'w\\303' 1>&2; sleep 0.2; printf '\\266rd' 1>&2"
      ]
    })
    await waitFor(() => exitFor(notifies, id) !== undefined)
    const chunks = notifies
      .filter((n) => n.method === ProcNotifications.procData && n.params.sessionId === id)
      .map((n) => n.params.data as string)
    expect(chunks.some((c) => c.includes('\uFFFD'))).toBe(false)
    expect(chunks.some((c) => c === '')).toBe(false)
    expect(dataFor(notifies, id, 'stdout')).toBe('héllo😀')
    expect(dataFor(notifies, id, 'stderr')).toBe('wörd')
    proc.disposeAll()
  })

  it('tags every frame with the spawn attempt that produced it', async () => {
    const { notifies, ctx } = makeCtx(roots)
    const proc = createProcHandlers(ctx)
    const id = 'p-tagged'
    await proc.handlers[ProcMethods.procSpawn]({
      sessionId: id,
      spawnId: 'attempt-7',
      command: 'sh',
      args: ['-c', 'printf out; printf err 1>&2']
    })
    await waitFor(() => exitFor(notifies, id) !== undefined)
    const frames = notifies.filter((n) => n.params.sessionId === id)
    expect(frames.length).toBeGreaterThan(1)
    for (const f of frames) expect(f.params.spawnId).toBe('attempt-7')
    proc.disposeAll()
  })
})

describe('createProcHandlers — proc.write confirms delivery', () => {
  async function catProc(spawnId = 'attempt-1') {
    const made = makeCtx(roots)
    const proc = createProcHandlers(made.ctx)
    await proc.handlers[ProcMethods.procSpawn]({
      sessionId: 'w',
      spawnId,
      command: 'cat'
    })
    return { ...made, proc }
  }

  const reject = (p: () => unknown): Promise<unknown> =>
    Promise.resolve()
      .then(p)
      .then(
        () => null,
        (e: unknown) => e
      )

  it('acks a write only once it reached the process', async () => {
    const { notifies, proc } = await catProc()
    const res = await proc.handlers[ProcMethods.procWrite]({
      sessionId: 'w',
      spawnId: 'attempt-1',
      data: 'hello\n'
    })
    expect(res).toEqual({ ok: true, delivered: true })
    await waitFor(() => dataFor(notifies, 'w', 'stdout') === 'hello\n')
    proc.disposeAll()
  })

  it('refuses a write to a session it does not know', async () => {
    const { ctx } = makeCtx(roots)
    const proc = createProcHandlers(ctx)
    const err = await reject(() =>
      proc.handlers[ProcMethods.procWrite]({ sessionId: 'ghost', data: 'x' })
    )
    expect(err).toBeInstanceOf(RpcError)
    expect((err as RpcError).code).toBe(ComputerTransportErrorCodes.refusedByComputer)
    expect((err as RpcError).data).toMatchObject({ reason: 'unknown-session' })
    proc.disposeAll()
  })

  it('refuses a write meant for a replaced process', async () => {
    const { notifies, proc } = await catProc('attempt-2')
    const err = await reject(() =>
      proc.handlers[ProcMethods.procWrite]({ sessionId: 'w', spawnId: 'attempt-1', data: 'x\n' })
    )
    expect((err as RpcError).data).toMatchObject({ reason: 'stale-spawn' })
    await new Promise((r) => setTimeout(r, 100))
    expect(dataFor(notifies, 'w', 'stdout')).toBe('')
    proc.disposeAll()
  })

  it('writes a retried write (same writeId) once', async () => {
    const { notifies, proc } = await catProc()
    const write = { sessionId: 'w', spawnId: 'attempt-1', writeId: 'msg-1', data: 'once\n' }
    expect(await proc.handlers[ProcMethods.procWrite](write)).toEqual({ ok: true, delivered: true })
    expect(await proc.handlers[ProcMethods.procWrite](write)).toEqual({
      ok: true,
      delivered: true,
      duplicate: true
    })
    await waitFor(() => dataFor(notifies, 'w', 'stdout') === 'once\n')
    await new Promise((r) => setTimeout(r, 100))
    expect(dataFor(notifies, 'w', 'stdout')).toBe('once\n')
    proc.disposeAll()
  })

  it('a write to a process that closed its stdin fails instead of crashing', async () => {
    const { ctx } = makeCtx(roots)
    const proc = createProcHandlers(ctx)
    await proc.handlers[ProcMethods.procSpawn]({
      sessionId: 'closed',
      command: 'sh',
      args: ['-c', 'exec 0<&-; sleep 2']
    })
    await new Promise((r) => setTimeout(r, 150))
    const big = 'x'.repeat(256 * 1024)
    const err = await reject(() =>
      proc.handlers[ProcMethods.procWrite]({ sessionId: 'closed', data: big })
    )
    expect(err).toBeTruthy()
    // A second write after the pipe broke is refused too, never thrown at the process.
    const again = await reject(() =>
      proc.handlers[ProcMethods.procWrite]({ sessionId: 'closed', data: 'y' })
    )
    expect(again).toBeTruthy()
    proc.disposeAll()
  })

  it('a kill meant for a replaced process leaves the new one running', async () => {
    const { notifies, proc } = await catProc('attempt-2')
    await proc.handlers[ProcMethods.procKill]({ sessionId: 'w', spawnId: 'attempt-1' })
    await new Promise((r) => setTimeout(r, 150))
    expect(exitFor(notifies, 'w')).toBeUndefined()
    await proc.handlers[ProcMethods.procWrite]({
      sessionId: 'w',
      spawnId: 'attempt-2',
      data: 'ok\n'
    })
    await waitFor(() => dataFor(notifies, 'w', 'stdout') === 'ok\n')
    proc.disposeAll()
  })
})

describe('createProcHandlers — agent-start admission', () => {
  /** A child process whose output the test produces, synchronously. */
  function controlledChild() {
    const child = Object.assign(new EventEmitter(), {
      pid: undefined,
      stdin: new PassThrough(),
      stdout: new EventEmitter(),
      stderr: new EventEmitter(),
      kill: () => true
    })
    return {
      child: child as unknown as ChildProcess,
      print: (data: string) => child.stdout.emit('data', Buffer.from(data))
    }
  }

  it('a spawn with an admission lane waits for a free start slot', async () => {
    const { notifies, ctx } = makeCtx(roots)
    const admission = createSpawnAdmission({ concurrency: 1, startCapMs: 10_000 })
    const first = controlledChild()
    const second = controlledChild()
    const spawnProcess = vi
      .fn()
      .mockReturnValueOnce(first.child)
      .mockReturnValueOnce(second.child) as unknown as typeof spawn
    const proc = createProcHandlers(ctx, undefined, { admission, spawnProcess })
    try {
      await proc.handlers[ProcMethods.procSpawn]({
        sessionId: 'a1',
        command: 'sh',
        admission: 'background'
      })
      let secondDone = false
      const secondReply = Promise.resolve(
        proc.handlers[ProcMethods.procSpawn]({
          sessionId: 'a2',
          command: 'sh',
          admission: 'background'
        })
      ).then(() => {
        secondDone = true
      })
      await new Promise((r) => setImmediate(r))
      // The first start holds the only slot until it prints: the second waits, unstarted.
      expect(secondDone).toBe(false)
      expect(spawnProcess).toHaveBeenCalledTimes(1)
      first.print('up')
      await secondReply
      expect(spawnProcess).toHaveBeenCalledTimes(2)
      second.print('two')
      expect(dataFor(notifies, 'a1', 'stdout')).toBe('up')
      expect(dataFor(notifies, 'a2', 'stdout')).toBe('two')
    } finally {
      proc.disposeAll()
    }
  })

  // The hub restores every chat that ran at shutdown in the background lane; the
  // one the user opens meanwhile must not wait its FIFO turn.
  it('prioritize moves a queued chat agent start to the front', async () => {
    const { ctx } = makeCtx(roots)
    const admission = createSpawnAdmission({ concurrency: 1, startCapMs: 10_000 })
    const children = [controlledChild(), controlledChild(), controlledChild()]
    const started: string[] = []
    let next = 0
    const spawnProcess = vi.fn(() => children[next++].child) as unknown as typeof spawn
    const proc = createProcHandlers(ctx, undefined, { admission, spawnProcess })
    const spawnOf = (sessionId: string) =>
      Promise.resolve(
        proc.handlers[ProcMethods.procSpawn]({ sessionId, command: 'sh', admission: 'background' })
      ).then(() => started.push(sessionId))
    try {
      await spawnOf('b1')
      const queued = [spawnOf('b2'), spawnOf('b3')]
      await new Promise((r) => setImmediate(r))
      expect(await proc.handlers[ProcMethods.procPrioritize]({ sessionId: 'b3' })).toEqual({
        ok: true,
        queued: true
      })
      children[0].print('up')
      await new Promise((r) => setImmediate(r))
      expect(started).toEqual(['b1', 'b3'])
      children[1].print('up')
      await Promise.all(queued)
      expect(started).toEqual(['b1', 'b3', 'b2'])
      // Already started: nothing to move.
      expect(await proc.handlers[ProcMethods.procPrioritize]({ sessionId: 'b3' })).toEqual({
        ok: true,
        queued: false
      })
    } finally {
      proc.disposeAll()
    }
  })

  it('a spawn with an admission lane waits for a free start slot (real processes)', async () => {
    const { notifies, until, ctx } = makeCtx(roots)
    const admission = createSpawnAdmission({ concurrency: 1, startCapMs: 60_000 })
    const proc = createProcHandlers(ctx, undefined, { admission })
    try {
      // `cat` prints nothing until written to, so it holds the slot until the test says.
      await proc.handlers[ProcMethods.procSpawn]({
        sessionId: 'a1',
        command: 'cat',
        admission: 'background'
      })
      let secondDone = false
      const secondReply = Promise.resolve(
        proc.handlers[ProcMethods.procSpawn]({
          sessionId: 'a2',
          command: 'sh',
          args: ['-c', 'printf two; exec cat'],
          admission: 'background'
        })
      ).then(() => {
        secondDone = true
      })
      // Every microtask settled: nothing but the slot holds it back.
      await new Promise((r) => setImmediate(r))
      expect(secondDone).toBe(false)
      await proc.handlers[ProcMethods.procWrite]({ sessionId: 'a1', data: 'up' })
      await until(() => dataFor(notifies, 'a1', 'stdout') === 'up')
      await secondReply
      await until(() => dataFor(notifies, 'a2', 'stdout') === 'two')
    } finally {
      proc.disposeAll()
    }
  })
})

describe('createProcHandlers — env + cwd', () => {
  it('runs in the supplied cwd (inside an allowed root)', async () => {
    const { notifies, ctx } = makeCtx(roots)
    const proc = createProcHandlers(ctx)
    const id = 'p-cwd'
    await proc.handlers[ProcMethods.procSpawn]({
      sessionId: id,
      command: 'pwd',
      cwd: realpathSync(dir)
    })
    await waitFor(() => exitFor(notifies, id) !== undefined)
    expect(dataFor(notifies, id, 'stdout').trim()).toBe(realpathSync(dir))
    proc.disposeAll()
  })

  it('merges env overrides over the inherited environment', async () => {
    const { notifies, ctx } = makeCtx(roots)
    const proc = createProcHandlers(ctx)
    const id = 'p-env'
    await proc.handlers[ProcMethods.procSpawn]({
      sessionId: id,
      command: 'sh',
      args: ['-c', 'printf "%s" "$COMPUTER_TEST_VAR"'],
      env: { COMPUTER_TEST_VAR: 'injected' }
    })
    await waitFor(() => exitFor(notifies, id) !== undefined)
    expect(dataFor(notifies, id, 'stdout')).toBe('injected')
    proc.disposeAll()
  })
})

describe('createProcHandlers — binOverrideDir', () => {
  it('a binary in the override dir shadows the same name further down PATH', async () => {
    // The e2e fake `claude` relies on this: the computer resolves an agent's bare
    // command name on its own PATH, whose login-shell entries come first.
    const shadowed = join(dir, 'path-bin')
    const override = join(dir, 'override-bin')
    mkdirSync(shadowed)
    mkdirSync(override)
    writeFileSync(join(shadowed, 'slz-probe'), '#!/bin/sh\necho REAL\n', { mode: 0o755 })
    writeFileSync(join(override, 'slz-probe'), '#!/bin/sh\necho FAKE\n', { mode: 0o755 })
    const savedPath = process.env.PATH
    process.env.PATH = [shadowed, savedPath].join(delimiter)
    try {
      const { notifies, ctx } = makeCtx(roots, { config: { binOverrideDir: override } })
      const proc = createProcHandlers(ctx)
      const id = 'p-override'
      await proc.handlers[ProcMethods.procSpawn]({ sessionId: id, command: 'slz-probe' })
      await waitFor(() => exitFor(notifies, id) !== undefined)
      expect(dataFor(notifies, id, 'stdout')).toBe('FAKE\n')
      proc.disposeAll()
    } finally {
      process.env.PATH = savedPath
    }
  })
})

describe('createProcHandlers — proc.kill', () => {
  it('kills a long-running process and emits a signalled exit', async () => {
    const { notifies, ctx } = makeCtx(roots)
    const proc = createProcHandlers(ctx)
    const id = 'p-kill'
    await proc.handlers[ProcMethods.procSpawn]({
      sessionId: id,
      command: 'sh',
      args: ['-c', 'sleep 30']
    })
    // Give the child a moment to be live before signalling.
    await new Promise((r) => setTimeout(r, 100))
    const res = await proc.handlers[ProcMethods.procKill]({ sessionId: id })
    expect(res).toEqual({ ok: true, clean: true })
    await waitFor(() => exitFor(notifies, id) !== undefined)
    const exit = exitFor(notifies, id)!
    // Killed by signal → exitCode null, signal populated.
    expect(exit.exitCode).toBeNull()
    expect(exit.signal).toBeTruthy()
    proc.disposeAll()
  })

  // A shell-wrapped spawn (`pnpm dev`) is a tree: the shell, and what it started.
  // Signalling only the shell left the rest running with the stdout pipe open, so
  // the exit never arrived and the dev server outlived its Stop. Seen on Linux,
  // where `sh` (dash) forks even a lone `sleep 30`; forced here with a background
  // child so it reproduces on every POSIX shell.
  it.skipIf(process.platform === 'win32')(
    'kills the whole process tree, and the exit arrives',
    async () => {
      const { notifies, ctx } = makeCtx(roots)
      const proc = createProcHandlers(ctx)
      const id = 'p-tree'
      await proc.handlers[ProcMethods.procSpawn]({
        sessionId: id,
        command: 'sh',
        args: ['-c', 'sleep 30 & echo $!; wait']
      })
      await waitFor(() => /^\d+\n/.test(dataFor(notifies, id, 'stdout')))
      const grandchild = Number(dataFor(notifies, id, 'stdout').trim())
      await proc.handlers[ProcMethods.procKill]({ sessionId: id })
      await waitFor(() => exitFor(notifies, id) !== undefined, 3000)
      expect(() => process.kill(grandchild, 0)).toThrow()
      proc.disposeAll()
    }
  )

  // Stop / Restart wait on this reply before marking stopped or spawning again: a
  // run that ignores SIGTERM must still be gone — port released — once it resolves,
  // or the restarted server gets EADDRINUSE (and the old one keeps running).
  it.skipIf(process.platform === 'win32')(
    'a child that ignores SIGTERM and holds a port: gone, port free, when kill resolves',
    async () => {
      const port = await new Promise<number>((resolve) => {
        const probe = createServer().listen(0, '127.0.0.1', () => {
          const p = (probe.address() as { port: number }).port
          probe.close(() => resolve(p))
        })
      })
      const { notifies, ctx } = makeCtx(roots)
      const proc = createProcHandlers(ctx)
      const id = 'p-stubborn'
      await proc.handlers[ProcMethods.procSpawn]({
        sessionId: id,
        command: process.execPath,
        args: [
          '-e',
          `process.on('SIGTERM',()=>{});require('net').createServer().listen(${port},'127.0.0.1',()=>console.log('up'));setInterval(()=>{},1000)`
        ],
        env: { ELECTRON_RUN_AS_NODE: '1' }
      })
      await waitFor(() => dataFor(notifies, id, 'stdout').includes('up'))
      await proc.handlers[ProcMethods.procKill]({ sessionId: id })
      const free = await new Promise<boolean>((resolve) => {
        const s = createServer()
        s.once('error', () => resolve(false))
        s.listen(port, '127.0.0.1', () => s.close(() => resolve(true)))
      })
      expect(free, 'the port is released once proc.kill resolves').toBe(true)
      await waitFor(() => exitFor(notifies, id) !== undefined, 3000)
      proc.disposeAll()
    },
    20_000
  )

  it('kill on an unknown id is a no-op that still acks ok', async () => {
    const { ctx } = makeCtx(roots)
    const proc = createProcHandlers(ctx)
    expect(await proc.handlers[ProcMethods.procKill]({ sessionId: 'ghost' })).toEqual({
      ok: true,
      clean: true
    })
    proc.disposeAll()
  })
})

describe('createProcHandlers — same-id replacement', () => {
  it('re-spawning an id kills the old process; the superseded one does not emit exit', async () => {
    const { notifies, ctx } = makeCtx(roots)
    const proc = createProcHandlers(ctx)
    const id = 'dup'
    await proc.handlers[ProcMethods.procSpawn]({
      sessionId: id,
      command: 'sh',
      args: ['-c', 'sleep 30']
    })
    await new Promise((r) => setTimeout(r, 50))
    // Replace under the same id (kills the first) with a short-lived command.
    await proc.handlers[ProcMethods.procSpawn]({
      sessionId: id,
      command: 'sh',
      args: ['-c', 'printf done']
    })
    await waitFor(() => exitFor(notifies, id) !== undefined)
    await new Promise((r) => setTimeout(r, 100))

    // Only the replacement's exit fires — the killed original was superseded.
    const exits = notifies.filter(
      (n) => n.method === ProcNotifications.procExit && n.params.sessionId === id
    )
    expect(exits.length).toBe(1)
    expect(dataFor(notifies, id, 'stdout')).toBe('done')
    proc.disposeAll()
  })
})

describe('createProcHandlers — allowedRoots guard + dispose', () => {
  it('rejects a cwd outside every allowed root before spawning', () => {
    const { ctx } = makeCtx([realpathSync(dir)])
    const proc = createProcHandlers(ctx)
    // procSpawn validates + guards synchronously, so it throws rather than
    // returning a rejected promise.
    expect(() =>
      proc.handlers[ProcMethods.procSpawn]({ sessionId: 'x', command: 'pwd', cwd: '/' })
    ).toThrow(/allowedRoots/)
    proc.disposeAll()
  })

  it('disposeAll kills every live process and suppresses their exit notifications', async () => {
    const { notifies, ctx } = makeCtx(roots)
    const proc = createProcHandlers(ctx)
    const r1 = (await proc.handlers[ProcMethods.procSpawn]({
      sessionId: 'd1',
      command: 'sh',
      args: ['-c', 'sleep 30']
    })) as { pid: number }
    const r2 = (await proc.handlers[ProcMethods.procSpawn]({
      sessionId: 'd2',
      command: 'sh',
      args: ['-c', 'sleep 30']
    })) as { pid: number }
    await new Promise((r) => setTimeout(r, 100))

    proc.disposeAll()

    // disposeAll kills then clears the map, so the async close handler's settle()
    // short-circuits (procs.get(id) !== child) — no proc.exit is emitted on
    // shutdown. Assert the processes are genuinely dead (process.kill(pid,0)
    // throws ESRCH once reaped) rather than looking for a notification.
    const isDead = (pid: number): boolean => {
      try {
        process.kill(pid, 0)
        return false
      } catch {
        return true
      }
    }
    await waitFor(() => isDead(r1.pid) && isDead(r2.pid))
    expect(
      notifies.filter(
        (n) =>
          n.method === ProcNotifications.procExit &&
          (n.params.sessionId === 'd1' || n.params.sessionId === 'd2')
      )
    ).toEqual([])
  })
})

// The proc twin of the pty handler's lifecycle rules (chat agents ride this path):
// a repeat of the same spawn attempt returns the running process, and exits are
// remembered so a hub that was away settles them with the real code.
describe('createProcHandlers — spawn attempts and tombstones', () => {
  type ListResult = {
    sessions: Array<{ sessionId: string; spawnId?: string; pid?: number; seq: number }>
    exited?: Array<{ sessionId: string; spawnId?: string; exitCode: number | null }>
  }

  it('a repeated spawn of the SAME attempt returns the running process', async () => {
    const { ctx } = makeCtx(roots)
    const proc = createProcHandlers(ctx)
    const params = { sessionId: 'p-dup', spawnId: 'attempt-1', command: 'sleep', args: ['30'] }

    const first = (await proc.handlers[ProcMethods.procSpawn](params)) as { pid: number }
    const again = (await proc.handlers[ProcMethods.procSpawn](params)) as { pid: number }

    expect(again.pid).toBe(first.pid)
    const listed = (await proc.handlers[ProcMethods.procList]({})) as ListResult
    expect(listed.sessions).toEqual([
      { sessionId: 'p-dup', spawnId: 'attempt-1', pid: first.pid, seq: -1 }
    ])
    proc.disposeAll()
  })

  it('an exit is remembered with its real code, and that attempt is never run twice', async () => {
    const { notifies, ctx } = makeCtx(roots)
    const proc = createProcHandlers(ctx)
    const params = {
      sessionId: 'p-once',
      spawnId: 'attempt-1',
      command: 'sh',
      args: ['-c', 'exit 5']
    }
    await proc.handlers[ProcMethods.procSpawn](params)
    await waitFor(() => exitFor(notifies, 'p-once') !== undefined)

    const listed = (await proc.handlers[ProcMethods.procList]({})) as ListResult
    expect(listed.exited).toMatchObject([
      { sessionId: 'p-once', spawnId: 'attempt-1', exitCode: 5 }
    ])
    await expect(
      Promise.resolve().then(() => proc.handlers[ProcMethods.procSpawn](params))
    ).rejects.toThrow(/already ran/)
    proc.disposeAll()
  })

  it('an exit the hub could not receive keeps its stdout for replay', async () => {
    const { ctx } = makeCtx(roots, { online: false })
    const proc = createProcHandlers(ctx)
    await proc.handlers[ProcMethods.procSpawn]({
      sessionId: 'p-offline',
      spawnId: 'attempt-1',
      command: 'sh',
      args: ['-c', 'printf "last words"']
    })
    await waitFor(
      () => ((proc.handlers[ProcMethods.procList]({}) as ListResult).exited ?? []).length > 0
    )

    const replay = (await proc.handlers[ProcMethods.procGetBufferSince]({
      sessionId: 'p-offline',
      seq: -1
    })) as { frames: Array<{ data: string }> }
    expect(replay.frames.map((f) => f.data).join('')).toBe('last words')
    proc.disposeAll()
  })
})

// A chat agent used to fall back to the first allowed root (usually $HOME) —
// silently running in the wrong tree. It must be refused like a terminal agent.
describe('proc.spawn for a project this computer has no folder for', () => {
  it('is refused with project_not_placed instead of starting in an allowed root', async () => {
    const { ctx } = makeCtx(roots)
    const proc = createProcHandlers(ctx, () => ({ get: () => null }))
    let err: unknown = null
    try {
      await proc.handlers[ProcMethods.procSpawn]({
        sessionId: 'p-np',
        command: 'sh',
        args: ['-c', 'true'],
        projectId: 'p-x'
      })
    } catch (e) {
      err = e
    }
    expect(err).toBeInstanceOf(RpcError)
    expect((err as RpcError).code).toBe(ComputerTransportErrorCodes.projectNotPlaced)
    proc.disposeAll()
  })

  it('a spawn with no project and no folder still starts in the first allowed root', async () => {
    const { notifies, ctx } = makeCtx(roots)
    const proc = createProcHandlers(ctx, () => ({ get: () => null }))
    await proc.handlers[ProcMethods.procSpawn]({
      sessionId: 'p-root',
      command: 'sh',
      args: ['-c', 'pwd']
    })
    await waitFor(() => exitFor(notifies, 'p-root') !== undefined)
    expect(realpathSync(dataFor(notifies, 'p-root', 'stdout').trim())).toBe(realpathSync(roots[0]))
    proc.disposeAll()
  })
})

// Final review M5: proc leaders are spawned detached, so a computer that is
// SIGKILLed or crashes leaves `pnpm dev` running — the row reads stopped with no
// Stop, and the next Start hits "address in use". Each spawned group is written to
// a ledger under the computer's state dir; the next session host reaps the groups
// a dead host left behind. A live host's groups, and a pid reused by an unrelated
// process, are never touched.
function groupAlive(pgid: number): boolean {
  try {
    process.kill(-pgid, 0)
    return true
  } catch (err) {
    return (err as NodeJS.ErrnoException).code === 'EPERM'
  }
}

describe.skipIf(process.platform === 'win32')('M5: groups orphaned by a crashed computer', () => {
  it('the next host reaps a dead host group, never a live host group', async () => {
    const ledger = join(dir, 'computer-runtime', 'proc-groups.json')
    const { ctx } = makeCtx(roots)
    // The crashed host: same ledger, an owner identity that is no longer running.
    const dead = createProcHandlers(ctx, undefined, {
      groupLedgerPath: ledger,
      ledgerOwner: { pid: process.pid, startedAt: 'a host that crashed' }
    })
    const live = createProcHandlers(ctx, undefined, { groupLedgerPath: ledger })
    await dead.orphansReaped
    await live.orphansReaped
    const orphan = (await dead.handlers[ProcMethods.procSpawn]({
      sessionId: 'orphan',
      command: 'sh',
      args: ['-c', 'sleep 30 & wait']
    })) as { pid: number }
    const kept = (await live.handlers[ProcMethods.procSpawn]({
      sessionId: 'kept',
      command: 'sleep',
      args: ['30']
    })) as { pid: number }
    await dead.groupsRecorded()
    await live.groupsRecorded()

    const next = createProcHandlers(makeCtx(roots).ctx, undefined, { groupLedgerPath: ledger })
    await next.orphansReaped

    await waitFor(() => !groupAlive(orphan.pid))
    expect(groupAlive(kept.pid)).toBe(true)
    live.disposeAll()
    next.disposeAll()
  })

  it('a recorded pid now running something else is left alone', async () => {
    const ledger = join(dir, 'computer-runtime', 'proc-groups.json')
    const stranger = spawn('sleep', ['30'], { detached: true, stdio: 'ignore' })
    mkdirSync(join(dir, 'computer-runtime'), { recursive: true })
    writeFileSync(
      ledger,
      JSON.stringify({
        groups: [
          {
            pgid: stranger.pid,
            startedAt: 'Thu Jan  1 00:00:00 1970',
            owner: { pid: process.pid, startedAt: 'a host that crashed' }
          }
        ]
      })
    )
    const next = createProcHandlers(makeCtx(roots).ctx, undefined, { groupLedgerPath: ledger })
    await next.orphansReaped
    expect(groupAlive(stranger.pid!)).toBe(true)
    process.kill(-stranger.pid!, 'SIGKILL')
    next.disposeAll()
  })
})

it.each(['kill', 'dispose'] as const)(
  'late task authority cannot spawn after %s',
  async (ending) => {
    const { ctx } = makeCtx(roots)
    let release!: () => void
    const pending = new Promise<void>((resolve) => {
      release = resolve
    })
    const spawnProcess = vi.fn()
    const releasePermit = vi.fn()
    const proc = createProcHandlers(ctx, undefined, {
      spawnProcess,
      taskAdmission: {
        acquire: async () => {
          await pending
          return { assert() {}, release: releasePermit }
        }
      }
    })
    const work = Promise.resolve(
      proc.handlers[ProcMethods.procSpawn]({
        sessionId: 'late',
        spawnId: 'one',
        taskId: 't',
        command: process.execPath,
        cwd: dir
      })
    )
    const failed = expect(work).rejects.toThrow(/cancelled|disposed/)
    expect(proc.hasTaskWork('t')).toBe(true)
    if (ending === 'kill')
      expect(
        await proc.handlers[ProcMethods.procKill]({ sessionId: 'late', spawnId: 'one' })
      ).toMatchObject({ clean: true })
    else proc.disposeAll()
    release()
    await failed
    expect(spawnProcess).not.toHaveBeenCalled()
    expect(releasePermit).toHaveBeenCalledTimes(1)
    expect(proc.hasTaskWork('t')).toBe(false)
    proc.disposeAll()
  }
)

it('generation kill cancels a pending replacement while preserving its older live process', async () => {
  const { ctx } = makeCtx(roots)
  let release!: () => void, entered!: () => void
  const checking = new Promise<void>((resolve) => {
    entered = resolve
  })
  const gate = new Promise<void>((resolve) => {
    release = resolve
  })
  let checks = 0
  const spawnProcess = vi.fn(spawn)
  const proc = createProcHandlers(ctx, undefined, {
    spawnProcess: spawnProcess as unknown as typeof spawn,
    taskAdmission: {
      acquire: async () => {
        if (++checks === 2) {
          entered()
          await gate
        }
        return { assert() {}, release() {} }
      }
    }
  })
  const spec = {
    sessionId: 'replace',
    taskId: 't',
    command: process.execPath,
    args: ['-e', 'setInterval(()=>{},1000)'],
    cwd: dir,
    env: { ELECTRON_RUN_AS_NODE: '1' }
  }
  try {
    await proc.handlers[ProcMethods.procSpawn]({ ...spec, spawnId: 'old' })
    const replacement = Promise.resolve(
      proc.handlers[ProcMethods.procSpawn]({ ...spec, spawnId: 'new' })
    )
    const refused = expect(replacement).rejects.toThrow(/cancelled/)
    await checking
    await proc.handlers[ProcMethods.procKill]({ sessionId: 'replace', spawnId: 'new' })
    release()
    await refused
    expect(spawnProcess).toHaveBeenCalledTimes(1)
    expect(JSON.stringify(await proc.handlers[ProcMethods.procList]({}))).toContain('old')
  } finally {
    release()
    await proc.handlers[ProcMethods.procKill]({ sessionId: 'replace', spawnId: 'old' })
    proc.disposeAll()
  }
})
