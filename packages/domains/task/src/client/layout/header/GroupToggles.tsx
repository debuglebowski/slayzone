import { useState } from 'react'
import { Columns2, Eye, EyeOff, Pencil, PanelsTopLeft, SlidersHorizontal, X } from 'lucide-react'
import type { PanelInstance } from '@slayzone/task-contracts'
import {
  Button,
  cn,
  ContextMenuItem,
  ContextMenuLabel,
  ContextMenuSeparator,
  ContextMenuSub,
  ContextMenuSubContent,
  ContextMenuSubTrigger,
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
  Input,
  PanelToggle,
  type PanelToggleMove,
  Tooltip,
  TooltipContent,
  TooltipTrigger,
  withShortcut
} from '@slayzone/ui'
import { PANEL_KINDS } from '../../panels/registry'
import { isRenderableKind, panelTabMeta } from '../panelTabMeta'
import type { LayoutGroup } from './groups'

export interface GroupTogglesProps {
  groups: readonly LayoutGroup[]
  webPanels: readonly { id: string; name: string }[]
  /** `toggles`: one icon button per group; `menu`: a Panels dropdown listing them. */
  mode: 'toggles' | 'menu'
  align: 'start' | 'end'
  onToggle: (group: LayoutGroup, active: boolean) => void
  /** The shortcut that toggles a group (it holds a kind's primary panel), if any. */
  shortcutOf: (group: LayoutGroup) => string | null
  /** Drag-reorder of the toggles (absent: not draggable). */
  onReorder?: (orderedSlotIds: string[], move: PanelToggleMove) => void
  /** Name a group (blank = named from its contents). Absent: no Rename. */
  onRename?: (slotId: string, name: string) => void
  /** Close every panel of a group. Absent: no Close. */
  onClose?: (group: LayoutGroup) => void
  /** The layout's instance `id`: a group's tabs, for its menu. */
  instanceOf: (id: string) => PanelInstance | undefined
  /** The task's artifacts (an Artifact tab is named after its file). */
  artifacts?: readonly { id: string; title: string }[]
  /** A tab's detail line under its name in the menu (its provider, its URL…), or null. */
  detailOf?: (instance: PanelInstance) => string | null
  /** A tab's settings item ("Settings…", "Cards…"), or null: it has none. */
  settingsLabelOf?: (instance: PanelInstance) => string | null
  /** Open a tab's Settings modal. */
  onOpenSettings?: (instanceId: string) => void
  /** Name a tab of a group (blank = named from what it shows). Absent: no Rename. */
  onRenameTab?: (instanceId: string, name: string) => void
  /** Close a tab of a group. Absent: no Close tab. */
  onCloseTab?: (instanceId: string) => void
  /** Give a tab of a group a group of its own. Absent: no "Move to its own group". */
  onMoveToOwnGroup?: (instanceId: string) => void
}

/** What the rename dialog names: a group (the toggle), or one tab of a group. */
type RenameTarget =
  | { type: 'group'; group: LayoutGroup }
  | { type: 'tab'; instanceId: string; name: string; placeholder: string }

function iconOf(group: LayoutGroup, webPanels: GroupTogglesProps['webPanels']) {
  return panelTabMeta(group.iconInstance, webPanels).icon
}

function iconClassOf(group: LayoutGroup): string | undefined {
  const kind = group.iconInstance.kind
  return isRenderableKind(kind) ? PANEL_KINDS[kind].iconClassName : undefined
}

/**
 * The title row's group toggles (docs/plans/panel-model.md step 9): one toggle per
 * tab group, showing or hiding the whole group in place. Its icon is the group's
 * shown panel, coloured; a hidden group is gray. Right-click: the panel's menu (its
 * name and a detail line, Settings… where it has settings, Rename, Hide, Close); a
 * group of several tabs lists them, each tab's own items in its submenu.
 */
