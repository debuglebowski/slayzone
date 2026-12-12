import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import {
  DndContext,
  DragOverlay,
  PointerSensor,
  useSensor,
  useSensors,
  type DragEndEvent,
  type DragStartEvent,
  type Modifier
} from '@dnd-kit/core'
import type { TaskLayout } from '@slayzone/task-contracts'
import { findSlot, findTab } from '@slayzone/task-contracts'
import { useStableCallback } from '@slayzone/ui'
import { LayoutDragItemContext } from './LayoutContext'
import { useLayoutHost } from './LayoutHostContext'
import {
  dropPreview,
  pillOf,
  pillZoneAt,
  stripIndexAt,
  targetKey,
  zoneAt,
  type Box,
  type DragItem,
  type DropPreview,
  type DropTarget
} from './layoutDnd'
import { DROP_SETTLE_MS, measurePanels, settlePanels } from './LayoutFlip'
import { layoutRootOf, ownElementOf } from './layoutRoot'

interface Hit {
  target: DropTarget
  /** The group (zone) or strip (strip) the pointer is over. */
  rect: Box
  /** Strip targets: x of the insertion marker. */
  markX?: number
  /** A merge onto a panel's header: that header (it lights up, labelled). */
  header?: Box
}

interface DragState {
  item: DragItem
  root: HTMLElement
  hit: Hit | null
}

function toBox(r: DOMRect): Box {
  return { left: r.left, top: r.top, width: r.width, height: r.height }
}

/**
 * What the pointer at (x, y) would drop on inside `root`: a pill of a tab strip
 * (a tab over its middle joins it), a tab strip (merge at an index), a panel's
 * header (merge as a tab), a group's body (zone by position), `keep` over something
 * in between (a divider, the gap: the previous target stays), null outside the strip
 * or over the dragged tab's own pill.
 */
function hitTest(
  root: HTMLElement,
  layout: TaskLayout,
  item: DragItem,
  x: number,
  y: number
): Hit | 'keep' | null {
  // The topmost element of the strip under the pointer: anything floating above it
  // (a tooltip, a toast, the drag chip) does not hide the target. Inside a layout nested
  // in this one (a Portal's task page), the panel holding it is the target.
  const under = document.elementsFromPoint(x, y).find((e) => root.contains(e))
  const el = under ? ownElementOf(under, root) : null
  if (!el) return null
  const strip = el.closest<HTMLElement>('[data-tabstrip]')
  if (strip && root.contains(strip)) {
    const slotId = strip.dataset.tabstrip ?? ''
    const tabNodes = Array.from(strip.querySelectorAll<HTMLElement>('[data-panel-tab]'))
    const tabEl = el.closest<HTMLElement>('[data-panel-tab]')
    const split = el.closest<HTMLElement>('[data-panel-split]')
    const pill = split ?? tabEl
    const sr = strip.getBoundingClientRect()
    if (item.type === 'tab' && pill && strip.contains(pill)) {
      const members = split ? tabNodes.filter((tab) => split.contains(tab)) : [pill]
      const own = members.some((tab) => tab.dataset.panelTab === item.instanceId)
      const pr = pill.getBoundingClientRect()
      if (pillZoneAt(pr, x) === 'join') {
        if (own) return null
        const destination = tabEl ?? members[0]
        if (!destination?.dataset.panelTab) return null
        return {
          target: { type: 'join', slotId, instanceId: destination.dataset.panelTab },
          rect: toBox(pr)
        }
      }
      if (members.length > 0) {
        const left = x < pr.left + pr.width / 2
        const index =
          tabNodes.indexOf(left ? members[0] : members[members.length - 1]) + (left ? 0 : 1)
        return {
          target: { type: 'strip', slotId, index },
          rect: toBox(sr),
          markX: left ? pr.left : pr.right
        }
      }
    }
    const tabs = tabNodes.map((tab) => tab.getBoundingClientRect())
    const index = stripIndexAt(x, tabs)
    const markX = index < tabs.length ? tabs[index].left : (tabs.at(-1)?.right ?? sr.left)
    return { target: { type: 'strip', slotId, index }, rect: toBox(sr), markX }
  }
  const slotEl = el.closest<HTMLElement>('[data-slot-id]')
  let slotId: string | undefined
  let rectEl: HTMLElement | null = null
  if (slotEl && root.contains(slotEl)) {
    slotId = slotEl.dataset.slotId
    rectEl = slotEl
  } else {
    // A bare (Classic) group is just its panel's frame.
    const frame = el.closest<HTMLElement>('[data-panel-id]')
    const loc = frame?.dataset.panelId ? findTab(layout, frame.dataset.panelId) : null
    if (frame && loc) {
      slotId = layout.columns[loc.columnIndex].slots[loc.slotIndex].id
      rectEl = frame
    }
  }
  if (!slotId || !rectEl || !findSlot(layout, slotId)) return 'keep'
  const r = rectEl.getBoundingClientRect()
  // A panel's header joins its group as a tab, wherever it sits in the group.
  const header = el.closest('[data-panel-header]')
  if (header && rectEl.contains(header))
    return {
      target: { type: 'zone', slotId, zone: 'merge' },
      rect: toBox(r),
      header: toBox(header.getBoundingClientRect())
    }
  return { target: { type: 'zone', slotId, zone: zoneAt(r, x, y) }, rect: toBox(r) }
}

