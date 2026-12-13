/** Test helpers for Slay Mode's layout (./slay-mode-layout). */
import type { TaskLayout } from '@slayzone/task-contracts'
import { slayModePanelOf, type SlayModePanel } from './slay-mode-layout'

/**
 * A layout of one panel per column, read back: each column's panel, whether it is
 * shown, and its dragged width when it has one.
 */
export function panelColumns(
  layout: TaskLayout
): (
  | [SlayModePanel | null, 'shown' | 'hidden']
  | [SlayModePanel | null, 'shown' | 'hidden', number]
)[] {
  return layout.columns.map((c) => {
    const slot = c.slots[0]
    const panel = slayModePanelOf(slot.tabs[0].instanceId)
    const shown = slot.hidden ? 'hidden' : 'shown'
    return c.sizeOverride ? [panel, shown, c.sizeOverride.value] : [panel, shown]
  })
}
