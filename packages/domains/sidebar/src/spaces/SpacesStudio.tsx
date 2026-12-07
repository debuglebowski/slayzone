import { Fragment, useCallback, useEffect, useState, type ReactNode } from 'react'
import {
  DndContext,
  DragOverlay,
  PointerSensor,
  useDraggable,
  useSensor,
  useSensors,
  type DragEndEvent,
  type DragMoveEvent,
  type DragStartEvent
} from '@dnd-kit/core'
import { FlaskConical, Minus, Plus, Redo2, SeparatorVertical, Undo2 } from 'lucide-react'
import {
  Button,
  cn,
  Label,
  Popover,
  PopoverAnchor,
  PopoverContent,
  Switch,
  useShortcutDisplay,
  useStableCallback
} from '@slayzone/ui'
import {
  BLOCK_NAMES,
  SPACE_BLOCK_TYPES,
  SPACES_STUDIO_ZOOM_MAX,
  SPACES_STUDIO_ZOOM_MIN,
  useTabStore,
  visibleSpaces,
  type Space,
  type SpaceBlock,
  type SpaceBlockType,
  type SpaceSwitcher
} from '@slayzone/tabs-state'
import type { Project } from '@slayzone/projects-contracts'
import type { TerminalState } from '@slayzone/terminal-contracts'
import { SidebarToolbar } from '../SidebarToolbar'
import { TreeView } from '../views/TreeView'
import type { SidebarViewContext } from '../views/types'
import { BlockSettings } from './BlockSettings'
import { Seg } from './fields'
import { usePreviewData, type PreviewSource } from './preview-data'
import { SpaceGap } from './SpaceGap'
import { separatorGapAt, separatorHitAt } from './separator-drop'
import { SpaceSettings } from './SpaceSettings'
import { BLOCK_ICON, SpaceIconView, useSpaceShortcutLabel } from './space-icons'
import { useSpacesHistory } from './useSpacesHistory'
import { useStudioFocus } from './useStudioFocus'

type Selection =
  | { kind: 'space'; spaceId: string }
  | { kind: 'block'; spaceId: string; blockId: string }

/** Where a dragged block or tile would land. */
interface DropTarget {
  spaceId: string
  index: number
}

type DragData =
  | { kind: 'new'; type: SpaceBlockType }
  | { kind: 'block'; blockId: string; spaceId: string }
  /** The dock's Separator tile: lands in a gap between two artboards. */
  | { kind: 'separator' }

const AUTO_SCROLL = { threshold: { x: 0.08, y: 0.08 } }

/** The canvas's zoom: 40–140 %, in steps of 10. */
const ZOOM_MIN = SPACES_STUDIO_ZOOM_MIN
const ZOOM_MAX = SPACES_STUDIO_ZOOM_MAX
const ZOOM_STEP = 0.1
const zoomBy = (zoom: number, delta: number): number =>
  Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, Math.round((zoom + delta) * 10) / 10))

const SWITCHERS: ReadonlyArray<readonly [SpaceSwitcher, string]> = [
  ['top', 'Top'],
  ['bottom', 'Bottom'],
  ['footer', 'Footer menu']
]

const NO_PROJECTS: Project[] = []
const noop = (): void => {
  // intentionally empty
}

const isTextEntry = (el: EventTarget | null): boolean => {
  const node = el as HTMLElement | null
  if (!node) return false
  return node.tagName === 'INPUT' || node.tagName === 'TEXTAREA' || node.isContentEditable
}

/** Inside the settings popover: keys there belong to its controls. */
const inSettingsPopover = (el: EventTarget | null): boolean => {
  const node = el as HTMLElement | null
  if (!node) return false
  return node.closest('[data-testid="studio-popover"]') !== null
}

/** The selected space and block, when they still exist (an undo or delete may drop them). */
function resolveSelection(
  spaces: readonly Space[],
  selection: Selection | null
): { space: Space | undefined; block: SpaceBlock | undefined } {
  if (!selection) return { space: undefined, block: undefined }
  const space = spaces.find((s) => s.id === selection.spaceId)
  if (!space || selection.kind !== 'block') return { space, block: undefined }
  return { space, block: space.blocks.find((b) => b.id === selection.blockId) }
}