export function GroupToggles({
  groups,
  webPanels,
  mode,
  align,
  onToggle,
  shortcutOf,
  onReorder,
  onRename,
  onClose,
  instanceOf,
  artifacts,
  detailOf,
  settingsLabelOf,
  onOpenSettings,
  onRenameTab,
  onCloseTab,
  onMoveToOwnGroup
}: GroupTogglesProps): React.JSX.Element | null {
  const [renaming, setRenaming] = useState<RenameTarget | null>(null)
  if (groups.length === 0) return null
  const bySlot = new Map(groups.map((g) => [g.slotId, g]))

  const renameDialog = (
    <Dialog
      open={renaming !== null}
      onOpenChange={(open) => {
        if (!open) setRenaming(null)
      }}
    >
      <DialogContent
        className="max-w-sm"
        data-testid={renaming?.type === 'tab' ? 'rename-tab-dialog' : 'rename-group-dialog'}
      >
        <DialogHeader>
          <DialogTitle>{renaming?.type === 'tab' ? 'Rename tab' : 'Rename group'}</DialogTitle>
        </DialogHeader>
        {renaming && (
          <form
            className="contents"
            onSubmit={(e) => {
              e.preventDefault()
              const raw = new FormData(e.currentTarget).get('name')
              const value = typeof raw === 'string' ? raw : ''
              if (renaming.type === 'group') onRename?.(renaming.group.slotId, value)
              else onRenameTab?.(renaming.instanceId, value)
              setRenaming(null)
            }}
          >
            <Input
              name="name"
              aria-label={renaming.type === 'tab' ? 'Tab name' : 'Group name'}
              autoFocus
              defaultValue={
                renaming.type === 'tab' ? renaming.name : (renaming.group.customName ?? '')
              }
              placeholder={renaming.type === 'tab' ? renaming.placeholder : renaming.group.autoName}
            />
            <DialogFooter>
              <Button type="button" variant="ghost" onClick={() => setRenaming(null)}>
                Cancel
              </Button>
              <Button type="submit">Save</Button>
            </DialogFooter>
          </form>
        )}
      </DialogContent>
    </Dialog>
  )

  if (mode === 'menu') {
    const activeCount = groups.filter((g) => g.active).length
    return (
      <DropdownMenu>
        <Tooltip>
          <TooltipTrigger asChild>
            <DropdownMenuTrigger asChild>
              <button
                type="button"
                aria-label="Panels"
                className="inline-flex h-7 items-center gap-1.5 rounded-md bg-surface-2 hover:bg-surface-3 px-2 text-xs font-medium text-muted-foreground hover:text-foreground transition-colors"
              >
                <PanelsTopLeft className="size-4" />
                {activeCount > 0 && (
                  <span className="tabular-nums text-[10px] text-muted-foreground/80">
                    {activeCount}
                  </span>
                )}
              </button>
            </DropdownMenuTrigger>
          </TooltipTrigger>
          <TooltipContent side="bottom">Panels</TooltipContent>
        </Tooltip>
        <DropdownMenuContent align={align} className="w-max min-w-48 max-w-80">
          {groups.map((g) => {
            const Icon = iconOf(g, webPanels)
            const shortcut = shortcutOf(g)
            return (
              <DropdownMenuItem
                key={g.slotId}
                onSelect={(e) => {
                  e.preventDefault()
                  onToggle(g, !g.active)
                }}
                className={cn('cursor-pointer gap-2', g.active && 'bg-accent/50')}
              >
                <Icon
                  className={cn('size-4', g.active ? iconClassOf(g) : 'text-muted-foreground')}
                />
                <span className="flex-1 truncate">{g.name}</span>
                {shortcut && (
                  <span className="text-[10px] text-muted-foreground tabular-nums">{shortcut}</span>
                )}
              </DropdownMenuItem>
            )
          })}
        </DropdownMenuContent>
      </DropdownMenu>
    )
  }

  /** The menu's head: the group's (or panel's) name, and a detail line under it. */
  const menuLabel = (name: string, detail: string | null | undefined): React.ReactNode => (
    <ContextMenuLabel className="max-w-64">
      <span className="block truncate">{name}</span>
      {detail && (
        <span className="block truncate text-xs font-normal text-muted-foreground">{detail}</span>
      )}
    </ContextMenuLabel>
  )

  const settingsItem = (instance: PanelInstance): React.ReactNode => {
    const label = onOpenSettings ? settingsLabelOf?.(instance) : null
    return (
      label && (
        <ContextMenuItem onSelect={() => onOpenSettings?.(instance.id)}>
          <SlidersHorizontal className="size-3.5" />
          {label}
        </ContextMenuItem>
      )
    )
  }

  const hideItem = (group: LayoutGroup, suffix: string): React.ReactNode => (
    <ContextMenuItem onSelect={() => onToggle(group, !group.active)}>
      {group.active ? <EyeOff className="size-3.5" /> : <Eye className="size-3.5" />}
      {(group.active ? 'Hide' : 'Show') + suffix}
    </ContextMenuItem>
  )

  const closeItem = (label: string, onSelect: () => void): React.ReactNode => (
    <>
      <ContextMenuSeparator />
      <ContextMenuItem variant="destructive" onSelect={onSelect}>
        <X className="size-3.5" />
        {label}
      </ContextMenuItem>
    </>
  )

  /** One tab of a group: a row whose submenu holds the tab's own items. */
  const tabRow = (instance: PanelInstance): React.ReactNode => {
    const meta = panelTabMeta(instance, webPanels, artifacts)
    const kind = instance.kind
    return (
      <ContextMenuSub key={instance.id}>
        <ContextMenuSubTrigger>
          <meta.icon
            className={cn(
              'size-3.5',
              isRenderableKind(kind) ? PANEL_KINDS[kind].iconClassName : undefined
            )}
          />
          <span className="truncate">{meta.label}</span>
        </ContextMenuSubTrigger>
        <ContextMenuSubContent className="min-w-44">
          {settingsItem(instance)}
          {onRenameTab && (
            <ContextMenuItem
              onSelect={() =>
                setRenaming({
                  type: 'tab',
                  instanceId: instance.id,
                  name: instance.name ?? '',
                  placeholder: panelTabMeta({ ...instance, name: undefined }, webPanels, artifacts)
                    .label
                })
              }
            >
              <Pencil className="size-3.5" />
              Rename
            </ContextMenuItem>
          )}
          {onMoveToOwnGroup && (
            <ContextMenuItem onSelect={() => onMoveToOwnGroup(instance.id)}>
              <Columns2 className="size-3.5" />
              Move to its own group
            </ContextMenuItem>
          )}
          {onCloseTab && closeItem('Close tab', () => onCloseTab(instance.id))}
        </ContextMenuSubContent>
      </ContextMenuSub>
    )
  }

  const renderContextMenu = (slotId: string): React.ReactNode => {
    const group = bySlot.get(slotId)
    if (!group) return null
    const tabs = group.instanceIds
      .map(instanceOf)
      .filter((i): i is PanelInstance => i !== undefined)
    // A group of one tab: the panel's own menu.
    if (tabs.length === 1) {
      const [instance] = tabs
      return (
        <>
          {menuLabel(group.name, detailOf?.(instance))}
          <ContextMenuSeparator />
          {settingsItem(instance)}
          {onRename && (
            <ContextMenuItem onSelect={() => setRenaming({ type: 'group', group })}>
              <Pencil className="size-3.5" />
              Rename
            </ContextMenuItem>
          )}
          {hideItem(group, '')}
          {onClose && closeItem('Close', () => onClose(group))}
        </>
      )
    }
    return (
      <>
        {menuLabel(group.name, `${tabs.length} tabs`)}
        <ContextMenuSeparator />
        {tabs.map(tabRow)}
        <ContextMenuSeparator />
        {onRename && (
          <ContextMenuItem onSelect={() => setRenaming({ type: 'group', group })}>
            <Pencil className="size-3.5" />
            Rename group
          </ContextMenuItem>
        )}
        {hideItem(group, ' group')}
        {onClose && closeItem('Close group', () => onClose(group))}
      </>
    )
  }

  return (
    <>
      <PanelToggle
        variant="icons"
        data-testid="panel-toggles"
        panels={groups.map((g) => ({
          id: g.slotId,
          icon: iconOf(g, webPanels),
          iconClassName: iconClassOf(g),
          label: g.name,
          active: g.active,
          tooltip: withShortcut(g.name, shortcutOf(g))
        }))}
        onChange={(slotId, active) => {
          const group = bySlot.get(slotId)
          if (group) onToggle(group, active)
        }}
        onReorder={onReorder}
        renderContextMenu={renderContextMenu}
      />
      {renameDialog}
    </>
  )
}
