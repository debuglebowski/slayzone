import {
  useState,
  useRef,
  useEffect,
  useCallback,
  forwardRef,
  useImperativeHandle,
  Fragment
} from 'react'
import { Plus, X, Columns2, Grid2x2Plus, Terminal as TerminalIcon } from 'lucide-react'
import {
  cn,
  useShortcutDisplay,
  withShortcut,
  ContextMenu,
  ContextMenuTrigger,
  ContextMenuContent,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger
} from '@slayzone/ui'
import type { AgentId } from '@slayzone/terminal-contracts'
import type { TerminalTab, TerminalGroup } from '../shared/types'
import { MODE_ICONS } from './mode-icons'

interface TerminalTabBarProps {
  groups: TerminalGroup[]
  activeGroupId: string
  onGroupSelect: (groupId: string) => void
  onGroupHover?: (groupId: string | null) => void
  /** A new session tab: a terminal, or `mode` (an agent). */
  onGroupCreate: (mode?: AgentId) => void
  onGroupClose: (groupId: string) => void
  /** A new pane beside the group's last one: a terminal, or `mode` (an agent). */
  onGroupSplit: (groupId: string, mode?: AgentId) => void
  /** The agent ⊞ can add (the task's own provider); null: terminals only. */
  agentMode?: AgentId | null
  onPaneClose: (tabId: string) => void
  onPaneMove: (tabId: string, targetGroupId: string | null) => void
  onGroupRename: (tabId: string, label: string | null) => void
  terminalTitles?: Map<string, string>
  rightContent?: React.ReactNode
  /** Replaces the main tab's static label with caller-rendered content (provider
   *  dropdown trigger + flags popover trigger). Click events inside this slot
   *  are stopped from bubbling so they don't toggle group selection. */
  mainTabAccessories?: React.ReactNode
  /** Right-click context menu items for the main tab group. ContextMenuItem
   *  nodes rendered inside a Radix ContextMenuContent. */
  mainTabContextMenu?: React.ReactNode
}

import { getTabLabel, numberDuplicateLabels } from './get-tab-label'

export interface TerminalTabBarHandle {
  startRename: (tabId: string) => void
}

const DRAG_TYPE = 'application/x-slayzone-pane'

