import { useTrack } from '@slayzone/telemetry/client'
import { useSensor, useSensors, PointerSensor, type DragEndEvent } from '@dnd-kit/core'
import type { BrowserTab, BrowserTabsState } from '../shared'
import { generateTabId } from './BrowserPanel.utils'

interface UseBrowserTabsParams {
  tabs: BrowserTabsState
  onTabsChange: (tabs: BrowserTabsState) => void
  onRequestHide?: () => void
  browserDefaultUrl: string
}

/** Pixels a pointer must travel on a tab header before it counts as a drag. */
const TAB_DRAG_THRESHOLD_PX = 4

/** Tab list after dropping `tabId`, plus who should be active afterwards. */
function withoutTab(state: BrowserTabsState, tabId: string): BrowserTabsState {
  const at = state.tabs.findIndex((t) => t.id === tabId)
  if (at === -1) return state
  const remaining = state.tabs.filter((t) => t.id !== tabId)
  let activeTabId = state.activeTabId
  if (activeTabId === tabId) {
    // The tab sliding into the closed slot, else the new last one, else none.
    const successor = remaining[Math.min(at, remaining.length - 1)]
    activeTabId = successor ? successor.id : null
  }
  return { ...state, tabs: remaining, activeTabId }
}

/** `fromId` moved into `toId`'s slot; null when nothing would change. */
function withTabMoved(
  state: BrowserTabsState,
  fromId: string,
  toId: string
): BrowserTabsState | null {
  if (fromId === toId) return null
  const from = state.tabs.findIndex((t) => t.id === fromId)
  const to = state.tabs.findIndex((t) => t.id === toId)
  if (from === -1 || to === -1) return null
  const reordered = [...state.tabs]
  const [moved] = reordered.splice(from, 1)
  reordered.splice(to, 0, moved)
  return { ...state, tabs: reordered }
}

/** Id of the tab `step` places away from the active one, wrapping at both ends. */
function cycledTabId(state: BrowserTabsState, step: 1 | -1): string | null {
  const count = state.tabs.length
  if (count === 0) return null
  const current = state.tabs.findIndex((t) => t.id === state.activeTabId)
  const base = current === -1 ? (step === 1 ? -1 : 0) : current
  return state.tabs[(base + step + count) % count].id
}

export function useBrowserTabs({
  tabs,
  onTabsChange,
  onRequestHide,
  browserDefaultUrl
}: UseBrowserTabsParams) {
  const { track } = useTrack()
  const newTabUrl = browserDefaultUrl || 'about:blank'

  const activate = (tabId: string | null) => {
    if (tabId === null || tabId === tabs.activeTabId) return
    onTabsChange({ ...tabs, activeTabId: tabId })
  }

  const createNewTab = (url?: string, id?: string, opts?: { isolated?: boolean }) => {
    const target = url || newTabUrl
    const tab: BrowserTab = {
      id: id ?? generateTabId(),
      url: target,
      title: target === 'about:blank' ? 'New Tab' : target,
      ...(opts?.isolated ? { isolated: true } : {})
    }
    onTabsChange({ ...tabs, tabs: [...tabs.tabs, tab], activeTabId: tab.id })
    track('web_panel_tab_added', { predefined_vs_custom: 'custom' })
  }

  const closeTab = (tabId: string) => {
    const next = withoutTab(tabs, tabId)
    if (next === tabs) return
    onTabsChange(next)
    track('browser_tab_closed')
    if (next.tabs.length === 0) onRequestHide?.()
  }

  const switchToTab = (tabId: string) => activate(tabId)

  const renameTab = (tabId: string, name: string) => {
    onTabsChange({
      ...tabs,
      tabs: tabs.tabs.map((t) => {
        if (t.id !== tabId) return t
        const { customName: _previous, ...rest } = t
        return name ? { ...rest, customName: name } : rest
      })
    })
  }

  const reorderTabs = (fromId: string, toId: string) => {
    const next = withTabMoved(tabs, fromId, toId)
    if (!next) return
    onTabsChange(next)
    track('web_panel_tab_reordered')
  }

  const tabSensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: TAB_DRAG_THRESHOLD_PX } })
  )

  const handleTabDragEnd = (event: DragEndEvent) => {
    const { active, over } = event
    if (!over) return
    reorderTabs(String(active.id), String(over.id))
  }

  const switchToNextTab = () => activate(cycledTabId(tabs, 1))
  const switchToPrevTab = () => activate(cycledTabId(tabs, -1))

  return {
    newTabUrl,
    createNewTab,
    closeTab,
    switchToTab,
    renameTab,
    reorderTabs,
    tabSensors,
    handleTabDragEnd,
    switchToNextTab,
    switchToPrevTab
  }
}