interface LayoutDndProviderProps {
  layout: TaskLayout
  /** A drop on a target (the caller applies `applyDrop`; a no-op changes nothing). */
  onDrop: (item: DragItem, target: DropTarget) => void
  /** A drag starts / has settled: native views hide and terminals pause meanwhile. */
  onDraggingChange: (dragging: boolean) => void
  children: ReactNode
}

/**
 * Drag and drop of panel tabs and groups (dnd-kit sensors and overlay; the drop
 * target is hit-tested from the pointer, see `hitTest`). While dragging NOTHING
 * in the layout moves: the dragged tab dims, the target zone is outlined, a
 * strip shows an insertion marker. On drop the layout changes once and every
 * panel and tab settles into its new place (FLIP).
 */
/** The chip's top-left, from the pointer: just below and right of it. */
const CHIP_OFFSET = 10

/**
 * The drag chip follows the pointer itself. dnd-kit starts an overlay at the dragged
 * node's corner: a tab is small, but a panel dragged by its header is the whole
 * panel, so without this the chip sat at the panel's left edge, far from the pointer.
 */
const chipAtPointer: Modifier = ({ activatorEvent, activeNodeRect, transform }) => {
  if (
    !activeNodeRect ||
    !(activatorEvent instanceof PointerEvent || activatorEvent instanceof MouseEvent)
  )
    return transform
  return {
    ...transform,
    x: transform.x + activatorEvent.clientX - activeNodeRect.left + CHIP_OFFSET,
    y: transform.y + activatorEvent.clientY - activeNodeRect.top + CHIP_OFFSET
  }
}
const CHIP_AT_POINTER = [chipAtPointer]

