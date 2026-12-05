import { Fragment, type ReactNode } from 'react'
import { ArrowLeft, ArrowRight, EyeOff, Pencil, SeparatorVertical } from 'lucide-react'
import {
  cn,
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuTrigger
} from '@slayzone/ui'
import {
  spacesWithSeparatorBefore,
  useTabStore,
  visibleSpaces,
  type Space
} from '@slayzone/tabs-state'
import { SpaceIconView, useSpaceShortcutLabel } from './space-icons'
import { HorizontalSortable, useHorizontalSortableItem } from '../horizontal-sortable'

/**
 * The spaces as a segmented control, at the top or bottom of the tree sidebar (the
 * `spaceSwitcher` setting): one segment per visible space, the shown one with its name,
 * the segments sharing the bar's whole width on a recessed track.
 * A space's `separatorAfter` draws a thin line between it and the next segment.
 * Right-click on a segment opens that space's menu (`SpaceSegmentMenu`); dragging a
 * segment reorders the spaces.
 * `activeId` overrides the shown space (a builder artboard); `preview` makes it inert.
 */
export function SpaceSwitcher({
  activeId,
  position,
  preview = false,
  onManageSpaces
}: {
  activeId: string
  position: 'top' | 'bottom'
  preview?: boolean
  /** Open the space builder (on the shown space); absent = no "Edit space…". */
  onManageSpaces?: () => void
}): React.JSX.Element | null {
  const spaces = useTabStore((s) => s.spaces)
  const shortcutOf = useSpaceShortcutLabel()
  const shown = visibleSpaces(spaces)
  const separated = spacesWithSeparatorBefore(spaces)
  if (shown.length < 2) return null
  return (
    <div
      role="tablist"
      aria-label="Spaces"
      data-testid="space-switcher"
      data-position={position}
      className={cn(
        'mx-1 flex shrink-0 items-center gap-0.5 overflow-x-auto rounded-lg bg-surface-0 p-[3px] scrollbar-hide',
        // At the bottom: room between it and the footer below.
        position === 'bottom' && 'mb-2'
      )}
    >
      <HorizontalSortable
        ids={shown.map((sp) => sp.id)}
        // `moveSpace` takes an index in all spaces (hidden ones too): where the space
        // dropped on is.
        onMove={(id, overId) => {
          const st = useTabStore.getState()
          st.moveSpace(
            id,
            st.spaces.findIndex((sp) => sp.id === overId)
          )
        }}
      >
        {shown.map((space, i) => (
          <Fragment key={space.id}>
            {separated.has(space.id) && (
              <div
                role="separator"
                aria-orientation="vertical"
                data-testid="space-switcher-separator"
                className="mx-0.5 h-4 w-px shrink-0 bg-border"
              />
            )}
            <SpaceSegment
              space={space}
              active={space.id === activeId}
              shortcut={shortcutOf(i)}
              preview={preview}
              visible={shown}
              separatedAfter={!!shown[i + 1] && separated.has(shown[i + 1].id)}
              onManageSpaces={onManageSpaces}
            />
          </Fragment>
        ))}
      </HorizontalSortable>
    </div>
  )
}

/** One segment: its space's icon, and its name while shown. Draggable unless a preview. */
function SpaceSegment({
  space,
  active,
  shortcut,
  preview,
  visible,
  separatedAfter,
  onManageSpaces
}: {
  space: Space
  active: boolean
  shortcut: string | null | undefined
  preview: boolean
  visible: Space[]
  /** A separator between it and the next segment. */
  separatedAfter: boolean
  onManageSpaces?: () => void
}): React.JSX.Element {
  const { ref, handlers, style, isDragging } = useHorizontalSortableItem(space.id, {
    disabled: preview
  })
  const button = (
    <button
      ref={ref}
      {...handlers}
      style={style}
      type="button"
      role="tab"
      aria-selected={active}
      aria-label={space.name}
      title={shortcut ? `${space.name} (${shortcut})` : space.name}
      data-testid="space-switcher-item"
      data-space-id={space.id}
      onClick={() => !preview && !active && useTabStore.getState().applySpace(space.id)}
      className={cn(
        'flex h-7 min-w-7 items-center justify-center gap-1.5 rounded-md px-1.5 text-xs transition-colors',
        // Equal shares of the width; the shown one never narrower than its name.
        active
          ? 'flex-[1_0_auto] bg-tab-active text-foreground shadow-sm'
          : 'flex-1 text-muted-foreground hover:bg-accent/50 hover:text-foreground',
        isDragging && 'relative z-10 cursor-grabbing'
      )}
    >
      <SpaceIconView icon={space.icon} className="size-3.5 shrink-0" />
      {active && <span className="max-w-[140px] truncate">{space.name}</span>}
    </button>
  )
  return preview ? (
    button
  ) : (
    <SpaceSegmentMenu
      space={space}
      visible={visible}
      separatedAfter={separatedAfter}
      onManageSpaces={onManageSpaces}
    >
      {button}
    </SpaceSegmentMenu>
  )
}

/**
 * One segment's right-click menu: Edit space (the builder, on it), Move right / left
 * among the visible spaces, Add / Remove separator (after it), Hide (from the switcher).
 */
function SpaceSegmentMenu({
  space,
  visible,
  separatedAfter,
  onManageSpaces,
  children
}: {
  space: Space
  visible: Space[]
  separatedAfter: boolean
  onManageSpaces?: () => void
  children: ReactNode
}): React.JSX.Element {
  const st = useTabStore.getState
  const at = visible.findIndex((s) => s.id === space.id)
  const prev = visible[at - 1]
  const next = visible[at + 1]
  // `moveSpace` takes an index in all spaces (hidden ones too): before the previous
  // visible one, or after the next (its index once this one is out of the list).
  const indexOf = (id: string) => st().spaces.findIndex((s) => s.id === id)
  return (
    <ContextMenu>
      <ContextMenuTrigger asChild>{children}</ContextMenuTrigger>
      <ContextMenuContent className="min-w-[180px]" data-testid="space-switcher-menu">
        {onManageSpaces && (
          <ContextMenuItem
            onSelect={() => {
              // The builder opens on the space it shows.
              st().applySpace(space.id)
              onManageSpaces()
            }}
          >
            <Pencil className="size-4" />
            <span>Edit space</span>
          </ContextMenuItem>
        )}
        <ContextMenuItem
          disabled={!next}
          onSelect={() => next && st().moveSpace(space.id, indexOf(next.id))}
        >
          <ArrowRight className="size-4" />
          <span>Move right</span>
        </ContextMenuItem>
        <ContextMenuItem
          disabled={!prev}
          onSelect={() => prev && st().moveSpace(space.id, indexOf(prev.id))}
        >
          <ArrowLeft className="size-4" />
          <span>Move left</span>
        </ContextMenuItem>
        <ContextMenuItem
          // After the last segment a separator would separate nothing.
          disabled={!next}
          onSelect={() => st().setSpaceSeparatorAfter(space.id, !separatedAfter)}
        >
          <SeparatorVertical className="size-4" />
          <span>{separatedAfter ? 'Remove separator' : 'Add separator'}</span>
        </ContextMenuItem>
        <ContextMenuItem
          disabled={visible.length <= 1}
          onSelect={() => st().setSpaceHidden(space.id, true)}
        >
          <EyeOff className="size-4" />
          <span>Hide</span>
        </ContextMenuItem>
      </ContextMenuContent>
    </ContextMenu>
  )
}
