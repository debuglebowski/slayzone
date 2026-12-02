import { useSyncExternalStore } from 'react'

/**
 * An ask to show in a view's Inbox, asked for elsewhere (the Timeline's Answer): the
 * view's Inbox panels pick it (and their Open list) when they next render, and the
 * request is then dropped (`consumeInboxFocus`), so a later visit starts as usual.
 */
export interface InboxFocusRequest {
  viewId: string
  askId: string
  seq: number
}

let current: InboxFocusRequest | null = null
let seq = 0
const listeners = new Set<() => void>()
const emit = (): void => {
  for (const l of listeners) l()
}
const subscribe = (listener: () => void): (() => void) => {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

export function requestInboxFocus(viewId: string, askId: string): void {
  seq += 1
  current = { viewId, askId, seq }
  emit()
}

/** Drop request `n` once it was shown (a newer one stays). */
export function consumeInboxFocus(n: number): void {
  if (current?.seq !== n) return
  current = null
  emit()
}

/** The pending request for `viewId`'s Inbox, if any. */
export function useInboxFocusRequest(viewId: string | null): InboxFocusRequest | null {
  return useSyncExternalStore(subscribe, () =>
    viewId !== null && current?.viewId === viewId ? current : null
  )
}
