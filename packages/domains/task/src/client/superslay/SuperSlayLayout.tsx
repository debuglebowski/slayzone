import { useRef, useState } from 'react'
import {
  hideSuperSlayPanel,
  superSlayPanelOf,
  superSlaySpotlightLayout
} from '@slayzone/tabs-state'
import { isColumnVisible, type TaskLayout } from '@slayzone/task-contracts'
import { useStableCallback } from '@slayzone/ui'
import { LayoutHostProvider, type LayoutHost } from '../layout/LayoutHostContext'
import { resolveLayoutStrip } from '../layout/strip'
import { TaskLayoutView } from '../layout/TaskLayoutView'
import { ViewContext } from '../views/ViewContext'
import { useLayoutEditApi, type LayoutEditFn } from '../views/useViewLayout'
import {
  SUPERSLAY_PANEL_REGISTRY,
  SuperSlayPanelContentContext,
  type SuperSlayPanelContent,
  type SuperSlayPanelKind
} from './superSlayPanelRegistry'

const NO_OWNERSHIP = {
  hasOtherOwner: () => false,
  claim: () => undefined,
  claimAndCloseOther: () => undefined
}

/**
 * SuperSlay's panels, laid out by the task page's layout engine (TaskLayoutView under a
 * layout host of SuperSlay's own, as a view's are): a panel moves by dragging its header
 * — beside another, stacked with it as tabs, split with it — and a gap between two is
 * dragged to resize them. The layout is kept in SuperSlay's settings (`layout`); a live
 * drag only re-renders. Panels never remount as they move (the engine's panel hosts).
 * Closing a panel hides it in place: each is there once, and one always shows.
 *
 * In the spotlight (S) the task shows alone (`superSlaySpotlightLayout`: the others
 * hidden in place, still mounted), centered, no wider than its width when it has one
 * (its agent shown alone), else full width; the stored
 * layout stays as it is. Closing the task's panel there ends the spotlight.
 */
export function SuperSlayLayout({
  layout,
  onChange,
  content,
  projectIds,
  onResizing,
  spotlight,
  onLeaveSpotlight
}: {
  layout: TaskLayout
  /** An edit to save, made on the newest stored layout. */
  onChange: (edit: LayoutEditFn) => void
  content: SuperSlayPanelContent
  /** The Timeline's lanes: SuperSlay's projects (empty: every project). */
  projectIds: string[]
  /** A gap or a panel is being dragged: terminals pause their refits. */
  onResizing: (resizing: boolean) => void
  /**
   * The task in the spotlight, no wider than `width` (px; null: full width); null: the
   * layout as stored.
   */
  spotlight: { width: number | null } | null
  onLeaveSpotlight: () => void
}): React.JSX.Element {
  // A live drag's layout, until it is let go of (and saved).
  const [live, setLive] = useState<TaskLayout | null>(null)
  const liveRef = useRef<TaskLayout | null>(null)
  const [width, setWidth] = useState(0)
  const [isResizing, setIsResizing] = useState(false)
  const [focusedPanel, setFocusedPanel] = useState<string | null>(null)
  const stored = live ?? layout
  const current = spotlight ? superSlaySpotlightLayout(stored) : stored

  const edit = useStableCallback((fn: LayoutEditFn, persist: boolean): void => {
    const pending = liveRef.current
    if (!persist) {
      const next = fn(pending ?? layout)
      if (!next) return
      liveRef.current = next
      setLive(next)
      return
    }
    liveRef.current = null
    setLive(null)
    // A drag's sizes are its live layout's; anything else applies to what is stored.
    onChange((stored) => fn(pending ?? stored))
  })
  const api = useLayoutEditApi(stored, edit)
  // One always shows: closing or hiding the last panel keeps it.
  const hide = (instanceId: string): void => {
    if (spotlight) return onLeaveSpotlight()
    const panel = superSlayPanelOf(instanceId)
    if (panel) edit((c) => hideSuperSlayPanel(c, panel), true)
  }
  const setResizing = (next: boolean): void => {
    setIsResizing(next)
    onResizing(next)
  }

  // Measured with a callback ref: the container exists from the first render.
  const measure = useStableCallback((node: HTMLDivElement | null) => {
    if (!node) return
    setWidth(node.clientWidth)
    const ro = new ResizeObserver(() => setWidth(node.clientWidth))
    ro.observe(node)
    return () => ro.disconnect()
  })
  const strip = resolveLayoutStrip(current, width)
  const visibleTabs = current.columns
    .filter(isColumnVisible)
    .flatMap((c) =>
      c.slots.filter((s) => !s.hidden).flatMap((s) => s.tabs.filter((t) => !t.hidden))
    )

  const host: LayoutHost<SuperSlayPanelKind> = {
    isActive: true,
    // SuperSlay owns its keys.
    shortcutActive: false,
    canEdit: true,
    panels: {
      ownership: NO_OWNERSHIP,
      focusedPanel,
      multipleVisiblePanels: visibleTabs.length > 1,
      resolvedWidths: strip.resolved.widths,
      panelOrderIdx: strip.plan.order,
      // Panels move by their headers; none is added (`newPanelLike`: none).
      canAddPanels: true,
      addPanel: () => undefined,
      updateInstanceSettings: api.updateInstanceSettings
    },
    tabNames: { webPanels: [] },
    registry: SUPERSLAY_PANEL_REGISTRY
  }

  return (
    <div
      data-superslay-body
      data-testid="superslay-panels"
      className="relative flex min-h-0 flex-1 px-4 pb-4"
    >
      <ViewContext
        value={{
          viewId: 'superslay',
          projectIds,
          taskFilters: [],
          isResizing,
          toolbarSlot: null
        }}
      >
        <SuperSlayPanelContentContext value={content}>
          <LayoutHostProvider value={host}>
            {/* Padding outside the measured box: the strip gets exactly the width it fills. */}
            <div
              ref={measure}
              data-layout-root
              data-spotlight={spotlight ? '' : undefined}
              style={spotlight?.width ? { maxWidth: spotlight.width } : undefined}
              className="mx-auto flex min-h-0 w-full min-w-0 flex-1 overflow-x-auto"
            >
              <TaskLayoutView
                layout={current}
                strip={strip}
                containerWidth={width}
                webPanelIds={[]}
                empty={visibleTabs.length === 0}
                onResize={api.resizeColumnsLive}
                onResizeStart={() => setResizing(true)}
                onResizeEnd={() => {
                  setResizing(false)
                  api.commitSizes()
                }}
                onResetSizes={api.resetAllSizes}
                actions={{
                  activateTab: (id) => {
                    setFocusedPanel(id)
                    api.activateTab(id)
                  },
                  requestCloseTab: hide,
                  hideTab: hide,
                  renameTab: api.renameTab,
                  splitTab: api.splitTab,
                  joinTab: api.joinTab,
                  unjoinTab: api.unjoinTab,
                  resizeSlots: api.resizeSlots
                }}
                onDrop={api.dropPanel}
                onDraggingChange={setResizing}
              />
            </div>
          </LayoutHostProvider>
        </SuperSlayPanelContentContext>
      </ViewContext>
    </div>
  )
}
