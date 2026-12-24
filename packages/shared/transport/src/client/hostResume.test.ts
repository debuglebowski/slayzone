/**
 * A hub socket across a host sleep (laptop lid closed, macOS dark wakes).
 *
 * Measured before this existed (2026-12-05, a remote hub): after the lid opened the
 * renderer noticed its dead socket only at its next keepalive (13s), and its first
 * replacement died with the network still settling — 44s to a stable connection. A
 * hub that had been unreachable during the sleep sat in tRPC's 30s backoff, and
 * Chromium's `ws.close()` on a peer that stopped answering does not fire `close` for
 * over 20s (closing-handshake timeout), so even a keepalive that noticed waited on it.
 *
 * Only the network is simulated; the client, its reconnect loop, the pacer and the
 * wire are the real ones, under fake timers.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { TRPCClient } from '@trpc/client'
import { initTRPC } from '@trpc/server'
import { wireSuperjson } from '@slayzone/trpc-server/wire'
import { createConnectPacer, exponentialBackoff, setHubConnectProbe } from './connectPacing'
import { HUB_SOCKET_CLOSE } from './socketCloseCodes'
import { type HubSocketStatus, setHubSocketProbe } from './socketStatus'
import { _resetHubConnectTraces } from './connectTrace'
import { createHostResumeSource, type HostResumeKind } from './hostResume'
import { setLocalHubUpBridge } from './localHubUp'
import { createTrpcWsClient } from './runtime'
import { createSocketLiveness } from './socketLiveness'

const t = initTRPC.create({ transformer: wireSuperjson })
const router = t.router({
  ping: t.procedure.query(() => 'pong'),
  write: t.procedure.mutation(() => 'pong')
})

interface Message {
  id: number
  method: string
  params?: { path: string }
}

/**
 * Sockets whose peer the test controls. A `dead` socket is one the network lost
 * silently: what it sends goes nowhere, and closing it never completes (Chromium
 * waits out its closing handshake) — so it never fires `close` by itself.
 */
function network() {
  let accepting = true
  let silent = false
  const sockets: TestSocket[] = []
  const bySid = new Map<string, TestSocket>()
  class TestSocket extends EventTarget {
    static CONNECTING = 0
    static OPEN = 1
    static CLOSING = 2
    static CLOSED = 3
    readyState = 0
    dead = silent
    responseDelay = 5
    /** A frame the hub is still sending until this time: what it sends next arrives after it. */
    onWireUntil = 0
    calls: string[] = []
    pings = 0
    /** Frames the hub got from this socket (`dead`: they go nowhere). */
    hubReceived = 0
    /** The hub no longer knows this socket (it reaped it, or restarted). */
    forgotten = false
    closedWith: { code?: number; reason?: string } | null = null
    constructor(url: string | URL) {
      super()
      sockets.push(this)
      const sid = new URL(String(url)).searchParams.get('sid')
      if (sid) bySid.set(sid, this)
      setTimeout(() => {
        if (!accepting) {
          this.readyState = 3
          this.dispatchEvent(new Event('error'))
          this.dispatchEvent(new Event('close'))
        } else {
          this.readyState = 1
          this.dispatchEvent(new Event('open'))
        }
      }, 0)
    }
    close(code?: number, reason?: string) {
      if (this.readyState >= 2) return
      this.closedWith = { code, reason }
      const connecting = this.readyState === 0
      this.readyState = this.dead ? 2 : 3
      if (connecting) this.dispatchEvent(new Event('error'))
      if (!this.dead) this.dispatchEvent(new Event('close'))
    }
    receive(data: string) {
      this.dispatchEvent(new MessageEvent('message', { data }))
    }
    send(data: string) {
      if (this.readyState !== 1) throw new Error('Socket is not open')
      if (!this.dead) this.hubReceived++
      if (data === 'PING') {
        this.pings++
        // The hub answers at once, but in order: behind any frame still on the wire.
        const delay = Math.max(5, this.onWireUntil - Date.now())
        setTimeout(() => this.readyState === 1 && !this.dead && this.receive('PONG'), delay)
        return
      }
      if (data === 'PONG') return
      const decoded: Message | Message[] = JSON.parse(data)
      for (const message of Array.isArray(decoded) ? decoded : [decoded]) {
        this.calls.push(message.params!.path)
        if (this.dead) continue
        setTimeout(() => {
          if (this.readyState !== 1 || this.dead) return
          this.receive(
            JSON.stringify({ id: message.id, result: { data: wireSuperjson.serialize('pong') } })
          )
        }, this.responseDelay)
      }
    }
  }
  /** What the hub says of a socket (`GET /api/trpc-sockets/status`). */
  const status = (sid: string): HubSocketStatus => {
    const ws = bySid.get(sid)
    if (!ws || ws.forgotten || ws.readyState !== 1) return { known: false }
    return { known: true, received: ws.hubReceived, heardAgoMs: 0, bufferedBytes: 0 }
  }
  return {
    sockets,
    status,
    WebSocket: TestSocket as unknown as typeof WebSocket,
    silenceNewSockets: () => {
      silent = true
    },
    accept: (value: boolean) => {
      accepting = value
    }
  }
}

