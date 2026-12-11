import { useLayoutEffect } from 'react'
import { holdAtLatest } from '@slayzone/terminal/client'
import { isUserSelectingInside, type CallbackRef } from './useFollowBottom'

/**
 * A host that shows each chat at its latest (`ShowLatestContext`, SuperSlay): every show
 * — the chat shown under a new key — puts the view at the newest message, wherever it
 * was scrolled, before the show paints, then holds it there while the show settles
 * (`holdAtLatest`: rows measuring, the page sliding in). A restore of a saved place
 * under way stops first (`cancelRestore`). The hold goes through the follow lock
 * (`followBottom`), so it never moves a view the user took.
 */
export function useShowLatestOnReveal({
  shown,
  showLatestKey,
  scrollRef,
  showLatest,
  followBottom,
  cancelRestore
}: {
  /** The chat is on screen (its tab, its task's page). */
  shown: boolean
  /** The host's key of the current show; null: no such host (the chat keeps its place). */
  showLatestKey: string | null
  scrollRef: CallbackRef<HTMLElement>
  /** To the newest message, dropping any place or reveal on its way (`useChatDisplay`). */
  showLatest: () => void
  followBottom: () => void
  cancelRestore: () => void
}): void {
  useLayoutEffect(() => {
    if (!shown || showLatestKey === null) return
    cancelRestore()
    showLatest()
    return holdAtLatest(
      () => scrollRef.current,
      (el) => {
        if (!isUserSelectingInside(el)) followBottom()
      }
    )
  }, [shown, showLatestKey, scrollRef, showLatest, followBottom, cancelRestore])
}
