import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { runWithSecurityContext } from '@slayzone/platform/security-log'
import { createNotifyCoalescer } from './notify-coalescer'

type Change = { taskIds: readonly string[] }

function setup(windowMs = 200) {
  const delivered: (string[] | null)[] = []
  const c = createNotifyCoalescer<Change>(
    (ids) => delivered.push(ids === null ? null : [...ids].sort()),
    (change) => change?.taskIds,
    windowMs
  )
  return { c, delivered }
}

describe('createNotifyCoalescer', () => {
  beforeEach(() => vi.useFakeTimers())
  afterEach(() => vi.useRealTimers())

  it('delivers an isolated signal at once (no added latency)', () => {
    const { c, delivered } = setup()
    c.push({ taskIds: ['a'] })
    expect(delivered).toEqual([['a']])
    vi.advanceTimersByTime(1000)
    expect(delivered).toEqual([['a']])
  })

  it('merges a burst into one trailing delivery with the union of ids', () => {
    const { c, delivered } = setup()
    c.push({ taskIds: ['a'] })
    c.push({ taskIds: ['b'] })
    c.push({ taskIds: ['c', 'b'] })
    expect(delivered).toEqual([['a']])
    vi.advanceTimersByTime(200)
    expect(delivered).toEqual([['a'], ['b', 'c']])
    vi.advanceTimersByTime(1000)
    expect(delivered).toHaveLength(2)
  })

  it('any unscoped signal in a window makes the merged delivery unscoped', () => {
    const { c, delivered } = setup()
    c.push({ taskIds: ['a'] })
    c.push({ taskIds: ['b'] })
    c.push()
    vi.advanceTimersByTime(200)
    expect(delivered).toEqual([['a'], null])
  })

  it('an unscoped leading signal is delivered unscoped', () => {
    const { c, delivered } = setup()
    c.push()
    expect(delivered).toEqual([null])
  })

  it('a sustained stream delivers at most once per window', () => {
    const { c, delivered } = setup()
    for (let t = 0; t < 1000; t += 10) {
      c.push({ taskIds: [`t${t}`] })
      vi.advanceTimersByTime(10)
    }
    vi.advanceTimersByTime(400)
    // 1 leading + one per elapsed 200ms window (1000ms of pushes → 5) ± the tail.
    expect(delivered.length).toBeGreaterThanOrEqual(5)
    expect(delivered.length).toBeLessThanOrEqual(7)
    // Nothing lost: every id was delivered.
    const all = new Set(delivered.flatMap((d) => d ?? []))
    expect(all.size).toBe(100)
  })

  it('reopens after a quiet window: the next signal is immediate again', () => {
    const { c, delivered } = setup()
    c.push({ taskIds: ['a'] })
    vi.advanceTimersByTime(200) // window closes empty
    c.push({ taskIds: ['b'] })
    expect(delivered).toEqual([['a'], ['b']])
  })

  it('keeps each acting user in its own bucket (owner-gate attribution)', () => {
    const { c, delivered } = setup()
    runWithSecurityContext({ ip: null, route: null, actor: 'u1' }, () => c.push({ taskIds: ['a'] }))
    runWithSecurityContext({ ip: null, route: null, actor: 'u2' }, () => c.push({ taskIds: ['b'] }))
    // Both leading: different actors never merge.
    expect(delivered).toEqual([['a'], ['b']])
  })

  it('stops delivering after dispose', () => {
    const { c, delivered } = setup()
    c.push({ taskIds: ['a'] })
    c.push({ taskIds: ['b'] })
    c.dispose()
    vi.advanceTimersByTime(1000)
    c.push({ taskIds: ['c'] })
    expect(delivered).toEqual([['a']])
  })

  describe('named parts (board lists that are not task rows)', () => {
    type PartsChange = { taskIds: readonly string[]; parts?: readonly string[] }
    function setupParts() {
      const delivered: { ids: string[] | null; parts: string[] }[] = []
      const c = createNotifyCoalescer<PartsChange>(
        (ids, parts) =>
          delivered.push({ ids: ids === null ? null : [...ids].sort(), parts: [...parts].sort() }),
        (change) => change?.taskIds,
        200,
        (change) => change?.parts
      )
      return { c, delivered }
    }

    it('a signal naming only a part is scoped: no ids, that part', () => {
      const { c, delivered } = setupParts()
      c.push({ taskIds: [], parts: ['tags'] })
      expect(delivered).toEqual([{ ids: [], parts: ['tags'] }])
    })

    it('merges parts across a burst with the union of ids', () => {
      const { c, delivered } = setupParts()
      c.push({ taskIds: ['a'] })
      c.push({ taskIds: [], parts: ['tags'] })
      c.push({ taskIds: ['b'], parts: ['projects', 'tags'] })
      vi.advanceTimersByTime(200)
      expect(delivered).toEqual([
        { ids: ['a'], parts: [] },
        { ids: ['b'], parts: ['projects', 'tags'] }
      ])
    })

    it('an unscoped signal in the window wins: null ids, parts dropped', () => {
      const { c, delivered } = setupParts()
      c.push({ taskIds: ['a'] })
      c.push({ taskIds: [], parts: ['tags'] })
      c.push()
      vi.advanceTimersByTime(200)
      expect(delivered).toEqual([
        { ids: ['a'], parts: [] },
        { ids: null, parts: [] }
      ])
    })
  })

  describe('change kinds (what of the named tasks changed)', () => {
    type KindsChange = { taskIds: readonly string[]; kinds?: readonly string[] }
    function setupKinds() {
      const delivered: { ids: string[] | null; kinds: string[] | null }[] = []
      const c = createNotifyCoalescer<KindsChange>(
        (ids, _parts, _bucket, kinds) =>
          delivered.push({
            ids: ids === null ? null : [...ids].sort(),
            kinds: kinds === null ? null : [...kinds].sort()
          }),
        (change) => change?.taskIds,
        200,
        undefined,
        (change) => change?.kinds
      )
      return { c, delivered }
    }

    it('delivers a lone signal with its kinds', () => {
      const { c, delivered } = setupKinds()
      c.push({ taskIds: ['a'], kinds: ['artifacts'] })
      expect(delivered).toEqual([{ ids: ['a'], kinds: ['artifacts'] }])
    })

    it('merges the kinds of a burst (union)', () => {
      const { c, delivered } = setupKinds()
      c.push({ taskIds: ['a'], kinds: ['row'] })
      c.push({ taskIds: ['b'], kinds: ['reports'] })
      c.push({ taskIds: ['c'], kinds: ['row', 'findings'] })
      vi.advanceTimersByTime(200)
      expect(delivered[1]).toEqual({ ids: ['b', 'c'], kinds: ['findings', 'reports', 'row'] })
    })

    it('a signal naming ids but no kinds makes the merged kinds unknown (null)', () => {
      const { c, delivered } = setupKinds()
      c.push({ taskIds: ['a'] })
      expect(delivered).toEqual([{ ids: ['a'], kinds: null }])
      c.push({ taskIds: ['b'], kinds: ['row'] })
      c.push({ taskIds: ['c'] })
      vi.advanceTimersByTime(200)
      expect(delivered[1]).toEqual({ ids: ['b', 'c'], kinds: null })
    })

    it('a signal naming no task leaves the kinds alone', () => {
      const { c, delivered } = setupKinds()
      c.push({ taskIds: ['a'], kinds: ['row'] })
      c.push({ taskIds: ['b'], kinds: ['tags'] })
      c.push({ taskIds: [] })
      vi.advanceTimersByTime(200)
      expect(delivered[1]).toEqual({ ids: ['b'], kinds: ['tags'] })
    })

    it('unknown scope has unknown kinds', () => {
      const { c, delivered } = setupKinds()
      c.push({ taskIds: ['a'], kinds: ['row'] })
      c.push({ taskIds: ['b'], kinds: ['row'] })
      c.push()
      vi.advanceTimersByTime(200)
      expect(delivered[1]).toEqual({ ids: null, kinds: null })
    })
  })
})