export function LayoutDndProvider({
  layout,
  onDrop,
  onDraggingChange,
  children
}: LayoutDndProviderProps): React.JSX.Element {
  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 5 } }))
  // `drag` renders the indicator; `dragRef` is the live drag the handlers read.
  const [drag, setDrag] = useState<DragState | null>(null)
  const dragRef = useRef<DragState | null>(null)
  const pendingSettleRef = useRef<{ root: HTMLElement; first: Map<string, DOMRect> } | null>(null)
  const settleTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  // Removes the drag's pointer listener (see handleDragStart).
  const stopTrackingRef = useRef<(() => void) | null>(null)

  useEffect(
    () => () => {
      if (settleTimerRef.current) clearTimeout(settleTimerRef.current)
      stopTrackingRef.current?.()
    },
    []
  )

  // The drop's layout is committed: animate from the measured "before".
  useLayoutEffect(() => {
    const pending = pendingSettleRef.current
    if (!pending) return
    pendingSettleRef.current = null
    settlePanels(pending.root, pending.first, DROP_SETTLE_MS)
  }, [layout])

  /** Hit-test the pointer at (x, y); a new target re-renders the indicator. */
  const trackPointer = useStableCallback((x: number, y: number) => {
    const current = dragRef.current
    if (!current) return
    const hit = hitTest(current.root, layout, current.item, x, y)
    if (hit === 'keep') return
    // Same target, on (or off) a header as before: nothing to redraw.
    const sameTarget = targetKey(hit?.target ?? null) === targetKey(current.hit?.target ?? null)
    const sameHeader = Boolean(hit?.header) === Boolean(current.hit?.header)
    if (sameTarget && sameHeader) return
    const next = { ...current, hit }
    dragRef.current = next
    setDrag(next)
  })

  const handleDragStart = useStableCallback((event: DragStartEvent) => {
    const item = (event.active.data.current as { item?: DragItem } | undefined)?.item
    const source = event.activatorEvent.target
    const root = source instanceof Element ? layoutRootOf(source) : null
    if (!item || !root) return
    if (settleTimerRef.current) clearTimeout(settleTimerRef.current)
    const next = { item, root, hit: null }
    dragRef.current = next
    setDrag(next)
    onDraggingChange(true)
    // The pointer itself, not dnd-kit's delta: that one comes from its rendered
    // state, which may lag the last moves when the pointer is released quickly.
    const onMove = (e: PointerEvent): void => trackPointer(e.clientX, e.clientY)
    window.addEventListener('pointermove', onMove, true)
    stopTrackingRef.current?.()
    stopTrackingRef.current = () => window.removeEventListener('pointermove', onMove, true)
  })

  // The live drag is read from the ref, not state: the pointer may be released
  // before the last move's render.
  const finish = (current: DragState | null, commit: boolean): void => {
    stopTrackingRef.current?.()
    stopTrackingRef.current = null
    dragRef.current = null
    setDrag(null)
    if (commit && current?.hit) {
      pendingSettleRef.current = { root: current.root, first: measurePanels(current.root) }
      onDrop(current.item, current.hit.target)
    }
    // Native views come back once the panels have settled.
    if (settleTimerRef.current) clearTimeout(settleTimerRef.current)
    settleTimerRef.current = setTimeout(
      () => {
        settleTimerRef.current = null
        // A drop that changed nothing never commits a layout: drop the stale "before".
        pendingSettleRef.current = null
        onDraggingChange(false)
      },
      commit ? DROP_SETTLE_MS : 0
    )
  }
  const handleDragEnd = useStableCallback((_event: DragEndEvent) => finish(dragRef.current, true))
  const handleDragCancel = useStableCallback(() => finish(dragRef.current, false))

  const preview = drag ? dropPreview(layout, drag.item, drag.hit?.target ?? null) : null
  const leavesSplit =
    preview?.type === 'mark' &&
    drag?.item.type === 'tab' &&
    pillOf(layout, drag.item.instanceId).length > 1

  return (
    <DndContext
      sensors={sensors}
      autoScroll={false}
      // Its screen-reader live region goes to <body>: inline it would be a child of the
      // layout's root, an item of the panel strip.
      accessibility={{ container: document.body }}
      onDragStart={handleDragStart}
      onDragEnd={handleDragEnd}
      onDragCancel={handleDragCancel}
    >
      <LayoutDragItemContext value={drag?.item ?? null}>{children}</LayoutDragItemContext>
      {drag &&
        preview &&
        drag.hit &&
        createPortal(
          <DropIndicator preview={preview} hit={drag.hit} leavesSplit={leavesSplit} />,
          document.body
        )}
      {createPortal(
        <DragOverlay
          dropAnimation={null}
          modifiers={CHIP_AT_POINTER}
          style={{ pointerEvents: 'none' }}
        >
          {drag ? <DragChip layout={layout} item={drag.item} /> : null}
        </DragOverlay>,
        document.body
      )}
    </DndContext>
  )
}

