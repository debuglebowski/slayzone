/**
 * The SlayZone patch of @trpc/client's ws client (patches/@trpc__client@11.29.0.patch):
 * keepalive, labelled closes, the paired PING, and the cap on call-triggered attempts.
 * Run against both installed builds (ESM and CJS); only the network is simulated.
 */
import { createRequire } from 'node:module'
import { afterEach, describe, expect, it, vi } from 'vitest'
import * as esm from '@trpc/client'

const require = createRequire(import.meta.url)
const cjs: typeof import('@trpc/client') = require('@trpc/client')

interface Message {
  id: number | null
  method: string
  params?: { path: string }
}

function network() {
  let accepting = true
  const sockets: TestSocket[] = []
  class TestSocket extends EventTarget {
    static CONNECTING = 0
    static OPEN = 1
    static CLOSING = 2
    static CLOSED = 3
    readyState = 0
    /** Answer PING with PONG. */
    answerPings = true
    /** Answer each call after this many ms; null = never. */
    responseDelay: number | null = 5
    sent: string[] = []
    closedWith: { code?: number; reason?: string } | null = null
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
    close(code?: number, reason?: string) {
      if (this.readyState >= 2) return
      this.closedWith = { code, reason }
      this.readyState = 3
      this.dispatchEvent(new CloseEvent('close', { code: code ?? 1005, reason: reason ?? '' }))
    }
    receive(data: string) {
      this.dispatchEvent(new MessageEvent('message', { data }))
    }
    send(data: string) {
      if (this.readyState !== 1) throw new Error('Socket is not open')
      this.sent.push(data)
      if (data === 'PING') {
        if (this.answerPings) setTimeout(() => this.readyState === 1 && this.receive('PONG'), 5)
        return
      }
      if (data === 'PONG') return
      const decoded: Message | Message[] = JSON.parse(data)
      for (const message of Array.isArray(decoded) ? decoded : [decoded]) {
        if (message.method === 'subscription.stop') continue
        const delay = this.responseDelay
        if (delay === null) continue
        setTimeout(() => {
          if (this.readyState !== 1) return
          this.receive(JSON.stringify({ id: message.id, result: { type: 'data', data: 'pong' } }))
        }, delay)
      }
    }
  }
  return {
    sockets,
    WebSocket: TestSocket as unknown as typeof WebSocket,
    accept: (value: boolean) => {
      accepting = value
    }
  }
}

type Net = ReturnType<typeof network>
type Sock = Net['sockets'][number]

const advance = (ms = 10) => vi.advanceTimersByTimeAsync(ms)
const closers: Array<() => Promise<void>> = []

afterEach(async () => {
  for (const close of closers.splice(0)) {
    const done = close()
    await advance(5_000)
    await done.catch(() => undefined)
  }
  vi.useRealTimers()
})

const KEEPALIVE = { code: 4100, reason: 'keepalive: no answer to PING' }
const CLOSE_CODES = {
  replaced: { code: 4103, reason: 'replaced' },
  disposed: { code: 4104, reason: 'disposed' },
  openFailed: { code: 4106, reason: 'open failed' }
}

