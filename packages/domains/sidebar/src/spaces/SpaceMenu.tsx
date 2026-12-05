import { Fragment, useState, type ReactNode } from 'react'
import { Pencil, Settings2 } from 'lucide-react'
import {
  cn,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuShortcut,
  DropdownMenuTrigger
} from '@slayzone/ui'
import {
  isSpaceEdited,
  shownSpace,
  spacesWithSeparatorBefore,
  useTabStore,
  visibleSpaces
} from '@slayzone/tabs-state'
import { SpaceIconView, useSpaceShortcutLabel } from './space-icons'

/** The space the sidebar shows. */
/** The space the sidebar shows (with spaces off, the plain tree). */
export function useActiveSpace() {
  return useTabStore(shownSpace)
}

/**
 * The footer's Space menu (the `footer` switcher): one row per visible space (a click
 * shows it, ✎ opens it in the builder, ⌃1–9 hints; the spaces' separators between
 * them), then "Manage spaces…".
 */
export function SpaceMenu({
  trigger,
  onManageSpaces
}: {
  trigger: ReactNode
  onManageSpaces?: () => void
}): React.JSX.Element {
  const [open, setOpen] = useState(false)
  const spaces = useTabStore((s) => s.spaces)
  const activeSpaceId = useTabStore((s) => s.activeSpaceId)
  const shortcutOf = useSpaceShortcutLabel()
  const shown = visibleSpaces(spaces)
  const separated = spacesWithSeparatorBefore(spaces)
  return (
    <DropdownMenu open={open} onOpenChange={setOpen}>
      <DropdownMenuTrigger asChild>{trigger}</DropdownMenuTrigger>
      <DropdownMenuContent
        side="top"
        align="center"
        className="min-w-[240px]"
        data-testid="space-menu"
      >
        <DropdownMenuLabel className="text-xs text-muted-foreground">Space</DropdownMenuLabel>
        {shown.map((space, i) => {
          const active = space.id === activeSpaceId
          const shortcut = shortcutOf(i)
          return (
            <Fragment key={space.id}>
              {separated.has(space.id) && (
                <DropdownMenuSeparator data-testid="space-menu-separator" />
              )}
              <DropdownMenuItem
                data-testid="space-menu-item"
                data-space-id={space.id}
                data-active={active ? 'true' : undefined}
                className={cn('group/spacerow', active && 'bg-accent/50')}
                onSelect={() => {
                  if (!active) useTabStore.getState().applySpace(space.id)
                }}
              >
                <SpaceIconView icon={space.icon} className="size-4" />
                <span className="flex-1 truncate">
                  {space.name}
                  {isSpaceEdited(space) && <span className="text-muted-foreground"> · edited</span>}
                </span>
                {onManageSpaces && (
                  <span
                    role="button"
                    tabIndex={-1}
                    aria-label={`Edit ${space.name}`}
                    title={`Edit “${space.name}”`}
                    onClick={(e) => {
                      e.preventDefault()
                      e.stopPropagation()
                      // The builder opens on the space it shows.
                      useTabStore.getState().applySpace(space.id)
                      setOpen(false)
                      onManageSpaces()
                    }}
                    className="inline-flex size-5 items-center justify-center rounded text-muted-foreground opacity-0 transition-opacity hover:bg-accent hover:text-foreground group-hover/spacerow:opacity-100 group-data-[highlighted]/spacerow:opacity-100"
                  >
                    <Pencil className="size-3" />
                  </span>
                )}
                {shortcut && <DropdownMenuShortcut>{shortcut}</DropdownMenuShortcut>}
              </DropdownMenuItem>
            </Fragment>
          )
        })}
        {onManageSpaces && (
          <>
            <DropdownMenuSeparator />
            <DropdownMenuItem onSelect={onManageSpaces}>
              <Settings2 className="size-4" />
              <span>Manage spaces…</span>
            </DropdownMenuItem>
          </>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
