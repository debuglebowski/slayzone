// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, renderHook } from '@testing-library/react'
import type { DragEndEvent } from '@dnd-kit/core'
import type { BrowserTab, BrowserTabsState } from '../shared'

const tracked: Array<[string, unknown]> = []
vi.mock('@slayzone/telemetry/client', () => ({
  useTrack: () => ({ track: (name: string, props?: unknown) => tracked.push([name, props]) })
}))

const { useBrowserTabs } = await import('./useBrowserTabs')

afterEach(() => {
  cleanup()
  tracked.length = 0
})

const t = (id: string): BrowserTab => ({ id, url: `https://${id}.test`, title: id })
const state = (ids: string[], activeTabId: string | null): BrowserTabsState => ({
  tabs: ids.map(t),
  activeTabId
})

/** Mounts the hook over `initial`; returns its API plus every emitted state. */
function setup(initial: BrowserTabsState, browserDefaultUrl = '') {
  const emitted: BrowserTabsState[] = []
  const onRequestHide = vi.fn()
  const { result } = renderHook(() =>
    useBrowserTabs({
      tabs: initial,
      onTabsChange: (next) => emitted.push(next),
      onRequestHide,
      browserDefaultUrl
    })
  )
  const last = () => emitted[emitted.length - 1]
  const ids = () => last().tabs.map((x) => x.id)
  return { api: result.current, emitted, last, ids, onRequestHide }
}

describe('useBrowserTabs', () => {
  it('closing the only tab empties the list and asks the panel to hide', () => {
    const initial = state(['a'], 'a')
    const { api, last, onRequestHide } = setup(initial)
    api.closeTab('a')
    expect(last()).toMatchObject({ tabs: [], activeTabId: null })
    expect(onRequestHide).toHaveBeenCalledOnce()
    expect(tracked.map(([n]) => n)).toEqual(['browser_tab_closed'])
    expect(initial.tabs).toHaveLength(1)
  })

  it('closing the active tab activates the one sliding into its slot', () => {
    const { api, last, onRequestHide } = setup(state(['a', 'b', 'c'], 'b'))
    api.closeTab('b')
    expect(last().activeTabId).toBe('c')
    expect(onRequestHide).not.toHaveBeenCalled()
  })

  it('closing the active last tab activates the new last tab', () => {
    const { api, last } = setup(state(['a', 'b', 'c'], 'c'))
    api.closeTab('c')
    expect(last().activeTabId).toBe('b')
  })

  it('closing an inactive tab keeps the active one', () => {
    const { api, last } = setup(state(['a', 'b'], 'b'))
    api.closeTab('a')
    expect(last()).toMatchObject({ activeTabId: 'b' })
  })

  it('reorders one tab into another tab’s position', () => {
    const { api, ids } = setup(state(['a', 'b', 'c'], 'a'))
    api.reorderTabs('a', 'c')
    expect(ids()).toEqual(['b', 'c', 'a'])
    expect(tracked.map(([n]) => n)).toEqual(['web_panel_tab_reordered'])
  })

  it('ignores reorders with equal or unknown ids', () => {
    const { api, emitted } = setup(state(['a', 'b'], 'a'))
    api.reorderTabs('a', 'a')
    api.reorderTabs('a', 'zzz')
    expect(emitted).toHaveLength(0)
    expect(tracked).toHaveLength(0)
  })

  it('drag end reorders over a tab and does nothing over empty space', () => {
    const { api, emitted, ids } = setup(state(['a', 'b', 'c'], 'a'))
    api.handleTabDragEnd({ active: { id: 'c' }, over: null } as unknown as DragEndEvent)
    expect(emitted).toHaveLength(0)
    api.handleTabDragEnd({ active: { id: 'c' }, over: { id: 'a' } } as unknown as DragEndEvent)
    expect(ids()).toEqual(['c', 'a', 'b'])
  })

  it('next/previous cycle with wrap-around', () => {
    const atEnd = setup(state(['a', 'b', 'c'], 'c'))
    atEnd.api.switchToNextTab()
    expect(atEnd.last().activeTabId).toBe('a')

    const atStart = setup(state(['a', 'b', 'c'], 'a'))
    atStart.api.switchToPrevTab()
    expect(atStart.last().activeTabId).toBe('c')
  })

  it('new tab: default URL, given id, isolation flag, becomes active', () => {
    const { api, last } = setup(state(['a'], 'a'), 'https://start.test')
    api.createNewTab(undefined, 'fresh', { isolated: true })
    const created = last().tabs.find((x) => x.id === 'fresh')
    expect(created).toMatchObject({
      url: 'https://start.test',
      title: 'https://start.test',
      isolated: true
    })
    expect(last().activeTabId).toBe('fresh')
    expect(tracked).toEqual([['web_panel_tab_added', { predefined_vs_custom: 'custom' }]])
  })

  it('new tab with no default URL opens about:blank titled New Tab, not isolated', () => {
    const { api, last } = setup(state([], null))
    api.createNewTab()
    const [created] = last().tabs
    expect(created).toMatchObject({ url: 'about:blank', title: 'New Tab' })
    expect(created.isolated).toBeUndefined()
    expect(created.id).toMatch(/^tab-/)
  })

  it('rename sets customName; an empty name clears it', () => {
    const named = setup(state(['a'], 'a'))
    named.api.renameTab('a', 'Docs')
    expect(named.last().tabs[0].customName).toBe('Docs')

    const cleared = setup({ tabs: [{ ...t('a'), customName: 'Old' }], activeTabId: 'a' })
    cleared.api.renameTab('a', '')
    expect('customName' in cleared.last().tabs[0]).toBe(false)
  })
})
