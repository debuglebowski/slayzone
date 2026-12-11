// @vitest-environment jsdom
// SuperSlay's settings are one stored value (JSON) that every change rewrites whole. A
// change made before that value has loaded (SuperSlay reopens on launch, a key pressed
// at once) waits for it: merged into the defaults instead, it would save them over the
// stored settings — the spotlight off, the layout and rules reset.
import { afterEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, renderHook, waitFor } from '@testing-library/react'
import type React from 'react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'

const saved: Array<{ key: string; value: string }> = []
let stored: string | null = null
let release: (() => void) | null = null
vi.mock('../trpc', () => ({
  useTRPC: () => ({
    settings: {
      get: {
        queryOptions: (input: { key: string }) => ({
          queryKey: ['settings.get', input],
          // Held until `release` while a test keeps the value loading.
          queryFn: () =>
            new Promise<string | null>((resolve) => {
              const done = (): void => resolve(stored)
              if (release === null) done()
              else release = done
            })
        })
      },
      set: {
        mutationOptions: () => ({
          mutationFn: async (input: { key: string; value: string }) => {
            saved.push(input)
            stored = input.value
          }
        })
      }
    }
  })
}))
vi.mock('@slayzone/ui', () => ({
  toast: Object.assign(vi.fn(), { error: vi.fn() }),
  useStableCallback: <T,>(fn: T) => fn
}))

const { useSuperSlaySettings } = await import('./useSuperSlaySettings')

const wrapper = ({ children }: { children: React.ReactNode }) => (
  <QueryClientProvider client={new QueryClient()}>{children}</QueryClientProvider>
)
const lastSaved = () => JSON.parse(saved.at(-1)!.value) as Record<string, unknown>

afterEach(() => {
  cleanup()
  saved.length = 0
  stored = null
  release = null
})

describe('useSuperSlaySettings', () => {
  it('loaded: a change shows at once and saves the rest as stored', async () => {
    stored = JSON.stringify({ spotlight: true, advance: 'manual' })
    const { result } = renderHook(() => useSuperSlaySettings(), { wrapper })
    await waitFor(() => expect(result.current.loaded).toBe(true))
    expect(result.current.settings.spotlight).toBe(true)
    act(() => result.current.update({ slide: 'off' }))
    await waitFor(() => expect(result.current.settings.slide).toBe('off'))
    await waitFor(() => expect(saved).toHaveLength(1))
    expect(lastSaved()).toMatchObject({ spotlight: true, advance: 'manual', slide: 'off' })
  })

  it('a change before the stored value loads waits for it: nothing stored is lost', async () => {
    stored = JSON.stringify({ spotlight: true, advance: 'manual' })
    release = () => undefined
    const { result } = renderHook(() => useSuperSlaySettings(), { wrapper })
    expect(result.current.loaded).toBe(false)
    act(() => {
      result.current.update({ slide: 'off' })
      result.current.update((s) => ({ spotlight: !s.spotlight }))
    })
    expect(saved).toHaveLength(0)
    await act(async () => release?.())
    await waitFor(() => expect(saved).toHaveLength(2))
    // Both land, in order, on the stored settings.
    expect(lastSaved()).toMatchObject({ spotlight: false, advance: 'manual', slide: 'off' })
    expect(result.current.settings).toMatchObject({ spotlight: false, advance: 'manual' })
  })

  it('nothing stored yet: the defaults, loaded', async () => {
    const { result } = renderHook(() => useSuperSlaySettings(), { wrapper })
    await waitFor(() => expect(result.current.loaded).toBe(true))
    expect(result.current.settings.spotlight).toBe(false)
  })
})