const sameTarget = (a: DropTarget | null, b: DropTarget | null): boolean => {
  if (a === null || b === null) return a === b
  return a.spaceId === b.spaceId && a.index === b.index
}

/**
 * Where a drop at (x, y) lands, read from the page as it is now (the canvas may have
 * scrolled since the drag began): above or below the block under the pointer, or at the
 * end of the space whose artboard it is over.
 */
function dropTargetAt(x: number, y: number, spaces: readonly Space[]): DropTarget | null {
  for (const el of document.elementsFromPoint(x, y)) {
    const slot = el.closest<HTMLElement>('[data-drop-space]')
    if (!slot) continue
    const spaceId = slot.dataset.dropSpace ?? ''
    const space = spaces.find((s) => s.id === spaceId)
    if (!space) return null
    if (slot.dataset.dropIndex === undefined) return { spaceId, index: space.blocks.length }
    const rect = slot.getBoundingClientRect()
    const below = y > rect.top + rect.height / 2
    return { spaceId, index: Number(slot.dataset.dropIndex) + (below ? 1 : 0) }
  }
  return null
}

/** What a block drag carries: a new block's type, or the dragged block's. */
function draggedType(
  dragging: Exclude<DragData, { kind: 'separator' }>,
  spaces: readonly Space[]
): SpaceBlockType {
  if (dragging.kind === 'new') return dragging.type
  for (const space of spaces) {
    if (space.id !== dragging.spaceId) continue
    const block = space.blocks.find((b) => b.id === dragging.blockId)
    if (block) return block.type
  }
  return 'tasks'
}

/**
 * Settings › Spaces: the space builder (docs/plans/spaces-and-views.md, phase 3). Every
 * space is an artboard — a live sidebar between its fixed header and footer, drawn by
 * the tree sidebar itself on sample or real data. Blocks come from the dock (drag one
 * onto an artboard, or click to add it to the shown space), drag to reorder or to move
 * between spaces, and a click opens a block's settings next to it (a space's name, the
 * space's). The header holds where the sidebar switches spaces, undo / redo and Done.
 */
/**
 * The canvas's scroll, kept in `spacesStudio`: put back when the canvas mounts (once its
 * artboards are laid out), saved a moment after scrolling stops.
 */
function useCanvasScroll(): (el: HTMLDivElement | null) => (() => void) | undefined {
  return useCallback((el: HTMLDivElement | null) => {
    if (!el) return undefined
    const { scrollLeft, scrollTop } = useTabStore.getState().spacesStudio
    const frame = requestAnimationFrame(() => el.scrollTo(scrollLeft, scrollTop))
    let timer: ReturnType<typeof setTimeout> | null = null
    const onScroll = (): void => {
      if (timer) clearTimeout(timer)
      timer = setTimeout(() => {
        useTabStore
          .getState()
          .setSpacesStudio({ scrollLeft: el.scrollLeft, scrollTop: el.scrollTop })
      }, 200)
    }
    el.addEventListener('scroll', onScroll, { passive: true })
    return () => {
      cancelAnimationFrame(frame)
      if (timer) clearTimeout(timer)
      el.removeEventListener('scroll', onScroll)
    }
  }, [])
}

