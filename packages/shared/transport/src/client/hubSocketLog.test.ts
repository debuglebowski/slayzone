import { afterEach, describe, expect, it } from 'vitest'
import {
  _resetHubSocketCloses,
  HUB_SOCKET_CLOSE_LOG_SIZE,
  hubSocketCloses,
  subscribeHubSocketCloses,
  watchHubSocketClose
} from './hubSocketLog'

class FakeSocket extends EventTarget {
  close(code?: number, reason?: string) {
    this.dispatchEvent(
      Object.assign(new Event('close'), {
        code: code ?? 1005,
        reason: reason ?? '',
        wasClean: true
      })
    )
  }
  hubCloses(code: number, reason: string, wasClean = true) {
    this.dispatchEvent(Object.assign(new Event('close'), { code, reason, wasClean }))
  }
}

function clock(start = 1_000) {
  let t = start
  return { now: () => t, advance: (ms: number) => (t += ms) }
}

afterEach(() => _resetHubSocketCloses())

describe('hub socket close log', () => {
  it('records a close by the hub with its code, reason and how long the socket lived', () => {
    const c = clock()
    const ws = new FakeSocket()
    watchHubSocketClose(ws as unknown as WebSocket, { hubId: 'h1', url: 'wss://hub/trpc' }, c.now)
    c.advance(5_000)
    ws.hubCloses(4401, 'signed out')
    expect(hubSocketCloses()).toEqual([
      {
        hubId: 'h1',
        url: 'wss://hub/trpc',
        code: 4401,
        reason: 'signed out',
        wasClean: true,
        openedAt: 1_000,
        closedAt: 6_000,
        durationMs: 5_000,
        closedBy: 'remote'
      }
    ])
  })

  it('says when this app closed the socket, and logs a socket once', () => {
    const ws = new FakeSocket()
    watchHubSocketClose(ws as unknown as WebSocket, { hubId: null, url: 'ws://127.0.0.1/trpc' })
    ws.close()
    // A late native close after a synthetic one (socketLiveness) is the same close.
    ws.hubCloses(1006, '', false)
    expect(hubSocketCloses()).toHaveLength(1)
    expect(hubSocketCloses()[0]).toMatchObject({ code: 1005, closedBy: 'app' })
  })

  it('tells listeners, newest last, and keeps a bounded log', () => {
    const seen: number[] = []
    const stop = subscribeHubSocketCloses((close) => seen.push(close.code))
    for (let i = 0; i < HUB_SOCKET_CLOSE_LOG_SIZE + 5; i++) {
      const ws = new FakeSocket()
      watchHubSocketClose(ws as unknown as WebSocket, { hubId: 'h', url: 'u' })
      ws.hubCloses(4000 + i, '')
    }
    stop()
    expect(seen).toHaveLength(HUB_SOCKET_CLOSE_LOG_SIZE + 5)
    const log = hubSocketCloses()
    expect(log).toHaveLength(HUB_SOCKET_CLOSE_LOG_SIZE)
    expect(log.at(-1)?.code).toBe(4000 + HUB_SOCKET_CLOSE_LOG_SIZE + 4)
  })
})