/**
 * The outline of where a drop lands: half the group for a split, all of it for a
 * merge, a bar in a strip. A merge onto a panel's header lights that header up,
 * labelled, where the pointer is.
 */
function DropIndicator({
  preview,
  hit,
  leavesSplit
}: {
  preview: DropPreview
  hit: Hit
  leavesSplit: boolean
}): React.JSX.Element {
  const r = hit.rect
  let box: Box
  if (preview.type === 'mark') {
    box = { left: (hit.markX ?? r.left) - 1, top: r.top + 4, width: 2, height: r.height - 4 }
  } else if (preview.type === 'merge' || preview.type === 'join') {
    box = r
  } else {
    const w = r.width * 0.45
    const h = r.height * 0.45
    box =
      preview.zone === 'left'
        ? { ...r, width: w }
        : preview.zone === 'right'
          ? { ...r, left: r.left + r.width - w, width: w }
          : preview.zone === 'before'
            ? { ...r, height: h }
            : { ...r, top: r.top + r.height - h, height: h }
  }
  const onHeader = preview.type === 'merge' && hit.header
  const indicator = (
    <div
      aria-hidden
      data-testid="layout-drop-indicator"
      data-drop={preview.type === 'split' ? preview.zone : preview.type}
      data-drop-slot={preview.slotId}
      className={
        preview.type === 'mark'
          ? 'fixed z-[60] pointer-events-none rounded-full bg-primary shadow-sm'
          : preview.type === 'join'
            ? 'fixed z-[60] pointer-events-none rounded-md border-2 border-primary bg-primary/15'
            : 'fixed z-[60] pointer-events-none rounded-lg border-2 border-primary bg-primary/15 grid place-items-center text-sm font-semibold text-foreground'
      }
      style={{ left: box.left, top: box.top, width: box.width, height: box.height }}
    >
      {preview.type === 'merge' && !onHeader ? 'Merge as tab' : null}
      {leavesSplit && (
        <span className="absolute left-1/2 top-full mt-1 -translate-x-1/2 whitespace-nowrap rounded border bg-popover px-2 py-1 text-xs text-popover-foreground shadow-sm">
          Drop as standalone tab
        </span>
      )}
    </div>
  )
  if (!onHeader) return indicator
  const h = hit.header as Box
  return (
    <>
      {indicator}
      <div
        aria-hidden
        data-testid="layout-drop-header"
        className="fixed z-[61] pointer-events-none rounded-t-lg border-2 border-primary bg-primary/30 grid place-items-center text-sm font-semibold text-foreground"
        style={{ left: h.left, top: h.top, width: h.width, height: h.height }}
      >
        Add as tab
      </div>
    </>
  )
}

/**
 * The handle under the pointer: a card of the dragged panel's icon and name (+N for
 * a group's other tabs), upright. Where it lands shows in the drop outline, not here.
 */
function DragChip({
  layout,
  item
}: {
  layout: TaskLayout
  item: DragItem
}): React.JSX.Element | null {
  const { tabNames, registry } = useLayoutHost()
  let instanceId: string | null = null
  let more = 0
  if (item.type === 'tab') instanceId = item.instanceId
  else {
    const loc = findSlot(layout, item.slotId)
    const slot = loc ? layout.columns[loc.columnIndex].slots[loc.slotIndex] : null
    instanceId = slot?.activeInstanceId ?? null
    more = slot ? slot.tabs.filter((t) => !t.hidden).length - 1 : 0
  }
  const instance = instanceId ? layout.instances[instanceId] : undefined
  if (!instance) return null
  const { label, icon: Icon } = registry.tabMeta(instance, tabNames)
  return (
    <div
      data-testid="layout-drag-chip"
      className="inline-flex items-center gap-1.5 rounded-md border border-primary bg-surface-3 px-3 py-1.5 text-xs font-medium text-foreground shadow-lg"
    >
      <Icon className="size-3.5" />
      {label}
      {more > 0 && <span className="text-muted-foreground">+{more}</span>}
    </div>
  )
}
