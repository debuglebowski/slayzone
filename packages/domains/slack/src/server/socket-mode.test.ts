import { describe, expect, it, vi } from 'vitest'
import { createSocketModeConnection, type SocketLike, type SocketModeEnvelope } from './socket-mode'

class FakeSocket implements SocketLike {
  sent: unknown[] = []
  closed = false
  private handlers: Record<string, ((arg?: unknown) => void)[]> = {}
  // biome-ignore lint/suspicious/noExplicitAny: one fake for every overload.
  on(event: string, fn: (arg: any) => void): void {
    ;(this.handlers[event] ??= []).push(fn as (arg?: unknown) => void)
  }
  send(data: string): void {
    this.sent.push(JSON.parse(data))
  }
  close(): void {
    if (this.closed) return
    this.closed = true
    this.emit('close')
  }
  emit(event: string, arg?: unknown): void {
    for (const fn of this.handlers[event] ?? []) fn(arg)
  }
  receive(msg: object): void {
    this.emit('message', Buffer.from(JSON.stringify(msg)))
  }
}

function setup(
  opts: { handle?: (e: SocketModeEnvelope) => object | undefined; failOpen?: number } = {}
) {
  const sockets: FakeSocket[] = []
  const timers: { fn: () => void; ms: number }[] = []
  let failOpen = opts.failOpen ?? 0
  const openConnection = vi.fn(async () => {
    if (failOpen > 0) {
      failOpen--
      throw new Error('invalid_auth')
    }
    return `wss://fake/${sockets.length}`
  })
  const handle = vi.fn(opts.handle ?? (() => undefined))
  const conn = createSocketModeConnection({
    api: { openConnection },
    handle,
    connect: () => {
      const s = new FakeSocket()
      sockets.push(s)
      return s
    },
    setTimer: (fn, ms) => {
      const t = { fn, ms }
      timers.push(t)
      return () => timers.splice(timers.indexOf(t), 1)
    },
    now: () => 42
  })
  const flush = () => new Promise((r) => setTimeout(r, 0))
  return { conn, sockets, timers, openConnection, handle, flush }
}

describe('Socket Mode connection', () => {
  it('connects, acks envelopes with the handler payload, ignores redeliveries', async () => {
    const t = setup({ handle: (e) => (e.type === 'slash_commands' ? { text: 'ok' } : undefined) })
    t.conn.start()
    await t.flush()
    const s = t.sockets[0]
    s.receive({ type: 'hello' })
    expect(t.conn.state()).toEqual({ kind: 'connected', since: 42 })

    s.receive({ type: 'slash_commands', envelope_id: 'e1', payload: { text: 'x' } })
    s.receive({ type: 'events_api', envelope_id: 'e2', payload: {} })
    s.receive({ type: 'slash_commands', envelope_id: 'e1', payload: { text: 'x' } })
    expect(t.handle).toHaveBeenCalledTimes(2)
    expect(s.sent).toEqual([
      { envelope_id: 'e1', payload: { text: 'ok' } },
      { envelope_id: 'e2' },
      { envelope_id: 'e1' }
    ])
  })

  it('a throwing handler still acks', async () => {
    const t = setup({
      handle: () => {
        throw new Error('boom')
      }
    })
    t.conn.start()
    await t.flush()
    t.sockets[0].receive({ type: 'interactive', envelope_id: 'e1', payload: {} })
    expect(t.sockets[0].sent).toEqual([{ envelope_id: 'e1' }])
  })

  it('reopens at once after a routine disconnect', async () => {
    const t = setup()
    t.conn.start()
    await t.flush()
    t.sockets[0].receive({ type: 'hello' })
    t.sockets[0].receive({ type: 'disconnect', reason: 'refresh_requested' })
    await t.flush()
    expect(t.sockets).toHaveLength(2)
    expect(t.timers).toHaveLength(0)
  })

  it('backs off while opening fails, then recovers', async () => {
    const t = setup({ failOpen: 2 })
    t.conn.start()
    await t.flush()
    expect(t.conn.state()).toEqual({ kind: 'connecting', lastError: 'invalid_auth' })
    expect(t.timers.map((x) => x.ms)).toEqual([1_000])
    t.timers.shift()!.fn()
    await t.flush()
    expect(t.timers.map((x) => x.ms)).toEqual([2_000])
    t.timers.shift()!.fn()
    await t.flush()
    expect(t.sockets).toHaveLength(1)
    t.sockets[0].receive({ type: 'hello' })
    expect(t.conn.state().kind).toBe('connected')
  })

  it('stop closes the socket and does not reconnect', async () => {
    const t = setup()
    t.conn.start()
    await t.flush()
    t.sockets[0].receive({ type: 'hello' })
    t.conn.stop()
    await t.flush()
    expect(t.sockets[0].closed).toBe(true)
    expect(t.sockets).toHaveLength(1)
    expect(t.conn.state()).toEqual({ kind: 'stopped' })
  })
})
