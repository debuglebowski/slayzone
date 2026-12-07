import { createContext, use, type ComponentType, type ReactNode } from 'react'
import { Columns2, EyeOff, MoreHorizontal, Pencil, Plus, X } from 'lucide-react'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuShortcut,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger
} from './dropdown-menu'
import { IconButton } from './icon-button'
import { cn } from './utils'

/**
 * A task panel's ⋯ menu (the panel's own settings, then the panel's items): what
 * every panel header shows at its far right. The panel frame (task domain) provides
 * the model; each header renders it in its own menu, its own items first.
 */

/** A panel that Split beside / New tab can add (the Add panel picker's choices). */
export interface PanelMenuChoice {
  key: string
  label: string
  icon: ComponentType<{ className?: string }>
  iconClassName?: string
  /** A submenu (Git ▸, Artifacts ▸, Settings ▸): its whole, then one part each. */
  submenu?: { all: PanelMenuChoice; picks: PanelMenuChoice[] }
}

export interface PanelMenuModel {
  /** The picker's sections, in order. */
  sections: readonly { label: string; choices: readonly PanelMenuChoice[] }[]
  /** Show `choice` beside this panel, in its pill (a split). */
  splitBeside: (choice: PanelMenuChoice) => void
  /** Add `choice` as a new tab of this panel's group. */
  addTab: (choice: PanelMenuChoice) => void
  rename: () => void
  hide: () => void
  close: () => void
  /** The Close shortcut, for its hint. */
  closeShortcut?: string | null
}

export const PanelMenuContext = createContext<PanelMenuModel | null>(null)

/** The enclosing panel's menu model; null outside a task panel (or where it may not change). */
export function usePanelMenu(): PanelMenuModel | null {
  return use(PanelMenuContext)
}

function ChoiceItems({
  choices,
  onPick,
  testIdPrefix
}: {
  choices: readonly PanelMenuChoice[]
  onPick: (choice: PanelMenuChoice) => void
  testIdPrefix: string
}): ReactNode {
  return choices.map((c) => {
    const icon = <c.icon className={cn('size-4', c.iconClassName)} />
    if (c.submenu) {
      const { all, picks } = c.submenu
      return (
        <DropdownMenuSub key={c.key}>
          <DropdownMenuSubTrigger data-testid={`${testIdPrefix}-${c.key}`}>
            {icon}
            <span className="truncate">{c.label}</span>
          </DropdownMenuSubTrigger>
          <DropdownMenuSubContent className="w-max min-w-48 max-w-80 max-h-80 overflow-y-auto">
            {[all, ...picks].map((p) => (
              <ChoiceItemWithSeparator
                key={p.key}
                choice={p}
                after={p === all}
                onPick={onPick}
                testIdPrefix={testIdPrefix}
              />
            ))}
          </DropdownMenuSubContent>
        </DropdownMenuSub>
      )
    }
    return (
      <DropdownMenuItem
        key={c.key}
        data-testid={`${testIdPrefix}-${c.key}`}
        onSelect={() => onPick(c)}
      >
        {icon}
        <span className="truncate">{c.label}</span>
      </DropdownMenuItem>
    )
  })
}

function ChoiceItemWithSeparator({
  choice,
  after,
  onPick,
  testIdPrefix
}: {
  choice: PanelMenuChoice
  after: boolean
  onPick: (choice: PanelMenuChoice) => void
  testIdPrefix: string
}): ReactNode {
  return (
    <>
      <DropdownMenuItem
        data-testid={`${testIdPrefix}-${choice.key}`}
        onSelect={() => onPick(choice)}
      >
        <choice.icon className={cn('size-4', choice.iconClassName)} />
        <span className="truncate">{choice.label}</span>
      </DropdownMenuItem>
      {after && <DropdownMenuSeparator />}
    </>
  )
}

function Picker({
  title,
  model,
  onPick,
  testIdPrefix
}: {
  title: string
  model: PanelMenuModel
  onPick: (choice: PanelMenuChoice) => void
  testIdPrefix: string
}): ReactNode {
  return (
    <DropdownMenuSubContent className="w-max min-w-56 max-w-80">
      <DropdownMenuLabel className="text-xs font-normal text-muted-foreground">
        {title}
      </DropdownMenuLabel>
      {model.sections.map((section, i) => (
        <div key={section.label} role="group" aria-label={section.label} className="contents">
          {i > 0 && <DropdownMenuSeparator />}
          <DropdownMenuLabel className="text-xs font-normal text-muted-foreground">
            {section.label}
          </DropdownMenuLabel>
          <ChoiceItems choices={section.choices} onPick={onPick} testIdPrefix={testIdPrefix} />
        </div>
      ))}
    </DropdownMenuSubContent>
  )
}

/**
 * The panel's own items, for the bottom of a header's ⋯ DropdownMenu: Split beside ▸,
 * New tab ▸, Rename panel, Hide panel, Close panel. Nothing outside a task panel.
 */
export function PanelMenuItems({ separator = true }: { separator?: boolean }): ReactNode {
  const model = usePanelMenu()
  if (!model) return null
  return (
    <>
      {separator && <DropdownMenuSeparator />}
      <DropdownMenuSub>
        <DropdownMenuSubTrigger data-testid="panel-menu-split">
          <Columns2 className="size-4" />
          Split beside
        </DropdownMenuSubTrigger>
        <Picker
          title="Beside this panel"
          model={model}
          onPick={model.splitBeside}
          testIdPrefix="panel-split"
        />
      </DropdownMenuSub>
      <DropdownMenuSub>
        <DropdownMenuSubTrigger data-testid="panel-menu-new-tab">
          <Plus className="size-4" />
          New tab
        </DropdownMenuSubTrigger>
        <Picker
          title="New tab in this group"
          model={model}
          onPick={model.addTab}
          testIdPrefix="panel-tab"
        />
      </DropdownMenuSub>
      <DropdownMenuSeparator />
      <DropdownMenuItem data-testid="panel-menu-rename" onSelect={model.rename}>
        <Pencil className="size-4" />
        Rename panel
      </DropdownMenuItem>
      <DropdownMenuItem data-testid="panel-menu-hide" onSelect={model.hide}>
        <EyeOff className="size-4" />
        Hide panel
      </DropdownMenuItem>
      <DropdownMenuSeparator />
      <DropdownMenuItem data-testid="panel-menu-close" variant="destructive" onSelect={model.close}>
        <X className="size-4" />
        Close panel
        {model.closeShortcut && <DropdownMenuShortcut>{model.closeShortcut}</DropdownMenuShortcut>}
      </DropdownMenuItem>
    </>
  )
}

/**
 * A header's ⋯ (the agent's own menu button): its own items (`children`) first, then
 * the panel's. Nothing outside a task panel when it has no items of its own.
 */
export function PanelMenuButton({
  children,
  className,
  contentClassName
}: {
  children?: ReactNode
  className?: string
  /** The menu's own classes (a wider grid for pin toggles). */
  contentClassName?: string
}): React.JSX.Element | null {
  const model = usePanelMenu()
  if (!model && !children) return null
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <IconButton
          data-testid="panel-menu"
          variant="ghost"
          aria-label="Panel menu"
          className={cn('size-7 shrink-0', className)}
        >
          <MoreHorizontal className="size-3.5" />
        </IconButton>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className={cn('w-max min-w-60', contentClassName)}>
        {children}
        <PanelMenuItems separator={!!children} />
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
