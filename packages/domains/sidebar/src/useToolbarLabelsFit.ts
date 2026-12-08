import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { useStableCallback } from '@slayzone/ui'

/** Gap between a toolbar button's icon and its label (`gap-1.5`). */
const ICON_LABEL_GAP = 6
/** A label's cap (`max-w-[120px]`). */
const LABEL_MAX = 120

/**
 * Whether the toolbar row fits its buttons with their labels (only active buttons have
 * one, `data-toolbar-label`). Measured from the scroller's width and the row's actual
 * content (pinned buttons, which one is active, host slots), so it switches to icons only exactly when the labels stop fitting, and
 * back. Past that the scroller scrolls sideways; a vertical wheel scrolls it too.
 *
 * Labels hidden for lack of room stay in the DOM as `sr-only` (`data-toolbar-label`),
 * where `scrollWidth` still gives their full text width, so the labelled width is
 * known in both states and the switch has no flip-flop.
 */
export function useToolbarLabelsFit(): {
  scrollerRef: React.RefObject<HTMLDivElement | null>
  rowRef: React.RefObject<HTMLDivElement | null>
  fits: boolean
} {
  const scrollerRef = useRef<HTMLDivElement>(null)
  const rowRef = useRef<HTMLDivElement>(null)
  const [fits, setFits] = useState(true)

  const measure = useStableCallback((): void => {
    const scroller = scrollerRef.current
    const row = rowRef.current
    if (scroller && row) setFits(labelledWidth(row) <= scroller.clientWidth)
  })

  // Every render may change the content (a pin, a count, the space's name): re-measure
  // after each one, before paint. It cannot loop: the measured width is the same with
  // labels shown or hidden, so `fits` settles in one pass.
  useLayoutEffect(() => {
    measure()
  })

  // Width changes, and content changes inside host slots, re-measure too.
  useEffect(() => {
    const scroller = scrollerRef.current
    const row = rowRef.current
    if (!scroller || !row) return
    const measure = (): void => setFits(labelledWidth(row) <= scroller.clientWidth)
    const resize = new ResizeObserver(measure)
    resize.observe(scroller)
    const mutate = new MutationObserver(measure)
    mutate.observe(row, { childList: true, subtree: true, characterData: true })
    // A mouse wheel only scrolls vertically: turn that into sideways while it overflows.
    const wheel = (e: WheelEvent): void => {
      if (e.deltaX !== 0 || scroller.scrollWidth <= scroller.clientWidth) return
      e.preventDefault()
      scroller.scrollLeft += e.deltaY
    }
    scroller.addEventListener('wheel', wheel, { passive: false })
    return () => {
      resize.disconnect()
      mutate.disconnect()
      scroller.removeEventListener('wheel', wheel)
    }
  }, [])

  return { scrollerRef, rowRef, fits }
}

/** The row's width with every label shown. */
function labelledWidth(row: HTMLElement): number {
  const style = getComputedStyle(row)
  const items = flexItems(row)
  let width =
    parseFloat(style.paddingLeft) +
    parseFloat(style.paddingRight) +
    parseFloat(style.columnGap || '0') * Math.max(0, items.length - 1)
  for (const item of items) {
    width += item.offsetWidth
    const label = item.querySelector<HTMLElement>('[data-toolbar-label]')
    // A hidden label adds its text, capped, and the icon gap; a shown one is counted.
    if (label && getComputedStyle(label).position === 'absolute') {
      width += Math.min(label.scrollWidth, LABEL_MAX) + ICON_LABEL_GAP
    }
  }
  return width
}

/** The row's flex items, looking through `display: contents` wrappers. */
function flexItems(el: HTMLElement): HTMLElement[] {
  return Array.from(el.children).flatMap((child) => {
    if (!(child instanceof HTMLElement)) return []
    const display = getComputedStyle(child).display
    if (display === 'none') return []
    return display === 'contents' ? flexItems(child) : [child]
  })
}
