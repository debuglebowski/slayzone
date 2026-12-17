/**
 * Prefetch a task's page when the pointer rests on it (a board card, a list row), so
 * a click finds it answered (taskPage.ts `prefetchTaskPage`: nothing live, never the
 * scrollback; a click after it is deduped).
 *
 * The app shell sets the prefetcher: it knows each task's hub and which pages are
 * already up. Lists only report the intent.
 *
 * @module task/client/taskHoverPrefetch
 */
import { useEffect, useRef } from 'react'
import { useStableCallback } from '@slayzone/transport/client'

/** How long the pointer must rest on a task before its page is asked for. */
export const TASK_HOVER_INTENT_MS = 100

let prefetcher: ((taskId: string) => void) | null = null

/** Set who prefetches a hovered task's page. Returns the unset. */
export function setTaskHoverPrefetcher(fn: (taskId: string) => void): () => void {
  prefetcher = fn
  return () => {
    if (prefetcher === fn) prefetcher = null
  }
}

/** Pointer handlers for a task's card or row. */
export function useTaskHoverPrefetch(taskId: string): {
  onPointerEnter: () => void
  onPointerLeave: () => void
} {
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const cancel = useStableCallback(() => {
    if (timer.current !== null) clearTimeout(timer.current)
    timer.current = null
  })
  const onPointerEnter = useStableCallback(() => {
    cancel()
    timer.current = setTimeout(() => {
      timer.current = null
      prefetcher?.(taskId)
    }, TASK_HOVER_INTENT_MS)
  })
  useEffect(() => cancel, [cancel])
  return { onPointerEnter, onPointerLeave: cancel }
}