function manualHost() {
  const listeners = new Set<(kind: HostResumeKind) => void>()
  return {
    hostResume: (listener: (kind: HostResumeKind) => void) => {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    },
    resume: (kind: HostResumeKind = 'wake') => {
      for (const listener of listeners) listener(kind)
    },
    listenerCount: () => listeners.size
  }
}

const URL_ = 'ws://hub.test:4100/trpc'
/** Jitter at its top: each wait is the full default backoff (the pre-jitter schedule). */
const TOP_OF_JITTER = (): number => 1
const clients: Array<{ close: () => Promise<void> }> = []
const advance = (ms = 10) => vi.advanceTimersByTimeAsync(ms)

// The reconnect loop's jitter at its top: each wait is the full default backoff, the
// schedule these timings are written against (connectPacing.ts `jitteredBackoff`).
beforeEach(() => {
  vi.spyOn(Math, 'random').mockReturnValue(1)
})

afterEach(async () => {
  vi.mocked(Math.random).mockRestore()
  for (const client of clients.splice(0)) {
    const closed = client.close()
    await advance(5_000)
    await closed
  }
  setHubConnectProbe(null)
  setHubSocketProbe(null)
  _resetHubConnectTraces()
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

function setup() {
  vi.useFakeTimers()
  const net = network()
  vi.stubGlobal('WebSocket', net.WebSocket)
  const host = manualHost()
  const { client: runtimeClient, wsClient } = createTrpcWsClient({
    url: URL_,
    hostResume: host.hostResume
  })
  clients.push(wsClient)
  return { net, host, wsClient, client: runtimeClient as unknown as TRPCClient<typeof router> }
}

describe('pacer: host resumed', () => {
  it('restarts the retry schedule from its first step', () => {
    const pacer = createConnectPacer(URL_, {
      now: () => 0,
      probe: () => null,
      random: TOP_OF_JITTER
    })
    expect([1, 2, 3, 4, 5].map((i) => pacer.retryDelayMs(i))).toEqual([
      2_000, 4_000, 8_000, 16_000, 30_000
    ])
    pacer.noteHostResumed()
    // The loop's next delays, for its next indices: back to the first steps.
    expect([6, 7, 8].map((i) => pacer.retryDelayMs(i))).toEqual([
      exponentialBackoff(1),
      exponentialBackoff(2),
      exponentialBackoff(3)
    ])
  })

  it('a fresh loop after a drop starts at once, as before', () => {
    const pacer = createConnectPacer(URL_, {
      now: () => 0,
      probe: () => null,
      random: TOP_OF_JITTER
    })
    pacer.noteHostResumed()
    expect(pacer.retryDelayMs(0)).toBe(0)
    expect(pacer.retryDelayMs(1)).toBe(2_000)
  })

  it('does nothing while connected: a later drop keeps the usual schedule', async () => {
    const pacer = createConnectPacer(URL_, {
      now: () => 0,
      probe: () => null,
      random: TOP_OF_JITTER
    })
    await pacer.url()
    pacer.onOpen()
    pacer.noteHostResumed()
    expect(pacer.retryDelayMs(3)).toBe(8_000)
  })
})

describe('socket liveness', () => {
  it('keeps a socket that answers the check', async () => {
    const { net } = setup()
    const liveness = createSocketLiveness({ closeGraceMs: 1_000 })
    const ws = new net.WebSocket('ws://x')
    await advance()
    liveness.adopt(ws)
    liveness.check(3_000)
    await advance(4_000)
    expect(ws.readyState).toBe(1)
    expect((ws as unknown as { pings: number }).pings).toBe(1)
  })

  it('closes a socket that stays silent, and counts it closed when the peer never acknowledges', async () => {
    const { net } = setup()
    const liveness = createSocketLiveness({ closeGraceMs: 1_000 })
    const ws = new net.WebSocket('ws://x')
    await advance()
    liveness.adopt(ws)
    ;(ws as unknown as { dead: boolean }).dead = true
    const closed = vi.fn()
    ws.addEventListener('close', closed)
    liveness.check(3_000)
    await advance(2_999)
    expect(ws.readyState).toBe(1)
    await advance(1)
    expect(ws.readyState).toBe(2) // closing, and the peer will never answer
    expect(closed).not.toHaveBeenCalled()
    await advance(1_000)
    expect(closed).toHaveBeenCalledTimes(1)
  })

  it('a close the peer acknowledges is not doubled', async () => {
    const { net } = setup()
    const liveness = createSocketLiveness({ closeGraceMs: 1_000 })
    const ws = new net.WebSocket('ws://x')
    await advance()
    liveness.adopt(ws)
    const closed = vi.fn()
    ws.addEventListener('close', closed)
    ws.close()
    await advance(5_000)
    expect(closed).toHaveBeenCalledTimes(1)
  })
})

describe('in-flight calls on a silent hub socket', () => {
  /** The hub answers for its sockets (a hub with `trpc-socket-status`), after `ms`. */
  function hubAnswers(net: ReturnType<typeof network>, ms = 20) {
    const asked = vi.fn(
      ({ sid }: { sid: string }) =>
        new Promise<HubSocketStatus>((resolve) => setTimeout(() => resolve(net.status(sid)), ms))
    )
    setHubSocketProbe(asked)
    return asked
  }

  // The purpose of 89d1db316: a read on a socket that really stalled is recovered, on
  // a new socket, once — and a write is never sent twice.
  it.each([
    ['the PING never reached the hub', (ws: { dead: boolean }) => (ws.dead = true)],
    [
      'the hub no longer knows the socket',
      (ws: { dead: boolean; forgotten: boolean }) => {
        ws.dead = true
        ws.forgotten = true
      }
    ]
  ])('recovers concurrent reads once, never resends writes (%s)', async (_case, stall) => {
    const { net, client } = setup()
    hubAnswers(net)
    await Promise.all([client.ping.query(), advance(50)])
    const first = net.sockets[0]
    expect(first.pings).toBe(0)
    stall(first)
    const result = Promise.allSettled([
      client.ping.query(),
      client.ping.query(),
      client.write.mutate()
    ])
    await advance(1_500)
    expect(first.pings).toBe(1)
    expect(first.closedWith?.code).toBe(HUB_SOCKET_CLOSE.slowCall.code)
    expect(net.sockets).toHaveLength(2)
    expect(first.calls).toEqual(['ping', 'ping', 'ping', 'write'])
    expect(net.sockets[1].calls).toEqual(['ping', 'ping'])
    expect(await result).toEqual([
      { status: 'fulfilled', value: 'pong' },
      { status: 'fulfilled', value: 'pong' },
      {
        status: 'rejected',
        reason: expect.objectContaining({ message: expect.stringContaining('Lost connection') })
      }
    ])
  })

  it('keeps a socket whose PONG waits behind a large response the hub is still sending', async () => {
    const { net, client } = setup()
    const asked = hubAnswers(net)
    await Promise.all([client.ping.query(), advance(50)])
    // The hub got everything (PING included); its answer is one big frame still on
    // the way, and the browser fires nothing until the whole frame is in.
    net.sockets[0].responseDelay = 5_000
    net.sockets[0].onWireUntil = Date.now() + 5_000
    const result = client.ping.query()
    await advance(5_100)
    expect(asked).toHaveBeenCalled()
    expect(await result).toBe('pong')
    expect(net.sockets).toHaveLength(1)
    expect(net.sockets[0].closedWith).toBeNull()
  })

  it('never closes a socket for a slow call on a hub that cannot say (older hub)', async () => {
    const { net, client } = setup()
    // No socket probe installed: an older hub, or no way to ask it.
    await Promise.all([client.ping.query(), advance(50)])
    net.sockets[0].dead = true
    void client.ping.query().catch(() => undefined)
    await advance(5_000)
    expect(net.sockets).toHaveLength(1)
    expect(net.sockets[0].readyState).toBe(1)
    // The hub ends it (teardown: nothing is left waiting on it).
    net.sockets[0].dead = false
    net.sockets[0].close()
  })

  it('never closes a socket for a slow call when the hub cannot be asked', async () => {
    const { net, client } = setup()
    setHubSocketProbe(async () => null)
    await Promise.all([client.ping.query(), advance(50)])
    net.sockets[0].dead = true
    void client.ping.query().catch(() => undefined)
    await advance(5_000)
    expect(net.sockets).toHaveLength(1)
    net.sockets[0].dead = false
    net.sockets[0].close()
  })

  it('does not ask the hub about a socket that answered', async () => {
    const { net, client } = setup()
    const asked = hubAnswers(net)
    await Promise.all([client.ping.query(), advance(50)])
    net.sockets[0].responseDelay = 3_000
    const result = client.ping.query()
    await advance(3_100)
    expect(await result).toBe('pong')
    expect(net.sockets).toHaveLength(1)
    expect(net.sockets[0].pings).toBe(1)
    // The PONG answered within the window: nothing to ask.
    expect(asked).not.toHaveBeenCalled()
  })

  it('cancels the active check when the last caller aborts', async () => {
    const { net, client } = setup()
    hubAnswers(net, 2_000)
    await Promise.all([client.ping.query(), advance(50)])
    const first = net.sockets[0]
    first.dead = true
    const controller = new AbortController()
    const result = Promise.allSettled([client.ping.query(undefined, { signal: controller.signal })])
    await advance(300)
    expect(first.pings).toBe(1)
    controller.abort()
    await advance(3_000)
    expect((await result)[0].status).toBe('rejected')
    expect(first.readyState).toBe(1)
    expect(net.sockets).toHaveLength(1)
    first.dead = false
  })

  it('does not resurrect a closing client to retry a read', async () => {
    const { net, client, wsClient } = setup()
    hubAnswers(net)
    await Promise.all([client.ping.query(), advance(50)])
    net.sockets[0].dead = true
    const result = Promise.allSettled([client.ping.query()])
    await advance(300)
    const closed = wsClient.close()
    await advance(4_000)
    await closed
    expect((await result)[0].status).toBe('rejected')
    expect(net.sockets).toHaveLength(1)
  })

  it('does not replay a read after an ordinary server close', async () => {
    const { net, client } = setup()
    hubAnswers(net)
    await Promise.all([client.ping.query(), advance(50)])
    net.sockets[0].responseDelay = 500
    const result = Promise.allSettled([client.ping.query()])
    await advance(20)
    net.sockets[0].close()
    await advance(1_200)
    expect((await result)[0].status).toBe('rejected')
    expect(net.sockets.flatMap((ws) => ws.calls)).toEqual(['ping', 'ping'])
  })

  it('gives up after a single retry when the replacement is silent too', async () => {
    const { net, client } = setup()
    hubAnswers(net)
    await Promise.all([client.ping.query(), advance(50)])
    net.sockets[0].dead = true
    net.silenceNewSockets()
    const result = Promise.allSettled([client.ping.query()])
    await advance(4_000)
    expect(net.sockets.flatMap((ws) => ws.calls)).toEqual(['ping', 'ping', 'ping'])
    expect((await result)[0].status).toBe('rejected')
  })
})

describe('client across a host sleep', () => {
  it('a socket that died during the sleep is replaced right after the wake', async () => {
    const { net, host, client } = setup()
    await expect(
      Promise.all([client.ping.query(), advance(50)]).then(([value]) => value)
    ).resolves.toBe('pong')
    expect(net.sockets).toHaveLength(1)
    ;(net.sockets[0] as unknown as { dead: boolean }).dead = true
    host.resume()
    // Check window (3s) + unacknowledged-close grace (2s), far below the keepalive's
    // 15s + 10s, and with no wait on the browser's closing handshake at all.
    await advance(5_100)
    expect(net.sockets).toHaveLength(2)
    expect(net.sockets[0].closedWith?.code).toBe(HUB_SOCKET_CLOSE.wake.code)
    expect(net.sockets[1].readyState).toBe(1)
    await expect(
      Promise.all([client.ping.query(), advance(50)]).then(([value]) => value)
    ).resolves.toBe('pong')
  })

  it('a socket still receiving a large frame after the wake is kept when the hub says it got the PING', async () => {
    const { net, host, client } = setup()
    setHubSocketProbe(async ({ sid }) => net.status(sid))
    await Promise.all([client.ping.query(), advance(50)])
    net.sockets[0].responseDelay = 6_000
    net.sockets[0].onWireUntil = Date.now() + 6_000
    const result = client.ping.query()
    await advance(50)
    host.resume()
    await advance(6_100)
    expect(await result).toBe('pong')
    expect(net.sockets).toHaveLength(1)
  })

  it('the network returning does not judge an open socket (only a wake does)', async () => {
    const { net, host, client } = setup()
    await Promise.all([client.ping.query(), advance(50)])
    ;(net.sockets[0] as unknown as { dead: boolean }).dead = true
    host.resume('network')
    await advance(5_100)
    expect(net.sockets).toHaveLength(1)
    expect(net.sockets[0].closedWith).toBeNull()
  })

  it('the network returning retries an unreachable hub now', async () => {
    const { net, host, client } = setup()
    net.accept(false)
    void client.ping.query().catch(() => undefined)
    await advance(30_500)
    const before = net.sockets.length
    host.resume('network')
    await advance(10)
    expect(net.sockets).toHaveLength(before + 1)
  })

  it('a socket the keepalive gives up on soon after it opened is retried on a backoff', async () => {
    const { net, client } = setup()
    await Promise.all([client.ping.query(), advance(50)])
    ;(net.sockets[0] as unknown as { dead: boolean }).dead = true
    await advance(27_100)
    expect(net.sockets).toHaveLength(1)
    // Lived under 30s: a failed attempt, so the loop waits its first step (≤ 2s).
    await advance(2_000)
    expect(net.sockets).toHaveLength(2)
    expect(net.sockets[0].closedWith?.code).toBe(HUB_SOCKET_CLOSE.keepalive.code)
  })

  it('a socket that survived the sleep is kept', async () => {
    const { net, host, client } = setup()
    await Promise.all([client.ping.query(), advance(50)])
    host.resume()
    await advance(6_000)
    expect(net.sockets).toHaveLength(1)
    expect(net.sockets[0].readyState).toBe(1)
  })

  it('a hub unreachable during the sleep is retried at the wake, then on the first steps again', async () => {
    const { net, host, client } = setup()
    net.accept(false)
    void client.ping.query().catch(() => undefined)
    // Initial + loop attempts at 0, 2, 6, 14, 30s; the loop now waits 30s.
    await advance(30_500)
    const before = net.sockets.length
    host.resume()
    await advance(10)
    expect(net.sockets).toHaveLength(before + 1)
    // Still down: the next attempt is the first step (2s), not the 30s cap.
    await advance(2_000)
    expect(net.sockets).toHaveLength(before + 2)
    net.accept(true)
    await advance(4_000)
    expect(net.sockets.at(-1)!.readyState).toBe(1)
  })

  it('a keepalive that gives up on an unresponsive peer reconnects without waiting on the browser', async () => {
    const { net, client } = setup()
    await Promise.all([client.ping.query(), advance(50)])
    // A stable socket (up 30s+): its loss is retried at once, not on a backoff.
    await advance(30_000)
    expect(net.sockets).toHaveLength(1)
    ;(net.sockets[0] as unknown as { dead: boolean }).dead = true
    // Keepalive: ping after 15s idle, 10s for the pong, then `ws.close()` — which on
    // a dead peer never fires `close` by itself. The grace (2s) stands in for it.
    await advance(27_100)
    expect(net.sockets).toHaveLength(2)
    expect(net.sockets[0].closedWith?.code).toBe(HUB_SOCKET_CLOSE.keepalive.code)
    expect(net.sockets[1].readyState).toBe(1)
  })

  it('closing the client stops listening for wakes', async () => {
    const { host, wsClient } = setup()
    expect(host.listenerCount()).toBe(1)
    const closed = wsClient.close()
    await advance()
    await closed
    clients.splice(clients.indexOf(wsClient), 1)
    expect(host.listenerCount()).toBe(0)
  })
})

describe('host resume source', () => {
  function fakeClock() {
    let fire: ((frozenMs: number) => void) | null = null
    return {
      clock: () => ({
        onResume: (listener: (event: { resumedAt: number; frozenMs: number }) => void) => {
          fire = (frozenMs) => listener({ resumedAt: 0, frozenMs })
          return () => {
            fire = null
          }
        }
      }),
      freeze: (frozenMs: number) => fire?.(frozenMs),
      listening: () => fire !== null
    }
  }

  function fakeBridge() {
    const listeners = new Set<() => void>()
    return {
      bridge: (listener: () => void) => {
        listeners.add(listener)
        return () => {
          listeners.delete(listener)
        }
      },
      wake: () => {
        for (const listener of listeners) listener()
      },
      size: () => listeners.size
    }
  }

  it('with the host’s wake events: reports them and the network, never a ticker freeze', () => {
    const ticker = fakeClock()
    const host = fakeBridge()
    const network = new EventTarget()
    const source = createHostResumeSource({
      clock: ticker.clock,
      network,
      hostWake: () => host.bridge,
      hidden: () => false
    })
    const listener = vi.fn()
    const stop = source(listener)
    ticker.freeze(600_000)
    expect(listener).not.toHaveBeenCalled()
    host.wake()
    network.dispatchEvent(new Event('online'))
    expect(listener.mock.calls).toEqual([['wake'], ['network']])
    stop()
    host.wake()
    network.dispatchEvent(new Event('online'))
    expect(listener).toHaveBeenCalledTimes(2)
    expect(host.size()).toBe(0)
  })

  it('without them: a ticker freeze is a wake past 10s visible, 75s hidden', () => {
    const ticker = fakeClock()
    let hidden = false
    const source = createHostResumeSource({
      clock: ticker.clock,
      network: null,
      hostWake: () => null,
      hidden: () => hidden
    })
    const listener = vi.fn()
    const stop = source(listener)
    ticker.freeze(9_000)
    expect(listener).not.toHaveBeenCalled()
    ticker.freeze(10_000)
    expect(listener.mock.calls).toEqual([['wake']])
    hidden = true
    // A hidden window's timers are throttled to about once a minute: not a sleep.
    ticker.freeze(65_000)
    expect(listener).toHaveBeenCalledTimes(1)
    ticker.freeze(75_000)
    expect(listener).toHaveBeenCalledTimes(2)
    stop()
    expect(ticker.listening()).toBe(false)
  })
})

describe('the local hub serves again (localHubUp.ts)', () => {
  /** A window whose hub on `url` is down, its reconnect loop deep in its backoff. */
  async function waitingOutBackoff(url: string) {
    vi.useFakeTimers()
    const net = network()
    vi.stubGlobal('WebSocket', net.WebSocket)
    const listeners = new Set<(port: number) => void>()
    setLocalHubUpBridge((listener) => {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    })
    const { wsClient } = createTrpcWsClient({ url, hostResume: () => () => undefined })
    setLocalHubUpBridge(null)
    clients.push(wsClient)
    await advance()
    net.accept(false)
    net.sockets[0].close()
    await advance(20_000) // 2s + 4s + 8s: now in the 16s wait
    const tried = net.sockets.length
    net.accept(true)
    await advance(100)
    expect(net.sockets.length).toBe(tried)
    const up = (port: number): void => {
      for (const listener of listeners) listener(port)
    }
    return { net, tried, up, listeners, wsClient }
  }

  it('connects at once when the host says so', async () => {
    const { net, tried, up } = await waitingOutBackoff('ws://127.0.0.1:4100/trpc?windowId=1')
    up(4100)
    await advance()
    expect(net.sockets.length).toBe(tried + 1)
    expect(net.sockets[tried].readyState).toBe(1)
  })

  it('another port or another host’s hub is not it', async () => {
    const { net, tried, up } = await waitingOutBackoff('ws://127.0.0.1:4100/trpc')
    up(4101)
    await advance()
    expect(net.sockets.length).toBe(tried)
    const remote = await waitingOutBackoff('ws://hub.test:4100/trpc')
    expect(remote.listeners.size).toBe(0)
  })

  it('a closed client stops listening', async () => {
    const { listeners, wsClient } = await waitingOutBackoff('ws://127.0.0.1:4100/trpc')
    expect(listeners.size).toBe(1)
    void wsClient.close()
    expect(listeners.size).toBe(0)
  })
})
