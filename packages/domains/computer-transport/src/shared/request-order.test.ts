import { describe, expect, it } from 'vitest'
import { HubToComputerMethods } from './frames'
import {
  createRequestOrderer,
  mergePtyWrites,
  PTY_WRITE_BATCH_MAX_CHARS,
  ptyWriteMergeKey,
  requestOrderKey
} from './request-order'

const deferred = <T = void>() => {
  let resolve!: (v: T) => void
  let reject!: (e: unknown) => void
  const promise = new Promise<T>((res, rej) => {
    resolve = res
    reject = rej
  })
  return { promise, resolve, reject }
}
const settle = () => new Promise((r) => setTimeout(r, 0))

describe('requestOrderKey', () => {
  it('orders writes per session, nothing else', () => {
    expect(requestOrderKey(HubToComputerMethods.ptyWrite, { sessionId: 's1', data: 'x' })).toBe(
      'pty.write\u0000s1'
    )
    expect(requestOrderKey(HubToComputerMethods.ptyResize, { sessionId: 's1' })).toBeNull()
    expect(requestOrderKey(HubToComputerMethods.ptyWrite, { data: 'x' })).toBeNull()
  })
})

describe('createRequestOrderer', () => {
  it('pipelined: sends in call order once its own gates pass, never waiting for a reply', async () => {
    const orderer = createRequestOrderer()
    const gates = Array.from({ length: 20 }, () => deferred())
    const sent: number[] = []
    const replies = Array.from({ length: 20 }, () => deferred<string>())
    const results = gates.map((gate, i) =>
      orderer.enqueue('k', {
        params: i,
        pipelined: true,
        gates: () => gate.promise,
        send: (p) => {
          sent.push(p as number)
          return replies[i]!.promise
        }
      })
    )
    // Gates finish in reverse: nothing may overtake the first.
    for (let i = 19; i > 0; i--) gates[i]!.resolve()
    await settle()
    expect(sent).toEqual([])
    gates[0]!.resolve()
    await settle()
    // All 20 out, no reply yet.
    expect(sent).toEqual(Array.from({ length: 20 }, (_, i) => i))
    replies.forEach((r, i) => r.resolve(`r${i}`))
    expect(await Promise.all(results)).toEqual(Array.from({ length: 20 }, (_, i) => `r${i}`))
  })

  it('serialized: the next is sent only after the previous reply settles', async () => {
    const orderer = createRequestOrderer()
    const sent: string[] = []
    const first = deferred<string>()
    const a = orderer.enqueue('k', {
      params: 'a',
      pipelined: false,
      gates: () => Promise.resolve(),
      send: (p) => {
        sent.push(p as string)
        return first.promise
      }
    })
    const b = orderer.enqueue('k', {
      params: 'b',
      pipelined: false,
      gates: () => Promise.resolve(),
      send: (p) => {
        sent.push(p as string)
        return Promise.resolve('rb')
      }
    })
    await settle()
    expect(sent).toEqual(['a'])
    first.reject(new Error('lost'))
    await expect(a).rejects.toThrow('lost')
    expect(await b).toBe('rb')
    expect(sent).toEqual(['a', 'b'])
  })

  it('a refused request is not sent and does not hold up the ones behind it', async () => {
    const orderer = createRequestOrderer()
    const sent: string[] = []
    const send = (p: unknown) => {
      sent.push(p as string)
      return Promise.resolve(p)
    }
    const a = orderer.enqueue('k', {
      params: 'a',
      pipelined: true,
      gates: () => Promise.reject(new Error('not yours')),
      send
    })
    const b = orderer.enqueue('k', { params: 'b', pipelined: true, gates: async () => {}, send })
    await expect(a).rejects.toThrow('not yours')
    expect(await b).toBe('b')
    expect(sent).toEqual(['b'])
  })

  it('a send that throws releases the queue', async () => {
    const orderer = createRequestOrderer()
    const a = orderer.enqueue('k', {
      params: 'a',
      pipelined: true,
      gates: async () => {},
      send: () => {
        throw new Error('connection changed')
      }
    })
    const b = orderer.enqueue('k', {
      params: 'b',
      pipelined: true,
      gates: async () => {},
      send: (p) => Promise.resolve(p)
    })
    await expect(a).rejects.toThrow('connection changed')
    expect(await b).toBe('b')
  })

  it('keys are independent', async () => {
    const orderer = createRequestOrderer()
    const held = deferred()
    const sent: string[] = []
    void orderer.enqueue('k1', {
      params: 'a',
      pipelined: true,
      gates: () => held.promise,
      send: (p) => {
        sent.push(p as string)
        return Promise.resolve()
      }
    })
    await orderer.enqueue('k2', {
      params: 'b',
      pipelined: true,
      gates: async () => {},
      send: (p) => {
        sent.push(p as string)
        return Promise.resolve()
      }
    })
    expect(sent).toEqual(['b'])
    held.resolve()
    await settle()
    expect(sent).toEqual(['b', 'a'])
    expect(orderer.size()).toBe(0)
  })

  it('merges a request into the unsent one before it; both callers get its reply', async () => {
    const orderer = createRequestOrderer()
    const gate = deferred()
    const sent: unknown[] = []
    const opts = (params: string, gates: () => Promise<void>) => ({
      params,
      pipelined: true,
      gates,
      mergeKey: 'same',
      merge: (a: unknown, b: unknown) => `${a as string}${b as string}`,
      send: (p: unknown) => {
        sent.push(p)
        return Promise.resolve({ ok: true, p })
      }
    })
    const a = orderer.enqueue(
      'k',
      opts('a', () => gate.promise)
    )
    const b = orderer.enqueue(
      'k',
      opts('b', () => Promise.reject(new Error('never asked')))
    )
    const c = orderer.enqueue(
      'k',
      opts('c', () => Promise.reject(new Error('never asked')))
    )
    gate.resolve()
    expect(await a).toEqual({ ok: true, p: 'abc' })
    expect(await b).toEqual({ ok: true, p: 'abc' })
    expect(await c).toEqual({ ok: true, p: 'abc' })
    expect(sent).toEqual(['abc'])
  })

  it('never merges across merge keys, into a sent request, or when merge declines', async () => {
    const orderer = createRequestOrderer()
    const sent: unknown[] = []
    const send = (p: unknown) => {
      sent.push(p)
      return Promise.resolve()
    }
    const merge = (a: unknown, b: unknown) =>
      (b as string) === 'big' ? null : `${a as string}${b as string}`
    const gate = deferred()
    const all = [
      orderer.enqueue('k', {
        params: 'a',
        pipelined: true,
        gates: () => gate.promise,
        send,
        mergeKey: 'x',
        merge
      }),
      orderer.enqueue('k', {
        params: 'b',
        pipelined: true,
        gates: async () => {},
        send,
        mergeKey: 'y',
        merge
      }),
      orderer.enqueue('k', {
        params: 'big',
        pipelined: true,
        gates: async () => {},
        send,
        mergeKey: 'y',
        merge
      })
    ]
    gate.resolve()
    await Promise.all(all)
    await orderer.enqueue('k', {
      params: 'd',
      pipelined: true,
      gates: async () => {},
      send,
      mergeKey: 'y',
      merge
    })
    expect(sent).toEqual(['a', 'b', 'big', 'd'])
  })
})

