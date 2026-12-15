/**
 * chat tRPC router — proc delegation + streaming subscription wiring.
 * Run: ELECTRON_RUN_AS_NODE=1 ./node_modules/.bin/electron node_modules/vitest/vitest.mjs run \
 *   --config packages/shared/test-utils/vitest.harness.config.ts \
 *   packages/domains/terminal/src/server/chat-router.test.ts
 *
 * The chat ops logic is covered by the terminal domain's own tests; here we
 * cover what's unique to the router: procedures delegate to the injected ops
 * (setChatDeps), and the 4 subscriptions forward every emit + tear their
 * listener down on unsubscribe.
 */
import { describe, test, expect } from 'vitest'
import { TypedEmitter } from '@slayzone/platform/events'
import { chatRouter } from './chat-router.js'
import { getChatDeps, setChatDeps, type ChatDeps } from './chat-router-deps.js'

const events = new TypedEmitter<{
  'replay-required': [tabId: string, generation: string]
  event: [tabId: string, agentEvent: unknown, seq: number]
  exit: [tabId: string, sessionId: string, code: number | null, signal: string | null]
}>()
const queueEvents = new TypedEmitter<{
  'queue-changed': [tabId: string]
  'queue-drained': [tabId: string, original: string]
}>()

const calls: string[] = []
const watchdogCalls: unknown[] = []
const ops = {
  supports: (mode: string) => mode === 'claude-chat',
  getAutocompleteUsage: () => Promise.resolve({ foo: 1 }),
  testSetWatchdogTimings: (timings: unknown) => {
    watchdogCalls.push(timings)
  }
} as unknown as ChatDeps['ops']
const queueOps = {
  list: (tabId: string) => {
    calls.push(`list:${tabId}`)
    return Promise.resolve([])
  }
} as unknown as ChatDeps['queueOps']

setChatDeps({
  ops,
  queueOps,
  events,
  queueEvents,
  availability: async (tabId: string) => ({
    state: 'offline',
    computer: { id: tabId, name: 'Laptop' }
  })
} as unknown as ChatDeps)

// The router reads ops via the getChatDeps() singleton, not ctx — stub is enough.
const ctx = { db: {} as never, dataRoot: '' }

