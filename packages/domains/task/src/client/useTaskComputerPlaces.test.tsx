// @vitest-environment jsdom
// A hub that pushes computer status changes (`computers.onStatusChange`) has its
// computer list read on each push and when the push (re)starts, never on a timer. An
// older hub without the push keeps the 60s poll.
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { act, cleanup, renderHook } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import type { ReactNode } from 'react'
import type { Task } from '@slayzone/task-contracts'

type Opts = { onData: () => void; onStarted?: () => void; onError?: (e: unknown) => void }
type Hub = { lists: number; subs: Opts[]; pushes: boolean }
const hubs = new Map<string, Hub>()

vi.mock('@slayzone/transport/client', async (importOriginal) => {
  const real = await importOriginal<Record<string, unknown>>()
  const registry = {
    hubs: [
      { id: 'a', kind: 'local' },
      { id: 'b', kind: 'local' }
    ],
    defaultHubId: 'a'
  }
  const ownership = { hubIdByProject: new Map([['pb', 'b']]) }
  return {
    ...real,
    electronBootstrap: { getLocalComputerHubs: async () => ({}) },
    useHubRegistryStore: (sel: (s: typeof registry) => unknown) => sel(registry),
    useHubOwnershipStore: (sel: (s: typeof ownership) => unknown) => sel(ownership),
    getClientForHub: (id: string) => {
      const h = hubs.get(id)!
      return {
        computers: {
          list: {
            query: async () => {
              h.lists++
              return []
            }
          },
          onStatusChange: {
            subscribe: (_input: undefined, opts: Opts) => {
              h.subs.push(opts)
              if (h.pushes) queueMicrotask(() => opts.onStarted?.())
              else queueMicrotask(() => opts.onError?.(new Error('No such procedure')))
              return { unsubscribe: () => (h.subs = h.subs.filter((o) => o !== opts)) }
            }
          }
        }
      }
    }
  }
})
const ambient = {}
vi.mock('./trpc', () => ({ useTRPCClient: () => ambient }))

const { useTaskComputerPlaces } = await import('./useTaskComputerPlaces')

const tasks = [
  { id: 't1', project_id: 'pa' },
  { id: 't2', project_id: 'pb' }
] as unknown as Task[]

function render() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={qc}>{children}</QueryClientProvider>
  )
  return renderHook(() => useTaskComputerPlaces(tasks, []), { wrapper })
}
const settle = () => act(() => vi.advanceTimersByTimeAsync(0))

beforeEach(() => {
  vi.useFakeTimers()
  hubs.clear()
})
afterEach(() => {
  cleanup()
  vi.useRealTimers()
})

it('a hub that pushes is not polled; an older hub still is', async () => {
  const a: Hub = { lists: 0, subs: [], pushes: true }
  const b: Hub = { lists: 0, subs: [], pushes: false }
  hubs.set('a', a)
  hubs.set('b', b)
  render()
  await settle()
  expect([a.lists, b.lists]).toEqual([1, 1])
  await act(() => vi.advanceTimersByTimeAsync(5 * 60_000))
  expect(a.lists).toBe(1)
  expect(b.lists).toBeGreaterThanOrEqual(5)
})

it("a push, or the push restarting (a dropped socket), reads that hub's list", async () => {
  const a: Hub = { lists: 0, subs: [], pushes: true }
  const b: Hub = { lists: 0, subs: [], pushes: true }
  hubs.set('a', a)
  hubs.set('b', b)
  render()
  await settle()
  expect([a.lists, b.lists]).toEqual([1, 1])
  await act(async () => a.subs[0].onData())
  await settle()
  expect([a.lists, b.lists]).toEqual([2, 1])
  await act(async () => a.subs[0].onStarted?.())
  await settle()
  expect([a.lists, b.lists]).toEqual([3, 1])
})
