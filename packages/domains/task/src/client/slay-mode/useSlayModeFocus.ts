import { useLayoutEffect, useRef, type RefObject } from 'react'
import { useStableCallback } from '@slayzone/ui'
import { somethingAbove } from '../keysAbove'
import { focusTaskPage } from '../taskPageFocus'
import { getSlayModeState, setSlayModeState } from './slayModeStore'

/**
 * A task, the Agent panel and the message window may mount their fields asynchronously.
 * Only one can be waiting for focus. A newer request, a press or leaving the view retires
 * the old request, even on a quick A → B → A with the same task id.
 */
export function useSlayModeFocus(rootRef: RefObject<HTMLElement | null>) {
  const frame = useRef<number | null>(null)
  const cancelFocus = useStableCallback(() => {
    if (frame.current !== null) cancelAnimationFrame(frame.current)
    frame.current = null
  })
  useLayoutEffect(() => cancelFocus, [cancelFocus])

  const focusWhenReady = useStableCallback((selector: string, taskId?: string) => {
    cancelFocus()
    // A focused start reserves the keys as the page mounts. An early Enter while
    // steering leaves shortcuts usable until a field is actually ready.
    const requestedMode = getSlayModeState().mode
    const from = document.activeElement
    let frames = 0
    const tryFocus = (): void => {
      frame.current = null
      const root = rootRef.current
      if (!root) return
      const { currentId, mode } = getSlayModeState()
      if (taskId && (currentId !== taskId || mode !== requestedMode)) return
      const target = root.querySelector(selector)
      const active = document.activeElement
      const ready = target && (!taskId || target.getAttribute('data-task-id') === taskId)
      // The composer may have taken focus itself since Enter. Its next letter
      // belongs to the task even when there is no focus call left to make.
      if (ready && target.contains(active)) {
        if (taskId && mode === 'control') setSlayModeState({ mode: 'task' })
        return
      }

      // Check where the user went BEFORE calling focus. A dialog or a field reached
      // since the request wins. A hover card with no focus doesn't take the keys.
      const moved = active && active !== document.body && active !== from
      if (!moved && !somethingAbove('focus')) {
        if (ready && focusTaskPage(target)) {
          if (taskId) setSlayModeState({ mode: 'task' })
          return
        }
        frames += 1
        if (frames <= (taskId ? 120 : 90)) {
          frame.current = requestAnimationFrame(tryFocus)
          return
        }
      }
      // A focused start that never landed must not leave the task eating shortcuts.
      if (taskId) setSlayModeState({ mode: 'control' })
    }
    frame.current = requestAnimationFrame(tryFocus)
  })
  return { cancelFocus, focusWhenReady }
}