export function SpacesStudio({ onDone }: { onDone?: () => void }): React.JSX.Element {
  const spaces = useTabStore((s) => s.spaces)
  const activeSpaceId = useTabStore((s) => s.activeSpaceId)
  const switcher = useTabStore((s) => s.spaceSwitcher)
  const enabled = useTabStore((s) => s.spacesEnabled)
  const spaceKeys = useShortcutDisplay('switch-space-1-9')
  const [selection, setSelection] = useState<Selection | null>(null)
  // Preview data, zoom and the canvas's scroll are kept (`spacesStudio`): reopening the
  // studio finds it as it was left.
  const source = useTabStore((s) => s.spacesStudio.previewSource)
  const zoom = useTabStore((s) => s.spacesStudio.zoom)
  const setSource = (previewSource: PreviewSource): void =>
    useTabStore.getState().setSpacesStudio({ previewSource })
  const setZoom = (next: number): void => useTabStore.getState().setSpacesStudio({ zoom: next })
  const watchCanvasScroll = useCanvasScroll()
  const preview = usePreviewData(source)
  const history = useSpacesHistory()
  const [dragging, setDragging] = useState<DragData | null>(null)
  const [dropTarget, setDropTarget] = useState<DropTarget | null>(null)
  // While a Separator is dragged: the gap it would land in (the space it goes after).
  const [gapTarget, setGapTarget] = useState<string | null>(null)
  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 4 } }))

  const select = (next: Selection | null): void => {
    if (next) useTabStore.getState().applySpace(next.spaceId)
    setSelection(next)
  }
  const { space: selectedSpace, block: selectedBlock } = resolveSelection(spaces, selection)
  // A block something asked to show here (a Views block's Edit…) is picked, its settings open.
  useStudioFocus(select)

  const onKeyDown = useStableCallback((e: KeyboardEvent) => {
    if (!enabled || isTextEntry(e.target)) return
    const mod = e.metaKey || e.ctrlKey
    if (mod && e.key.toLowerCase() === 'z') {
      e.preventDefault()
      e.stopPropagation()
      if (e.shiftKey) history.redo()
      else history.undo()
      return
    }
    if (mod && e.key.toLowerCase() === 'y') {
      e.preventDefault()
      e.stopPropagation()
      history.redo()
      return
    }
    if (!selectedBlock || !selectedSpace) return
    if (inSettingsPopover(e.target)) return
    if (mod && e.key.toLowerCase() === 'd') {
      e.preventDefault()
      e.stopPropagation()
      const id = useTabStore.getState().duplicateBlock(selectedSpace.id, selectedBlock.id)
      if (id) setSelection({ kind: 'block', spaceId: selectedSpace.id, blockId: id })
      return
    }
    if (e.key === 'Delete' || e.key === 'Backspace') {
      e.preventDefault()
      e.stopPropagation()
      useTabStore.getState().removeBlock(selectedSpace.id, selectedBlock.id)
      setSelection(null)
    }
  })
  useEffect(() => {
    const listener = (e: KeyboardEvent): void => onKeyDown(e)
    window.addEventListener('keydown', listener, { capture: true })
    return () => window.removeEventListener('keydown', listener, { capture: true })
  }, [onKeyDown])

  const addBlock = (type: SpaceBlockType, target?: DropTarget): void => {
    const spaceId = target?.spaceId ?? activeSpaceId
    const id = useTabStore.getState().addBlock(spaceId, type, target?.index)
    if (id) select({ kind: 'block', spaceId, blockId: id })
  }

  // A separator after the shown space (the dock tile's click); none after the last.
  const separatorAfterActive = spaces.findIndex((s) => s.id === activeSpaceId) < spaces.length - 1
  const addSeparator = (afterId: string): void =>
    useTabStore.getState().setSpaceSeparatorAfter(afterId, true, 'space')

  const pointerOf = (event: DragMoveEvent | DragEndEvent): { x: number; y: number } | null => {
    const start = event.activatorEvent as PointerEvent | null
    if (!start) return null
    return { x: start.clientX + event.delta.x, y: start.clientY + event.delta.y }
  }
  const targetOf = (event: DragMoveEvent | DragEndEvent): DropTarget | null => {
    const at = pointerOf(event)
    return at ? dropTargetAt(at.x, at.y, spaces) : null
  }
  const gapOf = (event: DragMoveEvent | DragEndEvent): string | null => {
    const at = pointerOf(event)
    return at ? separatorGapAt(separatorHitAt(at.x, at.y), spaces) : null
  }
  const onDragStart = (event: DragStartEvent): void => {
    setDragging((event.active.data.current as DragData | undefined) ?? null)
    setSelection(null)
  }
  const onDragMove = (event: DragMoveEvent): void => {
    if ((event.active.data.current as DragData | undefined)?.kind === 'separator') {
      setGapTarget(gapOf(event))
      return
    }
    const next = targetOf(event)
    setDropTarget((prev) => (sameTarget(prev, next) ? prev : next))
  }
  const onDragEnd = (event: DragEndEvent): void => {
    const data = event.active.data.current as DragData | undefined
    setDragging(null)
    setDropTarget(null)
    setGapTarget(null)
    if (data?.kind === 'separator') {
      const gap = gapOf(event)
      if (gap) addSeparator(gap)
      return
    }
    const target = targetOf(event)
    if (!data || !target) return
    if (data.kind === 'new') addBlock(data.type, target)
    else {
      useTabStore.getState().moveBlock(data.blockId, target.spaceId, target.index)
      select({ kind: 'block', spaceId: target.spaceId, blockId: data.blockId })
    }
  }
  const onDragCancel = (): void => {
    setDragging(null)
    setDropTarget(null)
    setGapTarget(null)
  }

  return (
    <div data-testid="spaces-studio" className="flex h-full min-h-0 flex-col gap-4">
      <div className="flex flex-wrap items-start gap-x-6 gap-y-3">
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2">
            <h2 className="text-lg font-semibold">Spaces</h2>
            <span
              title="Configuration and behavior might change in future releases"
              className="inline-flex items-center gap-1 rounded-full border border-warning/40 bg-warning/10 px-2 py-0.5 text-[11px] font-medium text-warning-foreground"
            >
              <FlaskConical className="size-3" />
              Experimental
            </span>
          </div>
          <p className="text-sm text-muted-foreground">
            Build the sidebar from blocks, as many setups as you like. The header and footer stay
            fixed.
          </p>
        </div>
        <div className="flex items-center gap-1">
          <div data-testid="spaces-enabled" className="mr-2 flex items-center gap-2">
            <Label htmlFor="spaces-enabled" className="cursor-pointer text-sm font-normal">
              Use spaces
            </Label>
            <Switch
              id="spaces-enabled"
              checked={enabled}
              onCheckedChange={(on) => useTabStore.getState().setSpacesEnabled(on)}
            />
          </div>
          {enabled && (
            <>
              <Button
                size="icon"
                variant="ghost"
                aria-label="Undo"
                title="Undo (⌘Z)"
                disabled={!history.canUndo}
                onClick={history.undo}
              >
                <Undo2 className="size-4" />
              </Button>
              <Button
                size="icon"
                variant="ghost"
                aria-label="Redo"
                title="Redo (⇧⌘Z)"
                disabled={!history.canRedo}
                onClick={history.redo}
              >
                <Redo2 className="size-4" />
              </Button>
            </>
          )}
          {onDone && (
            <Button size="sm" onClick={onDone} data-testid="spaces-studio-done">
              Done
            </Button>
          )}
        </div>
      </div>

      {enabled && (
        <DndContext
          sensors={sensors}
          // Near an edge of the canvas a drag scrolls it (to reach other spaces); only
          // close to the edge, so a drop aimed at a space is where it lands.
          autoScroll={AUTO_SCROLL}
          onDragStart={onDragStart}
          onDragMove={onDragMove}
          onDragEnd={onDragEnd}
          onDragCancel={onDragCancel}
        >
          <div className="relative min-h-0 flex-1 overflow-hidden rounded-xl border border-border bg-surface-0">
            <div
              ref={watchCanvasScroll}
              data-testid="spaces-canvas"
              className="absolute inset-0 overflow-auto"
              onClick={(e) => {
                if (e.target === e.currentTarget) setSelection(null)
              }}
            >
              {/* The artboards centred top to bottom in the canvas (outside the zoom, so the
                  canvas's own height decides at every zoom); taller than it, they scroll. */}
              <div
                className="flex min-h-full w-max items-center"
                onClick={(e) => {
                  if (e.target === e.currentTarget) setSelection(null)
                }}
              >
                <div
                  data-testid="spaces-board"
                  // No gap: between two artboards a `SpaceGap` (the switcher's separator).
                  className="flex w-max items-start p-8 pb-24"
                  // CSS zoom (not a transform): the artboards keep their layout and the canvas
                  // scrolls over their zoomed size; pointer hits and popovers follow it.
                  style={{ zoom }}
                >
                  {spaces.map((space, i) => (
                    <Fragment key={space.id}>
                      {i > 0 && (
                        <SpaceGap space={spaces[i - 1]} target={gapTarget === spaces[i - 1].id} />
                      )}
                      <Artboard
                        space={space}
                        active={space.id === activeSpaceId}
                        selection={selection}
                        onSelect={select}
                        ctx={preview.ctx}
                        agentStates={preview.agentStates}
                        data={preview.real}
                        dropTarget={dropTarget}
                        dragging={dragging}
                      />
                    </Fragment>
                  ))}
                  <div className="w-8 shrink-0" />
                  <NewSpaceArtboard onCreate={(spaceId) => select({ kind: 'space', spaceId })} />
                </div>
              </div>
            </div>
            <Dock
              onAdd={(type) => addBlock(type)}
              canAddSeparator={separatorAfterActive}
              onAddSeparator={() => addSeparator(activeSpaceId)}
            />
            <div
              title={`Top or Bottom: a bar at that edge of the sidebar. Footer menu: a button in the footer.${spaceKeys ? ` ${spaceKeys} always works.` : ''}`}
              className="absolute bottom-3 left-1/2 flex -translate-x-1/2 items-center gap-1.5 rounded-lg border border-border bg-popover p-1 pl-2.5 shadow-md"
            >
              <span className="text-xs text-muted-foreground">Switch spaces</span>
              <Seg<SpaceSwitcher>
                label="Switch spaces"
                value={switcher}
                options={SWITCHERS}
                onChange={(v) => useTabStore.getState().setSpaceSwitcher(v)}
              />
            </div>
            <div className="absolute right-3 bottom-3 flex items-center gap-1 rounded-lg border border-border bg-popover p-1 shadow-md">
              <Seg<PreviewSource>
                label="Preview data"
                value={source}
                onChange={setSource}
                options={[
                  ['mock', 'Mock data'],
                  ['real', 'Real data']
                ]}
              />
              <span className="mx-1 h-5 w-px bg-border" />
              <div role="group" aria-label="Zoom" className="flex items-center">
                <Button
                  size="icon"
                  variant="ghost"
                  className="size-6"
                  aria-label="Zoom out"
                  title="Zoom out"
                  disabled={zoom <= ZOOM_MIN}
                  onClick={() => setZoom(zoomBy(zoom, -ZOOM_STEP))}
                >
                  <Minus className="size-3.5" />
                </Button>
                <button
                  type="button"
                  data-testid="spaces-zoom"
                  title="Reset zoom"
                  onClick={() => setZoom(1)}
                  className="min-w-10 rounded px-1 text-center text-xs tabular-nums text-muted-foreground hover:text-foreground"
                >
                  {Math.round(zoom * 100)}%
                </button>
                <Button
                  size="icon"
                  variant="ghost"
                  className="size-6"
                  aria-label="Zoom in"
                  title="Zoom in"
                  disabled={zoom >= ZOOM_MAX}
                  onClick={() => setZoom(zoomBy(zoom, ZOOM_STEP))}
                >
                  <Plus className="size-3.5" />
                </Button>
              </div>
            </div>
          </div>
          <DragOverlay dropAnimation={null}>
            {dragging && (
              <div className="flex items-center gap-2 rounded-md border border-border bg-popover px-3 py-2 text-xs shadow-lg">
                {dragging.kind === 'separator' ? (
                  <>
                    <SeparatorVertical className="size-3.5" />
                    Separator
                  </>
                ) : (
                  <DragLabel type={draggedType(dragging, spaces)} />
                )}
              </div>
            )}
          </DragOverlay>
        </DndContext>
      )}
    </div>
  )
}

