import type { ComponentType, ReactNode } from 'react'
import { Check } from 'lucide-react'
import {
  DropdownMenuItem,
  DropdownMenuShortcut,
  PinToggle as UiPinToggle,
  PinnedButtonMenu as UiPinnedButtonMenu,
  cn
} from '@slayzone/ui'
import { useTabStore } from '@slayzone/tabs-state'

/**
 * One entry of the tree toolbar's More menu. Every entry renders as a menu row; a
 * pinnable one (the default) can also be pinned to the footer row as a button
 * (`sidebarFooterPins`, by `id`). Entries sharing a `section` sit together; a separator
 * goes between sections.
 */
export type SidebarMenuEntry = SidebarMenuAction | SidebarMenuCustom

interface SidebarMenuEntryBase {
  /** Stable: persisted in `sidebarFooterPins`. */
  id: string
  section: string
  /** Default true. */
  pinnable?: boolean
}

/** A plain action or toggle: the toolbar draws both its menu row and its footer button. */
export interface SidebarMenuAction extends SidebarMenuEntryBase {
  kind?: 'action'
  label: string
  icon: ComponentType<{ className?: string }>
  onSelect: () => void
  /** Leave the menu open after selecting (toggles whose state shows in the row). */
  keepOpen?: boolean
  /** A toggle's state: a check in the menu, a pressed footer button. */
  checked?: boolean
  /** Its page is the one shown: the footer button is current and shows its label. */
  current?: boolean
  /** Shown as a pill in the menu and a badge on the footer button. */
  count?: number
  shortcut?: string | null
  disabled?: boolean
  className?: string
  /** Wraps the pinned footer button (a host's decoration of it, e.g. a nudge popover). */
  decorateButton?: (button: ReactNode) => ReactNode
}

/**
 * An entry that opens something of its own (a submenu, a popover). It draws both
 * itself; its menu row places its own `PinToggle` when pinnable.
 */
export interface SidebarMenuCustom extends SidebarMenuEntryBase {
  kind: 'custom'
  label: string
  menuItem: () => ReactNode
  /** The footer button (a trigger of its own popup). */
  button: () => ReactNode
}

/** The pin toggle of a More-menu row: pins it to the sidebar footer. */
export function PinToggle({
  id,
  label,
  className
}: {
  id: string
  label: string
  className?: string
}): React.JSX.Element {
  const pinned = useTabStore((s) => s.sidebarFooterPins.includes(id))
  return (
    <UiPinToggle
      pinned={pinned}
      onToggle={() => useTabStore.getState().toggleSidebarFooterPin(id)}
      label={label}
      place="footer"
      className={className}
    />
  )
}

/** An action entry's menu row. */
export function MenuActionItem({ entry }: { entry: SidebarMenuAction }): React.JSX.Element {
  const Icon = entry.icon
  return (
    <DropdownMenuItem
      className={entry.className}
      disabled={entry.disabled}
      onSelect={(e) => {
        if (entry.keepOpen) e.preventDefault()
        entry.onSelect()
      }}
    >
      <Icon className={cn('size-4', entry.className && 'text-current')} />
      <span className="flex items-center gap-2">
        <span>{entry.label}</span>
        {entry.count != null && entry.count > 0 && <Count n={entry.count} />}
      </span>
      {entry.checked ? (
        <Check className="col-start-3 size-4" />
      ) : entry.shortcut ? (
        <DropdownMenuShortcut>{entry.shortcut}</DropdownMenuShortcut>
      ) : null}
      {entry.pinnable !== false && <PinToggle id={entry.id} label={entry.label} />}
    </DropdownMenuItem>
  )
}

/** Right-click on a pinned footer button: unpin it. */
export function PinnedButtonMenu({
  id,
  children
}: {
  id: string
  children: ReactNode
}): React.JSX.Element {
  return (
    <UiPinnedButtonMenu
      onUnpin={() => useTabStore.getState().toggleSidebarFooterPin(id)}
      place="footer"
    >
      {children}
    </UiPinnedButtonMenu>
  )
}

export function Count({ n }: { n: number }): React.JSX.Element {
  return (
    <span className="inline-flex items-center justify-center min-w-5 h-5 px-1.5 rounded-full bg-foreground text-background text-[10px] font-medium tabular-nums">
      {n}
    </span>
  )
}