export const TerminalTabBar = forwardRef<TerminalTabBarHandle, TerminalTabBarProps>(
  function TerminalTabBar(
    {
      groups,
      activeGroupId,
      onGroupSelect,
      onGroupHover,
      onGroupCreate,
      agentMode = null,
      onGroupClose,
      onGroupSplit,
      onPaneClose,
      onPaneMove,
      onGroupRename,
      terminalTitles,
      rightContent,
      mainTabAccessories,
      mainTabContextMenu
    }: TerminalTabBarProps,
    ref: React.Ref<TerminalTabBarHandle>
  ) {
    const terminalSplitShortcut = useShortcutDisplay('terminal-split')
    const newGroupShortcut = useShortcutDisplay('terminal-new-group')
    const [editingTabId, setEditingTabId] = useState<string | null>(null)
    const [editValue, setEditValue] = useState('')
    const [dragOverGroupId, setDragOverGroupId] = useState<string | null>(null)
    const [dragOverNewGroup, setDragOverNewGroup] = useState(false)
    const [draggingTabId, setDraggingTabId] = useState<string | null>(null)
    const inputRef = useRef<HTMLInputElement>(null)

    useImperativeHandle(ref, () => ({
      startRename: (tabId: string) => {
        const tab = groups.flatMap((g) => g.tabs).find((t) => t.id === tabId)
        if (!tab || tab.isMain) return
        setEditingTabId(tabId)
        setEditValue(tab.label || '')
      }
    }))

    useEffect(() => {
      if (editingTabId && inputRef.current) {
        inputRef.current.focus()
        inputRef.current.select()
      }
    }, [editingTabId])

    const handleDoubleClick = (tab: TerminalTab) => {
      if (tab.isMain) return
      setEditingTabId(tab.id)
      setEditValue(tab.label || '')
    }

    const handleRenameSubmit = (tabId: string) => {
      onGroupRename(tabId, editValue.trim() || null)
      setEditingTabId(null)
    }

    // Drag handlers for panes
    const handleDragStart = useCallback((e: React.DragEvent, tab: TerminalTab) => {
      e.dataTransfer.setData(
        DRAG_TYPE,
        JSON.stringify({ tabId: tab.id, sourceGroupId: tab.groupId })
      )
      e.dataTransfer.effectAllowed = 'move'
      setDraggingTabId(tab.id)
    }, [])

    const handleDragEnd = useCallback(() => {
      setDraggingTabId(null)
      setDragOverGroupId(null)
      setDragOverNewGroup(false)
    }, [])

    const handleGroupDragOver = useCallback((e: React.DragEvent, groupId: string) => {
      if (!e.dataTransfer.types.includes(DRAG_TYPE)) return
      e.preventDefault()
      e.dataTransfer.dropEffect = 'move'
      setDragOverGroupId(groupId)
      setDragOverNewGroup(false)
    }, [])

    const handleGroupDragLeave = useCallback(() => {
      setDragOverGroupId(null)
    }, [])

    const handleGroupDrop = useCallback(
      (e: React.DragEvent, targetGroupId: string) => {
        e.preventDefault()
        const raw = e.dataTransfer.getData(DRAG_TYPE)
        if (!raw) return
        const { tabId, sourceGroupId } = JSON.parse(raw) as { tabId: string; sourceGroupId: string }
        setDragOverGroupId(null)
        setDraggingTabId(null)
        if (sourceGroupId === targetGroupId) return // already in this group
        onPaneMove(tabId, targetGroupId)
      },
      [onPaneMove]
    )

    // Drop zone for creating a new group
    const handleNewGroupDragOver = useCallback((e: React.DragEvent) => {
      if (!e.dataTransfer.types.includes(DRAG_TYPE)) return
      e.preventDefault()
      e.dataTransfer.dropEffect = 'move'
      setDragOverNewGroup(true)
      setDragOverGroupId(null)
    }, [])

    const handleNewGroupDragLeave = useCallback(() => {
      setDragOverNewGroup(false)
    }, [])

    const handleNewGroupDrop = useCallback(
      (e: React.DragEvent) => {
        e.preventDefault()
        const raw = e.dataTransfer.getData(DRAG_TYPE)
        if (!raw) return
        const { tabId } = JSON.parse(raw) as { tabId: string }
        setDragOverNewGroup(false)
        setDraggingTabId(null)
        onPaneMove(tabId, null) // null = new standalone group
      },
      [onPaneMove]
    )

    // Pre-compute numbered labels for duplicate disambiguation
    const rawLabels = new Map<string, string>()
    for (const group of groups) {
      for (const tab of group.tabs) {
        rawLabels.set(tab.id, getTabLabel(tab, terminalTitles?.get(tab.id)))
      }
    }
    const displayLabels = numberDuplicateLabels(rawLabels)

    return (
      <div
        data-testid="terminal-tabbar"
        data-panel-header
        className="flex items-center h-10 px-2 bg-surface-1 border-b border-border"
      >
        <div className="flex items-center gap-1 min-w-0 overflow-x-auto scrollbar-hide">
          {groups.map((group) => {
            const isActive = group.id === activeGroupId
            const isSinglePane = group.tabs.length === 1
            const isDragOver = dragOverGroupId === group.id

            return (
              <Fragment key={group.id}>
                {(() => {
                  const tabBody = (
                    <div
                      data-testid={`terminal-tab-${group.id}`}
                      data-tab-id={group.id}
                      data-tab-main={group.isMain ? 'true' : 'false'}
                      data-tab-active={isActive ? 'true' : 'false'}
                      onPointerEnter={(event) => {
                        if (event.pointerType === 'mouse') onGroupHover?.(group.id)
                      }}
                      onPointerLeave={() => onGroupHover?.(null)}
                      className={cn(
                        'group flex items-center h-7 rounded-md cursor-pointer transition-all select-none shrink-0',
                        'bg-surface-2 dark:bg-surface-2/50 hover:bg-accent/80 dark:hover:bg-accent/50',
                        isActive
                          ? 'bg-tab-active border border-border'
                          : 'text-muted-foreground dark:text-muted-foreground',
                        isDragOver && 'bg-tab-active shadow-[inset_0_-2px_0_0_var(--border)]'
                      )}
                      onClick={(e) => {
                        onGroupSelect(group.id)
                        if (group.isMain && mainTabContextMenu) {
                          const target = e.currentTarget
                          const rect = target.getBoundingClientRect()
                          target.dispatchEvent(
                            new MouseEvent('contextmenu', {
                              bubbles: true,
                              cancelable: true,
                              view: window,
                              clientX: rect.left,
                              clientY: rect.bottom
                            })
                          )
                        }
                      }}
                      onDragOver={(e) => handleGroupDragOver(e, group.id)}
                      onDragLeave={handleGroupDragLeave}
                      onDrop={(e) => handleGroupDrop(e, group.id)}
                    >
                      {group.tabs.map((tab, i) => {
                        const Icon = MODE_ICONS[tab.mode] ?? TerminalIcon
                        const isEditing = editingTabId === tab.id
                        const isDragging = draggingTabId === tab.id
                        return (
                          <div
                            key={tab.id}
                            className={cn('flex items-center', isDragging && 'opacity-50')}
                          >
                            {i > 0 && (
                              <div className="w-px h-3.5 bg-accent dark:bg-accent shrink-0" />
                            )}
                            <div
                              draggable
                              className="flex items-center gap-1.5 px-2.5 cursor-grab active:cursor-grabbing"
                              onDragStart={(e) => handleDragStart(e, tab)}
                              onDragEnd={handleDragEnd}
                              onDoubleClick={(e) => {
                                e.stopPropagation()
                                handleDoubleClick(tab)
                              }}
                            >
                              <Icon className="size-3.5 shrink-0" />
                              {isEditing ? (
                                <input
                                  ref={inputRef}
                                  value={editValue}
                                  onChange={(e) => setEditValue(e.target.value)}
                                  onBlur={() => handleRenameSubmit(tab.id)}
                                  onKeyDown={(e) => {
                                    if (e.key === 'Enter') handleRenameSubmit(tab.id)
                                    if (e.key === 'Escape') setEditingTabId(null)
                                  }}
                                  className="w-20 bg-transparent border-none outline-none text-xs"
                                  onClick={(e) => e.stopPropagation()}
                                />
                              ) : tab.isMain && mainTabAccessories ? (
                                mainTabAccessories
                              ) : (
                                <span className="truncate text-sm">
                                  {displayLabels.get(tab.id)}
                                </span>
                              )}
                              {!tab.isMain && (
                                <button
                                  data-testid={`terminal-pane-close-${tab.id}`}
                                  className="h-4 w-4 rounded hover:bg-accent/50 dark:hover:bg-accent/50 flex items-center justify-center opacity-0 group-hover:opacity-100 transition-opacity"
                                  onClick={(e) => {
                                    e.stopPropagation()
                                    if (isSinglePane) {
                                      onGroupClose(group.id)
                                    } else {
                                      onPaneClose(tab.id)
                                    }
                                  }}
                                >
                                  <X className="size-3" />
                                </button>
                              )}
                            </div>
                          </div>
                        )
                      })}
                    </div>
                  )
                  return group.isMain && mainTabContextMenu ? (
                    <ContextMenu>
                      <ContextMenuTrigger asChild>{tabBody}</ContextMenuTrigger>
                      <ContextMenuContent>{mainTabContextMenu}</ContextMenuContent>
                    </ContextMenu>
                  ) : (
                    tabBody
                  )
                })()}
              </Fragment>
            )
          })}
          {/* Drop zone for creating a new standalone group */}
          <div
            className={cn(
              'flex items-center justify-center h-7 w-7 rounded-md shrink-0 transition-colors',
              dragOverNewGroup
                ? 'bg-tab-active text-foreground shadow-[inset_0_-2px_0_0_var(--border)]'
                : 'text-muted-foreground hover:text-foreground hover:bg-accent/50 dark:text-muted-foreground dark:hover:text-foreground dark:hover:bg-surface-2/50'
            )}
            onDragOver={handleNewGroupDragOver}
            onDragLeave={handleNewGroupDragLeave}
            onDrop={handleNewGroupDrop}
          >
            <TerminalSessionMenu
              agentMode={agentMode}
              splitShortcut={terminalSplitShortcut}
              tabShortcut={newGroupShortcut}
              onSplit={(mode) => onGroupSplit(activeGroupId, mode)}
              onTab={(mode) => onGroupCreate(mode)}
            >
              <button
                data-testid="terminal-tab-add"
                className="h-full w-full flex items-center justify-center rounded-md data-[state=open]:bg-accent/50 data-[state=open]:text-foreground"
                title="New session"
              >
                <Grid2x2Plus className="size-4" />
              </button>
            </TerminalSessionMenu>
          </div>
        </div>
        {rightContent && (
          <div className="ml-auto flex items-center shrink-0 pl-2">{rightContent}</div>
        )}
      </div>
    )
  }
)