/** Settings next to what was clicked (a block on its artboard, or a space's name). */
function SettingsPopover({
  open,
  onClose,
  anchorSelector,
  anchor,
  children
}: {
  open: boolean
  onClose: () => void
  /** Clicks inside this element (the anchor itself) keep the popover open. */
  anchorSelector: string
  anchor: ReactNode
  children: ReactNode
}): React.JSX.Element {
  return (
    <Popover open={open} onOpenChange={(next) => !next && onClose()}>
      <PopoverAnchor asChild>{anchor}</PopoverAnchor>
      {open && (
        <PopoverContent
          side="right"
          align="start"
          sideOffset={12}
          collisionPadding={12}
          className="max-h-[90vh] w-[460px] overflow-y-auto"
          data-testid="studio-popover"
          onOpenAutoFocus={(e) => e.preventDefault()}
          // Only a click elsewhere (or Escape) closes it, never focus moving on its own:
          // a menu that just closed (More › Spaces…) hands focus back to its button.
          onFocusOutside={(e) => e.preventDefault()}
          onInteractOutside={(e) => {
            if ((e.target as HTMLElement | null)?.closest(anchorSelector)) e.preventDefault()
          }}
        >
          {children}
        </PopoverContent>
      )}
    </Popover>
  )
}

function Artboard({
  space,
  active,
  selection,
  onSelect,
  ctx,
  agentStates,
  data,
  dropTarget,
  dragging
}: {
  space: Space
  active: boolean
  selection: Selection | null
  onSelect: (selection: Selection | null) => void
  ctx: SidebarViewContext | null
  agentStates: Record<string, TerminalState> | undefined
  /** The real sidebar's data, for the block settings' project and tag lists. */
  data: SidebarViewContext | null
  dropTarget: DropTarget | null
  dragging: DragData | null
}): React.JSX.Element {
  const shortcutOf = useSpaceShortcutLabel()
  const visibleIndex = useTabStore((s) =>
    visibleSpaces(s.spaces).findIndex((x) => x.id === space.id)
  )
  const shortcut = visibleIndex >= 0 ? shortcutOf(visibleIndex) : null
  const labelSelected = selection?.kind === 'space' && selection.spaceId === space.id
  const lineAt = dropTarget?.spaceId === space.id ? dropTarget.index : null
  const wrapBlock = (block: SpaceBlock, index: number, content: ReactNode): ReactNode => (
    <StudioBlock
      block={block}
      spaceId={space.id}
      index={index}
      selected={selection?.kind === 'block' && selection.blockId === block.id}
      onSelect={() => onSelect({ kind: 'block', spaceId: space.id, blockId: block.id })}
      onDeselect={() => onSelect(null)}
      settings={<BlockSettings space={space} block={block} data={data} />}
      lineBefore={lineAt === index}
      dimmed={dragging?.kind === 'block' && dragging.blockId === block.id}
    >
      {content}
    </StudioBlock>
  )
  return (
    <div
      data-testid="space-artboard"
      data-space-id={space.id}
      data-active={active ? 'true' : undefined}
      className={cn('flex w-[360px] shrink-0 flex-col gap-2', space.hidden && 'opacity-60')}
    >
      <SettingsPopover
        open={labelSelected}
        onClose={() => onSelect(null)}
        anchorSelector={`[data-space-label="${space.id}"]`}
        anchor={
          <button
            type="button"
            data-space-label={space.id}
            data-testid="space-artboard-label"
            onClick={() => onSelect({ kind: 'space', spaceId: space.id })}
            className={cn(
              'flex h-7 items-center gap-1.5 self-start rounded-md px-2 text-sm transition-colors',
              labelSelected
                ? 'bg-accent text-foreground'
                : active
                  ? 'text-foreground hover:bg-accent/50'
                  : 'text-muted-foreground hover:bg-accent/50 hover:text-foreground'
            )}
          >
            <SpaceIconView icon={space.icon} className="size-3.5" />
            <span className="font-medium">{space.name}</span>
            {shortcut && <span className="text-xs text-muted-foreground">{shortcut}</span>}
            {space.hidden && <span className="text-xs text-muted-foreground">hidden</span>}
          </button>
        }
      >
        <SpaceSettings space={space} />
      </SettingsPopover>
      {/* Anywhere on the artboard but a block: a drop lands at the end of the space. */}
      <div
        data-drop-space={space.id}
        className={cn(
          'flex h-[820px] flex-col overflow-hidden rounded-xl border bg-sidebar shadow-sm',
          active ? 'border-ring' : 'border-border'
        )}
      >
        {/* The sidebar's own padding (its SidebarGroup): the sides only. */}
        <div className="min-h-0 flex-1 px-2">
          {ctx ? (
            <TreeView
              {...ctx}
              preview
              space={space}
              agentStates={agentStates}
              wrapBlock={wrapBlock}
              footer={
                <EndSlot
                  empty={space.blocks.length === 0}
                  active={lineAt === space.blocks.length && dragging !== null}
                />
              }
            />
          ) : (
            <p className="px-4 py-8 text-center text-xs text-muted-foreground">
              Open the tree sidebar once to preview your own tasks.
            </p>
          )}
        </div>
        {/* The footer as the sidebar draws it, inert. */}
        <div inert className="pointer-events-none shrink-0 border-t border-border/60 py-2">
          <SidebarToolbar
            // The app's usage meter, whichever data is shown.
            leadingSlot={ctx?.usageSlot ?? data?.usageSlot}
            projects={ctx?.projects ?? NO_PROJECTS}
            onboardingChecklist={null}
            onSettings={noop}
            onUsageAnalytics={noop}
            onLeaderboard={noop}
            space={space}
          />
        </div>
      </div>
    </div>
  )
}

