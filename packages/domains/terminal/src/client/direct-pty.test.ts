/**
 * A terminal's direct link (docs/direct-link.md): stream output straight from the
 * computer into the same seq-ordered delivery the hub stream uses, catch up the
 * gap first, route reads and keystrokes direct while the lease lives, and go back
 * to the hub — then try again — when it ends.
 */
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  __resetDirectPtyForTest,
  DIRECT_WRITE_DEADLINE_MS,
  directPtyFor,
  ptyBufferSince,
  ptyWrite,
  startDirectPtyLink
} from './direct-pty'
import { hubHasFeature } from '@slayzone/transport/client'
import { __resetPtyAttachForTest, attachPty } from './pty-attach'

afterEach(() => {
  __resetDirectPtyForTest()
  __resetPtyAttachForTest()
  vi.useRealTimers()
})

type Chunk = { sessionId: string; seq: number; data: string }

function fakeLease() {
  const writes: string[] = []
  let handlers:
    | {
        onStarted?: () => void
        onData: (c: Chunk) => void
        onError?: (e: unknown) => void
        onComplete?: () => void
      }
    | undefined
  const lost = new Set<(r: string) => void>()
  let released = false
  const lease = {
    computerId: 'c1',
    client: {
      pty: {
        onData: {
          subscribe: (_input: unknown, h: NonNullable<typeof handlers>) => {
            handlers = h
            return { unsubscribe: () => undefined }
          }
        },
        getBufferSince: {
          query: async ({ afterSeq }: { afterSeq: number }) => ({
            chunks: [
              { seq: afterSeq + 1, data: 'gap1' },
              { seq: afterSeq + 2, data: 'gap2' }
            ].filter((c) => c.seq <= 6),
            currentSeq: 6,
            prelude: ''
          })
        },
        write: {
          mutate: async ({ data }: { data: string; writeId?: string }) => {
            writes.push(data)
            return true
          }
        },
        attach: {
          query: async () => ({
            exists: true,
            size: null,
            buffer: { chunks: [], currentSeq: 6, prelude: '' }
          })
        }
      }
    },
    onLost: (cb: (r: string) => void) => {
      lost.add(cb)
      return () => lost.delete(cb)
    },
    release: () => {
      released = true
    }
  }
  return {
    lease,
    writes,
    start: () => handlers?.onStarted?.(),
    data: (seq: number, data: string) => handlers?.onData({ sessionId: 's1', seq, data }),
    error: () => handlers?.onError?.(new Error('FORBIDDEN')),
    lose: (r = 'closed') => {
      for (const cb of [...lost]) cb(r)
    },
    released: () => released
  }
}

function setup(leases: Array<ReturnType<typeof fakeLease> | null>) {
  let wakeCb: (() => void) | undefined
  const delivered: Array<[number, string]> = []
  let lastSeq = 4
  const acquired: number[] = []
  let connectedCb: ((id: string) => void) | undefined
  const manager = {
    acquire: async () => {
      acquired.push(Date.now())
      const next = leases.shift()
      return next ? (next.lease as never) : null
    },
    onComputerConnected: (cb: (id: string) => void) => {
      connectedCb = cb
      return () => undefined
    }
  }
  const stop = startDirectPtyLink({
    sessionId: 's1',
    manager,
    deliver: (data, seq) => {
      if (seq <= lastSeq) return
      lastSeq = seq
      delivered.push([seq, data])
    },
    lastSeq: () => lastSeq,
    wake: (cb) => {
      wakeCb = cb
      return () => undefined
    },
    retryMs: 60_000,
    lostRetryMs: 1_000
  })
  return {
    delivered,
    acquired,
    stop,
    computerConnected: () => connectedCb?.('c1'),
    wake: () => wakeCb?.()
  }
}

const flush = () => new Promise((r) => setTimeout(r, 0))

