// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { act, renderHook } from '@testing-library/react'

// Browser-host mock — the hook listens via useBrowserHostEvent('event', handler,
// enabled). The mock captures the handler so the test can feed events directly.
type OnData = (raw: unknown) => void
let capturedOnData: OnData | null = null

vi.mock('./browser-host', () => ({
  useBrowserHostEvent: (_event: string, handler: OnData, enabled = true) => {
    if (enabled) capturedOnData = handler
  }
}))

import { useBrowserViewEvents } from './useBrowserViewEvents'

const feed = (event: Record<string, unknown>): void => {
  act(() => capturedOnData!(event))
}

const snapshot = (overrides: Record<string, unknown> = {}): Record<string, unknown> => ({
  viewId: 'bv-1',
  type: 'state-snapshot',
  url: 'https://example.com/',
  title: 'Example',
  favicon: null,
  canGoBack: false,
  canGoForward: true,
  isLoading: false,
  domReady: true,
  hasLoadedRealPage: true,
  error: null,
  ...overrides
})

beforeEach(() => {
  capturedOnData = null
})

describe('useBrowserViewEvents state-snapshot replay', () => {
  it('populates nav state from a snapshot (heals events missed before subscribe)', () => {
    const { result } = renderHook(() => useBrowserViewEvents('bv-1'))
    expect(result.current.hasLoadedRealPage).toBe(false)

    feed(snapshot())

    expect(result.current.url).toBe('https://example.com/')
    expect(result.current.title).toBe('Example')
    expect(result.current.canGoForward).toBe(true)
    expect(result.current.isLoading).toBe(false)
    expect(result.current.domReady).toBe(true)
    expect(result.current.hasLoadedRealPage).toBe(true)
    expect(result.current.error).toBeNull()
  })

  it('ignores snapshots for other views', () => {
    const { result } = renderHook(() => useBrowserViewEvents('bv-1'))

    feed(snapshot({ viewId: 'bv-2' }))

    expect(result.current.url).toBe('')
    expect(result.current.hasLoadedRealPage).toBe(false)
  })

  it('applies live events on top of a snapshot', () => {
    const { result } = renderHook(() => useBrowserViewEvents('bv-1'))

    feed(snapshot())
    feed({
      viewId: 'bv-1',
      type: 'did-navigate',
      url: 'https://example.com/next',
      canGoBack: true,
      canGoForward: false
    })

    expect(result.current.url).toBe('https://example.com/next')
    expect(result.current.canGoBack).toBe(true)
    // sticky — survives later navigations
    expect(result.current.hasLoadedRealPage).toBe(true)
  })

  it('mid-load snapshot + live dom-ready completes hasLoadedRealPage', () => {
    const { result } = renderHook(() => useBrowserViewEvents('bv-1'))

    // Snapshot taken while the page is still loading: url known (did-navigate
    // was missed), dom-ready not yet fired in main.
    feed(snapshot({ isLoading: true, domReady: false, hasLoadedRealPage: false }))
    expect(result.current.hasLoadedRealPage).toBe(false)

    feed({ viewId: 'bv-1', type: 'dom-ready' })

    expect(result.current.domReady).toBe(true)
    expect(result.current.hasLoadedRealPage).toBe(true)
  })

  it('dom-ready carrying main state completes the load when did-navigate was never seen', () => {
    // Seen live: did-navigate lost, no healing snapshot, then dom-ready —
    // url stayed '' so hasLoadedRealPage stuck false, the panel kept the view
    // hidden behind its loading cover and never sized it (page stuck at 1x1).
    const { result } = renderHook(() => useBrowserViewEvents('bv-1'))

    feed({
      viewId: 'bv-1',
      type: 'dom-ready',
      url: 'http://localhost:5100/settings/profile',
      hasLoadedRealPage: true
    })

    expect(result.current.domReady).toBe(true)
    expect(result.current.url).toBe('http://localhost:5100/settings/profile')
    expect(result.current.hasLoadedRealPage).toBe(true)
  })

  it('dom-ready for about:blank does not mark a real page loaded', () => {
    const { result } = renderHook(() => useBrowserViewEvents('bv-1'))

    feed({ viewId: 'bv-1', type: 'dom-ready', url: 'about:blank', hasLoadedRealPage: false })

    expect(result.current.domReady).toBe(true)
    expect(result.current.hasLoadedRealPage).toBe(false)
  })

  it('surfaces a load error carried by the snapshot', () => {
    const { result } = renderHook(() => useBrowserViewEvents('bv-1'))

    feed(
      snapshot({
        hasLoadedRealPage: false,
        domReady: false,
        error: { code: -105, description: 'ERR_NAME_NOT_RESOLVED', url: 'https://nope.example/' }
      })
    )

    expect(result.current.error).toEqual({
      code: -105,
      description: 'ERR_NAME_NOT_RESOLVED',
      url: 'https://nope.example/'
    })
  })
})

describe('useBrowserViewEvents view changes', () => {
  it('resets to the initial state when the view clears', () => {
    const { result, rerender } = renderHook(({ id }) => useBrowserViewEvents(id), {
      initialProps: { id: 'bv-1' as string | null }
    })
    feed(snapshot())
    expect(result.current.url).toBe('https://example.com/')

    rerender({ id: null })

    expect(result.current.url).toBe('')
    expect(result.current.title).toBe('')
    expect(result.current.canGoForward).toBe(false)
    expect(result.current.domReady).toBe(false)
    expect(result.current.hasLoadedRealPage).toBe(false)
  })

  it('carries state across a view swap until the new view reports', () => {
    const { result, rerender } = renderHook(({ id }) => useBrowserViewEvents(id), {
      initialProps: { id: 'bv-1' as string | null }
    })
    feed(snapshot())

    rerender({ id: 'bv-2' })
    expect(result.current.url).toBe('https://example.com/')
    expect(result.current.hasLoadedRealPage).toBe(true)

    feed(snapshot({ viewId: 'bv-2', url: 'https://other.example/', title: 'Other' }))
    expect(result.current.url).toBe('https://other.example/')
    expect(result.current.title).toBe('Other')
  })

  it('starts empty for a view that mounts without an id, then fills once it has one', () => {
    const { result, rerender } = renderHook(({ id }) => useBrowserViewEvents(id), {
      initialProps: { id: null as string | null }
    })
    expect(result.current.url).toBe('')

    rerender({ id: 'bv-1' })
    feed(snapshot())
    expect(result.current.url).toBe('https://example.com/')
  })
})

describe('useBrowserViewEvents history-changed', () => {
  // An iframe's in-page navigation: main reports the page's history, never the
  // iframe's URL (that became the tab's saved URL — Google Docs' hovercard widget).
  it('updates back/forward and keeps the page URL', () => {
    const { result } = renderHook(() => useBrowserViewEvents('bv-1'))
    feed(snapshot({ canGoBack: false, canGoForward: false }))

    feed({ viewId: 'bv-1', type: 'history-changed', canGoBack: true, canGoForward: false })

    expect(result.current.url).toBe('https://example.com/')
    expect(result.current.title).toBe('Example')
    expect(result.current.canGoBack).toBe(true)
    expect(result.current.canGoForward).toBe(false)
  })

  it('leaves a load error in place', () => {
    const { result } = renderHook(() => useBrowserViewEvents('bv-1'))
    const error = { code: -105, description: 'ERR_NAME_NOT_RESOLVED', url: 'https://x.invalid/' }
    feed(snapshot({ error }))

    feed({ viewId: 'bv-1', type: 'history-changed', canGoBack: true, canGoForward: false })

    expect(result.current.error).toEqual(error)
  })
})