function DragLabel({ type }: { type: SpaceBlockType }): React.JSX.Element {
  const Icon = BLOCK_ICON[type]
  return (
    <>
      <Icon className="size-3.5 text-primary" />
      {BLOCK_NAMES[type]}
    </>
  )
}

/** One block on an artboard: click selects, drag moves it; what it draws is inert. */
function StudioBlock({
  block,
  spaceId,
  index,
  selected,
  onSelect,
  onDeselect,
  settings,
  lineBefore,
  dimmed,
  children
}: {
  block: SpaceBlock
  spaceId: string
  index: number
  selected: boolean
  onSelect: () => void
  onDeselect: () => void
  settings: ReactNode
  lineBefore: boolean
  dimmed: boolean
  children: ReactNode
}): React.JSX.Element {
  const {
    setNodeRef: setDragNode,
    listeners,
    attributes
  } = useDraggable({
    id: `block:${block.id}`,
    data: { kind: 'block', blockId: block.id, spaceId } satisfies DragData
  })
  const Icon = BLOCK_ICON[block.type]
  return (
    <div data-drop-space={spaceId} data-drop-index={index} className="relative">
      {lineBefore && <DropLine />}
      <SettingsPopover
        open={selected}
        onClose={onDeselect}
        anchorSelector={`[data-testid="studio-block"][data-block-id="${block.id}"]`}
        anchor={
          <div
            ref={setDragNode}
            data-testid="studio-block"
            data-block-id={block.id}
            data-block-type={block.type}
            data-selected={selected ? 'true' : undefined}
            aria-label={`${BLOCK_NAMES[block.type]} block`}
            onClick={(e) => {
              e.stopPropagation()
              onSelect()
            }}
            onKeyDown={(e) => {
              if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault()
                onSelect()
              }
            }}
            {...listeners}
            {...attributes}
            className={cn(
              // The frame is an outline: it takes no room, so the block sits exactly where
              // the sidebar draws it.
              'group/studio-block relative min-h-6 cursor-grab rounded-lg outline-1 -outline-offset-1 outline-dashed outline-transparent transition-colors hover:outline-border',
              selected && 'bg-primary/5 outline-solid outline-primary hover:outline-primary',
              dimmed && 'opacity-40'
            )}
          >
            <span
              className={cn(
                'pointer-events-none absolute -top-2 right-2 z-10 hidden items-center gap-1 rounded bg-popover px-1.5 text-[10px] text-muted-foreground shadow-sm group-hover/studio-block:flex',
                selected && 'flex text-primary'
              )}
            >
              <Icon className="size-3" />
              {BLOCK_NAMES[block.type]}
            </span>
            <div className="pointer-events-none select-none">{children}</div>
          </div>
        }
      >
        {settings}
      </SettingsPopover>
    </div>
  )
}

