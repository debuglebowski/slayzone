import { use, useEffect, useRef, useState } from 'react'
import { useDraggable } from '@dnd-kit/core'
import { X } from 'lucide-react'
import type { PanelInstance } from '@slayzone/task-contracts'
import { isWebPageInstance, terminalTabIdOf, webPageUrlOf } from '@slayzone/task-contracts'
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuTrigger,
  cn
} from '@slayzone/ui'
import { WebPageUrlDialog } from '../panels/kinds/WebPageUrl'
import { LayoutActionsContext, LayoutDragItemContext } from './LayoutContext'
import { hasPanelKind, useLayoutHost } from './LayoutHostContext'
import type { DragItem } from './layoutDnd'
import type { PanelGroupTabs } from './strip'

interface TabStripProps {
  group: PanelGroupTabs
  /**
   * `row`: a row of its own at the top of the shown panel's frame (like the agent's
   * session tabs). `inline`: in the shown panel's header, in place of its name.
   */
  variant: 'row' | 'inline'
}

/** A pill: the agent's session tabs (TerminalTabBar), a faint fill, the shown one bordered. */
const PILL =
  'h-7 shrink-0 min-w-0 flex items-center rounded-md border text-sm cursor-grab select-none transition-colors bg-surface-2 dark:bg-surface-2/50 hover:bg-accent/80 dark:hover:bg-accent/50'
const pillState = (shown: boolean): string =>
  shown ? 'bg-tab-active border-border text-foreground' : 'border-transparent text-muted-foreground'

/**
 * A group's tab strip: one pill per shown panel (icon, name, ×), styled like the
 * agent's session tabs, after the group's name when it has one; a split (tabs shown
 * side by side) is one pill of its tabs. It renders in the shown panel (PanelFrame),
 * or across a shown split (TabGroup). The strip is the group's drag handle as a
 * whole (drag its empty part or name to move the group); each tab drags on its own:
 * onto the middle of another pill to show it beside that one (a split, like the
 * agent's terminals), beside a pill or onto a panel to take it out again.
 * Right-click a tab for Rename / New <kind> panel / Unsplit / Split down / Split right / Hide / Close.
 */
export function TabStrip({ group, variant }: TabStripProps): React.JSX.Element {
  const { slot, runs, activeId } = group
  const dragItem = use(LayoutDragItemContext)
  const item: DragItem = { type: 'group', slotId: slot.id }
  const { setNodeRef, attributes, listeners } = useDraggable({
    id: `group:${slot.id}`,
    data: { item }
  })
  const groupDragged = dragItem?.type === 'group' && dragItem.slotId === slot.id
  return (
    <div
      ref={setNodeRef}
      {...attributes}
      {...listeners}
      role="tablist"
      aria-roledescription="tab group"
      data-tabstrip={slot.id}
      // In a header the strip drags the group, never the panel (PanelFrame).
      data-no-panel-drag={variant === 'inline' ? '' : undefined}
      className={cn(
        'flex items-center gap-1 min-w-0 overflow-x-auto scrollbar-none cursor-grab select-none',
        variant === 'row' && 'shrink-0 h-10 px-2 bg-surface-1 border-b border-border',
        groupDragged && 'opacity-40'
      )}
    >
      {slot.name && (
        <span className="shrink-0 px-1 text-xs font-medium text-muted-foreground truncate max-w-40">
          {slot.name}
        </span>
      )}
      {runs.map((run) => {
        const shown = run.some((i) => i.id === activeId)
        const tab = (instance: PanelInstance, inSplit: boolean) => (
          <PanelTab
            key={instance.id}
            instance={instance}
            selected={shown}
            inSplit={inSplit}
            canSplit={slot.tabs.length > 1}
            dimmed={dragItem?.type === 'tab' && dragItem.instanceId === instance.id}
          />
        )
        if (run.length === 1) return tab(run[0], false)
        return (
          <div
            key={run[0].id}
            data-panel-split
            className={cn(PILL, pillState(shown), 'overflow-hidden')}
          >
            {run.map((instance, i) => [
              i > 0 && (
                <span
                  key={`${instance.id}:divider`}
                  aria-hidden
                  className="w-px h-3.5 shrink-0 bg-accent"
                />
              ),
              tab(instance, true)
            ])}
          </div>
        )
      })}
    </div>
  )
}

