import { useSyncExternalStore } from 'react'
import { focusTaskPage } from '../taskPageFocus'

/**
 * Unfocused (the Unfocus key, ⇧Esc, outside SuperSlay): focus is out of every panel and
 * single keys act on the task the window shows (`UnfocusHost`). Remembers what had focus,
 * to put it back.
 */
let on = false
let returnTo: HTMLElement | null = null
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
  returnTo = active instanceof HTMLElement && active !== document.body ? active : null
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
  returnTo = null
  emit()
  if (!restore) return
  if (back?.isConnected && !back.closest('[inert]')) back.focus({ preventScroll: true })
  else focusTaskPage(shownTaskPage())
}

export function toggleUnfocus(): void {
  if (on) refocus(true)
  else unfocus()
}
