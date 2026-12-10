/** Test helpers for SuperSlay's layout (./superslay-layout). */
import type { TaskLayout } from '@slayzone/task-contracts'
import { superSlayPanelOf, type SuperSlayPanel } from './superslay-layout'

/**
 * A layout of one panel per column, read back: each column's panel, whether it is
 * shown, and its dragged width when it has one.
 */
export function panelColumns(
  layout: TaskLayout
): (
  | [SuperSlayPanel | null, 'shown' | 'hidden']
  | [SuperSlayPanel | null, 'shown' | 'hidden', number]
)[] {
  return layout.columns.map((c) => {
    const slot = c.slots[0]
    const panel = superSlayPanelOf(slot.tabs[0].instanceId)
    const shown = slot.hidden ? 'hidden' : 'shown'
    return c.sizeOverride ? [panel, shown, c.sizeOverride.value] : [panel, shown]
  })
}
