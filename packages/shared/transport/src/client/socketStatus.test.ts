import { isSocketId, SOCKET_ID_QUERY } from '@slayzone/trpc-server/socket-status'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createWatchedWebSocket } from './connectHandshake'
import { newSocketId, withSocketId } from './socketStatus'

describe('socketStatus', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('newSocketId produces a valid 22-char base64url id matching Buffer encoding', () => {
    const sample = Uint8Array.from([
      0x00, 0x10, 0x83, 0x10, 0x51, 0x87, 0x20, 0x92, 0x8b, 0x30, 0xd3, 0x8f, 0x41, 0x14, 0x93, 0xfb
    ])
    vi.stubGlobal('crypto', {
      getRandomValues: (arr: Uint8Array) => {
        arr.set(sample)
        return arr
      }
    })
    const sid = newSocketId()
    expect(isSocketId(sid)).toBe(true)
    expect(sid).toBe(Buffer.from(sample).toString('base64url'))
  })

  it('newSocketId works when crypto and btoa are undefined (Hermes/RN)', () => {
    vi.stubGlobal('crypto', undefined)
    vi.stubGlobal('btoa', undefined)
    const first = newSocketId()
    const second = newSocketId()
    expect(isSocketId(first)).toBe(true)
    expect(isSocketId(second)).toBe(true)
    expect(first).not.toBe(second)
  })

  it('withSocketId appends, merges, replaces exact param, and preserves hash', () => {
    expect(withSocketId('wss://hub.example/trpc', 'abc')).toBe(
      `wss://hub.example/trpc?${SOCKET_ID_QUERY}=abc`
    )
    expect(withSocketId('wss://hub.example/trpc?clientApi=1', 'abc')).toBe(
      `wss://hub.example/trpc?clientApi=1&${SOCKET_ID_QUERY}=abc`
    )
    expect(withSocketId(`wss://hub.example/trpc?${SOCKET_ID_QUERY}=old&sidecar=1`, 'new')).toBe(
      `wss://hub.example/trpc?sidecar=1&${SOCKET_ID_QUERY}=new`
    )
    expect(withSocketId('wss://hub.example/trpc?clientApi=1#frag', 'abc')).toBe(
      `wss://hub.example/trpc?clientApi=1&${SOCKET_ID_QUERY}=abc#frag`
    )
  })

  it('createWatchedWebSocket constructs a socket with valid sid when crypto and btoa are undefined', () => {
    vi.stubGlobal('crypto', undefined)
    vi.stubGlobal('btoa', undefined)
    const openedUrls: string[] = []
    class FakeWebSocket {
      static readonly CONNECTING = 0
      static readonly OPEN = 1
      static readonly CLOSING = 2
      static readonly CLOSED = 3
      readyState = 0
      send(): void {}
      close(): void {
        this.readyState = 3
      }
      addEventListener(): void {}
    }
    vi.stubGlobal('WebSocket', class extends FakeWebSocket {
      constructor(url: string | URL) {
        super()
        openedUrls.push(String(url))
      }
    })

    const Watched = createWatchedWebSocket({
      wsUrl: 'wss://hub.example/trpc',
      probe: () => null
    })
    expect(Watched).toBeDefined()
    const ws = new Watched!('wss://hub.example/trpc?clientApi=1')
    expect(openedUrls).toHaveLength(1)
    const parsed = new URL(openedUrls[0]!)
    expect(parsed.searchParams.get('clientApi')).toBe('1')
    const sid = parsed.searchParams.get(SOCKET_ID_QUERY)
    expect(isSocketId(sid)).toBe(true)
    ws.close()
  })
})
