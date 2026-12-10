import { useState } from 'react'
import {
  addInstance as addInstanceOp,
  closeTab as closeTabOp,
  findSlot,
  findTab,
  hideTab as hideTabOp,
  joinTab as joinTabOp,
  moveColumn as moveColumnOp,
  renameSlot,
  setSlotHidden,
  renameInstance,
  resizeColumns,
  resizeSlots as resizeSlotsOp,
  setActiveTab,
  splitAt,
  unjoinTab as unjoinTabOp,
  updateInstanceSettings as updateInstanceSettingsOp,
  viewPresetLayout,
  type InstancePlacement,
  type PanelKind,
  type PanelSizes,
  type TaskLayout
} from '@slayzone/task-contracts'
import { useStableCallback } from '@slayzone/ui'
import { applyDrop, type DragItem, type DropTarget } from '../layout/layoutDnd'

/**
 * A view's panel layout (docs/plans/spaces-and-views.md, phase 2): the same layout model
 * and ops as a task's (`useTaskLayout`), without the task's legacy columns, Classic
 * reconciliation or hub round-trip. Every committed edit is handed to `save` (the tab
 * store keeps views); live drags only re-render.
 */
export interface ViewLayoutApi {
  layout: TaskLayout
  activateTab: (instanceId: string) => void
  closeTab: (instanceId: string) => void
  hideTab: (instanceId: string) => void
  renameTab: (instanceId: string, name: string) => void
  splitTab: (instanceId: string, zone: 'after' | 'right') => void
  /** Show `instanceId` beside `besideId` in their group (a split: one pill). */
  joinTab: (instanceId: string, besideId: string) => void
  /** Take `instanceId` out of its split, back to a tab of its own. */
  unjoinTab: (instanceId: string) => void
  resizeSlots: (columnId: string, weights: Record<string, number>, persist: boolean) => void
  resizeColumnsLive: (overrides: Partial<PanelSizes>) => void
  commitSizes: () => void
  resetAllSizes: () => void
  dropPanel: (item: DragItem, target: DropTarget) => void
  addInstance: (
    kind: PanelKind,
    placement: InstancePlacement,
    settings?: Record<string, unknown>
  ) => string
  updateInstanceSettings: (instanceId: string, patch: Record<string, unknown>) => void
  /** Show or hide a group in place (the header's toggle); showing resets its column's size. */
  setGroupVisible: (slotId: string, visible: boolean) => void
  /** Name a group (blank: named from its tabs). */
  renameGroup: (slotId: string, name: string) => void
  /** Move a column (the header's toggles dragged). */
  moveColumn: (columnId: string, toIndex: number) => void
}

export function useViewLayout(
  stored: TaskLayout | null,
  preset: string,
  save: (layout: TaskLayout) => void
): ViewLayoutApi {
  const [layout, setLayout] = useState<TaskLayout>(() => stored ?? viewPresetLayout(preset))

  const edit = useStableCallback((fn: LayoutEditFn, persist: boolean) => {
    setLayout((current) => {
      const next = fn(current)
      if (!next) return current
      const bumped = persist ? { ...next, rev: current.rev + 1 } : next
      if (persist) queueMicrotask(() => save(bumped))
      return bumped
    })
  })

  return useLayoutEditApi(layout, edit)
}

/** An edit of a layout: the next one, or null to keep it as it is. */
export type LayoutEditFn = (current: TaskLayout) => TaskLayout | null

/**
 * The layout ops of `ViewLayoutApi` over any layout state: `edit` applies one to the
 * current layout, saving it when `persist` (a live drag only re-renders). A view keeps
 * its layout itself (`useViewLayout`); SuperSlay keeps its in its settings.
 */
export function useLayoutEditApi(
  layout: TaskLayout,
  edit: (fn: LayoutEditFn, persist: boolean) => void
): ViewLayoutApi {
  return {
    layout,
    activateTab: useStableCallback((id: string) =>
      edit((c) => (findTab(c, id) ? setActiveTab(c, id) : null), true)
    ),
    closeTab: useStableCallback((id: string) =>
      edit((c) => (findTab(c, id) ? closeTabOp(c, id) : null), true)
    ),
    hideTab: useStableCallback((id: string) =>
      edit((c) => (findTab(c, id) ? hideTabOp(c, id) : null), true)
    ),
    renameTab: useStableCallback((id: string, name: string) =>
      edit((c) => (c.instances[id] ? renameInstance(c, id, name) : null), true)
    ),
    splitTab: useStableCallback((id: string, zone: 'after' | 'right') =>
      edit((c) => {
        const loc = findTab(c, id)
        if (!loc) return null
        const slot = c.columns[loc.columnIndex].slots[loc.slotIndex]
        return slot.tabs.length < 2 ? null : splitAt(c, id, slot.id, zone)
      }, true)
    ),
    joinTab: useStableCallback((id: string, besideId: string) =>
      edit(
        (c) => (findTab(c, id) && findTab(c, besideId) ? joinTabOp(c, id, besideId) : null),
        true
      )
    ),
    unjoinTab: useStableCallback((id: string) =>
      edit((c) => (findTab(c, id) ? unjoinTabOp(c, id) : null), true)
    ),
    resizeSlots: useStableCallback(
      (columnId: string, weights: Record<string, number>, persist: boolean) =>
        edit((c) => resizeSlotsOp(c, columnId, weights), persist)
    ),
    resizeColumnsLive: useStableCallback((overrides: Partial<PanelSizes>) =>
      edit((c) => resizeColumns(c, overrides as PanelSizes), false)
    ),
    commitSizes: useStableCallback(() => edit((c) => c, true)),
    resetAllSizes: useStableCallback(() =>
      edit(
        (c) => resizeColumns(c, Object.fromEntries(c.columns.map((col) => [col.id, null]))),
        true
      )
    ),
    dropPanel: useStableCallback((item: DragItem, target: DropTarget) =>
      edit((c) => applyDrop(c, item, target), true)
    ),
    addInstance: useStableCallback(
      (kind: PanelKind, placement: InstancePlacement, settings?: Record<string, unknown>) => {
        const { instanceId } = addInstanceOp(layout, kind, placement, { settings })
        edit(
          (c) =>
            c.instances[instanceId]
              ? null
              : addInstanceOp(c, kind, placement, { id: instanceId, settings }).layout,
          true
        )
        return instanceId
      }
    ),
    updateInstanceSettings: useStableCallback((id: string, patch: Record<string, unknown>) =>
      edit((c) => (c.instances[id] ? updateInstanceSettingsOp(c, id, patch) : null), true)
    ),
    setGroupVisible: useStableCallback((slotId: string, visible: boolean) =>
      edit((c) => {
        const column = c.columns.find((col) => col.slots.some((s) => s.id === slotId))
        if (!column) return null
        if (!visible) return setSlotHidden(c, slotId, true)
        // Like a task's toggle: opening resets the column's size, even when already open.
        return resizeColumns(setSlotHidden(c, slotId, false), { [column.id]: null })
      }, true)
    ),
    renameGroup: useStableCallback((slotId: string, name: string) =>
      edit((c) => (findSlot(c, slotId) ? renameSlot(c, slotId, name) : null), true)
    ),
    moveColumn: useStableCallback((columnId: string, toIndex: number) =>
      edit((c) => moveColumnOp(c, columnId, toIndex), true)
    )
  }
}
