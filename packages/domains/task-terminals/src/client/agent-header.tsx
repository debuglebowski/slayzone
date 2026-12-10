import { Fragment, type ComponentType, type ReactNode } from 'react'
import { Check, MoreHorizontal } from 'lucide-react'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuShortcut,
  DropdownMenuTrigger,
  HorizontalSortable,
  IconButton,
  PanelMenuItems,
  PinToggle,
  PinnedButtonMenu,
  Tooltip,
  TooltipContent,
  TooltipTrigger,
  cn,
  useHorizontalSortableItem,
  usePanelMenu
} from '@slayzone/ui'

/**
 * The agent panel's items: every one is a row of the panel header's ⋯ menu, and a
 * pinned one also shows on the header as a button, in pin order, reordered by
 * dragging. The pins are one list for every agent panel; the host keeps them
 * (`AgentHeaderPins`).
 */

/** The ⋯ menu's groups, in order. */
const SECTIONS = ['view', 'run', 'inject', 'session', 'recover', 'diagnose'] as const
export type AgentHeaderSection = (typeof SECTIONS)[number]

export interface AgentHeaderItem {
  /** Stable: persisted in the pins. */
  id: string
  /** The ⋯ menu's group it is listed in. */
  section: AgentHeaderSection
  label: string
  icon: ComponentType<{ className?: string }>
  onSelect?: () => void
  disabled?: boolean
  /** The header button's tooltip while `disabled`; default its usual tooltip. */
  disabledReason?: ReactNode
  /** A toggle's state: a check in the menu, a pressed header button. */
  checked?: boolean
  shortcut?: string | null
  /** The header button's tooltip; default `label`. */
  tooltip?: ReactNode
  /** The header button's accessible name; default `label`. */
  ariaLabel?: string
  /** The header button's test id. */
  testId?: string
  /** The menu row's test id; default `agent-menu-<id>`. */
  menuTestId?: string
  /** The header button's variant; default ghost. */
  buttonVariant?: 'ghost' | 'default'
  /** Listed in the menu, but not drawn on the header right now. */
  headerHidden?: boolean
  /** The item draws its own header part (a popover trigger). */
  header?: () => ReactNode
  /** The item draws its own menu row; it places the `pin` toggle it is given. */
  menuRow?: (pin: ReactNode) => ReactNode
}

/** The pinned item ids, in header order, and how to change them. */
export interface AgentHeaderPins {
  pins: string[]
  toggle: (id: string) => void
  move: (id: string, overId: string) => void
}

/** The ⋯ menu's grid: icon, label, check/shortcut, chevron, pin. */
export const AGENT_MENU_CONTENT_CLASS = 'w-max min-w-60 grid-cols-[auto_1fr_auto_auto_auto]'

/**
 * A disabled row dims its icon, label and hint, not its pin: what is pinned stays
 * readable, and pinning works while the item is unavailable.
 */
const MENU_ROW_CLASS = 'data-[disabled]:opacity-100 data-[disabled]:*:not-[[data-pin]]:opacity-50'

function AgentPinToggle({
  id,
  label,
  pins
}: {
  id: string
  label: string
  pins: AgentHeaderPins
}): React.JSX.Element {
  return (
    <PinToggle
      pinned={pins.pins.includes(id)}
      onToggle={() => pins.toggle(id)}
      label={label}
      place="header"
    />
  )
}

/** The items as ⋯ menu rows, grouped by section. */
function AgentMenuRows({
  items,
  pins
}: {
  items: AgentHeaderItem[]
  pins: AgentHeaderPins | undefined
}): ReactNode {
  let first = true
  return SECTIONS.map((section) => {
    const rows = items.filter((item) => item.section === section)
    if (rows.length === 0) return null
    const separator = !first
    first = false
    return (
      <Fragment key={section}>
        {separator && <DropdownMenuSeparator />}
        {rows.map((item) => (
          <AgentMenuRow key={item.id} item={item} pins={pins} />
        ))}
      </Fragment>
    )
  })
}