describe('chat router', () => {
  test.each(['start', 'hydrate', 'interrupt'] as const)(
    'scoped %s uses only the server-resolved launch',
    async (method) => {
      const previous = getChatDeps()
      const target = { taskId: 'task', tabId: 'tab' }
      const resolved = {
        ...target,
        mode: 'claude-chat',
        cwd: '/stored',
        providerFlagsOverride: '--verbose'
      }
      const got: unknown[] = []
      const scopedCtx = {
        ...ctx,
        principal: { userId: 'user', role: 'user' as const, scopes: ['agent'] as const }
      }
      setChatDeps({
        ...previous,
        resolveScopedLaunch: async (input, context) => {
          expect(input).toEqual(target)
          expect(context).toMatchObject(scopedCtx)
          return resolved
        },
        ops: {
          ...previous.ops,
          [method]: async (input: unknown) => {
            got.push(input)
          }
        }
      })
      try {
        await chatRouter.createCaller(scopedCtx)[method]({
          ...target,
          mode: 'attacker',
          cwd: '/attacker',
          providerFlagsOverride: '--attacker',
          ...(method === 'start' ? { reason: 'restore' as const } : {}),
          ...(method === 'hydrate' ? { timelineVersion: 'packed' } : {})
        })
        expect(got).toEqual([
          {
            ...resolved,
            ...(method === 'start' ? { reason: 'restore' } : {}),
            ...(method === 'hydrate' ? { timelineVersion: 'packed' } : {})
          }
        ])
        setChatDeps({ ...getChatDeps(), resolveScopedLaunch: undefined })
        await expect(chatRouter.createCaller(scopedCtx)[method]({ ...resolved })).rejects.toThrow(
          'Scoped chat launch is unavailable'
        )
        expect(got).toHaveLength(1)
        await chatRouter
          .createCaller({ ...ctx, principal: { ...scopedCtx.principal, scopes: ['full'] } })
          [method]({ ...resolved, cwd: '/desktop' })
        expect(got[1]).toEqual({ ...resolved, cwd: '/desktop' })
      } finally {
        setChatDeps(previous)
      }
    }
  )

  test('computer storage test ports refuse production calls and delegate only in explicit test mode', async () => {
    const previous = getChatDeps(),
      saved = process.env.PLAYWRIGHT,
      got: unknown[] = []
    setChatDeps({
      ...previous,
      testing: {
        seedEvents: async (...args) => {
          got.push(args)
        },
        readEvents: async (...args) => {
          got.push(args)
          return []
        },
        projection: async (...args) => {
          got.push(args)
          return { checkpoint: null, lastSeq: -1 }
        },
        providerConfig: async (...args) => {
          got.push(args)
          return {}
        },
        seedPrompts: async (...args) => {
          got.push(args)
        },
        storageSlack: async (...args) => {
          got.push(args)
          return null
        }
      }
    })
    try {
      const caller = chatRouter.createCaller(ctx)
      process.env.PLAYWRIGHT = 'true'
      await expect(caller.testSeedEvents({ tabId: 't', fromSeq: 0, events: [] })).rejects.toThrow(
        /test-only/i
      )
      await expect(caller.testReadEvents({ tabId: 't', afterSeq: -1, limit: 10 })).rejects.toThrow(
        /test-only/i
      )
      await expect(caller.testProjection({ tabId: 't', action: 'read' })).rejects.toThrow(
        /test-only/i
      )
      await expect(caller.testSeedPrompts({ taskId: 'task', prompts: [] })).rejects.toThrow(
        /test-only/i
      )
      await expect(caller.testStorageSlack({ tabId: 't', megabytes: 1 })).rejects.toThrow(
        /test-only/i
      )
      expect(got).toEqual([])
      process.env.PLAYWRIGHT = '1'
      await caller.testSeedEvents({ tabId: 't', fromSeq: 0, events: [] })
      await caller.testReadEvents({ tabId: 't', afterSeq: -1, limit: 10 })
      await caller.testProjection({ tabId: 't', action: 'read' })
      await caller.testSeedPrompts({ taskId: 'task', prompts: [] })
      await caller.testStorageSlack({ tabId: 't', megabytes: 1 })
      expect(got).toEqual([
        ['t', 0, []],
        ['t', -1, 10],
        ['t', 'read'],
        ['task', []],
        ['t', 1]
      ])
    } finally {
      setChatDeps(previous)
      if (saved === undefined) delete process.env.PLAYWRIGHT
      else process.env.PLAYWRIGHT = saved
    }
  })
  test('procedures + nested queue delegate to injected ops', async () => {
    const caller = chatRouter.createCaller(ctx)
    expect(await caller.supports({ mode: 'claude-chat' })).toEqual(true)
    expect(await caller.supports({ mode: 'pty' })).toEqual(false)
    expect(await caller.getAutocompleteUsage()).toEqual({ foo: 1 })
    await caller.queue.list({ tabId: 't1' })
    expect(calls).toEqual(['list:t1'])
  })

  // The e2e chat group shortens the watchdog per spec (audit #4) — never in a
  // normal boot, same gate as pty-router's test procedures.
  test('testSetWatchdogTimings is PLAYWRIGHT-gated and delegates to ops', async () => {
    const caller = chatRouter.createCaller(ctx)
    const timings = { startingBoundMs: 1000, runningStallMs: 1500, killGraceMs: 200 }
    const saved = process.env.PLAYWRIGHT
    try {
      delete process.env.PLAYWRIGHT
      await expect(caller.testSetWatchdogTimings({ timings })).rejects.toThrow(
        'test-only handler unavailable'
      )
      expect(watchdogCalls).toEqual([])
      process.env.PLAYWRIGHT = '1'
      await caller.testSetWatchdogTimings({ timings })
      await caller.testSetWatchdogTimings({ timings: null })
      expect(watchdogCalls).toEqual([timings, null])
    } finally {
      if (saved === undefined) delete process.env.PLAYWRIGHT
      else process.env.PLAYWRIGHT = saved
    }
  })

  test('reconnect replay notifications are tab-scoped, content-free and unsubscribed', async () => {
    const before = events.listenerCount('replay-required')
    const caller = chatRouter.createCaller(ctx)
    const obs = await caller.onReplayRequired({ tabId: 'tab-a' })
    const got: unknown[] = []
    const sub = obs.subscribe({ next: (v) => got.push(v) })
    expect(events.listenerCount('replay-required')).toBe(before + 1)
    events.emit('replay-required', 'tab-b', 'recovery-1')
    events.emit('replay-required', 'tab-a', 'recovery-1')
    sub.unsubscribe()
    events.emit('replay-required', 'tab-a', 'recovery-2')
    expect(got).toEqual([{ tabId: 'tab-a', generation: 'recovery-1' }])
    expect(events.listenerCount('replay-required')).toBe(before)
  })

  test('onEvent forwards each emit, stops after unsubscribe', async () => {
    const caller = chatRouter.createCaller(ctx)
    const obs = await caller.onEvent()
    const got: Array<{ tabId: string; seq: number }> = []
    const sub = obs.subscribe({ next: (v) => got.push({ tabId: v.tabId, seq: v.seq }) })

    events.emit('event', 'tab-a', { kind: 'assistant-text' }, 1)
    events.emit('event', 'tab-b', { kind: 'result' }, 2)
    sub.unsubscribe()
    events.emit('event', 'tab-after', {}, 3)

    expect(got).toEqual([
      { tabId: 'tab-a', seq: 1 },
      { tabId: 'tab-b', seq: 2 }
    ])
  })

  test('onEvent with NO tabIds is the unfiltered firehose (unchanged, every existing caller)', async () => {
    const caller = chatRouter.createCaller(ctx)
    const obs = await caller.onEvent(undefined)
    const got: string[] = []
    const sub = obs.subscribe({ next: (v) => got.push(v.tabId) })
    events.emit('event', 'tab-a', {}, 1)
    events.emit('event', 'tab-b', {}, 2)
    sub.unsubscribe()
    expect(got).toEqual(['tab-a', 'tab-b'])
  })

  test('onEvent with tabIds filters server-side — the web-bandwidth fix', async () => {
    const caller = chatRouter.createCaller(ctx)
    const obs = await caller.onEvent({ tabIds: ['tab-a'] })
    const got: string[] = []
    const sub = obs.subscribe({ next: (v) => got.push(v.tabId) })

    // tab-b's event must never reach this subscriber at all — not filtered
    // client-side, dropped before emit.next ever runs.
    events.emit('event', 'tab-b', {}, 1)
    events.emit('event', 'tab-a', {}, 2)
    events.emit('event', 'tab-c', {}, 3)
    sub.unsubscribe()

    expect(got).toEqual(['tab-a'])
  })

  test('onQueueChanged forwards emits + teardown removes listener (no leak)', async () => {
    const before = queueEvents.listenerCount('queue-changed')
    const caller = chatRouter.createCaller(ctx)
    const obs = await caller.onQueueChanged()
    const got: string[] = []
    const sub = obs.subscribe({ next: (v) => got.push(v.tabId) })
    expect(queueEvents.listenerCount('queue-changed')).toEqual(before + 1)

    queueEvents.emit('queue-changed', 'tab-x')
    sub.unsubscribe()
    queueEvents.emit('queue-changed', 'tab-after')

    expect(got).toEqual(['tab-x'])
    expect(queueEvents.listenerCount('queue-changed')).toEqual(before)
  })

  test('onEvent registers what it watches (docs/direct-link.md), and releases it on unsubscribe', async () => {
    const previous = getChatDeps()
    const watching: Array<readonly string[] | 'all'> = []
    let released = 0
    setChatDeps({
      ...previous,
      watchEvents: (tabIds) => {
        watching.push(tabIds)
        return () => {
          released++
        }
      }
    })
    try {
      const caller = chatRouter.createCaller(ctx)
      const filtered = (await caller.onEvent({ tabIds: ['tab-a'] })).subscribe({})
      const all = (await caller.onEvent()).subscribe({})
      expect(watching).toEqual([['tab-a'], 'all'])
      filtered.unsubscribe()
      all.unsubscribe()
      expect(released).toBe(2)
    } finally {
      setChatDeps(previous)
    }
  })
})

