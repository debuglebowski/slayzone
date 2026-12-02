import { useEffect, useState } from 'react'
import { lastSwitchDirection } from '@slayzone/tabs-state'
import { useAppearance, type ViewSwitchAnimation } from '@slayzone/ui'

/** Longest the classes stay on: the 260ms animation plus slack. Also the fallback for
 *  an animation that never ends (the OS's reduce-motion turns them off in CSS). */
const CLEAR_AFTER_MS = 400

/**
 * The view switch animation (Settings › Appearance) for one tab pane: the class to
 * put on it while it comes in — sliding from the side you came from (back/forward, or
 * else the tab order; only fading when neither applies) — or, for a crossfade, while
 * it goes out.
 *
 * `hidden` is the pane's own visibility; a pane mounting visible (a newly opened task)
 * comes in too. `enabled` = false (explode mode) never animates.
 */
export function useViewSwitchAnimation(
  hidden: boolean,
  enabled: boolean
): { className: string | null; leaving: boolean } {
  const { viewSwitchAnimation, reduceMotion } = useAppearance()
  const mode: ViewSwitchAnimation = reduceMotion ? 'off' : viewSwitchAnimation
  const [prevHidden, setPrevHidden] = useState(true)
  const [className, setClassName] = useState<string | null>(null)
  // Adjusted while rendering: the class lands in the same commit that shows the pane.
  if (hidden !== prevHidden) {
    setPrevHidden(hidden)
    setClassName(enabled ? switchClass(mode, hidden ? 'leave' : 'enter') : null)
  }
  useEffect(() => {
    if (!className) return
    const timer = setTimeout(() => setClassName(null), CLEAR_AFTER_MS)
    return () => clearTimeout(timer)
  }, [className])
  return { className, leaving: className === LEAVE_CLASS }
}

const LEAVE_CLASS = 'view-leave-crossfade'

function switchClass(mode: ViewSwitchAnimation, phase: 'enter' | 'leave'): string | null {
  if (mode === 'off') return null
  if (phase === 'leave') return mode === 'crossfade' ? LEAVE_CLASS : null
  if (mode === 'crossfade') return 'view-enter-crossfade'
  if (mode === 'settle') return 'view-enter-settle'
  const direction = lastSwitchDirection()
  return direction ? `view-enter-slide-${direction}` : 'view-enter-fade'
}
