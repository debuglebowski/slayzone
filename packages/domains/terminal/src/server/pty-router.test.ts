/**
 * pty tRPC router — `onData`'s server-side session filter, `attach`, `onResize`.
 *
 * Run: ELECTRON_RUN_AS_NODE=1 ./node_modules/.bin/electron node_modules/vitest/vitest.mjs run \
 *   --config packages/shared/test-utils/vitest.harness.config.ts \
 *   packages/domains/terminal/src/server/pty-router.test.ts
 *
 * SCOPE: this file exists for ONE thing — `onData`'s optional `sessionIds`
 * input, added because the subscription was otherwise a firehose: every byte
 * of every live pty session on the hub, filtered only client-side
 * (PtyContext.tsx). Fine on a LAN desktop; not fine over cellular, and not
 * fine at all for a `read`-scoped web session (see scopes.ts). The other ~48
 * procedures on this router are covered by the terminal domain's own tests
 * (pty-manager.ts etc.) and by scopes.test.ts's exhaustiveness check — this
 * file does not attempt a full router audit. `attach` is here because it is
 * pure router composition (exists + getState + getBufferSince in one call).
 */
import { afterEach, describe, test, expect, vi } from 'vitest'
import { setAuthGate, setProcedurePolicy } from '@slayzone/trpc-server'
import { TypedEmitter } from '@slayzone/platform/events'
import {
  PTY_CLIENT_BACKLOG_HIGH_BYTES,
  PTY_CLIENT_BACKLOG_LOW_BYTES,
  ptyRouter
} from './pty-router.js'
import { setPtyDeps, type PtyDeps } from './pty-router-deps.js'
import { PtyOutputUnavailableError } from './runtime/pty-manager.js'

const events = new TypedEmitter<PtyDeps['events'] extends TypedEmitter<infer M> ? M : never>()

setPtyDeps({ ops: {} as unknown as PtyDeps['ops'], events } as unknown as PtyDeps)

const ctx = { db: {} as never, dataRoot: '' }

afterEach(() => setAuthGate(() => false))

