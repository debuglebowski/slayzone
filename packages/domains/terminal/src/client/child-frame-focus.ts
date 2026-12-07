// Keyboard focus that moves into a child frame (an HTML artifact preview's
// sandboxed iframe, a device-preview <webview>, a PDF viewer).
//
// A child frame takes focus in two steps the host document sees separately:
//   1. the focused host element blurs with nothing focused yet (relatedTarget
//      null, activeElement <body>) — indistinguishable from a stray blur;
//   2. a few ms later, the host window gets `blur` while `document.hasFocus()`
//      stays true (the focus is still inside this page, in a subframe).
// Code that reclaims a stray blur to <body> (the terminal's self-heal) must not
// act in the gap between the two: refocusing a host element there races the
// frame for the keyboard. Either the click into the frame never takes, or the
// frame wins while the host DOM still names the host element as focused — and a
// later click on that element is a no-op focus(), so the keys keep going to the
// frame until something remounts it.
//
// Step 1 has no synchronous marker of its own, but the pointer does: a click
// into a frame is preceded by the pointer entering the frame's owner element in
// this document (`pointerover` on it). Step 2 is the ground truth, and it also
// repairs a host element left focused by anything that ran in the gap.

const FRAME_OWNER_TAGS = new Set(['IFRAME', 'FRAME', 'WEBVIEW', 'OBJECT', 'EMBED'])

export function isFrameOwner(el: EventTarget | null): boolean {
  return el instanceof Element && FRAME_OWNER_TAGS.has(el.tagName)
}

let installed = false
let pointerOverFrame = false
let frameHasFocus = false

/** Install the app-wide listeners (idempotent). */
export function ensureChildFrameFocusTracking(): void {
  if (installed || typeof document === 'undefined') return
  installed = true
  // The host only sees pointer events up to a frame's edge: `pointerover` on the
  // owner when the pointer enters it, then nothing until it comes back out
  // (`pointerover` on a host element) or leaves the window (relatedTarget null).
  document.addEventListener('pointerover', (e) => (pointerOverFrame = isFrameOwner(e.target)), true)
  document.addEventListener(
    'pointerout',
    (e) => {
      if (e.relatedTarget === null) pointerOverFrame = false
    },
    true
  )
  window.addEventListener('blur', () => {
    // Window lost OS focus (alt-tab): keep activeElement so it restores on return.
    if (!document.hasFocus()) return
    frameHasFocus = true
    // The keys now go to the frame. A host element still named as focused is
    // stale; blur it so the DOM matches, and so clicking it again is a real
    // focus change that brings the keyboard back to the host.
    const active = document.activeElement
    if (active instanceof HTMLElement && active !== document.body && !isFrameOwner(active)) {
      active.blur()
    }
  })
  const backInHost = (): void => {
    frameHasFocus = false
  }
  window.addEventListener('focus', backInHost)
  document.addEventListener(
    'focusin',
    (e) => {
      if (!isFrameOwner(e.target)) backInHost()
    },
    true
  )
}

/**
 * A blur to <body> right now is focus moving into a child frame (the pointer is
 * over one), or a child frame already holds the keyboard: not a stray blur, and
 * not this document's focus to take back.
 */
export function isFocusInChildFrame(): boolean {
  return frameHasFocus || pointerOverFrame
}