describe('chat router — command tasks (plan 3.9)', () => {
  test('stopSubAgent delegates to ops', async () => {
    const seen: unknown[] = []
    Object.assign(ops, {
      stopSubAgent: (tabId: string, toolUseId: string) => {
        seen.push([tabId, toolUseId])
        return Promise.resolve()
      }
    })
    await chatRouter.createCaller(ctx).stopSubAgent({ tabId: 't1', toolUseId: 'toolu_a' })
    expect(seen).toEqual([['t1', 'toolu_a']])
  })

  test('commandTaskOutput / stopCommandTask / backgroundCommandTask delegate to ops', async () => {
    const seen: unknown[] = []
    Object.assign(ops, {
      commandTaskOutput: (tabId: string, taskId: string) => {
        seen.push(['output', tabId, taskId])
        return Promise.resolve({ state: 'running', output: 'x', totalBytes: 1, truncated: false })
      },
      stopCommandTask: (tabId: string, taskId: string) => {
        seen.push(['stop', tabId, taskId])
        return Promise.resolve()
      },
      backgroundCommandTask: (tabId: string, toolUseId: string) => {
        seen.push(['background', tabId, toolUseId])
        return Promise.resolve(true)
      }
    })
    const caller = chatRouter.createCaller(ctx)
    expect(await caller.commandTaskOutput({ tabId: 't1', taskId: 'k1' })).toEqual({
      state: 'running',
      output: 'x',
      totalBytes: 1,
      truncated: false
    })
    await caller.stopCommandTask({ tabId: 't1', taskId: 'k1' })
    expect(await caller.backgroundCommandTask({ tabId: 't1', toolUseId: 'toolu_1' })).toBe(true)
    expect(seen).toEqual([
      ['output', 't1', 'k1'],
      ['stop', 't1', 'k1'],
      ['background', 't1', 'toolu_1']
    ])
  })
})

test('availability reads injected metadata without invoking chat operations', async () => {
  const caller = chatRouter.createCaller(ctx)
  expect(await caller.availability({ tabId: 'tab' })).toEqual({
    state: 'offline',
    computer: { id: 'tab', name: 'Laptop' }
  })
})