describe('pty router', () => {
  test('on a hub with login, onData with NO sessionIds is refused: it would stream every session on every computer', async () => {
    setAuthGate(() => true)
    // Every other gate admits: this is about the router's own refusal.
    setProcedurePolicy({
      scopeAllows: () => true,
      adminClassOf: () => 'user',
      ownerCheck: async () => null
    })
    const caller = ptyRouter.createCaller({
      ...ctx,
      principal: { userId: 'u1', role: 'user' }
    } as never)
    await expect(caller.onData(undefined)).rejects.toMatchObject({ code: 'BAD_REQUEST' })
    await expect(caller.onData({})).rejects.toMatchObject({ code: 'BAD_REQUEST' })
    // The filtered form, what every app since v0.39 sends, works.
    const obs = await caller.onData({ sessionIds: ['sess-a'] })
    obs.subscribe({ next: () => undefined }).unsubscribe()
  })

  test('onData with NO sessionIds is the unfiltered firehose (unchanged, every existing caller)', async () => {
    const caller = ptyRouter.createCaller(ctx)
    const obs = await caller.onData(undefined)
    const got: string[] = []
    const sub = obs.subscribe({ next: (v) => got.push(v.sessionId) })
    events.emit('data', 'sess-a', 'hello', 1)
    events.emit('data', 'sess-b', 'world', 2)
    sub.unsubscribe()
    events.emit('data', 'sess-after-unsub', 'x', 3)
    expect(got).toEqual(['sess-a', 'sess-b'])
  })

  test('onData with sessionIds filters server-side — the web-bandwidth fix', async () => {
    const caller = ptyRouter.createCaller(ctx)
    const obs = await caller.onData({ sessionIds: ['sess-a'] })
    const got: Array<{ sessionId: string; data: string }> = []
    const sub = obs.subscribe({ next: (v) => got.push({ sessionId: v.sessionId, data: v.data }) })

    // sess-b's byte must never reach this subscriber — dropped before
    // emit.next runs, not filtered after the fact client-side.
    events.emit('data', 'sess-b', 'off-limits', 1)
    events.emit('data', 'sess-a', 'in-scope', 2)
    events.emit('data', 'sess-c', 'also-off-limits', 3)
    sub.unsubscribe()

    expect(got).toEqual([{ sessionId: 'sess-a', data: 'in-scope' }])
  })

  test("a gap-filling subscriber on a backed-up socket gets only each session's newest chunk once it drains", async () => {
    vi.useFakeTimers()
    try {
      let backlog = 0
      const caller = ptyRouter.createCaller({ ...ctx, outboundBytes: () => backlog } as never)
      const obs = await caller.onData({ sessionIds: ['a', 'b'], gapFill: true })
      const got: string[] = []
      const sub = obs.subscribe({ next: (v) => got.push(`${v.sessionId}:${v.seq}`) })
      events.emit('data', 'a', 'x', 1)
      backlog = PTY_CLIENT_BACKLOG_HIGH_BYTES + 1
      events.emit('data', 'a', 'x', 2)
      events.emit('data', 'a', 'x', 3)
      events.emit('data', 'b', 'x', 1)
      // Held even once under the high mark: it resumes below the low one.
      backlog = PTY_CLIENT_BACKLOG_LOW_BYTES + 1
      events.emit('data', 'a', 'x', 4)
      vi.advanceTimersByTime(100)
      expect(got).toEqual(['a:1'])
      backlog = 0
      vi.advanceTimersByTime(100)
      expect(got).toEqual(['a:1', 'a:4', 'b:1'])
      events.emit('data', 'a', 'x', 5)
      expect(got).toEqual(['a:1', 'a:4', 'b:1', 'a:5'])
      sub.unsubscribe()
    } finally {
      vi.useRealTimers()
    }
  })

  test('a subscriber that does not say it fills gaps gets every chunk, however backed up', async () => {
    const backlog = PTY_CLIENT_BACKLOG_HIGH_BYTES * 10
    const caller = ptyRouter.createCaller({ ...ctx, outboundBytes: () => backlog } as never)
    const obs = await caller.onData({ sessionIds: ['a'] })
    const got: number[] = []
    const sub = obs.subscribe({ next: (v) => got.push(v.seq) })
    for (let seq = 1; seq <= 3; seq++) events.emit('data', 'a', 'x', seq)
    sub.unsubscribe()
    expect(got).toEqual([1, 2, 3])
  })

  test('numbered writes (pty-write-order) reach the session in seq order, whatever order they arrive in', async () => {
    const written: string[] = []
    const ops = { ptyWrite: (_sessionId: string, data: string) => (written.push(data), true) }
    setPtyDeps({ ops, events } as unknown as PtyDeps)
    try {
      const caller = ptyRouter.createCaller(ctx)
      const stream = 'stream-1'
      const b = caller.write({ sessionId: 's', data: 'b', order: { stream, seq: 1 } })
      const a = caller.write({ sessionId: 's', data: 'a', order: { stream, seq: 0 } })
      expect(await Promise.all([a, b])).toEqual([true, true])
      expect(written).toEqual(['a', 'b'])
      // Unnumbered (an older app): applied as it comes, as before.
      await caller.write({ sessionId: 's', data: 'c' })
      expect(written).toEqual(['a', 'b', 'c'])
    } finally {
      setPtyDeps({ ops: {} as unknown as PtyDeps['ops'], events } as unknown as PtyDeps)
    }
  })

  test('onData with an EMPTY sessionIds array admits nothing (not treated as "no filter")', async () => {
    // `[]` and `undefined` must not collapse to the same behavior — an empty
    // array is an explicit "subscribe to nothing yet", e.g. before a web
    // client has picked which task's terminal to watch.
    const caller = ptyRouter.createCaller(ctx)
    const obs = await caller.onData({ sessionIds: [] })
    const got: string[] = []
    const sub = obs.subscribe({ next: (v) => got.push(v.sessionId) })
    events.emit('data', 'sess-a', 'x', 1)
    sub.unsubscribe()
    expect(got).toEqual([])
  })

  test('onData registers live-output interest for exactly what it watches, until it ends', async () => {
    const interest: Array<string[] | 'all'> = []
    const ended: Array<string[] | 'all'> = []
    setPtyDeps({
      ops: {
        ptyWatchOutput: (target: string[] | 'all') => {
          interest.push(target)
          return () => ended.push(target)
        }
      } as unknown as PtyDeps['ops'],
      events
    } as unknown as PtyDeps)
    const caller = ptyRouter.createCaller(ctx)
    const all = (await caller.onData(undefined)).subscribe({ next: () => undefined })
    const some = (await caller.onData({ sessionIds: ['sess-a'] })).subscribe({
      next: () => undefined
    })
    expect(interest).toEqual(['all', ['sess-a']])
    all.unsubscribe()
    some.unsubscribe()
    expect(ended).toEqual(['all', ['sess-a']])
    setPtyDeps({ ops: {} as unknown as PtyDeps['ops'], events } as unknown as PtyDeps)
  })

  test('attach answers exists + state + buffer in one call (live and missing session)', async () => {
    const live = { chunks: [{ seq: 4, data: 'hi' }], currentSeq: 4, prelude: '' }
    setPtyDeps({
      ops: {
        ptyExists: (id: string) => id === 'live',
        ptyGetState: (id: string) => (id === 'live' ? 'running' : null),
        ptyGetBufferSince: (id: string, after: number) =>
          id === 'live' ? { ...live, afterSeq: after } : null,
        ptyGetSize: (id: string) => (id === 'live' ? { cols: 132, rows: 41 } : null)
      } as unknown as PtyDeps['ops'],
      events
    } as unknown as PtyDeps)
    const caller = ptyRouter.createCaller(ctx)
    expect(await caller.attach({ sessionId: 'live', afterSeq: 2 })).toEqual({
      exists: true,
      state: 'running',
      buffer: { ...live, afterSeq: 2 },
      size: { cols: 132, rows: 41 }
    })
    expect(await caller.attach({ sessionId: 'gone', afterSeq: -1 })).toEqual({
      exists: false,
      state: null,
      buffer: null,
      size: null
    })
  })

  test("attach says the session's computer is offline instead of failing or hanging", async () => {
    setPtyDeps({
      ops: {
        ptyExists: () => true,
        ptyGetState: () => 'running',
        ptyGetBufferSince: async () => {
          throw new PtyOutputUnavailableError('live')
        },
        ptyGetSize: () => ({ cols: 80, rows: 24 })
      } as unknown as PtyDeps['ops'],
      events
    } as unknown as PtyDeps)
    const caller = ptyRouter.createCaller(ctx)
    expect(await caller.attach({ sessionId: 'live', afterSeq: 5 })).toEqual({
      exists: true,
      state: 'running',
      buffer: null,
      size: { cols: 80, rows: 24 },
      unavailable: 'computer-offline'
    })
    setPtyDeps({ ops: {} as unknown as PtyDeps['ops'], events } as unknown as PtyDeps)
  })

  test('scrollback reads answer SERVICE_UNAVAILABLE while the computer is offline', async () => {
    const offline = async () => {
      throw new PtyOutputUnavailableError('live')
    }
    setPtyDeps({
      ops: {
        ptyGetBufferSince: offline,
        ptyGetBuffer: offline,
        ptyClearBuffer: offline
      } as unknown as PtyDeps['ops'],
      events
    } as unknown as PtyDeps)
    const caller = ptyRouter.createCaller(ctx)
    for (const call of [
      () => caller.getBufferSince({ sessionId: 'live', afterSeq: -1 }),
      () => caller.getBuffer({ sessionId: 'live' }),
      () => caller.clearBuffer({ sessionId: 'live' })
    ]) {
      await expect(call()).rejects.toMatchObject({ code: 'SERVICE_UNAVAILABLE' })
    }
    setPtyDeps({ ops: {} as unknown as PtyDeps['ops'], events } as unknown as PtyDeps)
  })

  test('onOutputAvailability streams a session going offline and back', async () => {
    const caller = ptyRouter.createCaller(ctx)
    const got: Array<{ sessionId: string; available: boolean }> = []
    const sub = (await caller.onOutputAvailability()).subscribe({ next: (v) => got.push(v) })
    events.emit('output-availability', 'sess-a', false)
    events.emit('output-availability', 'sess-a', true)
    sub.unsubscribe()
    expect(got).toEqual([
      { sessionId: 'sess-a', available: false },
      { sessionId: 'sess-a', available: true }
    ])
  })

  // A client that must not resize the agent's terminal (the phone) renders at the
  // session's size: read at attach (above), followed through `onResize`.
  test('onResize streams each session size change', async () => {
    const caller = ptyRouter.createCaller(ctx)
    const obs = await caller.onResize()
    const got: Array<{ sessionId: string; cols: number; rows: number }> = []
    const sub = obs.subscribe({ next: (v) => got.push(v) })
    events.emit('resize', 'sess-a', 100, 30)
    sub.unsubscribe()
    events.emit('resize', 'sess-a', 90, 30)
    expect(got).toEqual([{ sessionId: 'sess-a', cols: 100, rows: 30 }])
  })
})

