// @vitest-environment jsdom
// "Pause agent" (`pty.pauseTask`) only on a hub with the 'agent-pause' feature: an older
// hub has no `pty.pauseTask`, so none is offered and it gets no call.
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, renderHook, waitFor } from '@testing-library/react'
import type React from 'react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'

const pauseTask = vi.fn()
vi.mock('./trpc', () => ({
  useTRPC: () => ({
    pty: {
      pauseTask: {
        mutationOptions: () => ({
          mutationFn: async (input: unknown) => {
            pauseTask(input)
          }
        })
      }
    }
  })
}))
let hasPause: boolean | undefined = true
vi.mock('./useHubHasFeature', () => ({
  useHubHasFeature: (feature: string) => (feature === 'agent-pause' ? hasPause : true)
}))
vi.mock('@slayzone/ui', () => ({ toast: Object.assign(vi.fn(), { error: vi.fn() }) }))

const { useAgentPause } = await import('./useAgentPause')

const wrapper = ({ children }: { children: React.ReactNode }) => (
  <QueryClientProvider client={new QueryClient()}>{children}</QueryClientProvider>
)
afterEach(() => {
  cleanup()
  hasPause = true
  pauseTask.mockClear()
})

describe('useAgentPause', () => {
  it('a hub with pause: pauses the task on it', async () => {
    const { result } = renderHook(() => useAgentPause(), { wrapper })
    result.current?.('t1')
    await waitFor(() => expect(pauseTask).toHaveBeenCalledWith({ taskId: 't1' }))
  })

  it('an older hub, or one not answered yet: no pause offered', () => {
    hasPause = false
    expect(renderHook(() => useAgentPause(), { wrapper }).result.current).toBeUndefined()
    hasPause = undefined
    expect(renderHook(() => useAgentPause(), { wrapper }).result.current).toBeUndefined()
  })
})
