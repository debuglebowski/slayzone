import { createContext, type ReactNode, useContext, useRef, useState } from 'react'
import { EllipsisVertical, type LucideIcon } from 'lucide-react'
import {
  cn,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
  Tooltip,
  TooltipContent,
  TooltipTrigger
} from '@slayzone/ui'
import { HEADER_BUTTON_CLASS } from './headerButton'

/** A task-window action at the foot of the task menu (Detach to a new window / Reattach). */
export interface WindowAction {
  label: string
  icon: LucideIcon
  onSelect: () => void
}

/** Outside a task menu: nothing to close. */
const CloseTaskMenu = createContext<() => void>(() => undefined)

/**
 * Closes the task menu, for a submenu's own trigger that acts on a click (Add panel ›
 * Git: all tabs). Radix closes the menu after an item only.
 */
export function useCloseTaskMenu(): () => void {
  return useContext(CloseTaskMenu)
}

/**
 * The title row's ⋮ task menu, after the group toggles: Add panel ›, Layout ›, then
 * the task's window action, then the task's own actions (`taskActions`: the same
 * list its right-click menu offers — Status ›, Priority ›, … Archive, Delete). The
 * submenus come in as `newPanel` / `layout` (absent: not offered). An orange dot
 * marks a layout with unsaved changes.
 *
 * A press on the button never counts as "outside" the menu: the button toggles it.
 * Otherwise the previous menu, still animating closed (Escape, then ⋮ again), took
 * the press as outside and closed the menu that press had just opened.
 */
export function TaskMenu({
  newPanel,
  layout,
  controlledBy,
  layoutDirty = false,
  windowAction,
  taskActions,
  align = 'end'
}: {
  newPanel?: ReactNode
  layout?: ReactNode
  /** "Controlled by ›": the task's orchestrator (absent: not offered). */
  controlledBy?: ReactNode
  layoutDirty?: boolean
  windowAction?: WindowAction
  /** The task's actions, rendered with the dropdown kit (absent: not offered). */
  taskActions?: ReactNode
  align?: 'start' | 'end'
}): React.JSX.Element | null {
  const buttonRef = useRef<HTMLButtonElement>(null)
  const [open, setOpen] = useState(false)
  if (!newPanel && !layout && !windowAction && !taskActions) return null
  const hasPanelSection = !!(newPanel || layout || controlledBy)
  return (
    <DropdownMenu open={open} onOpenChange={setOpen}>
      <Tooltip>
        <TooltipTrigger asChild>
          <DropdownMenuTrigger asChild>
            <button
              ref={buttonRef}
              type="button"
              aria-label="Task menu"
              data-testid="task-menu"
              data-layout-dirty={layoutDirty ? 'true' : undefined}
              className={cn(HEADER_BUTTON_CLASS, 'relative')}
            >
              <EllipsisVertical className="size-4" />
              {layoutDirty && (
                <span
                  aria-hidden
                  className="absolute top-0.5 right-0.5 size-1.5 rounded-full bg-warning"
                />
              )}
            </button>
          </DropdownMenuTrigger>
        </TooltipTrigger>
        <TooltipContent side="bottom">
          {layoutDirty ? 'Task menu (layout changed)' : 'Task menu'}
        </TooltipContent>
      </Tooltip>
      <DropdownMenuContent
        align={align}
        data-testid="task-menu-content"
        className="w-max min-w-56"
        onPointerDownOutside={(e) => {
          if (e.target instanceof Node && buttonRef.current?.contains(e.target)) e.preventDefault()
        }}
      >
        <CloseTaskMenu value={() => setOpen(false)}>
          {newPanel}
          {layout}
          {controlledBy}
        </CloseTaskMenu>
        {windowAction && (
          <>
            {(newPanel || layout) && <DropdownMenuSeparator />}
            <DropdownMenuItem data-testid="task-window-action" onSelect={windowAction.onSelect}>
              <windowAction.icon className="size-4" />
              <span className="truncate">{windowAction.label}</span>
            </DropdownMenuItem>
          </>
        )}
        {taskActions && (
          <>
            {(hasPanelSection || windowAction) && <DropdownMenuSeparator />}
            {taskActions}
          </>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
