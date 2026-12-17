/**
 * The hub's reorder buffer for numbered terminal writes (`pty-write-order`): a client
 * has several keys in flight, the hub's async checks may finish them in any order,
 * and each stream's writes still reach the session in the order typed.
 */
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createPtyWriteOrder, PTY_WRITE_ORDER_GAP_MS } from './pty-write-order'

afterEach(() => {
  vi.useRealTimers()
})

describe('pty write order', () => {
  it('writes that arrive out of order are applied in seq order, each answered with its own result', async () => {
    const order = createPtyWriteOrder()
    const applied: string[] = []
    const run = (data: string) => () => {
      applied.push(data)
      return data.length
    }
    const c = order.admit('k', 2, run('ccc'))
    const a = order.admit('k', 0, run('a'))
    expect(applied).toEqual(['a'])
    const b = order.admit('k', 1, run('bb'))
    expect(applied).toEqual(['a', 'bb', 'ccc'])
    expect([await a, await b, await c]).toEqual([1, 2, 3])
  })

  it('streams are independent', () => {
    const order = createPtyWriteOrder()
    const applied: string[] = []
    void order.admit('k1', 1, () => applied.push('k1:1'))
    void order.admit('k2', 0, () => applied.push('k2:0'))
    expect(applied).toEqual(['k2:0'])
  })

  it('a seq that never comes (refused by a check) is skipped after the gap wait; arriving later it still applies', async () => {
    vi.useFakeTimers()
    const order = createPtyWriteOrder()
    const applied: number[] = []
    void order.admit('k', 0, () => applied.push(0))
    void order.admit('k', 2, () => applied.push(2))
    void order.admit('k', 3, () => applied.push(3))
    vi.advanceTimersByTime(PTY_WRITE_ORDER_GAP_MS - 1)
    expect(applied).toEqual([0])
    vi.advanceTimersByTime(1)
    expect(applied).toEqual([0, 2, 3])
    void order.admit('k', 1, () => applied.push(1))
    expect(applied).toEqual([0, 2, 3, 1])
  })

  it('a seq already applied, sent again (a resent request), is not applied twice', async () => {
    const order = createPtyWriteOrder()
    const applied: number[] = []
    void order.admit('k', 0, () => applied.push(0))
    expect(await order.admit('k', 0, () => applied.push(99))).toBe(true)
    expect(applied).toEqual([0])
  })

  it('a failing write answers its own caller and does not stop the stream', async () => {
    const order = createPtyWriteOrder()
    const applied: number[] = []
    const b = order.admit('k', 1, () => applied.push(1))
    const a = order.admit('k', 0, () => {
      throw new Error('gone')
    })
    await expect(a).rejects.toThrow('gone')
    await b
    expect(applied).toEqual([1])
  })

  it('a stream holding too many writes refuses more instead of growing', async () => {
    const order = createPtyWriteOrder({ maxHeld: 2 })
    void order.admit('k', 1, () => 1)
    void order.admit('k', 2, () => 2)
    await expect(order.admit('k', 3, () => 3)).rejects.toThrow(/too many/)
  })
})
