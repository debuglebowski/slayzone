/**
 * Panels a layout change had no place for (docs/plans/panel-model.md step 10).
 * Switching layout asks what to do with the task's panels that hold live state
 * (terminal sessions, browser tabs, open files) and match nothing in the new layout:
 * keep them as tabs, or close them. Pure.
 */
import type { LayoutColumn, LayoutSlot } from './types'

/** What a layout switch does with live panels the new layout has no place for. */
export type LayoutLeftovers = 'tabs' | 'close'

/** The user's standing answer: ask each time, or always keep / always close. */
export type LayoutLeftoversPreference = 'ask' | LayoutLeftovers

/** The id of the group made for kept tabs when the layout has no group at all. */
const KEPT_SLOT_ID = 'slot:kept'

/**
 * Add instances `ids` (their tabs are not in `columns`) as tabs of the last shown
 * group: the last visible group of the last column that shows one, else the last
 * group, else a new column. The group keeps the tab it shows. Mutates `columns`.
 */
export function appendTabsToLastGroup(columns: LayoutColumn[], ids: readonly string[]): void {
  if (ids.length === 0) return
  const tabs = ids.map((instanceId) => ({ instanceId }))
  const shown = columns
    .flatMap((c) => c.slots)
    .filter((s) => !s.hidden && s.tabs.some((t) => !t.hidden))
  const target = shown.at(-1) ?? columns.at(-1)?.slots.at(-1)
  if (target) {
    target.tabs.push(...tabs)
    target.activeInstanceId ??= ids[0]
    return
  }
  const slot: LayoutSlot = { id: KEPT_SLOT_ID, weight: 1, activeInstanceId: ids[0], tabs }
  columns.push({ id: 'column:kept', size: { unit: 'fr', value: 1 }, slots: [slot] })
}