/** Where a drop would land: above this block. */
function DropLine(): React.JSX.Element {
  return (
    <span
      data-testid="studio-drop-line"
      className="pointer-events-none absolute -top-px right-2 left-2 z-20 h-0.5 rounded-full bg-primary"
    />
  )
}

/** After the last block: room to drop at the end of the space (`active`: a drop would land here). */
function EndSlot({ empty, active }: { empty: boolean; active: boolean }): React.JSX.Element {
  return (
    <div
      data-testid="studio-end-slot"
      className={cn(
        'mx-1 mt-1 flex items-center justify-center rounded-lg border border-dashed text-[11px] text-muted-foreground/60 transition-colors',
        empty ? 'h-24' : 'h-12',
        active ? 'border-primary bg-primary/5 text-primary' : 'border-transparent'
      )}
    >
      {empty ? 'Drag blocks here' : active ? 'Drop here' : null}
    </div>
  )
}

function NewSpaceArtboard({ onCreate }: { onCreate: (id: string) => void }): React.JSX.Element {
  return (
    <div className="flex w-[220px] shrink-0 flex-col gap-2">
      <div className="h-7" />
      <button
        type="button"
        data-testid="spaces-new-space"
        onClick={() => onCreate(useTabStore.getState().createSpace())}
        className="flex h-[820px] flex-col items-center justify-center gap-2 rounded-xl border border-dashed border-border text-sm text-muted-foreground transition-colors hover:border-foreground/40 hover:text-foreground"
      >
        <Plus className="size-5" />
        New space
      </button>
    </div>
  )
}

