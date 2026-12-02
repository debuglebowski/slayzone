import { use, type ReactNode } from 'react'
import { HeaderGroupTabsContext } from '../layout/LayoutContext'

/**
 * The name at the left of a panel header that holds nothing else there (Processes,
 * Settings): as the shown tab of a group, the group's tabs take its place.
 */
export function PanelHeaderTitle({ children }: { children: ReactNode }): ReactNode {
  return use(HeaderGroupTabsContext) ?? children
}
