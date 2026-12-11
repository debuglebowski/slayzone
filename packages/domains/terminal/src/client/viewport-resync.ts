/**
 * xterm's Viewport sizes its scroll range from the renderer's canvas height, but reads
 * that height only on a buffer resize, a scroll or a buffer switch — never when the
 * renderer's dimensions change afterwards. A terminal resized while it is hidden (its
 * renderer paused: the renderer's own resize waits until it shows; a parked renderer
 * swapped for WebGL on reveal) syncs its range with the OLD canvas height. Shrunk by a
 * few rows, that range ends above the last lines: the sync clamps the view there and
 * drags the buffer's view up with it, and `scrollToBottom()` cannot get past it — a
 * revealed terminal showed a few lines short of its end, for good.
 *
 * Re-syncs the range after every render whose renderer size differs from it (a resize
 * or a renderer swap always ends in a render; xterm's own `onDimensionsChange` misses
 * both: a swap and a paused resize's flush change the dimensions silently). When the
 * old range had clamped the view short of where it was asked to be (the scrollable
 * keeps that ask: `rawScrollTop`), it goes back there: the buffer's view follows
 * (xterm's own scroll handler). Uses xterm internals (`_core._renderService`,
 * `_core._viewport`), defensive like `renderer-park.ts`: any other shape, it does
 * nothing.
 */
import type { Terminal as XTerm } from '@xterm/xterm'

interface ScrollState {
  height: number
  scrollHeight: number
  scrollTop: number
  rawScrollTop: number
}

interface ScrollableLike {
  getScrollDimensions: () => ScrollState
  setScrollDimensions: (d: { height: number; scrollHeight: number }) => void
  setScrollPosition: (p: { scrollTop: number }) => void
}

interface CoreLike {
  _renderService?: {
    dimensions?: { css: { canvas: { height: number }; cell: { height: number } } }
  }
  _viewport?: { _scrollableElement?: ScrollableLike }
}

/** The view's range re-synced to the renderer's size, if it is off (see above). */
export function resyncViewport(terminal: XTerm): void {
  const core = (terminal as unknown as { _core?: CoreLike })._core
  const dims = core?._renderService?.dimensions
  const scrollable = core?._viewport?._scrollableElement
  if (!dims || !scrollable) return
  const height = dims.css.canvas.height
  const scrollHeight = dims.css.cell.height * terminal.buffer.active.length
  if (!height || !scrollHeight) return
  const before = scrollable.getScrollDimensions()
  if (before.height === height && before.scrollHeight === scrollHeight) return
  scrollable.setScrollDimensions({ height, scrollHeight })
  if (before.rawScrollTop > before.scrollTop) {
    scrollable.setScrollPosition({ scrollTop: before.rawScrollTop })
  }
}

/** Installs the re-sync on an opened terminal: after each of its renders. */
export function resyncViewportOnRender(terminal: XTerm): { dispose: () => void } {
  return terminal.onRender(() => resyncViewport(terminal))
}
