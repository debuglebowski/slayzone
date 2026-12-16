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
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { TRPCClient } from '@trpc/client'
import { initTRPC } from '@trpc/server'
import { wireSuperjson } from '@slayzone/trpc-server/wire'
import { createConnectPacer, exponentialBackoff, setHubConnectProbe } from './connectPacing'
import { _resetHubConnectTraces } from './connectTrace'
import { createHostResumeSource } from './hostResume'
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
  class TestSocket extends EventTarget {
    static CONNECTING = 0
    static OPEN = 1
    static CLOSING = 2
    static CLOSED = 3
    readyState = 0
    dead = silent
    responseDelay = 5
    calls: string[] = []
    pings = 0
    constructor(_url: string | URL) {
      super()
      sockets.push(this)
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
    close() {
      if (this.readyState >= 2) return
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
      if (data === 'PING') {
        this.pings++
        setTimeout(() => this.readyState === 1 && !this.dead && this.receive('PONG'), 5)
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
  return {
    sockets,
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
  const listeners = new Set<() => void>()
  return {
    hostResume: (listener: () => void) => {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    },
    resume: () => {
      for (const listener of listeners) listener()
    },
    listenerCount: () => listeners.size
  }
}

const URL_ = 'ws://hub.test:4100/trpc'
const clients: Array<{ close: () => Promise<void> }> = []
const advance = (ms = 10) => vi.advanceTimersByTimeAsync(ms)

afterEach(async () => {
  for (const client of clients.splice(0)) {
    const closed = client.close()
    await advance(5_000)
    await closed
  }
  setHubConnectProbe(null)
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
    const pacer = createConnectPacer(URL_, { now: () => 0, probe: () => null })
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
    const pacer = createConnectPacer(URL_, { now: () => 0, probe: () => null })
    pacer.noteHostResumed()
    expect(pacer.retryDelayMs(0)).toBe(0)
    expect(pacer.retryDelayMs(1)).toBe(2_000)
  })

  it('does nothing while connected: a later drop keeps the usual schedule', async () => {
    const pacer = createConnectPacer(URL_, { now: () => 0, probe: () => null })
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
  it.each([false, true])(
    'recovers concurrent reads once, never resends writes (wake=%s)',
    async (wake) => {
      const { net, client, host } = setup()
      await Promise.all([client.ping.query(), advance(50)])
      const first = net.sockets[0]
      expect(first.pings).toBe(0)
      first.dead = true
      if (wake) host.resume()
      const result = Promise.allSettled([
        client.ping.query(),
        client.ping.query(),
        client.write.mutate()
      ])
      await advance(1_200)
      expect(first.pings).toBe(1)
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
    }
  )

  it('recovers sooner when the hub answers a separate health check', async () => {
    const { net, client } = setup()
    await Promise.all([client.ping.query(), advance(50)])
    const health = vi.fn(async () => true)
    setHubConnectProbe(health)
    net.sockets[0].dead = true
    const result = Promise.all([client.ping.query(), client.ping.query()])
    await advance(600)
    expect(health).toHaveBeenCalledTimes(1)
    expect(health).toHaveBeenCalledWith(URL_)
    expect(net.sockets).toHaveLength(2)
    expect(await result).toEqual(['pong', 'pong'])
  })

  it('gives a busy hub time to answer when health is also slow', async () => {
    const { net, client } = setup()
    await Promise.all([client.ping.query(), advance(50)])
    const first = net.sockets[0]
    setHubConnectProbe(() => new Promise((resolve) => setTimeout(() => resolve(true), 1_500)))
    first.dead = true
    const result = Promise.allSettled([client.write.mutate()])
    await advance(1_200)
    expect(first.readyState).toBe(1)
    first.dead = false
    first.receive(JSON.stringify({ id: 2, result: { data: wireSuperjson.serialize('pong') } }))
    await advance(2_000)
    expect(await result).toEqual([{ status: 'fulfilled', value: 'pong' }])
    expect(net.sockets).toHaveLength(1)
  })

  it('lets a slow procedure finish on a responsive socket', async () => {
    const { net, client } = setup()
    await Promise.all([client.ping.query(), advance(50)])
    net.sockets[0].responseDelay = 3_000
    const result = client.ping.query()
    await advance(3_100)
    expect(await result).toBe('pong')
    expect(net.sockets).toHaveLength(1)
    expect(net.sockets[0].pings).toBe(1)
    expect(net.sockets[0].calls).toEqual(['ping', 'ping'])
  })

  it('cancels the active check when the last caller aborts', async () => {
    const { net, client } = setup()
    await Promise.all([client.ping.query(), advance(50)])
    const first = net.sockets[0]
    first.dead = true
    const controller = new AbortController()
    const result = Promise.allSettled([client.ping.query(undefined, { signal: controller.signal })])
    await advance(300)
    expect(first.pings).toBe(1)
    controller.abort()
    await advance(2_000)
    expect((await result)[0].status).toBe('rejected')
    expect(first.readyState).toBe(1)
    expect(net.sockets).toHaveLength(1)
    first.dead = false
  })

  it('does not resurrect a closing client to retry a read', async () => {
    const { net, client, wsClient } = setup()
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
    await Promise.all([client.ping.query(), advance(50)])
    net.sockets[0].dead = true
    net.silenceNewSockets()
    const result = Promise.allSettled([client.ping.query()])
    await advance(3_500)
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
    expect(net.sockets[1].readyState).toBe(1)
    await expect(
      Promise.all([client.ping.query(), advance(50)]).then(([value]) => value)
    ).resolves.toBe('pong')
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
    ;(net.sockets[0] as unknown as { dead: boolean }).dead = true
    // Keepalive: ping after 15s idle, 10s for the pong, then `ws.close()` — which on
    // a dead peer never fires `close` by itself. The grace (2s) stands in for it.
    await advance(27_100)
    expect(net.sockets).toHaveLength(2)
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
  it('tells its listener about a freeze of the process and about the network returning', () => {
    let freeze: (() => void) | null = null
    const network = new EventTarget()
    const source = createHostResumeSource({
      clock: () => ({
        onResume: (listener) => {
          freeze = () => listener({ resumedAt: 0, frozenMs: 60_000 })
          return () => {
            freeze = null
          }
        }
      }),
      network
    })
    const listener = vi.fn()
    const stop = source(listener)
    freeze!()
    network.dispatchEvent(new Event('online'))
    expect(listener).toHaveBeenCalledTimes(2)
    stop()
    network.dispatchEvent(new Event('online'))
    expect(freeze).toBeNull()
    expect(listener).toHaveBeenCalledTimes(2)
  })
})
