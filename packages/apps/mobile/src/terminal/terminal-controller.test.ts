/**
 * The phone's terminal reads and types over the direct link when it has one
 * (docs/direct-link.md), and over the hub otherwise.
 */
import { DIRECT_CALL_DEADLINE_MS } from '@slayzone/transport/client'
import { TerminalController } from './terminal-controller'

function hubClient() {
  const calls: Array<[string, unknown]> = []
  const rec =
    (path: string, answer: unknown) =>
    async (input: unknown): Promise<unknown> => {
      calls.push([path, input])
      return answer
    }
  const client = {
    pty: {
      attach: {
        query: rec('hub.attach', {
          exists: true,
          state: 'idle',
          buffer: { chunks: [], currentSeq: 3 }
        })
      },
      getBufferSince: { query: rec('hub.getBufferSince', { chunks: [], currentSeq: 3 }) },
      write: { mutate: rec('hub.write', true) },
      touch: { mutate: rec('hub.touch', true) }
    }
  }
  return { client, calls }
}

function directClient(opts: { refuseWrites?: boolean } = {}) {
  const calls: Array<[string, unknown]> = []
  const rec =
    (path: string, answer: unknown) =>
    async (input: unknown): Promise<unknown> => {
      calls.push([path, input])
      return answer
    }
  const client = {
    pty: {
      attach: {
        query: rec('direct.attach', {
          exists: true,
          size: null,
          buffer: { chunks: [], currentSeq: 9, prelude: '' }
        })
      },
      getBufferSince: {
        query: rec('direct.getBufferSince', { chunks: [], currentSeq: 9, prelude: '' })
      },
      write: {
        mutate: opts.refuseWrites
          ? async () => {
              throw Object.assign(new Error('no capability'), { data: { code: 'FORBIDDEN' } })
            }
          : rec('direct.write', true)
      }
    }
  }
  return { client, calls }
}

