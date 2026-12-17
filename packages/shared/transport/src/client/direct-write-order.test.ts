/**
 * A terminal's keystrokes reach the computer in the order they were typed, whichever
 * path each takes (docs/direct-link.md): a direct write that falls back to the hub
 * must not be overtaken by a later key that went direct.
 */
import { describe, expect, it } from 'vitest'
import { createOrderedPtyWriter } from './direct-write-order'

function deferred<T>() {
  let resolve!: (v: T) => void
  const promise = new Promise<T>((r) => (resolve = r))
  return { promise, resolve }
}
const flush = () => new Promise((r) => setTimeout(r, 0))

describe('ordered pty writer', () => {
  it('a later key waits for a direct write still in flight, then goes after it (coalesced)', async () => {
    let direct = true
    const sent: Array<[string, string]> = []
    const pending: Array<ReturnType<typeof deferred<boolean>>> = []
    const writer = createOrderedPtyWriter({
      isDirect: () => direct,
      send: (path, data) => {
        sent.push([path, data])
        const d = deferred<boolean>()
        pending.push(d)
        return d.promise
      }
    })
    const a = writer.write('a')
    const b = writer.write('b')
    const c = writer.write('c')
    await flush()
    expect(sent).toEqual([['direct', 'a']])
    // 'a' fell back to the hub and the link dropped meanwhile; 'b','c' follow it.
    direct = false
    pending[0]?.resolve(true)
    expect(await a).toBe(true)
    await flush()
    expect(sent).toEqual([
      ['direct', 'a'],
      ['hub', 'bc']
    ])
    pending[1]?.resolve(true)
    expect(await b).toBe(true)
    expect(await c).toBe(true)
  })

  it('holds Enter behind prompt text while the hub checks the earlier write', async () => {
    const sent: string[] = []
    const prompt = deferred<boolean>()
    const writer = createOrderedPtyWriter({
      isDirect: () => false,
      send: (_path, data) => {
        sent.push(data)
        return sent.length === 1 ? prompt.promise : Promise.resolve(true)
      }
    })
    const text = writer.write('review this')
    const rest = writer.write(' change')
    const enter = writer.write('\r')
    const sentBeforePromptAcknowledged = [...sent]
    prompt.resolve(true)
    expect(await Promise.all([text, rest, enter])).toEqual([true, true, true])
    expect(sentBeforePromptAcknowledged).toEqual(['review this'])
    expect(sent).toEqual(['review this', ' change\r'])
    expect(writer.idle()).toBe(true)
  })

  it('a key that goes direct waits for hub writes still in flight', async () => {
    let direct = false
    const sent: Array<[string, string]> = []
    const hubA = deferred<boolean>()
    const writer = createOrderedPtyWriter({
      isDirect: () => direct,
      send: (path, data) => {
        sent.push([path, data])
        return path === 'hub' ? hubA.promise : Promise.resolve(true)
      }
    })
    void writer.write('a')
    await flush()
    direct = true
    const b = writer.write('b')
    await flush()
    expect(sent).toEqual([['hub', 'a']])
    hubA.resolve(true)
    expect(await b).toBe(true)
    expect(sent).toEqual([
      ['hub', 'a'],
      ['direct', 'b']
    ])
  })

  it('a failed write rejects its own callers only; the next ones still go', async () => {
    let n = 0
    const writer = createOrderedPtyWriter({
      isDirect: () => true,
      send: async () => {
        n++
        if (n === 1) throw new Error('both paths failed')
        return true
      }
    })
    const a = writer.write('a')
    const b = writer.write('b')
    await expect(a).rejects.toThrow('both paths failed')
    expect(await b).toBe(true)
  })
})

describe('ordered pty writer, hub that orders writes itself (`pty-write-order`)', () => {
  function hubWriter(
    opts: { hubOrders?: () => boolean; isDirect?: () => boolean; maxInFlight?: number } = {}
  ) {
    const sent: Array<{ path: string; data: string; order?: { stream: string; seq: number } }> = []
    const pending: Array<ReturnType<typeof deferred<boolean>>> = []
    const writer = createOrderedPtyWriter({
      isDirect: opts.isDirect ?? (() => false),
      hubOrders: opts.hubOrders ?? (() => true),
      ...(opts.maxInFlight !== undefined ? { maxInFlight: opts.maxInFlight } : {}),
      send: (path, data, order) => {
        sent.push({ path, data, ...(order ? { order } : {}) })
        const d = deferred<boolean>()
        pending.push(d)
        return d.promise
      }
    })
    return { writer, sent, pending }
  }

  it('each key goes at once, numbered in typing order, without waiting for the one before', async () => {
    const { writer, sent, pending } = hubWriter()
    const a = writer.write('a')
    const b = writer.write('b')
    const c = writer.write('c')
    await flush()
    expect(sent.map((s) => s.data)).toEqual(['a', 'b', 'c'])
    const stream = sent[0]?.order?.stream
    expect(stream).toEqual(expect.any(String))
    expect(sent.map((s) => s.order)).toEqual([0, 1, 2].map((seq) => ({ stream, seq })))
    // Each settles with its own write.
    pending[1]?.resolve(false)
    pending[0]?.resolve(true)
    pending[2]?.resolve(true)
    expect([await a, await b, await c]).toEqual([true, false, true])
    expect(writer.idle()).toBe(true)
  })

  it('past the in-flight cap, keys typed meanwhile go next as one write', async () => {
    const { writer, sent, pending } = hubWriter({ maxInFlight: 2 })
    void writer.write('a')
    void writer.write('b')
    void writer.write('c')
    void writer.write('d')
    await flush()
    expect(sent.map((s) => s.data)).toEqual(['a', 'b'])
    pending[0]?.resolve(true)
    await flush()
    expect(sent.map((s) => [s.data, s.order?.seq])).toEqual([
      ['a', 0],
      ['b', 1],
      ['cd', 2]
    ])
  })

  it('an older hub (no feature): one write at a time, unnumbered, as before', async () => {
    const { writer, sent, pending } = hubWriter({ hubOrders: () => false })
    void writer.write('a')
    void writer.write('b')
    await flush()
    expect(sent).toEqual([{ path: 'hub', data: 'a' }])
    pending[0]?.resolve(true)
    await flush()
    expect(sent).toEqual([
      { path: 'hub', data: 'a' },
      { path: 'hub', data: 'b' }
    ])
  })

  it('a key that goes direct waits for every numbered hub write still in flight', async () => {
    let direct = false
    const { writer, sent, pending } = hubWriter({ isDirect: () => direct })
    void writer.write('a')
    void writer.write('b')
    await flush()
    direct = true
    void writer.write('c')
    await flush()
    expect(sent.map((s) => s.data)).toEqual(['a', 'b'])
    pending[0]?.resolve(true)
    await flush()
    expect(sent.map((s) => s.data)).toEqual(['a', 'b'])
    pending[1]?.resolve(true)
    await flush()
    expect(sent.map((s) => [s.path, s.data, s.order])).toEqual([
      ['hub', 'a', { stream: expect.any(String), seq: 0 }],
      ['hub', 'b', { stream: expect.any(String), seq: 1 }],
      ['direct', 'c', undefined]
    ])
  })
})