/**
 * The tab bar's ⊞ menu: a row per kind (a terminal; an agent, the task's own
 * provider), each with Split (a pane beside the shown session) and Tab (a new
 * session tab). Without an agent to offer it lists only the terminal.
 */
export function TerminalSessionMenu({
  agentMode,
  splitShortcut,
  tabShortcut,
  onSplit,
  onTab,
  children
}: {
  agentMode: AgentId | null
  splitShortcut: string | null
  tabShortcut: string | null
  onSplit: (mode?: AgentId) => void
  onTab: (mode?: AgentId) => void
  children: React.ReactNode
}): React.JSX.Element {
  const AgentIcon = (agentMode && MODE_ICONS[agentMode]) || TerminalIcon
  const kinds = [
    {
      id: 'terminal',
      label: 'Terminal',
      Icon: TerminalIcon,
      mode: undefined,
      splitShortcut,
      tabShortcut
    },
    ...(agentMode
      ? [
          {
            id: 'agent',
            label: 'Agent',
            Icon: AgentIcon,
            mode: agentMode,
            splitShortcut: null,
            tabShortcut: null
          }
        ]
      : [])
  ]
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>{children}</DropdownMenuTrigger>
      <DropdownMenuContent align="start">
        {kinds.map((kind, i) => (
          <Fragment key={kind.id}>
            {i > 0 && <DropdownMenuSeparator />}
            <div
              role="group"
              aria-label={kind.label}
              className="col-span-full flex items-center gap-2 py-1 pl-2 pr-0.5 text-sm"
            >
              <kind.Icon className="size-4 shrink-0 text-muted-foreground" />
              <span className="flex-1 pr-6">{kind.label}</span>
              <SessionAction
                testId={`terminal-split-${kind.id}`}
                Icon={Columns2}
                label="Split"
                title={withShortcut(`Split with ${kind.id}`, kind.splitShortcut)}
                onSelect={() => onSplit(kind.mode)}
              />
              <SessionAction
                testId={`terminal-new-${kind.id}`}
                Icon={Plus}
                label="Tab"
                title={withShortcut(`New ${kind.id} tab`, kind.tabShortcut)}
                onSelect={() => onTab(kind.mode)}
              />
            </div>
          </Fragment>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

/** A row's Split or Tab: an outlined button, a menu item (arrow keys reach it). */
function SessionAction({
  testId,
  Icon,
  label,
  title,
  onSelect
}: {
  testId: string
  Icon: React.ComponentType<{ className?: string }>
  label: string
  title: string
  onSelect: () => void
}): React.JSX.Element {
  return (
    <DropdownMenuItem
      data-testid={testId}
      title={title}
      onSelect={onSelect}
      className="col-auto inline-flex h-7 gap-1 rounded-md border border-border px-2 py-0 text-xs font-medium text-muted-foreground"
    >
      <Icon className="size-3.5" />
      {label}
    </DropdownMenuItem>
  )
}
