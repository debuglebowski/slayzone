// @vitest-environment jsdom
// The board's role cache asks each task's OWN hub for the caller's role there: a task
// of a remote hub with login is view-only by that hub's sharing, whatever the default
// hub (a desktop hub without login) says.
import { afterEach, expect, it, vi } from 'vitest'
import { cleanup, renderHook, waitFor } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import type { ReactNode } from 'react'

type Resource = { kind: string; id: string }
function hubClient(enabled: boolean, role: string) {
  const asked: string[][] = []
  return {
    asked,
    client: {
      sharing: {
        status: { query: vi.fn(async () => ({ enabled, userId: enabled ? 'u' : null })) },
        myRoles: {
          query: vi.fn(async ({ resources }: { resources: Resource[] }) => {
            asked.push(resources.map((r) => r.id))
            return Object.fromEntries(resources.map((r) => [`task:${r.id}`, role]))
          })
        }
      }
    }
  }
}
const local = hubClient(false, 'manage')
const remote = hubClient(true, 'view')
const hubByTask = new Map([['r1', 'remote']])
let federation: { defaultHubId: string } | null = { defaultHubId: 'local' }

vi.mock('../trpc', () => ({
  useTRPC: () => ({
    sharing: {
      status: {
        queryOptions: () => ({
          queryKey: [['sharing', 'status']],
          queryFn: () => local.client.sharing.status.query()
        })
      }
    }
  }),
  useTRPCClient: () => local.client,
  getHubClient: (id: string) => (id === 'remote' ? { client: remote.client } : null)
}))
vi.mock('@slayzone/transport/client', () => ({
  useSubscription: () => undefined,
  useFederationOrNull: () => federation,
  useHubOwnershipStore: { getState: () => ({ hubIdByTask: hubByTask }) }
}))
vi.mock('@slayzone/ui', () => ({ toast: { error: () => undefined } }))

const { useBoardRoles, useIsTaskViewOnly } = await import('./useSharing')

afterEach(() => {
  cleanup()
  federation = { defaultHubId: 'local' }
  hubByTask.delete('w1')
})

it("asks each task's own hub, and only a hub with sharing", async () => {
  const queryClient = new QueryClient()
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
  )
  renderHook(() => useBoardRoles(['l1', 'r1']), { wrapper })
  const r1 = renderHook(() => useIsTaskViewOnly('r1'), { wrapper })
  const l1 = renderHook(() => useIsTaskViewOnly('l1'), { wrapper })
  await waitFor(() => expect(r1.result.current).toBe(true))
  expect(l1.result.current).toBe(false)
  expect(remote.asked).toEqual([['r1']])
  // The default hub has no login: nothing to ask it.
  expect(local.asked).toEqual([])
})

it("a hub that fails to answer keeps its tasks' last roles", async () => {
  const queryClient = new QueryClient()
  queryClient.setQueryData([['sharing', 'boardRoles']], { 'task:r1': 'view' })
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
  )
  remote.client.sharing.myRoles.query.mockRejectedValueOnce(new Error('down'))
  const calls = remote.client.sharing.myRoles.query.mock.calls.length
  renderHook(() => useBoardRoles(['l1', 'r1']), { wrapper })
  await waitFor(() =>
    expect(remote.client.sharing.myRoles.query.mock.calls.length).toBeGreaterThan(calls)
  )
  const r1 = renderHook(() => useIsTaskViewOnly('r1'), { wrapper })
  await waitFor(() => expect(queryClient.isFetching()).toBe(0))
  expect(r1.result.current).toBe(true)
})

it('with one hub and no federation (web shell), asks it whatever hub the board names', async () => {
  federation = null
  hubByTask.set('w1', 'local-fallback')
  local.client.sharing.status.query.mockResolvedValueOnce({ enabled: true, userId: 'u' })
  local.client.sharing.myRoles.query.mockResolvedValueOnce({ 'task:w1': 'view' })
  const queryClient = new QueryClient()
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
  )
  renderHook(() => useBoardRoles(['w1']), { wrapper })
  const w1 = renderHook(() => useIsTaskViewOnly('w1'), { wrapper })
  await waitFor(() => expect(w1.result.current).toBe(true))
})
