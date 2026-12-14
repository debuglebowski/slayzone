// @vitest-environment node
/**
 * The hub pings every `/trpc` socket and terminates one it has heard nothing from
 * (no pong, no message) for the heartbeat window — the same 45s `/computers` uses,
 * on the same sleep-aware clock. A half-dead socket otherwise kept its subscriptions
 * (and the hub's listeners) until TCP gave up. Real sockets; fake clock and timer.
 */
import { afterEach, describe, expect, it } from 'vitest'
import type { AddressInfo } from 'node:net'
import { WebSocket, WebSocketServer } from 'ws'
import { DEFAULT_HEARTBEAT_TIMEOUT_MS } from '@slayzone/computer-transport/server'
import { createTrpcSocketHeartbeat, TRPC_PING_INTERVAL_MS } from './trpc-socket-heartbeat'

function fakeClock() {
  let awake = 0
  let resumedAt = 0
  return {
    awakeNow: () => awake,
    lastResumeAt: () => resumedAt,
    advance: (ms: number) => {
      awake += ms
    },
    resume: (at: number) => {
      resumedAt = at
    }
  }
}

function manualTimer() {
  let tick: (() => void) | null = null
  let interval = 0
  return {
    timers: {
      setInterval: (fn: () => void, ms: number) => {
        tick = fn
        interval = ms
        return 1
      },
      clearInterval: () => {
        tick = null
      }
    },
    tick: () => tick?.(),
    get interval() {
      return interval
    },
    get armed() {
      return tick !== null
    }
  }
}

const cleanups: Array<() => unknown> = []
afterEach(async () => {
  while (cleanups.length) await cleanups.pop()?.()
})

async function setup(opts: { clientAnswersPings: boolean }) {
  const clock = fakeClock()
  const timer = manualTimer()
  const reaped: number[] = []
  const heartbeat = createTrpcSocketHeartbeat<WebSocket>({
    clock,
    timers: timer.timers,
    onReap: (_socket, silentMs) => reaped.push(silentMs)
  })
  cleanups.push(() => heartbeat.stop())
  const wss = new WebSocketServer({ host: '127.0.0.1', port: 0 })
  await new Promise<void>((r) => wss.once('listening', () => r()))
  const serverSide = new Promise<WebSocket>((resolve) =>
    wss.on('connection', (ws) => {
      heartbeat.track(ws)
      resolve(ws)
    })
  )
  cleanups.push(
    () =>
      new Promise<void>((r) => {
        for (const c of wss.clients) c.terminate()
        wss.close(() => r())
      })
  )
  const client = new WebSocket(`ws://127.0.0.1:${(wss.address() as AddressInfo).port}`, {
    autoPong: opts.clientAnswersPings
  })
  cleanups.push(() => client.terminate())
  await new Promise<void>((r) => client.once('open', () => r()))
  const server = await serverSide
  const pings = { count: 0 }
  client.on('ping', () => pings.count++)
  const closed = new Promise<void>((r) => server.once('close', () => r()))
  /** Advance the clock by one ping interval, tick, and let the frames cross. */
  const step = async (): Promise<void> => {
    clock.advance(TRPC_PING_INTERVAL_MS)
    timer.tick()
    await new Promise((r) => setTimeout(r, 30))
  }
  return { clock, timer, reaped, heartbeat, server, client, pings, closed, step }
}

describe('trpc socket heartbeat', () => {
  it('matches /computers: the same 45s window; pings every 15s', async () => {
    expect(DEFAULT_HEARTBEAT_TIMEOUT_MS).toBe(45_000)
    const s = await setup({ clientAnswersPings: true })
    expect(s.timer.interval).toBe(TRPC_PING_INTERVAL_MS)
    expect(TRPC_PING_INTERVAL_MS).toBe(15_000)
  })

  it('pings each socket; one that answers is never terminated', async () => {
    const s = await setup({ clientAnswersPings: true })
    for (let i = 0; i < 8; i++) await s.step()
    expect(s.pings.count).toBeGreaterThanOrEqual(7)
    expect(s.server.readyState).toBe(WebSocket.OPEN)
    expect(s.reaped).toEqual([])
  })

  it('terminates a socket silent for the window and reports how long', async () => {
    const s = await setup({ clientAnswersPings: false })
    await s.step()
    await s.step()
    expect(s.server.readyState).toBe(WebSocket.OPEN)
    await s.step()
    await s.closed
    expect(s.reaped).toEqual([45_000])
  })

  it('a message counts as heard, like a pong', async () => {
    const s = await setup({ clientAnswersPings: false })
    for (let i = 0; i < 6; i++) {
      s.client.send('{"id":1,"method":"subscription.stop"}')
      await new Promise((r) => setTimeout(r, 20))
      await s.step()
    }
    expect(s.server.readyState).toBe(WebSocket.OPEN)
    expect(s.reaped).toEqual([])
  })

  it('after the hub itself froze, every socket gets a fresh window', async () => {
    const s = await setup({ clientAnswersPings: false })
    await s.step()
    await s.step()
    // The hub slept: whatever the peer sent meanwhile could not be read.
    s.clock.resume(Date.now())
    await s.step()
    expect(s.server.readyState).toBe(WebSocket.OPEN)
    await s.step()
    await s.step()
    expect(s.server.readyState).toBe(WebSocket.OPEN)
    await s.step()
    await s.closed
    expect(s.reaped).toHaveLength(1)
  })

  it('a closed socket is forgotten; stop clears the timer', async () => {
    const s = await setup({ clientAnswersPings: false })
    s.client.close()
    await s.closed
    for (let i = 0; i < 4; i++) await s.step()
    expect(s.reaped).toEqual([])
    s.heartbeat.stop()
    expect(s.timer.armed).toBe(false)
  })
})