/**
 * The floating dock: a card of block types (drag one onto a space, or click to add it
 * to the shown one), and next to it a card of what goes between spaces — the
 * switcher's Separator (drag it between two artboards, or click to add it after the
 * shown space).
 */
function Dock({
  onAdd,
  canAddSeparator,
  onAddSeparator
}: {
  onAdd: (type: SpaceBlockType) => void
  /** The shown space has a space after it. */
  canAddSeparator: boolean
  onAddSeparator: () => void
}): React.JSX.Element {
  return (
    <div className="absolute bottom-3 left-3 flex items-center gap-2">
      <div
        data-testid="spaces-dock"
        aria-label="Blocks"
        className="flex items-center gap-1 rounded-xl border border-border bg-popover p-1 shadow-md"
      >
        {SPACE_BLOCK_TYPES.map((type) => (
          <DockTile key={type} type={type} onAdd={onAdd} />
        ))}
      </div>
      <div
        data-testid="spaces-dock-spaces"
        aria-label="Between spaces"
        className="flex items-center gap-1 rounded-xl border border-border bg-popover p-1 shadow-md"
      >
        <SeparatorTile disabled={!canAddSeparator} onAdd={onAddSeparator} />
      </div>
    </div>
  )
}

/** The dock's Separator: drag it between two artboards, or click to add it after the shown space. */
function SeparatorTile({
  disabled,
  onAdd
}: {
  disabled: boolean
  onAdd: () => void
}): React.JSX.Element {
  const { setNodeRef, listeners, attributes } = useDraggable({
    id: 'new:separator',
    data: { kind: 'separator' } satisfies DragData
  })
  return (
    <button
      ref={setNodeRef}
      type="button"
      data-testid="spaces-dock-separator"
      title={
        disabled
          ? 'Separator: a line between two spaces in the switcher. Drag it between two spaces.'
          : 'Separator: a line between two spaces in the switcher. Drag it between two spaces, or click to add it after the shown one.'
      }
      // Dragging works even when a click has no space to add after.
      onClick={() => !disabled && onAdd()}
      {...listeners}
      {...attributes}
      className="flex w-16 cursor-grab flex-col items-center gap-1 rounded-lg px-2 py-1.5 text-[11px] text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
    >
      <SeparatorVertical className="size-4" />
      Separator
    </button>
  )
}

