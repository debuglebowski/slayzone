/**
 * Dialer-focused loopback tests: reconnect backoff, dialer-side heartbeat
 * loss, malformed hub frames, and wss certificate verification (CA chain +
 * hostname, no pin).
 */
import { createServer as createHttpsServer } from 'node:https'
import { createServer as createTcpServer, type AddressInfo, type Socket } from 'node:net'
import type { SuspendClock, SuspendResumeEvent } from '@slayzone/platform/suspend-clock'
import { WebSocketServer } from 'ws'
import {
  createTestCa,
  trustTestCaInThisProcess,
  type TestCa,
  type TestLeaf
} from '@slayzone/test-utils/test-ca'
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { COMPUTER_PROTOCOL_VERSION, ComputerTransportErrorCodes } from '../shared/frames'
import { startLoopbackHub, type LoopbackHub } from '../testing/loopback'
import { createMemoryCredentialStore } from './credential-store'
import { HubDialer, type HubDialerOptions } from './hub-dialer'

const IDENTITY = {
  name: 'test-computer',
  platform: 'darwin-arm64',
  version: '0.0.0',
  capabilities: ['pty']
}

const cleanups: Array<() => Promise<void> | void> = []
afterEach(async () => {
  while (cleanups.length > 0) await cleanups.pop()!()
  vi.useRealTimers()
})

function makeDialer(url: string, overrides: Partial<HubDialerOptions> = {}): HubDialer {
  const dialer = new HubDialer({
    url,
    identity: IDENTITY,
    credentialStore: createMemoryCredentialStore(),
    joinToken: 'jt-valid',
    heartbeatIntervalMs: 0,
    backoff: { initialDelayMs: 100, maxDelayMs: 1_000, multiplier: 2, jitterRatio: 0 },
    ...overrides
  })
  cleanups.push(() => dialer.stop())
  return dialer
}

/** A host whose sleep the test decides: `resume()` is the wake. */
function manualHost(): { clock: Pick<SuspendClock, 'onResume'>; resume: () => void } {
  const listeners = new Set<(event: SuspendResumeEvent) => void>()
  return {
    clock: {
      onResume: (listener) => {
        listeners.add(listener)
        return () => {
          listeners.delete(listener)
        }
      }
    },
    resume: () => {
      for (const listener of listeners) listener({ resumedAt: Date.now(), frozenMs: 10 * 60_000 })
    }
  }
}

/**
 * Lets each retry fail for real (socket IO is not faked) until the wait reaches
 * `capMs`; resolves with the dialer waiting out that capped retry. `first` is the
 * retry scheduled when the hub went away.
 */
async function failRetriesUntilCapped(
  dialer: HubDialer,
  capMs: number,
  first: { delayMs: number }
): Promise<void> {
  let { delayMs } = first
  while (delayMs < capMs) {
    const next = dialer.events.once('reconnect-scheduled')
    await vi.advanceTimersByTimeAsync(delayMs)
    ;({ delayMs } = await next)
  }
}

/** A raw ws hub that authenticates, then answers heartbeats only while `answering`. */
async function startQuietableHub(): Promise<{ url: string; setAnswering: (on: boolean) => void }> {
  let answering = true
  const wss = new WebSocketServer({ host: '127.0.0.1', port: 0 })
  await new Promise<void>((resolve) => wss.once('listening', resolve))
  cleanups.push(() => new Promise<void>((resolve) => wss.close(() => resolve())))
  wss.on('connection', (ws) => {
    ws.on('message', (data) => {
      const frame = JSON.parse(data.toString()) as { id?: number; method?: string }
      if (frame.method === 'enroll' || frame.method === 'hello') {
        ws.send(
          JSON.stringify({
            jsonrpc: '2.0',
            id: frame.id,
            result: {
              computerId: 'computer-1',
              apiKey: 'key-1',
              protocolVersion: COMPUTER_PROTOCOL_VERSION
            }
          })
        )
      } else if (frame.method === 'heartbeat' && answering) {
        ws.send(JSON.stringify({ jsonrpc: '2.0', id: frame.id, result: { ts: Date.now() } }))
      }
    })
  })
  return {
    url: `ws://127.0.0.1:${(wss.address() as AddressInfo).port}`,
    setAnswering: (on) => {
      answering = on
    }
  }
}

