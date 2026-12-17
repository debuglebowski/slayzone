// @vitest-environment jsdom
// Pins useAgents: ONE agents list per hub, shared by every component that shows it
// (a task page, its terminal pane, settings), read again after this window's own
// edits and when it goes stale.
import type React from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, renderHook, waitFor } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'

type Mode = { id: string; label: string }

function deferred<T>(): { promise: Promise<T>; resolve: (v: T) => void } {
  let resolve!: (v: T) => void
  const promise = new Promise<T>((r) => {
    resolve = r
  })
  return { promise, resolve }
}

const agentsList = vi.fn<() => Promise<Mode[]>>()
const mutateAsync = vi.fn()
const client = { pty: { agentsList: { query: () => agentsList() } } }
const KEY = [['pty', 'agentsList'], { type: 'query' }]
const trpc = new Proxy(
  {
    pty: new Proxy(
      {
        agentsList: {
          queryOptions: (_input: unknown, opts: object) => ({
            ...opts,
            queryKey: KEY,
            queryFn: () => client.pty.agentsList.query()
          }),
          queryKey: () => KEY
        }
      },
      {
        get: (target, name: string) =>
          (target as Record<string, unknown>)[name] ?? { mutationOptions: () => ({}) }
      }
    )
  },
  { get: (target, name: string) => (target as Record<string, unknown>)[name] }
)

vi.mock('./trpc', async () => await import('@slayzone/transport/client'))
vi.mock('@slayzone/transport/client', () => ({
  useTRPC: () => trpc,
  useTRPCClient: () => client
}))
vi.mock('@tanstack/react-query', async () => ({
  ...(await vi.importActual<object>('@tanstack/react-query')),
  useMutation: () => ({ mutateAsync })
}))

const { useAgents } = await import('./useAgents')

let queryClient: QueryClient
const wrapper = ({ children }: { children: React.ReactNode }) => (
  <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
)

beforeEach(() => {
  queryClient = new QueryClient()
  agentsList.mockReset()
  mutateAsync.mockReset()
})
afterEach(cleanup)

describe('useAgents', () => {
  it('loads the list, loading until the read settles', async () => {
    const list = deferred<Mode[]>()
    agentsList.mockReturnValue(list.promise)
    const { result } = renderHook(() => useAgents(), { wrapper })
    expect(result.current.loading).toBe(true)
    expect(result.current.modes).toEqual([])
    await act(async () => list.resolve([{ id: 'claude-code', label: 'Claude' }]))
    await waitFor(() => expect(result.current.loading).toBe(false))
    expect(result.current.modes).toEqual([{ id: 'claude-code', label: 'Claude' }])
  })

  it('every component showing the list shares one read', async () => {
    agentsList.mockResolvedValue([{ id: 'a', label: 'A' }])
    const page = renderHook(() => useAgents(), { wrapper })
    const pane = renderHook(() => useAgents(), { wrapper })
    await waitFor(() => expect(pane.result.current.modes).toEqual([{ id: 'a', label: 'A' }]))
    page.rerender()
    pane.rerender()
    await act(async () => {})
    expect(agentsList).toHaveBeenCalledTimes(1)
  })

  it('an edit reads the list again, loading while it runs', async () => {
    agentsList.mockResolvedValue([])
    const { result } = renderHook(() => useAgents(), { wrapper })
    await waitFor(() => expect(result.current.loading).toBe(false))

    mutateAsync.mockResolvedValue({ id: 'new', label: 'New' })
    const list = deferred<Mode[]>()
    agentsList.mockReturnValue(list.promise)
    let created: Promise<unknown> | undefined
    await act(async () => {
      created = result.current.createMode({ id: 'new' } as never)
    })
    await waitFor(() => expect(result.current.loading).toBe(true))
    await act(async () => {
      list.resolve([{ id: 'new', label: 'New' }])
      await created
    })
    expect(await created).toEqual({ id: 'new', label: 'New' })
    await waitFor(() => expect(result.current.loading).toBe(false))
    expect(result.current.modes).toEqual([{ id: 'new', label: 'New' }])
    expect(agentsList).toHaveBeenCalledTimes(2)
  })
})