const BLOCK_HINTS: Record<SpaceBlockType, string> = {
  tasks: 'Any list of tasks: filter, group and sort it however you like',
  projects: 'Your projects as a tree',
  views: 'Your views: a click shows one in Home',
  reviews: 'Your pull requests: review requests, PRs coming back to you, and so on',
  triage: 'New tasks waiting to be accepted or declined, across projects',
  heading: 'A label that starts a section',
  divider: 'A thin line between blocks'
}

function DockTile({
  type,
  onAdd
}: {
  type: SpaceBlockType
  onAdd: (type: SpaceBlockType) => void
}): React.JSX.Element {
  const {
    setNodeRef: setDragNode,
    listeners,
    attributes
  } = useDraggable({ id: `new:${type}`, data: { kind: 'new', type } satisfies DragData })
  const Icon = BLOCK_ICON[type]
  return (
    <button
      ref={setDragNode}
      type="button"
      data-testid="spaces-dock-tile"
      data-block-type={type}
      title={`${BLOCK_NAMES[type]}: ${BLOCK_HINTS[type]}. Drag onto a space, or click to add it.`}
      onClick={() => onAdd(type)}
      {...listeners}
      {...attributes}
      className="flex w-16 cursor-grab flex-col items-center gap-1 rounded-lg px-2 py-1.5 text-[11px] text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
    >
      <Icon className="size-4" />
      {BLOCK_NAMES[type]}
    </button>
  )
}
