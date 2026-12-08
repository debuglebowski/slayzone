// @vitest-environment jsdom
// Artifact links (`artifacts.link` / `unlink` / `linksByTask`) only on a hub with the
// 'artifact-links' feature: an older hub has none, so it is never asked for a task's
// links and linking does nothing.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, renderHook, waitFor } from '@testing-library/react'
import type React from 'react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'

const calls: string[] = []
vi.mock('./trpc', () => {
  const procedure = (path: string) => ({
    queryOptions: (input: { taskId: string }, opts?: { enabled?: boolean }) => ({
      queryKey: [path.split('.'), { input, type: 'query' }],
      queryFn: async () => {
        calls.push(path)
        return path === 'artifacts.linksByTask' ? { links: [], artifacts: [], folders: [] } : []
      },
      ...opts
    }),
    mutationOptions: () => ({
      mutationFn: async () => {
        calls.push(path)
        return null
      }
    })
  })
  const namespace = (ns: string) =>
    new Proxy({}, { get: (_t, proc: string) => procedure(`${ns}.${proc}`) })
  const trpc = { artifacts: namespace('artifacts'), app: { clipboard: namespace('app.clipboard') } }
  return { useTRPC: () => trpc }
})
vi.mock('@slayzone/telemetry/client', () => ({
  useTrack: () => ({ track: vi.fn(), trackTask: vi.fn(), trackProject: vi.fn() })
}))
let hasLinks: boolean | undefined = true
vi.mock('@slayzone/transport/client', () => ({
  useHubHasFeature: (feature: string) => (feature === 'artifact-links' ? hasLinks : true)
}))

const { useArtifacts } = await import('./useArtifacts')

let client: QueryClient
const wrapper = ({ children }: { children: React.ReactNode }) => (
  <QueryClientProvider client={client}>{children}</QueryClientProvider>
)
beforeEach(() => {
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
})
afterEach(() => {
  cleanup()
  calls.length = 0
  hasLinks = true
})

describe('useArtifacts links gate', () => {
  it('a hub with links: reads the task links and links', async () => {
    const { result } = renderHook(() => useArtifacts('t1'), { wrapper })
    await waitFor(() => expect(calls).toContain('artifacts.linksByTask'))
    expect(result.current.linksAvailable).toBe(true)
    await result.current.linkToTask('t2', { artifactIds: ['a1'] })
    expect(calls).toContain('artifacts.link')
  })

  it('an older hub: no links read, linking and unlinking call nothing', async () => {
    hasLinks = false
    const { result } = renderHook(() => useArtifacts('t1'), { wrapper })
    await waitFor(() => expect(result.current.isLoading).toBe(false))
    expect(result.current.linksAvailable).toBe(false)
    expect(await result.current.linkToTask('t2', { artifactIds: ['a1'] })).toBe(false)
    expect(await result.current.linkHere({ artifactIds: ['a1'] })).toBe(false)
    await result.current.unlink('l1')
    expect(calls.filter((c) => /link/i.test(c))).toEqual([])
  })
})
