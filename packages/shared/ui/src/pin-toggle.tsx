import type { ReactNode } from 'react'
import { Pin, PinOff } from 'lucide-react'
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuTrigger
} from './context-menu'
import { cn } from './utils'

/**
 * Menus whose items can also be pinned as buttons on a bar beside them: the sidebar's
 * More menu (pinned to its footer), the browser panel's ⋯ (pinned to its toolbar), the
 * agent panel's ⋯ (pinned to its header).
 * The owner keeps the pinned ids; these draw the menu row's toggle and the pinned
 * button's right-click unpin.
 */

/**
 * The pin toggle at a menu row's right edge (column 5 of the menu's grid), always
 * shown: faint, or filled while pinned.
 */
export function PinToggle({
  pinned,
  onToggle,
  label,
  place,
  className
}: {
  pinned: boolean
  onToggle: () => void
  /** The item's name, for the toggle's accessible name. */
  label: string
  /** Where a pinned item shows: "footer", "toolbar", "header". */
  place: string
  className?: string
}): React.JSX.Element {
  return (
    <button
      type="button"
      tabIndex={-1}
      aria-label={pinned ? `Unpin ${label} from ${place}` : `Pin ${label} to ${place}`}
      title={pinned ? `Unpin from ${place}` : `Pin to ${place}`}
      data-pin=""
      data-pinned={pinned || undefined}
      // Only the click is stopped: the row's own pointer handling must still see the
      // pointerdown, or Radix treats the pointerup as a fresh click and selects the row.
      onClick={(e) => {
        e.preventDefault()
        e.stopPropagation()
        onToggle()
      }}
      className={cn(
        // row-start-1: placed before later cells (a submenu's chevron, column 4),
        // which would otherwise wrap to a row of their own.
        // pointer-events-auto: a disabled row (unavailable right now) still pins.
        'pointer-events-auto col-start-5 row-start-1 inline-flex size-5 items-center justify-center rounded-sm text-muted-foreground opacity-40 transition-opacity hover:bg-background/60 hover:text-foreground hover:opacity-100 data-[pinned]:text-primary data-[pinned]:opacity-100 [&_svg]:size-3.5',
        className
      )}
    >
      <Pin className={cn('text-current', pinned && 'fill-current')} />
    </button>
  )
}

/**
 * Right-click on a pinned button: its own `items` (if any), then Unpin. The trigger is a `display: contents`
 * span rather than `asChild`, so the button may itself be another popup's trigger.
 */
export function PinnedButtonMenu({
  onUnpin,
  place,
  items,
  children
}: {
  onUnpin: () => void
  /** Where it is pinned: "footer", "toolbar", "header". */
  place: string
  /** The button's own right-click rows, above Unpin. */
  items?: ReactNode
  children: ReactNode
}): React.JSX.Element {
  return (
    <ContextMenu>
      <ContextMenuTrigger className="contents">{children}</ContextMenuTrigger>
      <ContextMenuContent>
        {items && (
          <>
            {items}
            <ContextMenuSeparator />
          </>
        )}
        <ContextMenuItem onSelect={onUnpin}>
          <PinOff className="size-4" />
          <span>Unpin from {place}</span>
        </ContextMenuItem>
      </ContextMenuContent>
    </ContextMenu>
  )
}
