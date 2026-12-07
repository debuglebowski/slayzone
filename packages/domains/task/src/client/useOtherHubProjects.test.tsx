// @vitest-environment jsdom
// Pins where a task can go beyond its own hub (the ⋮ menu's and the move dialog's
// other-hub projects): every other hub's projects, by hub; the task's own hub, a hub
// that can't be reached, and a hub without projects are left out.
import { describe, expect, it, vi } from 'vitest'
import type { ReactNode } from 'react'
import { renderHook, waitFor } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'

const listByHub: Record<string, () => Promise<unknown[]>> = {
  local: async () => [{ id: 'l1', name: 'Local one', color: '#111', extra: 1 }],
  down: async () => {
    throw new Error('offline')
  },
  empty: async () => []
}

vi.mock('./trpc', () => ({
  useTRPC: () => ({}),
  getHubClient: (hubId: string) => ({
    client: { projects: { list: { query: listByHub[hubId] } } }
  })
}))
vi.mock('@slayzone/transport/client', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  HubScope: ({ children }: { children: ReactNode }) => children,
  useHubId: () => 'remote',
  useHubOwnershipStore: () => undefined,
  useFederationOrNull: () => ({
    hubs: [
      { id: 'remote', label: 'Remote' },
      { id: 'local', label: 'This computer' },
      { id: 'down', label: 'Down' },
      { id: 'empty', label: 'Empty' }
    ]
  })
}))

const { useOtherHubProjects } = await import('./MoveTaskDialog')

function wrapper({ children }: { children: ReactNode }) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return <QueryClientProvider client={client}>{children}</QueryClientProvider>
}

describe('useOtherHubProjects', () => {
  it('lists the reachable other hubs that have projects', async () => {
    const { result } = renderHook(() => useOtherHubProjects(), { wrapper })
    await waitFor(() => expect(result.current).toHaveLength(1))
    expect(result.current).toEqual([
      {
        hubId: 'local',
        hubLabel: 'This computer',
        projects: [{ id: 'l1', name: 'Local one', color: '#111' }]
      }
    ])
  })

  it('lists nothing when disabled', () => {
    const { result } = renderHook(() => useOtherHubProjects(false), { wrapper })
    expect(result.current).toEqual([])
  })
})
