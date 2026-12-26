import { Fragment, useState, type ComponentProps, type ReactNode } from 'react'
import { ChevronDown, Pencil, Settings2 } from 'lucide-react'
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
  visibleSpaces,
  type Space
} from '@slayzone/tabs-state'
import { SpaceIconView, useSpaceShortcutLabel } from './space-icons'

/** The space the sidebar shows (with spaces off, the plain tree). */
export function useActiveSpace() {
  return useTabStore(shownSpace)
}

/**
 * The Space menu (the footer switcher's, Slay Mode's): one row per visible space (a click
 * shows it, ✎ opens it in the builder, ⌃1–9 hints; the spaces' separators between them),
 * then "Manage spaces…". `waitingIn`: each row says how many tasks wait on you there, in
 * place of its ✎.
 */
export function SpaceMenu({
  trigger,
  onManageSpaces,
  waitingIn,
  side = 'top',
  align = 'center'
}: {
  trigger: ReactNode
  onManageSpaces?: () => void
  waitingIn?: (space: Space) => number
} & Pick<ComponentProps<typeof DropdownMenuContent>, 'side' | 'align'>): React.JSX.Element {
  const [open, setOpen] = useState(false)
  return (
    <DropdownMenu open={open} onOpenChange={setOpen}>
      <DropdownMenuTrigger asChild>{trigger}</DropdownMenuTrigger>
      <DropdownMenuContent
        side={side}
        align={align}
        className="min-w-[240px]"
        data-testid="space-menu"
      >
        <DropdownMenuLabel className="text-xs text-muted-foreground">Space</DropdownMenuLabel>
        <SpaceRows
          waitingIn={waitingIn}
          onEdit={
            onManageSpaces &&
            (() => {
              setOpen(false)
              onManageSpaces()
            })
          }
        />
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

/** The menu's spaces: mounted while it is open, so the counts are worked out only then. */
function SpaceRows({
  waitingIn,
  onEdit
}: {
  waitingIn?: (space: Space) => number
  /** Open the builder, on the space shown. */
  onEdit?: () => void
}): React.JSX.Element {
  const spaces = useTabStore((s) => s.spaces)
  const activeSpaceId = useTabStore((s) => s.activeSpaceId)
  const shortcutOf = useSpaceShortcutLabel()
  const separated = spacesWithSeparatorBefore(spaces)
  return (
    <>
      {visibleSpaces(spaces).map((space, i) => {
        const active = space.id === activeSpaceId
        const shortcut = shortcutOf(i)
        const waiting = waitingIn?.(space) ?? 0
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
              {waiting > 0 && (
                <span
                  data-testid="space-menu-waiting"
                  title={`${waiting} ${waiting === 1 ? 'task needs' : 'tasks need'} you`}
                  className="flex items-center gap-1.5 text-xs tabular-nums text-muted-foreground"
                >
                  <span className="size-1.5 rounded-full bg-warning" />
                  {waiting}
                </span>
              )}
              {onEdit && !waitingIn && (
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
                    onEdit()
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
    </>
  )
}

/**
 * Slay Mode's Queue header in a space: the space whose tasks it takes, and the menu to
 * switch it (the sidebar, covered by Slay Mode, follows).
 */
export function SlayModeSpaceMenu(
  props: Pick<ComponentProps<typeof SpaceMenu>, 'waitingIn' | 'onManageSpaces'>
): React.JSX.Element {
  const space = useActiveSpace()
  return (
    <SpaceMenu
      {...props}
      side="bottom"
      align="start"
      trigger={
        <button
          type="button"
          aria-label={`Space: ${space.name}. Switch space`}
          data-testid="slay-mode-space"
          className="-ml-1 flex min-w-0 items-center gap-1.5 rounded-md px-1.5 py-1 text-xs font-medium text-foreground transition-colors hover:bg-accent aria-expanded:bg-accent"
        >
          <SpaceIconView icon={space.icon} className="size-3.5 shrink-0 text-chart-2" />
          <span className="truncate">{space.name}</span>
          <ChevronDown className="size-3 shrink-0 opacity-60" />
        </button>
      }
    />
  )
}
