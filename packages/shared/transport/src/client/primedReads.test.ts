import { afterEach, describe, expect, test, vi } from 'vitest'
import {
  PRIMED_READ_TTL_MS,
  __resetPrimedReadsForTest,
  primeRead,
  primedQuery,
  primedRead,
  readPrimedOr
} from './primedReads'

const client = {}
const other = {}

afterEach(() => {
  vi.useRealTimers()
  __resetPrimedReadsForTest()
})

describe('primed reads', () => {
  test('a primed answer replaces the read once, then the read runs as usual', async () => {
    primeRead(client, 'pty.exists', { sessionId: 's' }, Promise.resolve({ value: true }))
    const read = vi.fn(async () => false)
    expect(await readPrimedOr(client, 'pty.exists', { sessionId: 's' }, read)).toBe(true)
    expect(read).not.toHaveBeenCalled()
    expect(await readPrimedOr(client, 'pty.exists', { sessionId: 's' }, read)).toBe(false)
    expect(read).toHaveBeenCalledTimes(1)
  })

  test('keyed by client, path and input (key order does not matter)', async () => {
    primeRead(client, 'settings.effective', { key: 'k', taskId: 't' }, { value: 'v' })
    const read = vi.fn(async () => 'own')
    expect(await readPrimedOr(other, 'settings.effective', { key: 'k', taskId: 't' }, read)).toBe(
      'own'
    )
    expect(await readPrimedOr(client, 'settings.get', { key: 'k', taskId: 't' }, read)).toBe('own')
    expect(await readPrimedOr(client, 'settings.effective', { key: 'k', taskId: 'x' }, read)).toBe(
      'own'
    )
    expect(await readPrimedOr(client, 'settings.effective', { taskId: 't', key: 'k' }, read)).toBe(
      'v'
    )
  })

  test('a pending answer is waited on, not read again (one request for both)', async () => {
    let answer!: (v: { value: string }) => void
    primeRead<string>(client, 'task.get', { id: 't' }, new Promise((r) => (answer = r)))
    const read = vi.fn(async () => 'own')
    const pending = readPrimedOr(client, 'task.get', { id: 't' }, read)
    answer({ value: 'from page' })
    expect(await pending).toBe('from page')
    expect(read).not.toHaveBeenCalled()
  })

  test('a miss (section refused, older hub, failed request) falls back to the read', async () => {
    primeRead(client, 'a', {}, Promise.resolve(null))
    primeRead(client, 'b', {}, Promise.reject(new Error('socket dropped')))
    const read = vi.fn(async () => 'own')
    expect(await readPrimedOr(client, 'a', {}, read)).toBe('own')
    expect(await readPrimedOr(client, 'b', {}, read)).toBe('own')
    expect(read).toHaveBeenCalledTimes(2)
  })

  test('an answer older than its ttl is never used', async () => {
    vi.useFakeTimers()
    primeRead(client, 'pty.attach', { sessionId: 's' }, { value: 'old' })
    await vi.advanceTimersByTimeAsync(PRIMED_READ_TTL_MS + 1)
    expect(await readPrimedOr(client, 'pty.attach', { sessionId: 's' }, async () => 'fresh')).toBe(
      'fresh'
    )
  })

  test('the ttl counts from the answer, so a slow request is still used', async () => {
    vi.useFakeTimers()
    let answer!: (v: { value: string }) => void
    primeRead<string>(client, 'x', {}, new Promise((r) => (answer = r)))
    await vi.advanceTimersByTimeAsync(PRIMED_READ_TTL_MS * 3)
    answer({ value: 'slow' })
    await vi.advanceTimersByTimeAsync(PRIMED_READ_TTL_MS - 1)
    expect(await readPrimedOr(client, 'x', {}, async () => 'own')).toBe('slow')
  })

  test('primedRead: whether one is waiting (without taking it)', async () => {
    primeRead(client, 'x', { a: 1 }, { value: 1 })
    expect(primedRead(client, 'x', { a: 1 })).toBe(true)
    expect(primedRead(client, 'x', { a: 2 })).toBe(false)
    await readPrimedOr(client, 'x', { a: 1 }, async () => 0)
    expect(primedRead(client, 'x', { a: 1 })).toBe(false)
  })

  test('priming again replaces the older answer', async () => {
    primeRead(client, 'x', {}, { value: 'first' })
    primeRead(client, 'x', {}, { value: 'second' })
    expect(await readPrimedOr(client, 'x', {}, async () => 'own')).toBe('second')
  })
})

describe('primedQuery', () => {
  test("a query's own read takes the primed answer first, once", async () => {
    const own = vi.fn(async (_ctx: unknown) => 'own')
    const options = primedQuery(client, 'p', { id: 1 }, { queryKey: ['p'], queryFn: own })
    primeRead(client, 'p', { id: 1 }, { value: 'primed' })
    expect(await options.queryFn({ signal: null })).toBe('primed')
    expect(await options.queryFn({ signal: null })).toBe('own')
    expect(own).toHaveBeenCalledWith({ signal: null })
  })

  test('a disabled query (no read) is left as it is', () => {
    const options = { queryKey: ['p'], queryFn: Symbol('skip') }
    expect(primedQuery(client, 'p', {}, options)).toBe(options)
  })
})
