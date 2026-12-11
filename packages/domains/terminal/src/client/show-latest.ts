import { createContext, useContext } from 'react'

/**
 * A host that shows an agent's latest output each time it shows its pane (SuperSlay):
 * the key of the current show, a new one per show. A chat or terminal shown under a
 * new key goes to its end — the newest message, the last line — however it was
 * scrolled, and opens there rather than at a saved place. Null (the default, a task's
 * tab): panes keep the place you left them at.
 *
 * A host gives its hidden panes one constant key (not each show's), so a show
 * re-renders only the panes it shows or hides.
 */
export const ShowLatestContext = createContext<string | null>(null)

/** The current show's key (`ShowLatestContext`); null: panes keep their place. */
export function useShowLatest(): string | null {
  return useContext(ShowLatestContext)
}

/**
 * How long a show keeps a pane at its latest at least (ms): what came in with it
 * settles over the next frames (a chat's rows measuring, a terminal refit to its new
 * place, a catch-up written, a history loading).
 */
export const SHOW_LATEST_HOLD_MS = 1_000
/** Never longer than this, whatever still animates around the pane (ms). */
const SHOW_LATEST_MAX_HOLD_MS = 5_000
/** What the user does to move the view: the hold lets go at once. */
const USER_INPUT = ['wheel', 'touchstart', 'keydown', 'pointerdown'] as const

/** The element, or one it sits in, is animating (a page sliding in: SuperSlay's slide). */
function animatingAround(el: HTMLElement): boolean {
  for (let node: HTMLElement | null = el; node; node = node.parentElement) {
    if (typeof node.getAnimations !== 'function') return false
    if (node.getAnimations().some((a) => a.playState === 'running')) return true
  }
  return false
}

/**
 * Keep a pane at its latest after a show: `keep` runs now and every frame for
 * `SHOW_LATEST_HOLD_MS`, and on while whatever moves the pane in still animates. The
 * pane's element is read each frame (it may mount after the show). Any user input in
 * it (seen in the capture phase: a terminal stops its own wheel events) ends the hold.
 * Returns a cancel.
 */
export function holdAtLatest(
  pane: () => HTMLElement | null,
  keep: (el: HTMLElement) => void,
  now: () => number = () => performance.now()
): () => void {
  const start = now()
  let frame: number | null = null
  let watched: HTMLElement | null = null
  const unwatch = (): void => {
    for (const type of USER_INPUT) watched?.removeEventListener(type, stop, { capture: true })
    watched = null
  }
  function stop(): void {
    if (frame !== null) cancelAnimationFrame(frame)
    frame = null
    unwatch()
  }
  const tick = (): void => {
    frame = null
    const el = pane()
    if (el !== watched) {
      unwatch()
      watched = el
      for (const type of USER_INPUT)
        el?.addEventListener(type, stop, { capture: true, passive: true })
    }
    if (el) keep(el)
    const held = now() - start
    const settling = held < SHOW_LATEST_HOLD_MS || (el !== null && animatingAround(el))
    if (settling && held < SHOW_LATEST_MAX_HOLD_MS) frame = requestAnimationFrame(tick)
    else stop()
  }
  tick()
  return stop
}
