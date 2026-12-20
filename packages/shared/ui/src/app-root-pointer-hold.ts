import { useLayoutEffect } from 'react'

/** The element every SlayZone shell renders its app into (`index.html`'s `#root`). */
const APP_ROOT_ID = 'root'

let holds = 0
let held: { el: HTMLElement; before: string } | null = null

/**
 * A modal Radix layer sets `body { pointer-events: none }` as it opens and resets it as
 * it closes (`DismissableLayer`). pointer-events inherits, so each flip restyles every
 * element of the app: ~11ms on a 1,900-element window, at the open and again at the
 * close — most of a dialog's time to show. While a dialog whose overlay covers the window
 * is open, the app root holds `pointer-events: auto` itself, so the flip restyles only
 * body's own children. The app still takes no press: the overlay is above it.
 *
 * Mounted with the dialog's content (through any exit animation). Held in a layout
 * effect, ahead of Radix's flip (a passive effect); let go a task after the content
 * unmounts, once Radix has reset the body, so neither flip reaches the app.
 */
function useAppRootPointerHold(): void {
  useLayoutEffect(holdAppRoot, [])
}

/** Takes a hold on the app root; the release. */
function holdAppRoot(): () => void {
  holds += 1
  if (!held) {
    const el = document.getElementById(APP_ROOT_ID)
    if (el) {
      held = { el, before: el.style.pointerEvents }
      el.style.pointerEvents = 'auto'
    }
  }
  return releaseAppRoot
}

function releaseAppRoot(): void {
  holds -= 1
  setTimeout(() => {
    if (holds > 0 || !held) return
    held.el.style.pointerEvents = held.before
    held = null
  })
}

/** `useAppRootPointerHold` as an element, for inside a dialog's content. */
export function AppRootPointerHold(): null {
  useAppRootPointerHold()
  return null
}
