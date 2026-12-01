import { createContext, type ReactNode } from 'react'
import type { DragItem } from './layoutDnd'

/**
 * What the layout's groups, strips and slot dividers do, provided once by
 * TaskLayoutView so the column → group → tab tree needs no prop drilling.
 */
export interface LayoutActions {
  activateTab: (instanceId: string) => void
  /** Close a tab, asking first when its kind wants to (an agent whose session runs). */
  requestCloseTab: (instanceId: string) => void
  hideTab: (instanceId: string) => void
  renameTab: (instanceId: string, name: string) => void
  splitTab: (instanceId: string, zone: 'after' | 'right') => void
  /** Show a tab beside another, in its pill (a split). */
  joinTab: (instanceId: string, besideId: string) => void
  /** Give a tab of a split its own pill again. */
  unjoinTab: (instanceId: string) => void
  /** Slot weights within a column: live while dragging a divider, persisted at its end. */
  resizeSlots: (columnId: string, weights: Record<string, number>, persist: boolean) => void
  /** A divider drag starts/ends (native views hide meanwhile; the end commits). */
  onResizeStart: () => void
  onResizeEnd: () => void
}

export const LayoutActionsContext = createContext<LayoutActions | null>(null)

/**
 * Panels may be moved by dragging their header (TaskLayoutView sets it; off in the
 * explode-mode cell). Each frame also needs the right to change the layout.
 */
export const PanelHeaderDragContext = createContext(false)

/** The panel being dragged right now (its tab dims), or null. */
export const LayoutDragItemContext = createContext<DragItem | null>(null)

/**
 * The shown panel of a group with a tab strip: its group's tabs, ready to render as
 * a row at the top of its frame or in its header (PanelFrame picks by kind:
 * `groupTabsInHeader`). Null on every other panel.
 */
export interface GroupTabsSlot {
  row: ReactNode
  inline: ReactNode
}
export const GroupTabsContext = createContext<GroupTabsSlot | null>(null)

/** Inside a frame whose header holds its group's tabs: those tabs (see PanelHeaderTitle). */
export const HeaderGroupTabsContext = createContext<ReactNode>(null)