describe('TerminalController: direct link', () => {
  it('reads and writes through the hub until a direct client is set, then direct', async () => {
    const hub = hubClient()
    const direct = directClient()
    const c = new TerminalController(
      's',
      hub.client as never,
      () => undefined,
      (run) => run()
    )
    await c.write('a')
    expect(hub.calls.map(([p]) => p)).toEqual(['hub.write'])
    c.setDirect(direct.client as never)
    await c.write('b')
    await c.feed.restart()
    expect(direct.calls.map(([p]) => p)).toEqual(['direct.write', 'direct.attach'])
    c.setDirect(null)
    await c.write('c')
    expect(hub.calls.map(([p]) => p)).toEqual(['hub.write', 'hub.write'])
    c.dispose()
  })

  it('a write the computer refused (grant gone) goes to the hub', async () => {
    const hub = hubClient()
    const c = new TerminalController(
      's',
      hub.client as never,
      () => undefined,
      (run) => run()
    )
    c.setDirect(directClient({ refuseWrites: true }).client as never)
    await c.write('x')
    expect(hub.calls).toEqual([
      ['hub.write', { sessionId: 's', data: 'x', writeId: expect.any(String) }]
    ])
    c.dispose()
  })

  it('a write the computer could not take directly (session not started) goes to the hub, same id', async () => {
    const hub = hubClient()
    const direct = directClient()
    direct.client.pty.write.mutate = (async (input: unknown) => {
      direct.calls.push(['direct.write', input])
      return false
    }) as never
    const c = new TerminalController(
      's',
      hub.client as never,
      () => undefined,
      (run) => run()
    )
    c.setDirect(direct.client as never)
    await c.write('x')
    const [, sent] = direct.calls[0] ?? []
    const id = (sent as { writeId: string }).writeId
    expect(hub.calls).toEqual([['hub.write', { sessionId: 's', data: 'x', writeId: id }]])
    c.dispose()
  })

  it('keys reach the computer in the order typed when a direct write falls back to the hub', async () => {
    jest.useFakeTimers()
    try {
      const order: string[] = []
      const hub = hubClient()
      hub.client.pty.write.mutate = (async (input: { data: string }) => {
        order.push(`hub:${input.data}`)
        return true
      }) as never
      const direct = directClient()
      let first = true
      direct.client.pty.write.mutate = ((input: { data: string }) => {
        if (first) {
          first = false
          return new Promise(() => undefined)
        }
        order.push(`direct:${input.data}`)
        return Promise.resolve(true)
      }) as never
      const c = new TerminalController(
        's',
        hub.client as never,
        () => undefined,
        (run) => run()
      )
      c.setDirect(direct.client as never, () => c.setDirect(null))
      const a = c.write('a')
      const b = c.write('b')
      await jest.advanceTimersByTimeAsync(DIRECT_CALL_DEADLINE_MS + 1)
      await a
      await b
      expect(order).toEqual(['hub:a', 'hub:b'])
      c.dispose()
    } finally {
      jest.useRealTimers()
    }
  })

  it('races a stalled attach over the hub without duplicating keystrokes', async () => {
    jest.useFakeTimers()
    try {
      const hub = hubClient()
      const direct = directClient()
      direct.client.pty.attach.query = () => new Promise(() => {})
      const c = new TerminalController(
        's',
        hub.client as never,
        () => undefined,
        (run) => run()
      )
      c.setDirect(direct.client as never)
      const read = c.feed.restart()
      await jest.advanceTimersByTimeAsync(150)
      expect(hub.calls.map(([p]) => p)).toEqual(['hub.attach'])
      await read
      await c.write('x')
      expect(direct.calls.map(([p]) => p)).toEqual(['direct.write'])
      c.dispose()
    } finally {
      jest.useRealTimers()
    }
  })

  it('a long paged read over the direct link is not cut off while each page answers in time', async () => {
    jest.useFakeTimers()
    try {
      const hub = hubClient()
      const direct = directClient()
      // A losing relay cannot truncate a healthy multi-page direct read.
      hub.client.pty.attach.query = async () => {
        throw new Error('relay offline')
      }
      let page = 0
      direct.client.pty.attach.query = (() =>
        new Promise((r) =>
          setTimeout(
            () =>
              r({
                exists: true,
                size: null,
                buffer: { chunks: [{ seq: 0, data: 'p0' }], currentSeq: 3, prelude: '', more: true }
              }),
            DIRECT_CALL_DEADLINE_MS - 500
          )
        )) as never
      direct.client.pty.getBufferSince.query = ((input: { afterSeq: number }) =>
        new Promise((r) =>
          setTimeout(() => {
            page++
            const seq = input.afterSeq + 1
            r({ chunks: [{ seq, data: `p${seq}` }], currentSeq: 3, prelude: '', more: seq < 3 })
          }, DIRECT_CALL_DEADLINE_MS - 500)
        )) as never
      const c = new TerminalController(
        's',
        hub.client as never,
        () => undefined,
        (run) => run()
      )
      c.setDirect(direct.client as never)
      const restarted = c.feed.restart()
      await jest.advanceTimersByTimeAsync(DIRECT_CALL_DEADLINE_MS * 10)
      await restarted
      expect(page).toBe(3)
      expect(hub.calls.filter(([p]) => p === 'hub.attach')).toEqual([])
      c.dispose()
    } finally {
      jest.useRealTimers()
    }
  })

  // A half-open socket never settles a write; a closed one rejects with no code. The
  // keystroke goes to the hub, and the link is reported lost (back to the relay).
  it('a write with no answer in time, or a transport failure, goes to the hub and drops the link', async () => {
    jest.useFakeTimers()
    try {
      const hub = hubClient()
      const c = new TerminalController(
        's',
        hub.client as never,
        () => undefined,
        (run) => run()
      )
      let lost = 0
      const hanging = {
        pty: { write: { mutate: () => new Promise(() => undefined) } }
      }
      c.setDirect(hanging as never, () => {
        lost++
      })
      const written = c.write('k')
      await jest.advanceTimersByTimeAsync(DIRECT_CALL_DEADLINE_MS + 1)
      await written
      expect(hub.calls).toEqual([
        ['hub.write', { sessionId: 's', data: 'k', writeId: expect.any(String) }]
      ])
      expect(lost).toBe(1)

      const closed = {
        pty: {
          write: {
            mutate: async () => {
              throw new Error('WebSocket closed')
            }
          }
        }
      }
      c.setDirect(closed as never, () => {
        lost++
      })
      await c.write('j')
      expect(hub.calls.at(-1)).toEqual([
        'hub.write',
        { sessionId: 's', data: 'j', writeId: expect.any(String) }
      ])
      expect(lost).toBe(2)
      c.dispose()
    } finally {
      jest.useRealTimers()
    }
  })

  // R1: a late direct write is also sent through the hub — with the same id, so the
  // computer applies it once.
  it('a late direct write and its hub retry carry one id', async () => {
    jest.useFakeTimers()
    try {
      const ids: Array<[string, string | undefined]> = []
      const hub = {
        pty: {
          write: {
            mutate: async (input: { writeId?: string }) => {
              ids.push(['hub', input.writeId])
              return true
            }
          }
        }
      }
      const c = new TerminalController(
        's',
        hub as never,
        () => undefined,
        (run) => run()
      )
      const late = {
        pty: {
          write: {
            mutate: (input: { writeId?: string }) => {
              ids.push(['direct', input.writeId])
              return new Promise(() => undefined)
            }
          }
        }
      }
      c.setDirect(late as never, () => undefined)
      const written = c.write('\r')
      await jest.advanceTimersByTimeAsync(DIRECT_CALL_DEADLINE_MS + 1)
      await written
      expect(ids.map(([path]) => path)).toEqual(['direct', 'hub'])
      expect(typeof ids[0]?.[1]).toBe('string')
      expect(ids[1]?.[1]).toBe(ids[0]?.[1])
      c.dispose()
    } finally {
      jest.useRealTimers()
    }
  })
})
