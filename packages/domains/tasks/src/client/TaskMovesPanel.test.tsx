// @vitest-environment jsdom
// The moves panel reads each hub's moves (`taskMoves.list`) only when they may have
// changed: at start, on that hub's push, when its socket reopens, and on a 2s poll of
// hubs that cannot push. Not on every board change or app render, and a push from one
// hub reads that hub alone.
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { act, cleanup, render } from '@testing-library/react'
import type { TaskMove } from '@slayzone/task-contracts'

type Listener = { next: (s: { state: string }) => void }
function socketState() {
  let state = { state: 'pending' }
  const listeners = new Set<Listener>()
  return {
    get: () => state,
    subscribe: (l: Listener) => {
      listeners.add(l)
      return { unsubscribe: () => listeners.delete(l) }
    },
    set(next: string) {
      state = { state: next }
      for (const l of listeners) l.next(state)
    }
  }
}

type Hub = {
  pushes: boolean
  lists: number
  subscribed: number
  push: (() => void) | null
  moves: TaskMove[]
  socket: ReturnType<typeof socketState>
}
const hubs = new Map<string, Hub>()
function hub(id: string, pushes: boolean): Hub {
  const h: Hub = { pushes, lists: 0, subscribed: 0, push: null, moves: [], socket: socketState() }
  hubs.set(id, h)
  return h
}
const clientOf = (id: string) => {
  const h = hubs.get(id)!
  return {
    __hub: id,
    taskMoves: {
      list: {
        query: async () => {
          h.lists++
          return h.moves
        }
      },
      onChanged: {
        subscribe: (_input: undefined, opts: { onData: () => void }) => {
          h.subscribed++
          h.push = opts.onData
          return { unsubscribe: () => (h.push = null) }
        }
      }
    }
  }
}

vi.mock('./trpc', () => ({ getClientForHub: (id: string) => clientOf(id) }))
vi.mock('@slayzone/task/client', () => ({
  createTaskMoveSteps: () => ({}),
  runTaskMove: () => new Promise(() => undefined)
}))
vi.mock('@slayzone/transport/client', async (importOriginal) => {
  const real = await importOriginal<Record<string, unknown>>()
  return {
    ...real,
    electronBootstrap: { setQuitGuard: async () => undefined },
    hubHasFeature: async (client: { __hub: string }, feature: string) =>
      feature === 'task-moves-push' && hubs.get(client.__hub)!.pushes,
    useFederationOrNull: () => fed
  }
})
// One federation for the app's life, as `FederationProvider` hands out.
const fed = {
  resolve: (id: string) => {
    const h = hubs.get(id)
    return h ? { ws: { wsClient: { connectionState: h.socket } } } : undefined
  }
}

const { TaskMovesPanel } = await import('./TaskMovesPanel')
const { useTaskMovesStore } = await import('./cross-hub-moves')

const settle = () => act(() => vi.advanceTimersByTimeAsync(0))

beforeEach(() => {
  vi.useFakeTimers()
  hubs.clear()
  useTaskMovesStore.setState({ moves: {} })
})
afterEach(() => {
  cleanup()
  vi.useRealTimers()
})

it('reads each hub once at start, not again on app renders with a new hubName', async () => {
  const a = hub('a', true)
  const b = hub('b', true)
  const view = render(<TaskMovesPanel hubIds={['a', 'b']} hubName={(id) => `hub ${id}`} />)
  await settle()
  expect([a.lists, b.lists]).toEqual([1, 1])
  expect([a.subscribed, b.subscribed]).toEqual([1, 1])
  for (let i = 0; i < 3; i++) {
    view.rerender(<TaskMovesPanel hubIds={['a', 'b']} hubName={(id) => `name ${id}`} />)
    await settle()
  }
  expect([a.lists, b.lists]).toEqual([1, 1])
  expect([a.subscribed, b.subscribed]).toEqual([1, 1])
})

it("a hub's push reads that hub alone", async () => {
  const a = hub('a', true)
  const b = hub('b', true)
  render(<TaskMovesPanel hubIds={['a', 'b']} hubName={(id) => id} />)
  await settle()
  a.push?.()
  await settle()
  expect([a.lists, b.lists]).toEqual([2, 1])
})

it('a pushing hub is not polled; its socket reopening reads it again', async () => {
  const a = hub('a', true)
  const b = hub('b', true)
  render(<TaskMovesPanel hubIds={['a', 'b']} hubName={(id) => id} />)
  await settle()
  await act(() => vi.advanceTimersByTimeAsync(5 * 60_000))
  expect([a.lists, b.lists]).toEqual([1, 1])
  a.socket.set('connecting')
  a.socket.set('pending')
  await settle()
  expect([a.lists, b.lists]).toEqual([2, 1])
})

it('a hub that cannot push is polled every 2s, and alone', async () => {
  const a = hub('a', false)
  const b = hub('b', true)
  render(<TaskMovesPanel hubIds={['a', 'b']} hubName={(id) => id} />)
  await settle()
  await act(() => vi.advanceTimersByTimeAsync(6_000))
  expect(a.lists).toBe(4)
  expect(b.lists).toBe(1)
})

it('a move another device runs is read again each minute (to take it over if it goes quiet)', async () => {
  const a = hub('a', true)
  a.moves = [
    {
      id: 'm1',
      direction: 'out',
      status: 'running',
      step: 'import',
      scope: 'task',
      mode: 'move',
      peerHubId: 'b',
      taskIds: ['t1'],
      runnerRequested: false,
      runnerAction: null,
      updatedAt: Date.now()
    } as unknown as TaskMove
  ]
  hub('b', true)
  render(<TaskMovesPanel hubIds={['a', 'b']} hubName={(id) => id} />)
  await settle()
  expect(a.lists).toBe(1)
  await act(() => vi.advanceTimersByTimeAsync(60_000))
  expect(a.lists).toBe(2)
  expect(hubs.get('b')!.lists).toBe(1)
})
