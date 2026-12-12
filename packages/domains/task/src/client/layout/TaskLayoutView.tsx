import { AgentHeaderSlotContext } from '@slayzone/task-terminals'
import { Fragment, use, useEffect, useState } from 'react'
import {
  findTab,
  type PanelInstance,
  type PanelSizes,
  type TaskLayout
} from '@slayzone/task-contracts'
import { useStableCallback } from '@slayzone/ui'
import { ResizeHandle } from '../ResizeHandle'
import { applyBoundaryResize, minWidthFor, unstretchPx } from '../usePanelSizes'
import { LayoutColumn } from './LayoutColumn'
import {
  GroupTabsContext,
  LayoutActionsContext,
  PanelHeaderDragContext,
  type LayoutActions
} from './LayoutContext'
import { LayoutDndProvider } from './LayoutDndProvider'
import { LayoutFlip } from './LayoutFlip'
import { GroupHeaderSlots, useGroupHeaderSlot } from './GroupHeaderSlots'
import type { DragItem, DropTarget } from './layoutDnd'
import { hasPanelKind, LayoutHostProvider, useLayoutHost } from './LayoutHostContext'
import { PanelCellContext, PanelSplitContext, PanelStripContext } from './PanelFrame'
import { PanelHosts, PanelNodePool, PanelNodePoolContext, PanelTarget } from './PanelHosts'
import { TabStrip } from './TabStrip'
import {
  arrangementKey,
  compactColumns,
  domOrderedColumns,
  placePanels,
  shownRunOf,
  type LayoutStrip,
  type PanelPlacement
} from './strip'

/** The agent an explode-mode cell shows when the layout holds none (a disabled, hidden agent). */
const FALLBACK_COMPACT_AGENT: PanelInstance = { id: 'terminal', kind: 'agent', settings: {} }

/**
 * One placed panel: its kind's component from the layout host's registry (a kind
 * the host cannot render shows nothing), inside the registry's `PanelScope`. An
 * inactive tab sees its host as inactive — the keep-alive a tab in the background
 * gets (`registry.defs[kind].keepAlive`): `mounted` kinds stay mounted and park
 * themselves; `activity` kinds go into <Activity hidden> in their PanelFrame.
 */
function PlacedPanel({ placement }: { placement: PanelPlacement }): React.JSX.Element | null {
  const host = useLayoutHost()
  const { instance, active, inCell, inStrip, group, split, sharedHeader } = placement
  const { registry } = host
  const header = useGroupHeaderSlot(instance.id)
  const inheritedHeader = use(AgentHeaderSlotContext)
  if (!hasPanelKind(registry, instance.kind)) return null
  const Kind = registry.components[instance.kind]
  const Scope = registry.PanelScope
  const value = active ? host : { ...host, isActive: false, shortcutActive: false }
  // The shown tab of a group holds the group's tabs (its frame places them).
  const groupTabs = group
    ? {
        row: <TabStrip group={group} variant="row" />,
        inline: <TabStrip group={group} variant="inline" />
      }
    : null
  const panel = (
    <PanelCellContext value={inCell}>
      <PanelStripContext value={inStrip}>
        <GroupTabsContext value={groupTabs}>
          <PanelSplitContext value={split?.index ?? null}>
            <AgentHeaderSlotContext value={sharedHeader ? header : inheritedHeader}>
              <Kind panelId={instance.id} instance={instance} />
            </AgentHeaderSlotContext>
          </PanelSplitContext>
        </GroupTabsContext>
      </PanelStripContext>
    </PanelCellContext>
  )
  return (
    <LayoutHostProvider value={value}>
      {Scope ? <Scope active={active}>{panel}</Scope> : panel}
    </LayoutHostProvider>
  )
}

const renderPlacedPanel = (placement: PanelPlacement): React.JSX.Element => (
  <PlacedPanel placement={placement} />
)

interface TaskLayoutViewProps {
  layout: TaskLayout
  /** `resolveLayoutStrip(layout, containerWidth)`: the page reads widths from it too. */
  strip: LayoutStrip
  /** Explode-mode cell: the agent alone, no handles, gap or empty state. */
  compact?: boolean
  compactAgentInstanceId?: string | null
  containerWidth: number
  /** Configured web panel ids, in config order (their stable DOM order). */
  webPanelIds: readonly string[]
  /** No panel is shown: render the empty state. */
  empty: boolean
  /** Live column size overrides during a boundary drag. */
  onResize: (overrides: Partial<PanelSizes>) => void
  onResizeStart: () => void
  onResizeEnd: () => void
  /** Double-click on a handle: every column back to its default size. */
  onResetSizes: () => void
  /** Tab and group actions (strips, tab menus, slot dividers). */
  actions: Omit<LayoutActions, 'onResizeStart' | 'onResizeEnd'>
  /** A finished panel drag. */
  onDrop: (item: DragItem, target: DropTarget) => void
  /** A panel drag starts / has settled (native views hide meanwhile, like a resize). */
  onDraggingChange: (dragging: boolean) => void
}

/**
 * A layout's panels as a horizontal strip of layout columns (the task page's: the
 * inside of `#task-panels`). Render it inside a `LayoutHostProvider`: the host's
 * registry says what each panel kind renders. Columns are resolved like the legacy
 * strip — px/pct/fr widths, left and right clusters with the anchor gap between
 * them, a resize handle at every boundary that transfers width between its two
 * neighbours — and laid out by flex `order`, while the DOM keeps a stable order
 * (see `domOrderedColumns`).
 * Compact mode renders the agent alone through the same element path, so
 * entering/leaving explode mode keeps its terminal mounted.
 */
