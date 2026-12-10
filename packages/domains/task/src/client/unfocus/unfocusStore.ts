import { useSyncExternalStore } from 'react'
import { useTabStore } from '@slayzone/tabs-state'
import { callBrowserHost } from '@slayzone/task-browser/client'
import { scopeTracker } from '@slayzone/ui'
import { focusTaskPage } from '../taskPageFocus'

/**
 * Unfocused (the Unfocus key, ⇧Esc, outside SuperSlay): focus is out of every panel and
 * single keys act on the task the window shows (`UnfocusHost`). Remembers what had focus,
 * to put it back.
 */
let on = false
let returnTo: HTMLElement | null = null
/**
 * A browser view had the keys (its own web contents, outside the DOM): it gets them back
 * — unless another tab shows by then (J / K): its view is hidden.
 */
let returnToView: { viewId: string; tabIndex: number } | null = null
const listeners = new Set<() => void>()

const emit = (): void => {
  for (const listener of listeners) listener()
}
const subscribe = (listener: () => void): (() => void) => {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

export function isUnfocused(): boolean {
  return on
}

export function useUnfocused(): boolean {
  return useSyncExternalStore(subscribe, isUnfocused)
}

/** Focus out of every panel; the unfocused keys' bar takes it as it shows. */
export function unfocus(): void {
  if (on) return
  const active = document.activeElement
  const viewId =
    scopeTracker.currentComponentScope === 'browser' ? scopeTracker.focusedBrowserPanelId : null
  returnToView = viewId ? { viewId, tabIndex: useTabStore.getState().activeTabIndex } : null
  returnTo =
    !returnToView && active instanceof HTMLElement && active !== document.body ? active : null
  returnTo?.blur()
  on = true
  emit()
}

/** The task page in view: the active tab's (a pane not hidden). */
function shownTaskPage(): Element | null {
  return document.querySelector('[data-task-pane-id]:not([inert])')
}

/**
 * Back from unfocused. `restore`: focus goes back where it was — gone or hidden (another
 * tab's), the shown task page's question, chat or terminal. Not: whatever took focus
 * (a click) keeps it.
 */
export function refocus(restore: boolean): void {
  if (!on) return
  on = false
  const back = returnTo
  const view = returnToView
  returnTo = null
  returnToView = null
  emit()
  if (!restore) return
  if (view && view.tabIndex === useTabStore.getState().activeTabIndex)
    callBrowserHost('view.focus', view.viewId)
  else if (view) focusTaskPage(shownTaskPage())
  else if (back?.isConnected && !back.closest('[inert]')) back.focus({ preventScroll: true })
  else focusTaskPage(shownTaskPage())
}

export function toggleUnfocus(): void {
  if (on) refocus(true)
  else unfocus()
}