describe('pty.killTask', () => {
  test("runs the host's full agent teardown for the task and waits for it", async () => {
    const { setTaskAgentsStopper } = await import('./task-events.js')
    const stopped: string[] = []
    let release!: () => void
    const gate = new Promise<void>((r) => {
      release = r
    })
    setTaskAgentsStopper(async (taskId) => {
      await gate
      stopped.push(taskId)
    })
    const caller = ptyRouter.createCaller(ctx)
    const killed = caller.killTask({ taskId: 't1' })
    expect(stopped).toEqual([])
    release()
    await killed
    expect(stopped).toEqual(['t1'])
  })
})

// Sessions a previous hub run left running on a computer (runtime/unattached-sessions).
describe('unattached sessions', () => {
  const calls: unknown[][] = []
  let notify: () => void = () => undefined
  const ops = {
    ptyCreate: async (opts: unknown) => {
      calls.push(['create', opts])
      return { success: true }
    },
    unattachedList: () => [{ computerId: 'pc', sessionId: 't:t', status: 'unattached' }],
    unattachedAttach: async (computerId: string, sessionId: string) => {
      calls.push(['attach', computerId, sessionId])
      return { ok: true }
    },
    unattachedKill: async (computerId: string, sessionId: string) => {
      calls.push(['kill', computerId, sessionId])
      return { ok: true }
    },
    onUnattachedChange: (cb: () => void) => {
      notify = cb
      return () => {
        notify = () => undefined
      }
    }
  }
  const withOps = () => {
    calls.length = 0
    setPtyDeps({ ops, events } as unknown as PtyDeps)
    return ptyRouter.createCaller(ctx)
  }

  test('a client cannot ask pty.create to attach (hub-internal only)', async () => {
    const caller = withOps()
    await caller.create({ sessionId: 't:t', cwd: '/w', attach: { computerId: 'pc', spawnId: 's' } })
    expect(calls).toEqual([['create', { sessionId: 't:t', cwd: '/w' }]])
  })

  test('list, attach and stop name the computer and the session', async () => {
    const caller = withOps()
    expect(await caller.unattachedList()).toEqual(ops.unattachedList())
    expect(await caller.unattachedAttach({ computerId: 'pc', sessionId: 't:t' })).toEqual({
      ok: true
    })
    expect(await caller.unattachedKill({ computerId: 'pc', sessionId: 't:t' })).toEqual({
      ok: true
    })
    expect(calls).toEqual([
      ['attach', 'pc', 't:t'],
      ['kill', 'pc', 't:t']
    ])
  })

  test('onUnattachedChange: the snapshot on subscribe, then one per change', async () => {
    const caller = withOps()
    const obs = await caller.onUnattachedChange()
    const got: unknown[] = []
    const sub = obs.subscribe({ next: (v) => got.push(v) })
    notify()
    sub.unsubscribe()
    notify()
    expect(got).toEqual([ops.unattachedList(), ops.unattachedList()])
  })
})
