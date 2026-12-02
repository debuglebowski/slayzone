import type * as React from 'react'
import {
  ContextMenuCheckboxItem,
  ContextMenuItem,
  ContextMenuLabel,
  ContextMenuRadioGroup,
  ContextMenuRadioItem,
  ContextMenuSeparator,
  ContextMenuSub,
  ContextMenuSubContent,
  ContextMenuSubTrigger
} from './context-menu'
import {
  DropdownMenuCheckboxItem,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuPortal,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger
} from './dropdown-menu'

/**
 * A menu's parts, whichever menu holds them: one set of items renders in a right-click
 * context menu and in a ⋮ dropdown alike (the task's actions: a card's context menu,
 * the task page's ⋮ menu). Both primitives share Radix's menu props and the same grid.
 */
export interface MenuKit {
  Item: React.ComponentType<React.ComponentProps<typeof DropdownMenuItem>>
  CheckboxItem: React.ComponentType<React.ComponentProps<typeof DropdownMenuCheckboxItem>>
  RadioGroup: React.ComponentType<React.ComponentProps<typeof DropdownMenuRadioGroup>>
  RadioItem: React.ComponentType<React.ComponentProps<typeof DropdownMenuRadioItem>>
  Label: React.ComponentType<React.ComponentProps<typeof DropdownMenuLabel>>
  Separator: React.ComponentType<React.ComponentProps<typeof DropdownMenuSeparator>>
  Sub: React.ComponentType<React.ComponentProps<typeof DropdownMenuSub>>
  SubTrigger: React.ComponentType<React.ComponentProps<typeof DropdownMenuSubTrigger>>
  SubContent: React.ComponentType<React.ComponentProps<typeof DropdownMenuSubContent>>
}

export const contextMenuKit: MenuKit = {
  Item: ContextMenuItem,
  CheckboxItem: ContextMenuCheckboxItem,
  RadioGroup: ContextMenuRadioGroup,
  RadioItem: ContextMenuRadioItem,
  Label: ContextMenuLabel,
  Separator: ContextMenuSeparator,
  Sub: ContextMenuSub,
  SubTrigger: ContextMenuSubTrigger,
  SubContent: ContextMenuSubContent
}

/** A dropdown's submenu portals out, so the menu's own scroll box never clips it. */
function PortaledDropdownSubContent(
  props: React.ComponentProps<typeof DropdownMenuSubContent>
): React.JSX.Element {
  return (
    <DropdownMenuPortal>
      <DropdownMenuSubContent {...props} />
    </DropdownMenuPortal>
  )
}

export const dropdownMenuKit: MenuKit = {
  Item: DropdownMenuItem,
  CheckboxItem: DropdownMenuCheckboxItem,
  RadioGroup: DropdownMenuRadioGroup,
  RadioItem: DropdownMenuRadioItem,
  Label: DropdownMenuLabel,
  Separator: DropdownMenuSeparator,
  Sub: DropdownMenuSub,
  SubTrigger: DropdownMenuSubTrigger,
  SubContent: PortaledDropdownSubContent
}