/**
 * A tab chosen from the keyboard. Its strip re-renders in the panel it shows (each
 * shown panel holds its group's tabs), so focus follows it into that strip.
 */
let focusTabOnMount: string | null = null

interface PanelTabProps {
  instance: PanelInstance
  selected: boolean
  /** One of a split's tabs: a part of its pill (the pill draws the box). */
  inSplit: boolean
  /** The group holds another tab to split from. */
  canSplit: boolean
  dimmed: boolean
}

function PanelTab({
  instance,
  selected,
  inSplit,
  canSplit,
  dimmed
}: PanelTabProps): React.JSX.Element {
  const actions = use(LayoutActionsContext)
  const { panels, canEdit, tabNames, registry } = useLayoutHost()
  const { label, icon: Icon } = registry.tabMeta(instance, tabNames)
  const terminalTabId = terminalTabIdOf(instance)
  const terminalTab = terminalTabId
    ? tabNames.terminalTabs?.find((row) => row.id === terminalTabId)
    : undefined
  const Accessory = hasPanelKind(registry, instance.kind)
    ? registry.tabAccessories[instance.kind]
    : undefined
  const webPage = isWebPageInstance(instance)
  const [editingUrl, setEditingUrl] = useState(false)
  // Another panel like this one, as a tab of this group (the title row ⋮ → Add panel adds a column).
  const another = panels.canAddPanels ? (registry.newPanelLike?.(instance, tabNames) ?? null) : null
  const [renaming, setRenaming] = useState(false)
  // Set by the menu's Rename; the menu's close must then leave focus to the name field.
  const renameRequestedRef = useRef(false)
  const inputRef = useRef<HTMLInputElement>(null)
  const tabRef = useRef<HTMLDivElement | null>(null)
  useEffect(() => {
    if (focusTabOnMount !== instance.id) return
    focusTabOnMount = null
    tabRef.current?.focus()
  }, [instance.id])
  const item: DragItem = { type: 'tab', instanceId: instance.id }
  const { setNodeRef, attributes, listeners } = useDraggable({
    id: `tab:${instance.id}`,
    // Never disabled while renaming: that would mark the tab aria-disabled. The
    // name field stops its own pointer events instead.
    data: { item }
  })

  const commitRename = (value: string): void => {
    setRenaming(false)
    if (value.trim() !== (instance.name ?? '')) actions?.renameTab(instance.id, value)
  }

  return (
    <ContextMenu>
      <ContextMenuTrigger asChild>
        <div
          ref={(el) => {
            setNodeRef(el)
            tabRef.current = el
          }}
          {...attributes}
          {...listeners}
          role="tab"
          aria-selected={selected}
          aria-roledescription="panel tab"
          tabIndex={0}
          data-panel-tab={instance.id}
          data-testid={terminalTabId ? `terminal-tab-${terminalTabId}` : undefined}
          data-tab-main={terminalTab?.isMain}
          title={label}
          onDoubleClick={
            canEdit && terminalTab && !terminalTab.isMain
              ? () => {
                  setRenaming(true)
                  requestAnimationFrame(() => inputRef.current?.focus())
                }
              : undefined
          }
          onClick={() => actions?.activateTab(instance.id)}
          onKeyDown={(e) => {
            if (renaming) return
            if (e.key === 'Enter' || e.key === ' ') {
              e.preventDefault()
              if (!selected) focusTabOnMount = instance.id
              actions?.activateTab(instance.id)
            }
          }}
          className={cn(
            'group/tab min-w-0 max-w-48 flex items-center gap-1.5 pl-2.5 pr-1 outline-none',
            // A tab of a split is a part of its pill (the pill draws the box).
            inSplit
              ? 'h-full cursor-grab focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-ring'
              : cn(PILL, pillState(selected), 'focus-visible:ring-1 focus-visible:ring-ring'),
            dimmed && 'opacity-35'
          )}
        >
          <Icon className="size-3.5 shrink-0" />
          {renaming ? (
            <input
              ref={inputRef}
              aria-label="Tab name"
              defaultValue={instance.name ?? label}
              className="w-28 min-w-0 bg-transparent text-xs text-foreground outline-none"
              onPointerDown={(e) => e.stopPropagation()}
              onClick={(e) => e.stopPropagation()}
              onKeyDown={(e) => {
                e.stopPropagation()
                if (e.key === 'Enter') commitRename(e.currentTarget.value)
                else if (e.key === 'Escape') setRenaming(false)
              }}
              onBlur={(e) => commitRename(e.currentTarget.value)}
            />
          ) : (
            <span
              className="truncate"
              data-testid={terminalTab?.isMain ? 'agent-trigger' : undefined}
            >
              {label}
            </span>
          )}
          {Accessory && <Accessory instance={instance} selected={selected} />}
          {!registry.closeTabInMenu?.(instance) && (
            <button
              type="button"
              aria-label={`Close ${label}`}
              title="Close (⌘W)"
              onPointerDown={(e) => e.stopPropagation()}
              onClick={(e) => {
                e.stopPropagation()
                actions?.requestCloseTab(instance.id)
              }}
              className="size-4 shrink-0 grid place-items-center rounded text-muted-foreground hover:bg-accent/50 hover:text-foreground opacity-0 transition-opacity group-hover/tab:opacity-100 focus-visible:opacity-100"
            >
              <X className="size-3" />
            </button>
          )}
        </div>
      </ContextMenuTrigger>
      <ContextMenuContent
        className="w-44"
        onCloseAutoFocus={(e) => {
          if (!renameRequestedRef.current) return
          renameRequestedRef.current = false
          // The menu is gone (it traps focus while open): focus the name field now.
          e.preventDefault()
          requestAnimationFrame(() => {
            inputRef.current?.focus()
            inputRef.current?.select()
          })
        }}
      >
        <ContextMenuItem
          onSelect={() => {
            renameRequestedRef.current = true
            setRenaming(true)
          }}
        >
          Rename
        </ContextMenuItem>
        {webPage && canEdit && (
          <ContextMenuItem data-testid="panel-tab-edit-url" onSelect={() => setEditingUrl(true)}>
            Edit URL…
          </ContextMenuItem>
        )}
        {another && (
          <ContextMenuItem
            onSelect={() => panels.addPanel(another.kind, instance.id, another.settings)}
          >
            New {another.label} panel
          </ContextMenuItem>
        )}
        <ContextMenuSeparator />
        {inSplit && (
          <ContextMenuItem onSelect={() => actions?.unjoinTab(instance.id)}>
            Unsplit
          </ContextMenuItem>
        )}
        <ContextMenuItem
          disabled={!canSplit}
          onSelect={() => actions?.splitTab(instance.id, 'after')}
        >
          Split down
        </ContextMenuItem>
        <ContextMenuItem
          disabled={!canSplit}
          onSelect={() => actions?.splitTab(instance.id, 'right')}
        >
          Split right
        </ContextMenuItem>
        <ContextMenuSeparator />
        <ContextMenuItem onSelect={() => actions?.hideTab(instance.id)}>Hide</ContextMenuItem>
        <ContextMenuItem onSelect={() => actions?.requestCloseTab(instance.id)}>
          Close
        </ContextMenuItem>
      </ContextMenuContent>
      {webPage && (
        <WebPageUrlDialog
          open={editingUrl}
          url={webPageUrlOf(instance) ?? ''}
          onOpenChange={setEditingUrl}
          onSubmit={(url) => panels.updateInstanceSettings(instance.id, { url })}
        />
      )}
    </ContextMenu>
  )
}