describe('startDirectPtyLink', () => {
  it('catches up the gap before live chunks, in seq order, then streams', async () => {
    const l = fakeLease()
    const { delivered } = setup([l])
    await flush()
    // A live chunk racing the catch-up waits for it.
    l.data(7, 'live7')
    l.start()
    await flush()
    l.data(8, 'live8')
    expect(delivered).toEqual([
      [5, 'gap1'],
      [6, 'gap2'],
      [7, 'live7'],
      [8, 'live8']
    ])
  })

  it('routes keystrokes and backfill direct while the lease lives, the hub otherwise', async () => {
    const l = fakeLease()
    setup([l])
    const hubWrites: string[] = []
    const hub = {
      pty: {
        write: {
          mutate: async ({ data }: { data: string }) => {
            hubWrites.push(data)
            return true
          }
        },
        getBufferSince: { query: async () => ({ chunks: [], currentSeq: 0, prelude: 'hub' }) }
      }
    }
    await ptyWrite(hub, 's1', 'before')
    await flush()
    expect(directPtyFor('s1')).not.toBeNull()
    await ptyWrite(hub, 's1', 'ls\r')
    expect(l.writes).toEqual(['ls\r'])
    expect(hubWrites).toEqual(['before'])
    expect((await ptyBufferSince(hub, 's1', 0))?.currentSeq).toBe(6)
    l.lose()
    expect(directPtyFor('s1')).toBeNull()
    await ptyWrite(hub, 's1', 'after')
    expect(hubWrites).toEqual(['before', 'after'])
  })

  it('a refused direct write (grant gone) goes to the hub instead of being lost', async () => {
    const l = fakeLease()
    l.lease.client.pty.write.mutate = async () => {
      throw Object.assign(new Error('no capability'), { data: { code: 'FORBIDDEN' } })
    }
    setup([l])
    await flush()
    const hubWrites: string[] = []
    const hub = {
      pty: {
        write: {
          mutate: async ({ data }: { data: string }) => {
            hubWrites.push(data)
            return true
          }
        },
        getBufferSince: { query: async () => null }
      }
    }
    await ptyWrite(hub, 's1', 'x')
    expect(hubWrites).toEqual(['x'])
  })

  // M2: a half-open socket never settles a write, and a socket that closed between
  // send and unlink rejects with no error code. Neither keystroke may be lost.
  const hubCapture = () => {
    const hubWrites: string[] = []
    const hub = {
      pty: {
        write: {
          mutate: async ({ data }: { data: string }) => {
            hubWrites.push(data)
            return true
          }
        },
        getBufferSince: { query: async () => null }
      }
    }
    return { hub, hubWrites }
  }

  it('a direct write past its deadline goes to the hub, and the lease is dropped', async () => {
    const l = fakeLease()
    l.lease.client.pty.write.mutate = () => new Promise<boolean>(() => undefined)
    const { acquired } = setup([l])
    await flush()
    vi.useFakeTimers()
    const { hub, hubWrites } = hubCapture()
    const written = ptyWrite(hub, 's1', 'k')
    await vi.advanceTimersByTimeAsync(DIRECT_WRITE_DEADLINE_MS + 1)
    expect(await written).toBe(true)
    expect(hubWrites).toEqual(['k'])
    // Off the half-open socket at once: later keystrokes go to the hub without waiting.
    expect(directPtyFor('s1')).toBeNull()
    expect(acquired.length).toBe(1)
  })

  // R1: the review's repro. The direct write lands but answers after the deadline;
  // the hub copy reaches the same computer. With one id on both, it is applied once.
  it('a late direct write and its hub retry carry one id: the computer applies it once', async () => {
    const applied: string[] = []
    const seen = new Set<string>()
    const computer = (data: string, writeId?: string) => {
      if (writeId !== undefined && seen.has(writeId)) return
      if (writeId !== undefined) seen.add(writeId)
      applied.push(data)
    }
    const l = fakeLease()
    l.lease.client.pty.write.mutate = (input: { data: string; writeId?: string }) =>
      new Promise<boolean>((resolve) =>
        setTimeout(() => {
          computer(input.data, input.writeId)
          resolve(true)
        }, DIRECT_WRITE_DEADLINE_MS + 1_000)
      )
    setup([l])
    await flush()
    vi.useFakeTimers()
    const hub = {
      pty: {
        write: {
          mutate: async ({ data, writeId }: { data: string; writeId?: string }) => {
            computer(data, writeId)
            return true
          }
        },
        getBufferSince: { query: async () => null }
      }
    }
    const written = ptyWrite(hub, 's1', '\r')
    await vi.advanceTimersByTimeAsync(DIRECT_WRITE_DEADLINE_MS + 2_000)
    expect(await written).toBe(true)
    expect(applied).toEqual(['\r'])
  })

  it('a write the computer could not take directly (session not there) goes to the hub with the same id', async () => {
    const l = fakeLease()
    const directIds: Array<string | undefined> = []
    l.lease.client.pty.write.mutate = async ({ writeId }: { data: string; writeId?: string }) => {
      directIds.push(writeId)
      return false
    }
    setup([l])
    await flush()
    const hubIds: Array<string | undefined> = []
    const hub = {
      pty: {
        write: {
          mutate: async ({ writeId }: { data: string; writeId?: string }) => {
            hubIds.push(writeId)
            return true
          }
        },
        getBufferSince: { query: async () => null }
      }
    }
    expect(await ptyWrite(hub, 's1', 'k')).toBe(true)
    expect(hubIds).toEqual(directIds)
    expect(hubIds).toHaveLength(1)
  })

  it('keys reach the computer in the order typed when a direct write falls back to the hub', async () => {
    const order: string[] = []
    const l = fakeLease()
    let first = true
    l.lease.client.pty.write.mutate = (input: { data: string; writeId?: string }) => {
      if (first) {
        first = false
        // No answer: past the deadline it goes to the hub, and the lease drops.
        return new Promise<boolean>(() => undefined)
      }
      order.push(`direct:${input.data}`)
      return Promise.resolve(true)
    }
    setup([l])
    await flush()
    vi.useFakeTimers()
    const hub = {
      pty: {
        write: {
          mutate: async ({ data }: { data: string }) => {
            order.push(`hub:${data}`)
            return true
          }
        },
        getBufferSince: { query: async () => null }
      }
    }
    const a = ptyWrite(hub, 's1', 'a')
    const b = ptyWrite(hub, 's1', 'b')
    await vi.advanceTimersByTimeAsync(DIRECT_WRITE_DEADLINE_MS + 1)
    expect(await a).toBe(true)
    expect(await b).toBe(true)
    expect(order).toEqual(['hub:a', 'hub:b'])
  })

  it.each([{ exists: false }, { exists: true, unavailable: 'computer-offline' }])(
    'an incomplete hub attach (%j) cannot displace the direct session',
    async (answer) => {
      const l = fakeLease()
      const attached =
        Promise.withResolvers<Awaited<ReturnType<typeof l.lease.client.pty.attach.query>>>()
      const ready = await l.lease.client.pty.attach.query()
      l.lease.client.pty.attach.query = () => attached.promise
      setup([l])
      await flush()
      vi.useFakeTimers()
      const relay = vi.fn(async () => ({ ...answer, state: null, buffer: null }))
      const hub = { pty: { attach: { query: relay }, getState: { query: async () => 'idle' } } }
      const result = attachPty(hub as never, 's1', -1)
      await vi.advanceTimersByTimeAsync(160)
      expect(relay).toHaveBeenCalledOnce()
      attached.resolve(ready)
      await expect(result).resolves.toMatchObject({ exists: true, buffer: { currentSeq: 6 } })
    }
  )

  it('a stalled direct attach races the hub at 150ms and keeps the lease', async () => {
    const l = fakeLease()
    ;(l.lease.client.pty.attach as { query: unknown }).query = () => new Promise(() => undefined)
    setup([l])
    await flush()
    vi.useFakeTimers()
    const hub = {
      pty: {
        attach: {
          query: async () => ({
            exists: true,
            state: 'idle',
            buffer: { chunks: [], currentSeq: 6 }
          })
        },
        getState: { query: async () => 'idle' },
        exists: { query: async () => true },
        getBufferSince: { query: async () => null }
      }
    }
    const relay = vi.spyOn(hub.pty.attach, 'query')
    const attached = attachPty(hub as never, 's1', -1)
    await vi.advanceTimersByTimeAsync(150)
    expect(relay).toHaveBeenCalledOnce()
    expect(await attached).toMatchObject({ exists: true, buffer: { currentSeq: 6 } })
    expect(directPtyFor('s1')).toBe(l.lease.client)
  })

  it('every write gets its own id', async () => {
    const ids: Array<string | undefined> = []
    const hub = {
      pty: {
        write: {
          mutate: async ({ writeId }: { data: string; writeId?: string }) => {
            ids.push(writeId)
            return true
          }
        },
        getBufferSince: { query: async () => null }
      }
    }
    await ptyWrite(hub, 'nolink', 'a')
    await ptyWrite(hub, 'nolink', 'b')
    expect(ids.every((id) => typeof id === 'string' && id.length > 0)).toBe(true)
    expect(new Set(ids).size).toBe(2)
  })

  it('a direct write that failed in transport (no error code) goes to the hub', async () => {
    const l = fakeLease()
    l.lease.client.pty.write.mutate = async () => {
      throw new Error('WebSocket closed')
    }
    setup([l])
    await flush()
    const { hub, hubWrites } = hubCapture()
    expect(await ptyWrite(hub, 's1', 'x')).toBe(true)
    expect(hubWrites).toEqual(['x'])
    expect(directPtyFor('s1')).toBeNull()
  })

  it('a backfill past its deadline is read from the hub', async () => {
    const l = fakeLease()
    l.lease.client.pty.getBufferSince.query = () => new Promise(() => undefined)
    setup([l])
    await flush()
    vi.useFakeTimers()
    const hub = {
      pty: {
        write: { mutate: async () => true },
        getBufferSince: { query: async () => ({ chunks: [], currentSeq: 9, prelude: 'hub' }) }
      }
    }
    const read = ptyBufferSince(hub, 's1', 0)
    await vi.advanceTimersByTimeAsync(DIRECT_WRITE_DEADLINE_MS + 1)
    expect((await read)?.currentSeq).toBe(9)
  })

  it('re-acquires after the lease is lost; at once when the computer reconnects', async () => {
    vi.useFakeTimers()
    const first = fakeLease()
    const second = fakeLease()
    const { acquired, computerConnected } = setup([first, null, second])
    await vi.advanceTimersByTimeAsync(0)
    first.lose()
    expect(first.released()).toBe(true)
    await vi.advanceTimersByTimeAsync(1_000)
    expect(acquired.length).toBe(2) // relay answer: wait the long retry …
    computerConnected() // … unless the computer reconnects
    await vi.advanceTimersByTimeAsync(0)
    expect(acquired.length).toBe(3)
    expect(directPtyFor('s1')).not.toBeNull()
  })

  it('stops cleanly: releases the lease and never re-acquires', async () => {
    vi.useFakeTimers()
    const l = fakeLease()
    const { stop, acquired } = setup([l])
    await vi.advanceTimersByTimeAsync(0)
    stop()
    expect(l.released()).toBe(true)
    expect(directPtyFor('s1')).toBeNull()
    await vi.advanceTimersByTimeAsync(120_000)
    expect(acquired.length).toBe(1)
  })
})