describe.each([
  ['esm', esm],
  ['cjs', cjs]
] as const)('%s build', (_name, trpc) => {
  function setup(
    opts: { keepAlive?: Record<string, unknown>; retryDelayMs?: (i: number) => number } = {}
  ) {
    vi.useFakeTimers()
    const net = network()
    const wsClient = trpc.createWSClient({
      url: 'ws://hub.test/trpc',
      WebSocket: net.WebSocket,
      retryDelayMs: opts.retryDelayMs,
      keepAlive: {
        enabled: true,
        intervalMs: 1_000,
        pongTimeoutMs: 1_000,
        closeCode: KEEPALIVE.code,
        closeReason: KEEPALIVE.reason,
        ...opts.keepAlive
      },
      closeCodes: CLOSE_CODES
    } as Parameters<typeof trpc.createWSClient>[0])
    closers.push(() => wsClient.close())
    const client = trpc.createTRPCClient<never>({
      // No transformer: the fake hub answers plain JSON (`never` router: no inference).
      links: [trpc.wsLink({ client: wsClient } as Parameters<typeof trpc.wsLink>[0])]
    }) as unknown as { ping: { query: () => Promise<unknown> } }
    const call = (path: string) =>
      (client as unknown as Record<string, { query: () => Promise<unknown> }>)[path].query()
    return { net, wsClient, call }
  }

  describe('keepalive', () => {
    it('closes a socket whose hub stops answering, with its code and reason', async () => {
      const { net } = setup()
      await advance()
      const ws = net.sockets[0] as Sock
      ws.answerPings = false
      await advance(990) // ping at 1s (opened at 0, 10ms already advanced)
      await advance(999)
      expect(ws.readyState).toBe(1)
      await advance(1)
      expect(ws.closedWith).toEqual(KEEPALIVE)
    })

    it('counts any message as an answer: a PONG queued behind a big response is not a missed one', async () => {
      const { net } = setup()
      await advance()
      const ws = net.sockets[0] as Sock
      ws.answerPings = false
      await advance(1_000) // ping sent; its PONG is stuck behind a large frame
      await advance(900)
      ws.receive(JSON.stringify({ id: null, result: { type: 'data', data: 'x' } }))
      await advance(900)
      expect(ws.readyState).toBe(1)
      expect(ws.closedWith).toBeNull()
    })

    it('a pong deadline is never left armed behind a newer one', async () => {
      const { net } = setup({ keepAlive: { intervalMs: 1_000, pongTimeoutMs: 1_500 } })
      await advance()
      const ws = net.sockets[0] as Sock
      ws.answerPings = false
      await advance(1_000) // PING #1, deadline at 2.5s
      ws.receive('PONG') // answered: deadline gone
      await advance(1_000) // PING #2 at 2s, deadline at 3.5s
      await advance(1_000) // 3s: an overwritten #1 timer would have closed at 2.5s
      expect(ws.closedWith).toBeNull()
      await advance(600)
      expect(ws.closedWith).toEqual(KEEPALIVE)
    })

    it('counts awake time only: a frozen renderer whose timer fires late gets one more window', async () => {
      const set = vi.fn((fn: () => void, ms: number) => {
        const h = setTimeout(fn, ms)
        return () => clearTimeout(h)
      })
      const { net } = setup({ keepAlive: { timers: { set } } })
      await advance()
      const ws = net.sockets[0] as Sock
      ws.answerPings = false
      await advance(1_000) // ping
      // The renderer stalls 20s: the deadline timer runs, but far later than due.
      vi.setSystemTime(Date.now() + 20_000)
      await advance(1_000)
      expect(ws.readyState).toBe(1)
      expect(set).toHaveBeenCalled()
      // The re-armed window is not stalled: no answer in it → closed.
      await advance(1_000)
      expect(ws.closedWith).toEqual(KEEPALIVE)
    })
  })

  describe('labelled closes', () => {
    it('closes a drained, replaced socket with the replaced code and the reason given', async () => {
      const { net, wsClient } = setup()
      await advance()
      ;(wsClient as unknown as { reconnectNow: (reason?: string) => void }).reconnectNow(
        'token changed'
      )
      await advance(50)
      expect(net.sockets).toHaveLength(2)
      expect(net.sockets[0].closedWith).toEqual({ code: 4103, reason: 'replaced: token changed' })
    })

    it("closes the old socket after the server's reconnect request with the replaced code", async () => {
      const { net } = setup()
      await advance()
      net.sockets[0].receive(JSON.stringify({ id: null, method: 'reconnect' }))
      await advance(50)
      expect(net.sockets[0].closedWith).toEqual({ code: 4103, reason: 'replaced: hub asked' })
    })

    it('closes with the disposed code when the client is closed', async () => {
      const { net, wsClient } = setup()
      await advance()
      const closed = wsClient.close()
      await advance()
      await closed
      expect(net.sockets[0].closedWith).toEqual(CLOSE_CODES.disposed)
    })
  })

  describe('paired PING', () => {
    it('is exported, and pairs each PONG with its own PING', async () => {
      const { net } = setup()
      await advance()
      const sendPing = (trpc as unknown as { sendPing: (ws: WebSocket, cb: () => void) => void })
        .sendPing
      expect(typeof sendPing).toBe('function')
      const ws = net.sockets[0] as unknown as WebSocket
      const first = vi.fn()
      const second = vi.fn()
      sendPing(ws, first)
      sendPing(ws, second)
      await advance(5)
      expect(first).toHaveBeenCalledTimes(1)
      expect(second).toHaveBeenCalledTimes(1)
    })
  })

  describe('calls queued while reconnecting', () => {
    it('make at most one extra attempt per backoff step, however many there are', async () => {
      const { net, call } = setup({ retryDelayMs: (i) => (i === 0 ? 0 : 10_000) })
      await advance()
      net.accept(false)
      net.sockets[0].close() // the hub went away; the loop now waits 10s
      await advance(50)
      const before = net.sockets.length
      for (let i = 0; i < 5; i++) {
        void call('ping').catch(() => undefined)
        await advance(50)
      }
      expect(net.sockets.length - before).toBe(1)
      await advance(10_000) // the step's own attempt
      expect(net.sockets.length - before).toBe(2)
    })
  })
})
