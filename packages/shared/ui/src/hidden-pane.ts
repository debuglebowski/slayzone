/**
 * Classes for a mounted pane nobody can see: an inactive task tab, a minimized
 * explode cell, a hidden terminal tab group. Kept mounted (terminals, scroll,
 * drafts survive), but:
 *
 * - `invisible` (visibility:hidden): not painted, not hit-tested, and the box
 *   keeps its size, so nothing inside sees a resize on hide/show.
 * - `[content-visibility:hidden]`: the subtree is skipped by style, layout and
 *   paint, and its ResizeObservers stay quiet. `visibility` alone kept every
 *   hidden tab laid out, so a window-wide change (app zoom, window resize)
 *   re-laid-out every open tab: ~1.1s per zoom step with 58 tabs open. Layout
 *   state is kept, so reveal re-lays-out only this pane; a forced query
 *   (getBoundingClientRect, xterm measuring) still lays out what it asks for.
 * - `[&_*]:transition-none!`: CSS does not interpolate `visibility`, so a
 *   descendant with a transition stayed painted for its whole duration.
 * - `[&_*]:[animation-play-state:paused]!`: hidden spinners stop restyling every
 *   frame; paused, not removed, so nothing replays its entry animation on reveal.
 */
export const HIDDEN_PANE_CLASS =
  'invisible [content-visibility:hidden] [&_*]:transition-none! [&_*]:[animation-play-state:paused]!'