function AgentMenuRow({
  item,
  pins
}: {
  item: AgentHeaderItem
  pins: AgentHeaderPins | undefined
}): ReactNode {
  const pin = pins ? <AgentPinToggle id={item.id} label={item.label} pins={pins} /> : null
  if (item.menuRow) return item.menuRow(pin)
  const Icon = item.icon
  return (
    <DropdownMenuItem
      data-testid={item.menuTestId ?? `agent-menu-${item.id}`}
      className={MENU_ROW_CLASS}
      disabled={item.disabled}
      onSelect={() => item.onSelect?.()}
    >
      <Icon className="size-4" />
      <span>{item.label}</span>
      {item.checked ? (
        <Check className="col-start-3 size-4" />
      ) : item.shortcut ? (
        <DropdownMenuShortcut>{item.shortcut}</DropdownMenuShortcut>
      ) : null}
      {pin}
    </DropdownMenuItem>
  )
}

/** One header item as its button (a pin on the header, or a host header’s own). */
export function AgentHeaderButton({ item }: { item: AgentHeaderItem }): React.JSX.Element {
  const Icon = item.icon
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        {/* A span: a disabled button gets no pointer events, the tooltip still should. */}
        <span className="inline-flex">
          <IconButton
            data-testid={item.testId}
            variant={item.buttonVariant ?? 'ghost'}
            className="size-7"
            aria-label={item.ariaLabel ?? item.label}
            aria-pressed={item.checked === undefined ? undefined : item.checked}
            disabled={item.disabled}
            onClick={() => item.onSelect?.()}
          >
            <Icon className="size-3.5" />
          </IconButton>
        </span>
      </TooltipTrigger>
      <TooltipContent side="bottom">
        {item.disabled && item.disabledReason ? item.disabledReason : (item.tooltip ?? item.label)}
      </TooltipContent>
    </Tooltip>
  )
}

function SortableHeaderItem({
  id,
  children
}: {
  id: string
  children: ReactNode
}): React.JSX.Element {
  // Capture: a pinned button may cancel its pointerdown (a popover trigger).
  const { ref, handlers, style, isDragging } = useHorizontalSortableItem(id, { capture: true })
  return (
    <div
      ref={ref}
      {...handlers}
      data-agent-header-pin={id}
      style={style}
      className={cn('flex shrink-0 items-center', isDragging && 'relative z-10 cursor-grabbing')}
    >
      {children}
    </div>
  )
}

/** The pinned items on the header, in pin order, reordered by dragging. */
function AgentPinnedItems({
  items,
  pins
}: {
  items: AgentHeaderItem[]
  pins: AgentHeaderPins
}): React.JSX.Element {
  const byId = new Map(items.map((i) => [i.id, i]))
  const shown = pins.pins.filter((id) => {
    const item = byId.get(id)
    return item !== undefined && !item.headerHidden
  })
  return (
    <HorizontalSortable ids={shown} onMove={pins.move}>
      {shown.map((id) => {
        const item = byId.get(id) as AgentHeaderItem
        return (
          <SortableHeaderItem key={id} id={id}>
            <PinnedButtonMenu place="header" onUnpin={() => pins.toggle(id)}>
              {item.header ? item.header() : <AgentHeaderButton item={item} />}
            </PinnedButtonMenu>
          </SortableHeaderItem>
        )
      })}
    </HorizontalSortable>
  )
}

/**
 * The right end of an agent panel's header: the pinned items, `beforeMenu` (the host's
 * own controls), then ⋯ — every item, then the panel's own items.
 */
export function AgentHeaderBar({
  items,
  pins,
  beforeMenu,
  menuTestId = 'panel-menu'
}: {
  items: AgentHeaderItem[]
  /** Without pins nothing is pinned, and the menu offers no pin toggles. */
  pins?: AgentHeaderPins
  beforeMenu?: ReactNode
  menuTestId?: string
}): React.JSX.Element {
  const panelMenu = usePanelMenu()
  return (
    <div className="flex items-center gap-2">
      {pins && <AgentPinnedItems items={items} pins={pins} />}
      {beforeMenu}
      {(items.length > 0 || panelMenu) && (
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <IconButton
              data-testid={menuTestId}
              variant="ghost"
              aria-label="Panel menu"
              className="size-7 shrink-0"
            >
              <MoreHorizontal className="size-3.5" />
            </IconButton>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className={AGENT_MENU_CONTENT_CLASS}>
            <AgentMenuRows items={items} pins={pins} />
            <PanelMenuItems separator={items.length > 0} />
          </DropdownMenuContent>
        </DropdownMenu>
      )}
    </div>
  )
}
