// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, renderHook } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import type { ChatScrollAnchor, ChatTabState } from '@slayzone/terminal-contracts'
import type { CallbackRef } from '../useFollowBottom'

const server = vi.hoisted(() => ({
  state: null as ChatTabState | null,
  saves: [] as ChatScrollAnchor[]
}))

vi.mock('../../trpc', () => ({
  useTRPC: () => ({
    chat: {
      tabState: {
        get: {
          queryOptions: (input: { tabId: string }, opts?: { enabled?: boolean }) => ({
            queryKey: ['tabState', input.tabId],
            queryFn: async () => server.state,
            enabled: opts?.enabled ?? true
          })
        }
      }
    }
  }),
  useTRPCClient: () => ({
    chat: {
      tabState: {
        saveScroll: {
          mutate: async ({ anchor }: { anchor: ChatScrollAnchor }) => {
            server.saves.push(anchor)
          }
        }
      }
    }
  })
}))

import { useChatScrollMemory } from './useChatScrollMemory'

/** Whether `el`'s tab is on screen (jsdom has no layout to ask). */
function show(el: HTMLElement, shown: boolean): void {
  el.checkVisibility = () => shown
}

/** Observed boxes changed size. */
const resizes = new Set<() => void>()
class FakeResizeObserver {
  constructor(private readonly cb: () => void) {}
  observe(): void {
    resizes.add(this.cb)
  }
  disconnect(): void {
    resizes.delete(this.cb)
  }
}

/** The timeline's scroller, its rows showing (`[data-chat-scroll-content]`). */
function scroller(): CallbackRef<HTMLElement> {
  const el = document.createElement('div')
  show(el, true)
  const content = document.createElement('div')
  content.setAttribute('data-chat-scroll-content', '')
  el.appendChild(content)
  document.body.appendChild(el)
  const ref = ((e: HTMLElement | null) => {
    ref.current = e
  }) as CallbackRef<HTMLElement>
  ref.current = el
  return ref
}

function setup(
  over: { ready?: boolean; enabled?: boolean; anchor?: ChatScrollAnchor | null } = {}
) {
  const scrollRef = scroller()
  const api = {
    captureAnchor: vi.fn<() => ChatScrollAnchor | null>(() => over.anchor ?? null),
    restoreAnchor: vi.fn<(a: ChatScrollAnchor) => boolean>(() => true),
    revealKey: vi.fn<(key: string) => void>()
  }
  const taken = new Set<() => void>()
  const onViewTaken = (listener: () => void) => {
    taken.add(listener)
    return () => void taken.delete(listener)
  }
  const takeView = (): void => taken.forEach((listener) => listener())
  const client = new QueryClient()
  const wrapper = ({ children }: { children: React.ReactNode }) => (
    <QueryClientProvider client={client}>{children}</QueryClientProvider>
  )
  const hook = renderHook(
    (p: { ready: boolean }) =>
      useChatScrollMemory({
        tabId: 'tab-1',
        enabled: over.enabled ?? true,
        ready: p.ready,
        scrollRef,
        onViewTaken,
        ...api
      }),
    { wrapper, initialProps: { ready: over.ready ?? true } }
  )
  return { hook, api, takeView, el: scrollRef.current! }
}

beforeEach(() => {
  vi.useFakeTimers({ shouldAdvanceTime: true })
  server.state = null
  server.saves = []
  resizes.clear()
  vi.stubGlobal('ResizeObserver', FakeResizeObserver)
})
afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  vi.useRealTimers()
  document.body.innerHTML = ''
})