export function TaskLayoutView({
  layout,
  strip,
  compact = false,
  compactAgentInstanceId,
  containerWidth,
  webPanelIds,
  empty,
  onResize,
  onResizeStart,
  onResizeEnd,
  onResetSizes,
  actions,
  onDrop,
  onDraggingChange
}: TaskLayoutViewProps): React.JSX.Element {
  const { resolved, plan, layouts } = strip
  const compactAgent = compact ? compactColumns(layout, compactAgentInstanceId) : null
  const columns = compact
    ? (compactAgent ?? [])
    : domOrderedColumns(layout, strip.columns, webPanelIds)
  // Every panel renders once, keyed by instance id, into its target in the tree
  // below (PanelHosts): moving a tab between groups never remounts its panel.
  const [pool] = useState(() => new PanelNodePool())
  const { registry } = useLayoutHost()
  const placements = placePanels(layout, columns, compact).map((placement) => {
    if (compact || !registry.groupHeaderFor) return placement
    const location = findTab(layout, placement.instance.id)
    if (!location) return placement
    const slot = layout.columns[location.columnIndex].slots[location.slotIndex]
    const shared = shownRunOf(layout, slot).some((id) =>
      registry.groupHeaderFor?.(layout.instances[id])
    )
    return shared
      ? { ...placement, group: undefined, inCell: true, inStrip: true, sharedHeader: true }
      : placement
  })
  if (compact && compactAgent === null)
    placements.push({
      instance: FALLBACK_COMPACT_AGENT,
      active: true,
      inCell: false,
      inStrip: false
    })
  const placedKey = placements.map((p) => p.instance.id).join(' ')
  useEffect(() => {
    pool.retain(new Set(placedKey.split(' ')))
  }, [pool, placedKey])
  // A drop settles itself (LayoutDndProvider): the arrangement it makes must not
  // animate a second time (LayoutFlip).
  const [dragging, setDragging] = useState(false)
  const handleDraggingChange = useStableCallback((next: boolean) => {
    setDragging(next)
    onDraggingChange(next)
  })

  const layoutActions: LayoutActions = {
    ...actions,
    onResizeStart,
    onResizeEnd
  }

  // The divider before `columnId`: dragging it moves the boundary with its
  // same-cluster left neighbour, each column keeping its unit (fr stays fr).
  const renderHandle = (columnId: string): React.ReactNode => {
    const leftId = compact ? undefined : plan.leftNeighbor[columnId]
    if (!leftId) return null
    return (
      <ResizeHandle
        leftWidth={resolved.widths[leftId] ?? 200}
        rightWidth={resolved.widths[columnId] ?? 200}
        leftMinWidth={resolved.minPx[leftId] ?? minWidthFor(leftId)}
        rightMinWidth={resolved.minPx[columnId] ?? minWidthFor(columnId)}
        leftMaxWidth={resolved.maxPx[leftId]}
        rightMaxWidth={resolved.maxPx[columnId]}
        onResize={(lw, rw) =>
          onResize(
            applyBoundaryResize(
              layouts[leftId],
              layouts[columnId],
              leftId,
              columnId,
              unstretchPx(resolved, leftId, lw),
              unstretchPx(resolved, columnId, rw),
              containerWidth
            )
          )
        }
        onDragStart={onResizeStart}
        onDragEnd={onResizeEnd}
        onReset={onResetSizes}
        style={{ order: plan.order[columnId] ?? 0 }}
      />
    )
  }

  return (
    <LayoutFlip
      flipKey={compact ? '' : arrangementKey(layout, strip.columns)}
      animate={!dragging}
      mode={compact ? 'compact' : 'strip'}
      scene={layout.layoutId}
    >
      {!compact && empty && (
        <div className="flex-1 flex items-center justify-center">
          <div className="w-full max-w-xl min-h-52 rounded-lg border border-border bg-surface-3 px-5 py-7 text-center flex flex-col items-center justify-center">
            <p className="text-2xl font-semibold">No panel tab is shown</p>
            <p className="mt-3 text-base text-muted-foreground">
              Use the panel tabs in the header to open one.
            </p>
          </div>
        </div>
      )}

      {/* Anchor gap: leftover space pushing right-aligned columns to the right edge */}
      {!compact && resolved.rightKeys.length > 0 && (
        <div
          aria-hidden
          data-testid="panel-gap"
          className="shrink-0"
          style={{ width: resolved.gapPx, order: plan.spacerOrder ?? 0 }}
        />
      )}

      <GroupHeaderSlots>
        <PanelNodePoolContext value={pool}>
          {compact && compactAgent === null && (
            // No agent in the layout (a disabled, hidden agent): the cell still shows it.
            <PanelTarget instanceId={FALLBACK_COMPACT_AGENT.id} />
          )}
          <LayoutActionsContext value={layoutActions}>
            <LayoutDndProvider
              layout={layout}
              onDrop={onDrop}
              onDraggingChange={handleDraggingChange}
            >
              {columns.map((column) => (
                <Fragment key={column.id}>
                  {renderHandle(column.id)}
                  <LayoutColumn
                    layout={layout}
                    column={column}
                    width={resolved.widths[column.id]}
                    order={plan.order[column.id] ?? 0}
                    compact={compact}
                  />
                </Fragment>
              ))}
              {/* After the tree: its targets adopt the host nodes before the panels'
                layout effects run. Inside the drag context: a panel's header drags it. */}
              <PanelHeaderDragContext value={!compact}>
                <PanelHosts placements={placements} pool={pool} render={renderPlacedPanel} />
              </PanelHeaderDragContext>
            </LayoutDndProvider>
          </LayoutActionsContext>
        </PanelNodePoolContext>
      </GroupHeaderSlots>
    </LayoutFlip>
  )
}
