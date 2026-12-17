import { describe, expect, it, vi } from 'vitest'
import { QueryClient, QueryObserver } from '@tanstack/react-query'
import { holdHubBoard, loadHubBoard, onHubBoardLanded } from './hub-board-cache'

// Each hub's board is ONE cache entry: that hub's QueryClient, under the board query's
// key — what the board hook loads and patches and every reader in that hub's scope
// (a remote task page) reads, instead of a second copy downloaded per reader.

const KEY = [['task', 'loadBoardData'], { input: { rows: 'card' }, type: 'query' }] as const
const board = (n: number) => ({ tasks: [{ id: `t${n}` }], n })

describe('hub board cache', () => {
  it('loads the board into the hub QueryClient, once for concurrent readers', async () => {
    const qc = new QueryClient()
    holdHubBoard(qc, KEY)
    let n = 0
    const fetchBoard = vi.fn(async () => board(++n))
    const reader = new QueryObserver(qc, { queryKey: KEY, queryFn: fetchBoard })
    const off = reader.subscribe(() => undefined)
    await vi.waitFor(() => expect(qc.getQueryData(KEY)).toEqual(board(1)))
    // A full load the hook asks for is a NEW load, never the reader's older one in flight.
    await loadHubBoard(qc, KEY, fetchBoard)
    expect(qc.getQueryData(KEY)).toEqual(board(2))
    expect(fetchBoard).toHaveBeenCalledTimes(2)
    off()
  })

  it('a load asked while one is in flight starts after it; loads asked meanwhile share it', async () => {
    const qc = new QueryClient()
    holdHubBoard(qc, KEY)
    const gates: Array<() => void> = []
    let n = 0
    const fetchBoard = () => {
      const mine = ++n
      return new Promise((resolve) => gates.push(() => resolve(board(mine))))
    }
    const first = loadHubBoard(qc, KEY, fetchBoard)
    await vi.waitFor(() => expect(gates).toHaveLength(1))
    const second = loadHubBoard(qc, KEY, fetchBoard)
    const third = loadHubBoard(qc, KEY, fetchBoard)
    gates[0]?.()
    await first
    await vi.waitFor(() => expect(gates).toHaveLength(2))
    gates[1]?.()
    expect(await second).toEqual(board(2))
    expect(await third).toEqual(board(2))
    expect(n).toBe(2)
    expect(qc.getQueryData(KEY)).toEqual(board(2))
  })

  it('is never stale, never refetched on focus, never collected', async () => {
    vi.useFakeTimers()
    const qc = new QueryClient()
    holdHubBoard(qc, KEY)
    await loadHubBoard(qc, KEY, async () => board(1))
    vi.advanceTimersByTime(60 * 60_000)
    expect(qc.getQueryData(KEY)).toEqual(board(1))
    const q = qc.getQueryCache().find({ queryKey: KEY, exact: true })!
    expect(q.isStale()).toBe(false)
    vi.useRealTimers()
  })

  it('names every whole board that landed (the hook’s or a reader’s), never a patch', async () => {
    const qc = new QueryClient()
    holdHubBoard(qc, KEY)
    const landed: unknown[] = []
    const off = onHubBoardLanded(qc, KEY, (b) => landed.push(b))
    await loadHubBoard(qc, KEY, async () => board(1))
    qc.setQueryData(KEY, board(9))
    const reader = new QueryObserver(qc, {
      queryKey: KEY,
      queryFn: async () => board(3),
      staleTime: 0
    })
    await reader.refetch()
    expect(landed).toEqual([board(1), board(3)])
    off()
    await loadHubBoard(qc, KEY, async () => board(4))
    expect(landed).toHaveLength(2)
  })
})
