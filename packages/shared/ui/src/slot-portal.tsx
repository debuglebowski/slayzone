import type { ReactNode } from 'react'
import { createPortal } from 'react-dom'

/**
 * Renders `children` into `slot`, an element another component owns (a page's title row
 * holding a panel's toolbar), keeping them in this tree's React context.
 */
export function SlotPortal({
  slot,
  children
}: {
  slot: HTMLElement
  children: ReactNode
}): React.JSX.Element {
  return createPortal(children, slot)
}