/** A TCP server that accepts and then never answers the websocket upgrade. */
async function startSilentTcpServer(): Promise<string> {
  const sockets = new Set<Socket>()
  const server = createTcpServer((socket) => {
    sockets.add(socket)
    socket.on('close', () => sockets.delete(socket))
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  cleanups.push(
    () =>
      new Promise<void>((resolve) => {
        for (const socket of sockets) socket.destroy()
        server.close(() => resolve())
      })
  )
  return `ws://127.0.0.1:${(server.address() as AddressInfo).port}`
}

async function startHub(...args: Parameters<typeof startLoopbackHub>): Promise<LoopbackHub> {
  const hub = await startLoopbackHub(...args)
  cleanups.push(() => hub.close())
  return hub
}

describe('reconnect with backoff', () => {
  it('schedules exponential retries after connection loss and recovers via hello', async () => {
    vi.useFakeTimers()
    const store = createMemoryCredentialStore()
    const hub = await startHub()
    const port = hub.port

    const dialer = makeDialer(hub.url, { credentialStore: store })
    dialer.start()
    await dialer.events.once('connected')

    // Kill the hub: dialer must schedule retry #1 at the initial delay.
    const retry1Promise = dialer.events.once('reconnect-scheduled')
    await hub.close() // idempotent — the registered cleanup close is a no-op
    const retry1 = await retry1Promise
    expect(retry1).toEqual({ attempt: 1, delayMs: 100 })
    expect(dialer.state).toBe('waiting-retry')

    // Advance to just before the delay: no reconnect attempt yet.
    let connecting = false
    dialer.events.on('state-change', ({ state }) => {
      if (state === 'connecting') connecting = true
    })
    await vi.advanceTimersByTimeAsync(99)
    expect(connecting).toBe(false)

    // Cross the boundary: attempt fires, fails (port closed), retry #2 doubles.
    const retry2Promise = dialer.events.once('reconnect-scheduled')
    await vi.advanceTimersByTimeAsync(1)
    expect(connecting).toBe(true)
    const retry2 = await retry2Promise
    expect(retry2).toEqual({ attempt: 2, delayMs: 200 })

    // One more failure: delay doubles again.
    const retry3Promise = dialer.events.once('reconnect-scheduled')
    await vi.advanceTimersByTimeAsync(200)
    const retry3 = await retry3Promise
    expect(retry3).toEqual({ attempt: 3, delayMs: 400 })

    // Bring the hub back on the SAME port: next retry reconnects via hello
    // with the credentials persisted at enrollment.
    const revived = await startLoopbackHub({}, { port })
    cleanups.push(() => revived.close())
    // Share the auth backend state: revived hub must recognize the old key.
    const saved = await store.load()
    revived.auth.byApiKey.set(saved!.apiKey, {
      computerId: saved!.computerId,
      name: IDENTITY.name,
      platform: IDENTITY.platform,
      version: IDENTITY.version,
      capabilities: IDENTITY.capabilities
    })

    const reconnected = dialer.events.once('connected')
    await vi.advanceTimersByTimeAsync(400)
    const connected = await reconnected
    expect(connected.mode).toBe('hello')
    expect(connected.computerId).toBe(saved!.computerId)
    // Backoff attempt counter resets after a successful connection.
    const retryAfterSuccessPromise = dialer.events.once('reconnect-scheduled')
    await revived.close()
    const retryAfterSuccess = await retryAfterSuccessPromise
    expect(retryAfterSuccess).toEqual({ attempt: 1, delayMs: 100 })
  })

  it('stop() cancels a pending retry', async () => {
    vi.useFakeTimers()
    const hub = await startHub()
    const dialer = makeDialer(hub.url)
    dialer.start()
    await dialer.events.once('connected')
    const retryScheduled = dialer.events.once('reconnect-scheduled')
    await hub.close()
    await retryScheduled
    await dialer.stop()
    expect(dialer.state).toBe('stopped')
    let connecting = false
    dialer.events.on('state-change', ({ state }) => {
      if (state === 'connecting') connecting = true
    })
    await vi.advanceTimersByTimeAsync(10_000)
    expect(connecting).toBe(false)
  })
})

describe('heartbeat-loss detection (computer side)', () => {
  it('tears the socket down and reconnects when the hub stops answering heartbeats', async () => {
    vi.useFakeTimers()
    // Raw ws server that authenticates but swallows heartbeats.
    const wss = new WebSocketServer({ host: '127.0.0.1', port: 0 })
    await new Promise<void>((resolve) => wss.once('listening', resolve))
    cleanups.push(() => new Promise<void>((resolve) => wss.close(() => resolve())))
    wss.on('connection', (ws) => {
      ws.on('message', (data) => {
        const frame = JSON.parse(data.toString()) as { id?: number; method?: string }
        if (frame.method === 'enroll' || frame.method === 'hello') {
          ws.send(
            JSON.stringify({
              jsonrpc: '2.0',
              id: frame.id,
              result:
                frame.method === 'enroll'
                  ? {
                      computerId: 'computer-1',
                      apiKey: 'key-1',
                      protocolVersion: COMPUTER_PROTOCOL_VERSION
                    }
                  : { computerId: 'computer-1', protocolVersion: COMPUTER_PROTOCOL_VERSION }
            })
          )
        }
        // heartbeat: swallowed on purpose
      })
    })
    const port = (wss.address() as AddressInfo).port

    const dialer = makeDialer(`ws://127.0.0.1:${port}`, {
      heartbeatIntervalMs: 1_000,
      heartbeatTimeoutMs: 500
    })
    dialer.start()
    await dialer.events.once('connected')

    const disconnected = dialer.events.once('disconnected')
    const retryScheduled = dialer.events.once('reconnect-scheduled')
    await vi.advanceTimersByTimeAsync(1_000) // heartbeat sent
    await vi.advanceTimersByTimeAsync(500) // heartbeat times out → terminate
    await disconnected
    expect((await retryScheduled).attempt).toBe(1)
  })
})

describe('host resume (sleep/wake)', () => {
  it('a resume during a long retry wait connects at once, with the backoff restarted', async () => {
    vi.useFakeTimers()
    const store = createMemoryCredentialStore()
    const host = manualHost()
    const hub = await startHub()
    const port = hub.port
    const dialer = makeDialer(hub.url, {
      credentialStore: store,
      suspendClock: host.clock,
      backoff: { initialDelayMs: 100, maxDelayMs: 30_000, multiplier: 10, jitterRatio: 0 }
    })
    dialer.start()
    await dialer.events.once('connected')
    // The hub stays away long enough for the backoff to reach its cap (a closed lid).
    const firstRetry = dialer.events.once('reconnect-scheduled')
    await hub.close()
    await failRetriesUntilCapped(dialer, 30_000, await firstRetry)
    expect(dialer.state).toBe('waiting-retry')

    const revived = await startLoopbackHub({}, { port })
    cleanups.push(() => revived.close())
    const saved = await store.load()
    revived.auth.byApiKey.set(saved!.apiKey, {
      computerId: saved!.computerId,
      name: IDENTITY.name,
      platform: IDENTITY.platform,
      version: IDENTITY.version,
      capabilities: IDENTITY.capabilities
    })
    const reconnected = dialer.events.once('connected')
    host.resume()
    // Far less than the 30s the pending retry would have waited.
    await vi.advanceTimersByTimeAsync(50)
    expect((await reconnected).mode).toBe('hello')
  })

  it('a resume while the hub is still unreachable restarts the backoff from its first step', async () => {
    vi.useFakeTimers()
    const host = manualHost()
    const hub = await startHub()
    const dialer = makeDialer(hub.url, {
      suspendClock: host.clock,
      backoff: { initialDelayMs: 100, maxDelayMs: 30_000, multiplier: 10, jitterRatio: 0 }
    })
    dialer.start()
    await dialer.events.once('connected')
    const firstRetry = dialer.events.once('reconnect-scheduled')
    await hub.close()
    await failRetriesUntilCapped(dialer, 30_000, await firstRetry)
    const next = dialer.events.once('reconnect-scheduled')
    host.resume()
    // The immediate attempt fails (hub still down): the next wait is the first step.
    expect(await next).toEqual({ attempt: 1, delayMs: 100 })
  })

  it('connected: a resume checks the hub at once and drops a socket that does not answer', async () => {
    vi.useFakeTimers()
    const host = manualHost()
    const hub = await startQuietableHub()
    const dialer = makeDialer(hub.url, {
      suspendClock: host.clock,
      heartbeatIntervalMs: 15_000,
      heartbeatTimeoutMs: 10_000,
      wakeProbeTimeoutMs: 1_000
    })
    dialer.start()
    await dialer.events.once('connected')
    hub.setAnswering(false)
    const disconnected = dialer.events.once('disconnected')
    const retry = dialer.events.once('reconnect-scheduled')
    host.resume()
    // Long before the next periodic heartbeat (15s) and its 10s window.
    await vi.advanceTimersByTimeAsync(1_000)
    await disconnected
    expect(await retry).toEqual({ attempt: 1, delayMs: 100 })
  })

  it('connected: a hub that answers the check keeps its socket', async () => {
    // Real time: the answer is real socket IO, which fake timers would outrun.
    const host = manualHost()
    const hub = await startQuietableHub()
    const dialer = makeDialer(hub.url, { suspendClock: host.clock, wakeProbeTimeoutMs: 1_000 })
    dialer.start()
    await dialer.events.once('connected')
    let dropped = false
    dialer.events.on('disconnected', () => {
      dropped = true
    })
    host.resume()
    await new Promise((resolve) => setTimeout(resolve, 1_500))
    expect(dropped).toBe(false)
    expect(dialer.state).toBe('connected')
  })

  it('a connect attempt in flight across the sleep is abandoned and made again', async () => {
    vi.useFakeTimers()
    const host = manualHost()
    const url = await startSilentTcpServer()
    const dialer = makeDialer(url, { suspendClock: host.clock, handshakeTimeoutMs: 60_000 })
    dialer.start()
    await vi.advanceTimersByTimeAsync(10)
    expect(dialer.state).toBe('connecting')
    const retry = dialer.events.once('reconnect-scheduled')
    host.resume()
    await vi.advanceTimersByTimeAsync(10)
    expect(await retry).toEqual({ attempt: 1, delayMs: 100 })
  })

  it('stop() unsubscribes from the host', async () => {
    const host = manualHost()
    const hub = await startHub()
    const dialer = makeDialer(hub.url, { suspendClock: host.clock })
    dialer.start()
    await dialer.events.once('connected')
    await dialer.stop()
    host.resume()
    expect(dialer.state).toBe('stopped')
  })
})

describe('connect timeout', () => {
  it('gives up on a hub that accepts the connection but never answers the upgrade', async () => {
    const url = await startSilentTcpServer()
    const dialer = makeDialer(url, { handshakeTimeoutMs: 200 })
    const started = Date.now()
    dialer.start()
    const retry = await dialer.events.once('reconnect-scheduled')
    expect(retry.attempt).toBe(1)
    expect(Date.now() - started).toBeLessThan(2_000)
  })
})

describe('local network down (DNS fails)', () => {
  it('keeps retrying every few seconds instead of backing off to the cap', async () => {
    // A failure that never reached the hub costs the hub nothing: the cap that protects
    // it does not apply, and the network coming back must be noticed quickly.
    const dialer = makeDialer('ws://slayzone-dialer-test.invalid:9', {
      backoff: { initialDelayMs: 10, maxDelayMs: 60_000, multiplier: 4, jitterRatio: 0 },
      networkDownMaxDelayMs: 100
    })
    const scheduled: Array<{ attempt: number; delayMs: number }> = []
    dialer.events.on('reconnect-scheduled', (event) => scheduled.push(event))
    dialer.start()
    await vi.waitFor(() => expect(scheduled.length).toBeGreaterThanOrEqual(6), { timeout: 10_000 })
    expect(Math.max(...scheduled.map((event) => event.delayMs))).toBeLessThanOrEqual(100)
    // The attempt count stops where the cap is reached, so a hub failure right after the
    // network returns backs off from there, not from wherever the outage left it.
    expect(scheduled.at(-1)!.attempt).toBe(scheduled.at(-2)!.attempt)
  })
})

describe('computer protocol v3 (T-27)', () => {
  /** Raw hub: answers enroll/hello with `authResult`, then runs `afterAuth`. */
  async function rawHub(
    authResult: (frame: Record<string, unknown>) => Record<string, unknown>,
    afterAuth?: (ws: import('ws').WebSocket) => void
  ): Promise<number> {
    const wss = new WebSocketServer({ host: '127.0.0.1', port: 0 })
    await new Promise<void>((resolve) => wss.once('listening', resolve))
    cleanups.push(() => new Promise<void>((resolve) => wss.close(() => resolve())))
    wss.on('connection', (ws) => {
      ws.on('message', (data) => {
        const frame = JSON.parse(data.toString()) as Record<string, unknown>
        if (frame.method === 'enroll' || frame.method === 'hello') {
          ws.send(JSON.stringify({ jsonrpc: '2.0', id: frame.id, ...authResult(frame) }))
          afterAuth?.(ws)
        }
      })
    })
    return (wss.address() as AddressInfo).port
  }

  it('refuses, fatally and clearly, a hub that does not echo protocol v3 (an older hub)', async () => {
    const port = await rawHub(() => ({ result: { computerId: 'c-1', apiKey: 'k-1' } }))
    const dialer = makeDialer(`ws://127.0.0.1:${port}`)
    const connected = vi.fn()
    dialer.events.on('connected', connected)
    dialer.start()
    const { error, fatal } = await dialer.events.once('error')
    expect(fatal).toBe(true)
    expect(error.message).toMatch(/older than v3.*upgrade the hub/)
    expect(connected).not.toHaveBeenCalled()
  })

  it('a hub refusing the reconnect over the protocol is fatal, not retried forever', async () => {
    const port = await rawHub(() => ({
      error: { code: ComputerTransportErrorCodes.protocolMismatch, message: 'hub speaks v4' }
    }))
    const store = createMemoryCredentialStore({ computerId: 'c-1', apiKey: 'k-1' })
    const dialer = makeDialer(`ws://127.0.0.1:${port}`, { credentialStore: store })
    dialer.start()
    const { error, fatal } = await dialer.events.once('error')
    expect(fatal).toBe(true)
    expect(error.message).toMatch(/hub refused reconnect: hub speaks v4/)
  })

  it('sends protocolVersion on hello, and hands the request envelope actor to onHubRequest', async () => {
    const seenHello: Record<string, unknown>[] = []
    const reply = new Promise<Record<string, unknown>>((resolve) => {
      void rawHub(
        (hello) => {
          seenHello.push(hello)
          return { result: { computerId: 'c-1', protocolVersion: COMPUTER_PROTOCOL_VERSION } }
        },
        (ws) => {
          ws.on('message', (data) => {
            const frame = JSON.parse(data.toString()) as Record<string, unknown>
            if (frame.id === 'h-1') resolve(frame)
          })
          ws.send(
            JSON.stringify({
              jsonrpc: '2.0',
              id: 'h-1',
              method: 'git.isGitRepo',
              params: { path: '/x' },
              actor: { userId: 'u-1', route: 'trpc t' }
            })
          )
        }
      ).then((port) => {
        const store = createMemoryCredentialStore({ computerId: 'c-1', apiKey: 'k-1' })
        const dialer = makeDialer(`ws://127.0.0.1:${port}`, {
          credentialStore: store,
          onHubRequest: (method, params, actor) => ({ method, params, actor })
        })
        dialer.start()
      })
    })
    const frame = await reply
    expect(frame.result).toEqual({
      method: 'git.isGitRepo',
      params: { path: '/x' },
      actor: { userId: 'u-1', route: 'trpc t' }
    })
    expect((seenHello[0].params as Record<string, unknown>).protocolVersion).toBe(
      COMPUTER_PROTOCOL_VERSION
    )
  })

  it.each([
    [undefined, false],
    [false, false],
    ['true', false],
    [true, true]
  ])('advertises runtime boundedReads=%s as %s on enroll and hello', async (value, expected) => {
    const seen: Array<{ method: unknown; params: Record<string, unknown> }> = []
    const seenN = (n: number) =>
      new Promise<void>((resolve) => {
        const tick = () => (seen.length >= n ? resolve() : setTimeout(tick, 5))
        tick()
      })
    const port = await rawHub((frame) => {
      seen.push({ method: frame.method, params: frame.params as Record<string, unknown> })
      return frame.method === 'enroll'
        ? {
            result: {
              computerId: 'c-1',
              apiKey: 'k-1',
              protocolVersion: COMPUTER_PROTOCOL_VERSION
            }
          }
        : { result: { computerId: 'c-1', protocolVersion: COMPUTER_PROTOCOL_VERSION } }
    })
    const identity = { ...IDENTITY, boundedReads: value } as HubDialerOptions['identity']
    makeDialer(`ws://127.0.0.1:${port}`, { identity }).start()
    makeDialer(`ws://127.0.0.1:${port}`, {
      identity,
      credentialStore: createMemoryCredentialStore({ computerId: 'c-1', apiKey: 'k-1' })
    }).start()
    await seenN(2)
    const methods = seen.map((s) => s.method).sort()
    expect(methods).toEqual(['enroll', 'hello'])
    for (const s of seen) expect(s.params.boundedReads).toBe(expected)
  })

  it.each(['hello', 'enroll'] as const)(
    'a request sent right behind the %s reply is handled with the identity known, in order',
    async (mode) => {
      const wss = new WebSocketServer({ host: '127.0.0.1', port: 0 })
      await new Promise<void>((resolve) => wss.once('listening', resolve))
      cleanups.push(() => new Promise<void>((resolve) => wss.close(() => resolve())))
      const reply = (id: number | undefined) => ({
        jsonrpc: '2.0',
        id,
        result: {
          computerId: 'computer-1',
          apiKey: 'key-1',
          protocolVersion: COMPUTER_PROTOCOL_VERSION
        }
      })
      const request = (n: number) => ({ jsonrpc: '2.0', id: 900 + n, method: 'probe', params: n })
      wss.on('connection', (ws) => {
        ws.on('message', (data) => {
          const frame = JSON.parse(data.toString()) as { id?: number; method?: string }
          // One message, so the requests are read before anything waiting on the reply runs.
          if (frame.method === mode)
            ws.send(
              [reply(frame.id), request(1), request(2)].map((f) => JSON.stringify(f)).join('\n')
            )
        })
      })
      const seen: Array<[unknown, string | null]> = []
      const credentialStore = createMemoryCredentialStore()
      if (mode === 'hello')
        await credentialStore.save({ computerId: 'computer-1', apiKey: 'key-1' })
      const dialer: HubDialer = makeDialer(
        `ws://127.0.0.1:${(wss.address() as AddressInfo).port}`,
        {
          credentialStore,
          onHubRequest: async (_method, params) => {
            seen.push([params, dialer.computerId])
          }
        }
      )
      dialer.start()
      await expect
        .poll(() => seen)
        .toEqual([
          [1, 'computer-1'],
          [2, 'computer-1']
        ])
    }
  )

  it('protocol v8: advertises the direct address read at send time on hello, null without one', async () => {
    const seen: Record<string, unknown>[] = []
    let address: string | null = null
    const helloSeen = (n: number) =>
      new Promise<void>((resolve) => {
        const tick = () => (seen.length >= n ? resolve() : setTimeout(tick, 5))
        tick()
      })
    const port = await rawHub((hello) => {
      seen.push(hello.params as Record<string, unknown>)
      return { result: { computerId: 'c-1', protocolVersion: COMPUTER_PROTOCOL_VERSION } }
    })
    makeDialer(`ws://127.0.0.1:${port}`, {
      credentialStore: createMemoryCredentialStore({ computerId: 'c-1', apiKey: 'k-1' }),
      identity: { ...IDENTITY, directAddress: () => address }
    }).start()
    await helloSeen(1)
    expect(seen[0].directAddress).toBeNull()
    address = '127.0.0.1:5000'
    makeDialer(`ws://127.0.0.1:${port}`, {
      credentialStore: createMemoryCredentialStore({ computerId: 'c-1', apiKey: 'k-1' }),
      identity: { ...IDENTITY, directAddress: () => address }
    }).start()
    await helloSeen(2)
    expect(seen[1].directAddress).toBe('127.0.0.1:5000')
  })

  it.each(['enroll', 'hello'] as const)(
    '%s advertises only the chat capabilities implemented by its runtime identity',
    async (mode) => {
      const features = [
        'chatHistoryPages',
        'chatTimelineRowSlices',
        'promptSummariesAll',
        'chatStorageCompaction',
        'chatProcessControls',
        'chatControlInvocations',
        'chatControlLeases'
      ] as const
      // A retained host can omit these capabilities, explicitly disable them, or implement
      // each independently of the connector release and the other capabilities.
      const runtimes: Array<Partial<Record<(typeof features)[number], boolean>>> = [
        {},
        Object.fromEntries(features.map((feature) => [feature, false])),
        ...features.map((feature) => ({ [feature]: true })),
        Object.fromEntries(features.map((feature) => [feature, true]))
      ]
      for (const runtime of runtimes) {
        let advertised: Record<string, unknown> | undefined
        const port = await rawHub((frame) => {
          advertised = frame.params as Record<string, unknown>
          return {
            result: { computerId: 'c-1', apiKey: 'k-1', protocolVersion: COMPUTER_PROTOCOL_VERSION }
          }
        })
        const dialer = makeDialer(`ws://127.0.0.1:${port}`, {
          identity: { ...IDENTITY, ...runtime },
          credentialStore: createMemoryCredentialStore(
            mode === 'hello' ? { computerId: 'c-1', apiKey: 'k-1' } : undefined
          )
        })
        const connected = dialer.events.once('connected')
        dialer.start()
        expect((await connected).mode).toBe(mode)
        for (const feature of features)
          expect(advertised?.[feature], `${feature} from ${JSON.stringify(runtime)}`).toBe(
            runtime[feature] === true
          )
        await dialer.stop()
      }
    }
  )
})

describe('malformed frames from the hub', () => {
  it('survives garbage frames and keeps the session alive', async () => {
    const hub = await startHub()
    const parseErrors: string[] = []
    const dialer = makeDialer(hub.url, {
      log: (message) => {
        if (message.includes('malformed')) parseErrors.push(message)
      }
    })
    dialer.start()
    await dialer.events.once('connected')

    // Reach under the hood: send garbage straight down the hub's socket.
    for (const client of hub.wss.clients) client.send('garbage{')
    await vi.waitFor(() => expect(parseErrors.length).toBeGreaterThanOrEqual(1))

    // Session is still healthy: a hub request round-trips.
    const pong = await hub.gateway.request<{ ts: number }>(dialer.computerId!, 'ping')
    expect(typeof pong.ts).toBe('number')
    expect(dialer.state).toBe('connected')
  })
})

describe('wss certificate verification (CA chain + hostname, no pin)', () => {
  // The hub's front end presents a CA-issued certificate; the dialer verifies it with
  // Node's defaults. The test CA is trusted the normal way — added to this process's
  // default CA store — never through an option on the dialer.
  let ca: TestCa
  let restoreCa: (() => void) | null = null
  beforeAll(() => {
    ca = createTestCa()
  })
  afterAll(() => ca.cleanup())
  afterEach(() => {
    restoreCa?.()
    restoreCa = null
  })

  async function startTlsHub(leaf: TestLeaf): Promise<{ hub: LoopbackHub; port: number }> {
    const https = createHttpsServer({ cert: leaf.certPem, key: leaf.keyPem })
    await new Promise<void>((resolve) => https.listen(0, '127.0.0.1', resolve))
    cleanups.push(() => new Promise<void>((resolve) => https.close(() => resolve())))
    const hub = await startLoopbackHub({}, { server: https })
    cleanups.push(() => hub.close())
    return { hub, port: (https.address() as AddressInfo).port }
  }

  it('connects to a hub whose certificate chains to a trusted CA', async () => {
    restoreCa = trustTestCaInThisProcess(ca.caPem)
    const { hub, port } = await startTlsHub(ca.issueLeaf())
    const dialer = makeDialer(`wss://localhost:${port}`)
    dialer.start()
    const connected = await dialer.events.once('connected')
    expect(connected.mode).toBe('enroll')
    expect(hub.gateway.listComputers()).toHaveLength(1)
  })

  it('refuses a certificate no trusted CA issued, before sending any computer frame', async () => {
    // Same leaf shape, but its CA is not trusted: no pin, no override can rescue it.
    const { hub, port } = await startTlsHub(ca.issueLeaf())
    const dialer = makeDialer(`wss://localhost:${port}`)
    const errorEvent = dialer.events.once('error')
    let connected = false
    dialer.events.on('connected', () => {
      connected = true
    })
    dialer.start()
    const { error } = await errorEvent
    expect(error.message).toMatch(/certificate/i)
    expect(connected).toBe(false)
    expect(hub.gateway.listComputers()).toHaveLength(0)
    await dialer.stop()
  })

  it('refuses a trusted certificate issued for a different host name', async () => {
    restoreCa = trustTestCaInThisProcess(ca.caPem)
    const { hub, port } = await startTlsHub(ca.issueLeaf({ dnsNames: ['other.example'], ips: [] }))
    const dialer = makeDialer(`wss://localhost:${port}`)
    const errorEvent = dialer.events.once('error')
    dialer.start()
    const { error } = await errorEvent
    expect(error.message).toMatch(/altnames|does not match/i)
    expect(hub.gateway.listComputers()).toHaveLength(0)
    await dialer.stop()
  })
})
