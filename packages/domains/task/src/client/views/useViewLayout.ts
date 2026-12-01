import { useState } from 'react'
import {
  addInstance as addInstanceOp,
  closeTab as closeTabOp,
  findTab,
  hideTab as hideTabOp,
  joinTab as joinTabOp,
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
}

export function useViewLayout(
  stored: TaskLayout | null,
  preset: string,
  save: (layout: TaskLayout) => void
): ViewLayoutApi {
  const [layout, setLayout] = useState<TaskLayout>(() => stored ?? viewPresetLayout(preset))

  const edit = useStableCallback(
    (fn: (current: TaskLayout) => TaskLayout | null, persist: boolean) => {
      setLayout((current) => {
        const next = fn(current)
        if (!next) return current
        const bumped = persist ? { ...next, rev: current.rev + 1 } : next
        if (persist) queueMicrotask(() => save(bumped))
        return bumped
      })
    }
  )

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
    )
  }
}