describe('two terminals of one session (double mount)', () => {
  it('one ending does not take the other off the direct link (they share one socket)', async () => {
    const shared = fakeLease()
    const mk = () =>
      startDirectPtyLink({
        sessionId: 's1',
        manager: {
          acquire: async () => shared.lease as never,
          onComputerConnected: () => () => undefined
        },
        deliver: () => undefined,
        lastSeq: () => -1
      })
    const stopA = mk()
    await flush()
    const stopB = mk()
    await flush()
    stopA()
    expect(directPtyFor('s1')).not.toBeNull()
    stopB()
    expect(directPtyFor('s1')).toBeNull()
  })
})

describe('a session that starts after its terminal mounted', () => {
  it('is retried as soon as the session wakes (it started), not after the long retry', async () => {
    vi.useFakeTimers()
    const later = fakeLease()
    const { acquired, wake } = setup([null, later])
    await vi.advanceTimersByTimeAsync(0)
    expect(acquired.length).toBe(1) // the pty did not exist yet: relay answer
    wake()
    await vi.advanceTimersByTimeAsync(0)
    expect(acquired.length).toBe(2)
    expect(directPtyFor('s1')).not.toBeNull()
  })
})

describe('keystrokes through a hub that orders writes (`pty-write-order`)', () => {
  function slowHub(features: string[]) {
    const calls: Array<{ data: string; order?: { stream: string; seq: number } }> = []
    const replies: Array<(v: boolean) => void> = []
    const hub = {
      hub: { describe: { query: async () => ({ features }) } },
      pty: {
        write: {
          mutate: (input: { data: string; order?: { stream: string; seq: number } }) => {
            calls.push({ data: input.data, ...(input.order ? { order: input.order } : {}) })
            return new Promise<boolean>((resolve) => replies.push(resolve))
          }
        },
        getBufferSince: { query: async () => null }
      }
    }
    return { hub, calls, replies }
  }

  it('several keys go out before the first is answered, numbered in typing order', async () => {
    const { hub, calls, replies } = slowHub(['pty-write-order'])
    expect(await hubHasFeature(hub as never, 'pty-write-order')).toBe(true)
    const typed = ['l', 's', '\r'].map((k) => ptyWrite(hub, 's9', k))
    await Promise.resolve()
    expect(calls.map((c) => [c.data, c.order?.seq])).toEqual([
      ['l', 0],
      ['s', 1],
      ['\r', 2]
    ])
    for (const reply of replies) reply(true)
    expect(await Promise.all(typed)).toEqual([true, true, true])
  })

  it('an older hub: one key at a time, unnumbered, as before', async () => {
    const { hub, calls, replies } = slowHub([])
    expect(await hubHasFeature(hub as never, 'pty-write-order')).toBe(false)
    const first = ptyWrite(hub, 's8', 'a')
    const second = ptyWrite(hub, 's8', 'b')
    await Promise.resolve()
    expect(calls).toEqual([{ data: 'a' }])
    replies[0]?.(true)
    await first
    await vi.waitFor(() => expect(calls).toEqual([{ data: 'a' }, { data: 'b' }]))
    replies[1]?.(true)
    await second
  })
})