describe('useChatScrollMemory', () => {
  it('restores the saved anchor once the timeline is there: reveal its row, then scroll to it', async () => {
    const anchor: ChatScrollAnchor = { atBottom: false, key: 'user:m3', offsetPx: 12 }
    server.state = { draft: { text: '', attachments: [], rev: 0 }, scroll: anchor }
    const { hook, api } = setup({ ready: false })
    await act(() => vi.advanceTimersByTimeAsync(50))
    expect(api.restoreAnchor).not.toHaveBeenCalled()
    hook.rerender({ ready: true })
    await vi.waitFor(() => expect(api.restoreAnchor).toHaveBeenCalledWith(anchor))
    expect(api.revealKey).toHaveBeenCalledWith('user:m3', undefined)
  })

  it('holds the restored anchor while the rows around it settle (their measuring moves it)', async () => {
    const anchor: ChatScrollAnchor = { atBottom: false, key: 'text:a15:0', offsetPx: 47 }
    server.state = { draft: { text: '', attachments: [], rev: 0 }, scroll: anchor }
    const { api } = setup()
    await vi.waitFor(() => expect(api.restoreAnchor).toHaveBeenCalled())
    await act(() => vi.advanceTimersByTimeAsync(300))
    // Put back on later frames too, not only the first one its row rendered in.
    expect(api.restoreAnchor.mock.calls.length).toBeGreaterThan(3)
    expect(api.restoreAnchor.mock.calls.every(([a]) => a === anchor)).toBe(true)
    // …for a bounded settle window, then left alone.
    await act(() => vi.advanceTimersByTimeAsync(3_000))
    const settled = api.restoreAnchor.mock.calls.length
    await act(() => vi.advanceTimersByTimeAsync(1_000))
    expect(api.restoreAnchor.mock.calls.length).toBe(settled)
  })

  it('a chat loaded in a hidden tab: restored once shown (a hidden scroller cannot scroll)', async () => {
    const anchor: ChatScrollAnchor = { atBottom: false, key: 'text:a15:0', offsetPx: 47 }
    server.state = { draft: { text: '', attachments: [], rev: 0 }, scroll: anchor }
    const { hook, api, el } = setup({ ready: false })
    show(el, false)
    hook.rerender({ ready: true })
    // Hidden far longer than a restore waits for its row.
    await act(() => vi.advanceTimersByTimeAsync(10_000))
    expect(api.restoreAnchor).not.toHaveBeenCalled()
    api.revealKey.mockClear()
    show(el, true)
    act(() => {
      for (const resized of [...resizes]) resized()
    })
    // In the resize itself, before the first paint of the shown tab.
    expect(api.revealKey).toHaveBeenCalledWith('text:a15:0', undefined)
    expect(api.restoreAnchor).toHaveBeenCalledWith(anchor)
    expect(resizes.size).toBe(0)
  })

  it('the user scrolling ends the hold at once', async () => {
    const anchor: ChatScrollAnchor = { atBottom: false, key: 'text:a15:0', offsetPx: 47 }
    server.state = { draft: { text: '', attachments: [], rev: 0 }, scroll: anchor }
    const { api, el } = setup()
    await vi.waitFor(() => expect(api.restoreAnchor).toHaveBeenCalled())
    fireEvent.wheel(el, { deltaY: -100 })
    const atInput = api.restoreAnchor.mock.calls.length
    await act(() => vi.advanceTimersByTimeAsync(500))
    expect(api.restoreAnchor.mock.calls.length).toBe(atInput)
  })

  it('a jump from outside the timeline (⌘↓ in the composer) ends the hold at once', async () => {
    const anchor: ChatScrollAnchor = { atBottom: false, key: 'text:a15:0', offsetPx: 47 }
    server.state = { draft: { text: '', attachments: [], rev: 0 }, scroll: anchor }
    const { api, takeView } = setup()
    await vi.waitFor(() => expect(api.restoreAnchor).toHaveBeenCalled())
    act(takeView)
    const atJump = api.restoreAnchor.mock.calls.length
    await act(() => vi.advanceTimersByTimeAsync(500))
    expect(api.restoreAnchor.mock.calls.length).toBe(atJump)
  })

  it('a jump while the chat still opens: the saved place does not pull the view back', async () => {
    const anchor: ChatScrollAnchor = { atBottom: false, key: 'text:a15:0', offsetPx: 47 }
    server.state = { draft: { text: '', attachments: [], rev: 0 }, scroll: anchor }
    const { hook, api, takeView } = setup({ ready: false })
    act(takeView)
    hook.rerender({ ready: true })
    await act(() => vi.advanceTimersByTimeAsync(500))
    expect(api.restoreAnchor).not.toHaveBeenCalled()
  })

  it('a history reload right after a jump: the place it left does not come back', async () => {
    const { hook, api, el, takeView } = setup({
      anchor: { atBottom: false, key: 'text:a12:0', offsetPx: 30 }
    })
    fireEvent.scroll(el)
    await act(() => vi.advanceTimersByTimeAsync(50))
    act(takeView)
    hook.rerender({ ready: false })
    hook.rerender({ ready: true })
    await act(() => vi.advanceTimersByTimeAsync(500))
    expect(api.restoreAnchor).not.toHaveBeenCalled()
  })

  it('nothing saved / at the bottom: nothing to restore (the timeline follows the bottom)', async () => {
    server.state = { draft: { text: '', attachments: [], rev: 0 }, scroll: { atBottom: true } }
    const { api } = setup()
    await act(() => vi.advanceTimersByTimeAsync(100))
    expect(api.restoreAnchor).not.toHaveBeenCalled()
  })

  it('saves where the user scrolled after a pause, once per change', async () => {
    const { el, api } = setup({ anchor: { atBottom: false, key: 'text:m1', offsetPx: 4 } })
    await act(() => vi.advanceTimersByTimeAsync(50))
    fireEvent.scroll(el)
    fireEvent.scroll(el)
    await act(() => vi.advanceTimersByTimeAsync(600))
    expect(server.saves).toEqual([{ atBottom: false, key: 'text:m1', offsetPx: 4 }])
    fireEvent.scroll(el)
    await act(() => vi.advanceTimersByTimeAsync(600))
    expect(server.saves).toHaveLength(1)
    api.captureAnchor.mockReturnValue({ atBottom: true })
    fireEvent.scroll(el)
    await act(() => vi.advanceTimersByTimeAsync(600))
    expect(server.saves.at(-1)).toEqual({ atBottom: true })
  })

  it('a history reload in the mounted panel puts the view back where it was', async () => {
    const { hook, api, el } = setup({ anchor: { atBottom: true } })
    await act(() => vi.advanceTimersByTimeAsync(50))
    const anchor: ChatScrollAnchor = { atBottom: false, key: 'text:a12:0', offsetPx: 30, row: 36 }
    api.captureAnchor.mockReturnValue(anchor)
    fireEvent.scroll(el)
    await act(() => vi.advanceTimersByTimeAsync(50))
    // The reload: the rows unmount; the browser drops the view (its scroll event
    // must not overwrite where the user was).
    hook.rerender({ ready: false })
    el.querySelector('[data-chat-scroll-content]')!.remove()
    api.captureAnchor.mockReturnValue({ atBottom: true })
    fireEvent.scroll(el)
    await act(() => vi.advanceTimersByTimeAsync(700))
    expect(server.saves).not.toContainEqual({ atBottom: true })
    const content = document.createElement('div')
    content.setAttribute('data-chat-scroll-content', '')
    el.appendChild(content)
    hook.rerender({ ready: true })
    await vi.waitFor(() => expect(api.restoreAnchor).toHaveBeenCalledWith(anchor))
    expect(api.revealKey).toHaveBeenCalledWith('text:a12:0', 36)
  })

  it('a history reload while following the bottom: nothing to put back', async () => {
    const { hook, api, el } = setup({ anchor: { atBottom: true } })
    fireEvent.scroll(el)
    await act(() => vi.advanceTimersByTimeAsync(50))
    hook.rerender({ ready: false })
    hook.rerender({ ready: true })
    await act(() => vi.advanceTimersByTimeAsync(100))
    expect(api.restoreAnchor).not.toHaveBeenCalled()
  })

  it('a reload also restores where saving is off (Codex)', async () => {
    const { hook, api, el } = setup({
      enabled: false,
      anchor: { atBottom: false, key: 'user:u4', offsetPx: 0 }
    })
    fireEvent.scroll(el)
    await act(() => vi.advanceTimersByTimeAsync(50))
    hook.rerender({ ready: false })
    hook.rerender({ ready: true })
    await vi.waitFor(() =>
      expect(api.restoreAnchor).toHaveBeenCalledWith({
        atBottom: false,
        key: 'user:u4',
        offsetPx: 0
      })
    )
    expect(server.saves).toEqual([])
  })

  it('disabled (Codex): no restore, no save', async () => {
    server.state = {
      draft: { text: '', attachments: [], rev: 0 },
      scroll: { atBottom: false, key: 'x', offsetPx: 0 }
    }
    const { el, api } = setup({ enabled: false, anchor: { atBottom: true } })
    fireEvent.scroll(el)
    await act(() => vi.advanceTimersByTimeAsync(700))
    expect(api.restoreAnchor).not.toHaveBeenCalled()
    expect(server.saves).toEqual([])
  })
})
