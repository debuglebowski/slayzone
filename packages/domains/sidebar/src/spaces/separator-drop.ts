import type { Space } from '@slayzone/tabs-state'

/** What is under the pointer during a Separator drag. */
export interface SeparatorHit {
  /** A studio gap (`data-drop-gap`): the space it is after. */
  gap?: string
  /** An artboard (`data-drop-space`), and whether the pointer is on its right half. */
  space?: string
  rightHalf?: boolean
}

/**
 * Where a dragged Separator lands, as the space it goes after: the gap under the
 * pointer, or over an artboard the gap on that side of it. None before the first space
 * or after the last (a separator there would separate nothing).
 */
export function separatorGapAt(hit: SeparatorHit, spaces: readonly Space[]): string | null {
  const last = spaces.length - 1
  if (hit.gap !== undefined) {
    const at = spaces.findIndex((s) => s.id === hit.gap)
    return at >= 0 && at < last ? hit.gap : null
  }
  if (hit.space === undefined) return null
  const at = spaces.findIndex((s) => s.id === hit.space)
  if (at < 0) return null
  const after = hit.rightHalf ? at : at - 1
  return after >= 0 && after < last ? spaces[after].id : null
}

/** The `SeparatorHit` at (x, y), read from the page as it is now. */
export function separatorHitAt(x: number, y: number): SeparatorHit {
  for (const el of document.elementsFromPoint(x, y)) {
    const gap = el.closest<HTMLElement>('[data-drop-gap]')
    if (gap) return { gap: gap.dataset.dropGap }
    const board = el.closest<HTMLElement>('[data-testid="space-artboard"]')
    if (board) {
      const rect = board.getBoundingClientRect()
      return { space: board.dataset.spaceId, rightHalf: x > rect.left + rect.width / 2 }
    }
  }
  return {}
}