describe('pty write batches', () => {
  const w = (over: Record<string, unknown> = {}) => ({
    sessionId: 's1',
    data: 'x',
    writeId: 'w1',
    ...over
  })

  it('merge key: same session, spawn and conversation watch', () => {
    expect(ptyWriteMergeKey(w())).toBe(ptyWriteMergeKey(w({ data: 'y', writeId: 'w2' })))
    expect(ptyWriteMergeKey(w())).not.toBe(ptyWriteMergeKey(w({ spawnId: 'sp' })))
    expect(ptyWriteMergeKey(w())).not.toBe(ptyWriteMergeKey(w({ watchConversationId: true })))
    expect(ptyWriteMergeKey(w())).not.toBe(ptyWriteMergeKey(w({ sessionId: 's2' })))
    expect(ptyWriteMergeKey({ nope: 1 })).toBeNull()
  })

  it('appends each write with its own id, in order', () => {
    const ab = mergePtyWrites(w({ data: 'a', writeId: 'wa' }), w({ data: 'b', writeId: 'wb' }))
    const abc = mergePtyWrites(ab, w({ data: 'c', writeId: undefined }))
    expect(abc).toEqual({
      sessionId: 's1',
      data: 'a',
      writeId: 'wa',
      more: [{ data: 'b', writeId: 'wb' }, { data: 'c' }]
    })
  })

  it('declines past the batch size', () => {
    const big = 'x'.repeat(PTY_WRITE_BATCH_MAX_CHARS)
    expect(mergePtyWrites(w({ data: big }), w({ data: 'y' }))).toBeNull()
  })
})
