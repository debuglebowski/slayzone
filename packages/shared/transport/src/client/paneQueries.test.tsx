// @vitest-environment jsdom
// Queries of a pane that is mounted but not on screen (a hidden task tab) do no work
// of their own: no refetch on window focus, no poll. Their data stays live (an
// invalidation still refetches them), and when the pane shows again it does the work
// it skipped: a refetch if a focus or a poll tick went by while hidden.
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { act, cleanup, render } from '@testing-library/react'
import { QueryClient, QueryClientProvider, focusManager } from '@tanstack/react-query'
import type { ReactNode } from 'react'
import { PaneActiveProvider, useQueries, useQuery } from './paneQueries'

let client: QueryClient
const reads: Record<string, number> = {}
const read = (key: string) => async () => (reads[key] = (reads[key] ?? 0) + 1)

function Probe({ polled = false }: { polled?: boolean }) {
  useQuery({ queryKey: ['one'], queryFn: read('one'), refetchInterval: polled ? 15_000 : false })
  useQueries({ queries: [{ queryKey: ['many'], queryFn: read('many') }] })
  return null
}
function Pane({ active, children }: { active: boolean; children: ReactNode }) {
  return (
    <QueryClientProvider client={client}>
      <PaneActiveProvider active={active}>{children}</PaneActiveProvider>
    </QueryClientProvider>
  )
}
const settle = () => act(() => vi.advanceTimersByTimeAsync(0))
const focus = async () => {
  await act(async () => {
    focusManager.setFocused(false)
    focusManager.setFocused(true)
  })
  await settle()
}

beforeEach(() => {
  vi.useFakeTimers()
  for (const k of Object.keys(reads)) delete reads[k]
  client = new QueryClient({
    defaultOptions: { queries: { staleTime: 5_000, refetchOnWindowFocus: true, retry: false } }
  })
  client.mount()
})
afterEach(() => {
  cleanup()
  client.unmount()
  focusManager.setFocused(undefined)
  vi.useRealTimers()
})

it('an on-screen pane refetches on focus and polls, as before', async () => {
  render(
    <Pane active>
      <Probe polled />
    </Pane>
  )
  await settle()
  expect(reads).toEqual({ one: 1, many: 1 })
  await act(() => vi.advanceTimersByTimeAsync(30_000))
  expect(reads.one).toBe(3)
  await focus()
  expect(reads.many).toBe(2)
})

it('a hidden pane neither refetches on focus nor polls; data stays live', async () => {
  render(
    <Pane active={false}>
      <Probe polled />
    </Pane>
  )
  await settle()
  expect(reads).toEqual({ one: 1, many: 1 })
  await act(() => vi.advanceTimersByTimeAsync(5 * 60_000))
  await focus()
  expect(reads).toEqual({ one: 1, many: 1 })
  await act(() => client.invalidateQueries())
  await settle()
  expect(reads).toEqual({ one: 2, many: 2 })
})

it('shown again, it refetches what a focus would have while it was hidden', async () => {
  const view = render(
    <Pane active={false}>
      <Probe />
    </Pane>
  )
  await settle()
  await act(() => vi.advanceTimersByTimeAsync(10_000))
  await focus()
  expect(reads).toEqual({ one: 1, many: 1 })
  view.rerender(
    <Pane active>
      <Probe />
    </Pane>
  )
  await settle()
  expect(reads).toEqual({ one: 2, many: 2 })
})

it('shown again with no focus or poll tick missed, it reads nothing', async () => {
  const view = render(
    <Pane active={false}>
      <Probe polled />
    </Pane>
  )
  await settle()
  await act(() => vi.advanceTimersByTimeAsync(10_000))
  view.rerender(
    <Pane active>
      <Probe polled />
    </Pane>
  )
  await settle()
  expect(reads).toEqual({ one: 1, many: 1 })
})

it('shown again after a missed poll tick, the polled query reads at once', async () => {
  const view = render(
    <Pane active={false}>
      <Probe polled />
    </Pane>
  )
  await settle()
  await act(() => vi.advanceTimersByTimeAsync(20_000))
  view.rerender(
    <Pane active>
      <Probe polled />
    </Pane>
  )
  await settle()
  expect(reads).toEqual({ one: 2, many: 1 })
})
