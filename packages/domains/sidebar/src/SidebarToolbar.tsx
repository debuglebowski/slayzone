import { Fragment, type ReactNode } from 'react'
import {
  BarChart3,
  Check,
  ChevronsDownUp,
  ChevronsUpDown,
  CirclePlus,
  Eye,
  EyeOff,
  FolderPlus,
  Handshake,
  Keyboard,
  Megaphone,
  MessageSquare,
  MoreHorizontal,
  Plus,
  Search,
  Settings,
  Trophy,
  PanelLeftClose,
  Layers,
  SlidersHorizontal,
  Zap
} from 'lucide-react'
import {
  DropdownMenu,
  DropdownMenuTrigger,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuShortcut,
  DropdownMenuSub,
  DropdownMenuSubTrigger,
  DropdownMenuSubContent,
  cn,
  useShortcutDisplay
} from '@slayzone/ui'
import { useDialogStore } from '@slayzone/dialogs'
import { toggleSuperSlay, useSuperSlayButton } from '@slayzone/task/client'
import { primaryProjectsBlock, useTabStore, type Space } from '@slayzone/tabs-state'
import type { Project } from '@slayzone/projects-contracts'
import type { Tag } from '@slayzone/tags/shared'
import { SpaceMenu, useActiveSpace } from './spaces/SpaceMenu'
import { folderActions, sidebarOrder } from './views/blockFolders'
import { SpaceIconView } from './spaces/space-icons'
import { TreeViewSettings } from './spaces/TreeViewSettings'
import { GettingStartedPopover } from './GettingStartedPopover'
import { viewRegistry } from './views/registry'
import { useToolbarLabelsFit } from './useToolbarLabelsFit'
import { PinnedDropdown, SortableFooterPins } from './FooterPins'
import type { OnboardingChecklistState, SidebarFooterSlot } from './types'
import {
  MenuActionItem,
  PinToggle,
  PinnedButtonMenu,
  type SidebarMenuAction,
  type SidebarMenuEntry
} from './toolbar-menu'

/**
 * The tree view's bottom toolbar: the pinned More entries (by default New, Search,
 * Usage Analytics and Leaderboard), then Space (when spaces switch from a footer menu)
 * or View (the tree's settings, while spaces are off), Setup and More, evenly spaced.
 * Buttons are icons; the active one (its page shown, or a toggle that is on) adds its
 * label while the row has room for it (`useToolbarLabelsFit`: the row's width against
 * its actual content). Everything the old footer icon row and its More menu offered lives
 * here; host-only entries (explode mode, agent panels, restart to update) come in
 * through `moreItems`. Any More entry can be pinned to the row as a button of its own
 * (`sidebarFooterPins`); pinned ones lead the row, in pin order, reordered by drag.
 */
export function SidebarToolbar({
  projects,
  tags,
  onboardingChecklist,
  onSettings,
  onUsageAnalytics,
  onLeaderboard,
  leaderboardButtonSlot,
  convexConfigured,
  moreItems,
  sharedSlot,
  leadingSlot,
  onManageSpaces,
  space: spaceOverride
}: {
  projects: Project[]
  /** Every tag: what the tree's View settings can name in a condition. */
  tags?: Tag[]
  onboardingChecklist: OnboardingChecklistState | null
  onSettings: () => void
  onUsageAnalytics: () => void
  onLeaderboard: () => void
  /** Host decoration of the pinned Leaderboard button (the rank nudge). */
  leaderboardButtonSlot?: (button: ReactNode) => ReactNode
  convexConfigured?: boolean
  /** Host entries, after the sidebar's own and before Send feedback. */
  moreItems?: SidebarMenuEntry[]
  /** App-supplied "Shared" entry (files shared with the user on their own); nothing while nothing is shared. */
  sharedSlot?: SidebarFooterSlot
  /** Host-supplied control at the row's left (the usage meter). */
  leadingSlot?: ReactNode
  /** Open Settings › Spaces; absent = no "Manage spaces…" entries. */
  onManageSpaces?: () => void
  /** The space to show instead of the shown one (a builder artboard's). */
  space?: Space
}): React.JSX.Element {
  const searchShortcut = useShortcutDisplay('search')
  const settingsShortcut = useShortcutDisplay('global-settings')
  const sidebarView = useTabStore((s) => s.sidebarView)
  const activeView = useTabStore((s) => s.activeView)
  const activeSpace = useActiveSpace()
  const space = spaceOverride ?? activeSpace
  const spacesEnabled = useTabStore((s) => s.spacesEnabled)
  const switcher = useTabStore((s) => s.spaceSwitcher)
  const pins = useTabStore((s) => s.sidebarFooterPins)
  // Offered only where a shell hosts SuperSlay (it needs the app's task page).
  const superSlay = useSuperSlayButton(pins.includes('superslay'))
  const superSlayShortcut = useShortcutDisplay('superslay')
  // Show all projects: the shown space's Projects block (none: no entry).
  const projectsBlock = primaryProjectsBlock(space)
  const showAll = projectsBlock?.config.projects === 'all'
  // New folder: in the shown space's Projects block (a builder artboard makes none).
  const onCreateFolder =
    !spaceOverride && projectsBlock
      ? () =>
          folderActions(
            space.id,
            projectsBlock.id,
            sidebarOrder(projects).map((p) => p.id)
          ).createFolder()
      : null
  const openProjects = useTabStore((s) => s.treeOpenProjects)
  const anyOpen = projects.some((p) => openProjects[p.id])
  const setupPending =
    onboardingChecklist !== null &&
    onboardingChecklist.hasRemaining &&
    !onboardingChecklist.dismissed

  const entries: SidebarMenuEntry[] = [
    onCreateFolder
      ? {
          id: 'new',
          kind: 'custom',
          section: 'create',
          label: 'New',
          menuItem: () => (
            <DropdownMenuSub>
              <DropdownMenuSubTrigger>
                <CirclePlus className="size-4" />
                <span>New</span>
                <PinToggle id="new" label="New" />
              </DropdownMenuSubTrigger>
              <DropdownMenuSubContent className="min-w-[200px]">
                <NewItems onCreateFolder={onCreateFolder} />
              </DropdownMenuSubContent>
            </DropdownMenuSub>
          ),
          button: () => (
            <PinnedDropdown
              trigger={
                <ToolbarButton
                  icon={<CirclePlus />}
                  label="New"
                  title="New project or folder"
                  data-testid="footer-pin-new"
                />
              }
            >
              <NewItems onCreateFolder={onCreateFolder} />
            </PinnedDropdown>
          )
        }
      : {
          // No Projects block here (or an artboard): New is just a new project.
          id: 'new',
          section: 'create',
          label: 'New project…',
          icon: CirclePlus,
          onSelect: () => useDialogStore.getState().openCreateProject()
        },
    ...(superSlay.available
      ? [
          {
            id: 'superslay',
            section: 'create',
            label: 'SuperSlay',
            icon: Zap,
            count: superSlay.count,
            checked: superSlay.open,
            shortcut: superSlayShortcut,
            onSelect: toggleSuperSlay
          }
        ]
      : []),
    {
      id: 'search',
      section: 'create',
      label: 'Search',
      icon: Search,
      shortcut: searchShortcut,
      onSelect: () => useDialogStore.getState().openSearch()
    },
    // Expand/collapse and show-all act on the space's Projects block: none, no entries.
    ...(projectsBlock
      ? [
          {
            id: 'collapse-all',
            section: 'tree',
            label: anyOpen ? 'Collapse all projects' : 'Expand all projects',
            icon: anyOpen ? ChevronsDownUp : ChevronsUpDown,
            onSelect: () =>
              useTabStore.getState().setTreeProjectsOpen(
                projects.map((p) => p.id),
                !anyOpen
              )
          }
        ]
      : []),
    ...(space && projectsBlock
      ? [
          {
            id: 'show-all-projects',
            section: 'tree',
            // The label says what selecting does, so no check mark.
            label: showAll ? 'Hide inactive projects' : 'Show all projects',
            icon: showAll ? EyeOff : Eye,
            keepOpen: true,
            onSelect: () =>
              useTabStore.getState().updateBlock(space.id, projectsBlock.id, {
                config: { projects: showAll ? 'active' : 'all' }
              })
          }
        ]
      : []),
    {
      id: 'layout',
      kind: 'custom',
      section: 'tree',
      label: 'Layout',
      menuItem: () => (
        <SidebarLayoutSubmenu
          current={sidebarView}
          pin={<PinToggle id="layout" label="Layout" />}
        />
      ),
      button: () => (
        <PinnedDropdown
          trigger={
            <ToolbarButton
              icon={<LayoutIcon current={sidebarView} />}
              label="Layout"
              title="Layout"
              data-testid="footer-pin-layout"
            />
          }
        >
          <SidebarLayoutItems current={sidebarView} />
        </PinnedDropdown>
      )
    },
    ...(onManageSpaces && spacesEnabled
      ? [
          {
            id: 'spaces',
            section: 'tree',
            label: 'Spaces…',
            icon: Layers,
            onSelect: onManageSpaces
          }
        ]
      : []),
    ...(onboardingChecklist && !setupPending
      ? [
          {
            id: 'getting-started',
            kind: 'custom' as const,
            section: 'info',
            label: 'Getting started',
            menuItem: () => (
              <GettingStartedPopover
                layout="horizontal"
                tooltipSide="top"
                onboardingChecklist={onboardingChecklist}
                trigger={
                  <DropdownMenuItem onSelect={(e) => e.preventDefault()}>
                    <Handshake className="size-4" />
                    <span>Getting started</span>
                    <PinToggle id="getting-started" label="Getting started" />
                  </DropdownMenuItem>
                }
              />
            ),
            button: () => (
              <GettingStartedPopover
                layout="horizontal"
                tooltipSide="top"
                onboardingChecklist={onboardingChecklist}
                trigger={
                  <ToolbarButton
                    icon={<Handshake />}
                    label="Getting started"
                    title="Getting started"
                    data-testid="footer-pin-getting-started"
                  />
                }
              />
            )
          }
        ]
      : []),
    {
      id: 'whats-new',
      section: 'info',
      label: "What's New",
      icon: Megaphone,
      onSelect: () => useDialogStore.getState().openChangelog()
    },
    {
      id: 'usage-analytics',
      section: 'info',
      label: 'Usage Analytics',
      icon: BarChart3,
      current: activeView === 'usage-analytics',
      onSelect: onUsageAnalytics
    },
    ...(convexConfigured
      ? [
          {
            id: 'leaderboard',
            section: 'info',
            label: 'Leaderboard',
            icon: Trophy,
            current: activeView === 'leaderboard',
            onSelect: onLeaderboard,
            decorateButton: leaderboardButtonSlot
          }
        ]
      : []),
    ...(moreItems ?? []),
    ...(convexConfigured
      ? [
          {
            id: 'feedback',
            section: 'feedback',
            label: 'Send feedback',
            icon: MessageSquare,
            onSelect: () => useDialogStore.getState().openFeedback()
          }
        ]
      : []),
    {
      id: 'settings',
      section: 'settings',
      label: 'Settings',
      icon: Settings,
      shortcut: settingsShortcut,
      onSelect: onSettings
    },
    {
      id: 'keyboard-shortcuts',
      section: 'settings',
      label: 'Keyboard Shortcuts',
      icon: Keyboard,
      onSelect: () => useDialogStore.getState().openShortcuts()
    }
  ]
  // In pin order (the user's, by drag); ids with no entry offered now show nothing.
  const pinned = pins.flatMap((id) => {
    const entry = entries.find((e) => e.id === id)
    return entry && entry.pinnable !== false ? [entry] : []
  })
  const { scrollerRef, rowRef, fits: labelsFit } = useToolbarLabelsFit()

  return (
    // Scrolls sideways once even the icons don't fit. The row is at least as wide as
    // the scroller (spreads its buttons out) and grows past it when needed, so an
    // overflowing row starts at its first button instead of overflowing both ends.
    <div
      ref={scrollerRef}
      data-testid="sidebar-toolbar-scroller"
      className="w-full overflow-x-auto [scrollbar-width:none]"
    >
      <div
        ref={rowRef}
        data-testid="sidebar-toolbar"
        data-compact={labelsFit ? undefined : ''}
        // py-0.5: room for the buttons' badges, which the scroller would clip.
        className="group/toolbar flex w-max min-w-full items-center justify-around gap-1 px-1 py-0.5"
      >
        {leadingSlot}

        {/* Pinned More entries first (by default New, Search, Usage Analytics and
            Leaderboard), in pin order and draggable, then the buttons that come and go
            with context. */}
        <SortableFooterPins
          ids={pinned.map((e) => e.id)}
          render={(id) => {
            const entry = pinned.find((e) => e.id === id)!
            return (
              <PinnedButtonMenu id={id}>
                {entry.kind === 'custom' ? entry.button() : <PinnedActionButton entry={entry} />}
              </PinnedButtonMenu>
            )
          }}
        />

        {!spacesEnabled && (
          <TreeViewSettings
            projects={projects}
            tags={tags}
            trigger={
              <ToolbarButton
                icon={<SlidersHorizontal />}
                label="View"
                title="View settings"
                data-testid="tree-view-settings-button"
              />
            }
          />
        )}

        {spacesEnabled && switcher === 'footer' && (
          <SpaceMenu
            onManageSpaces={onManageSpaces}
            trigger={
              <ToolbarButton
                icon={<SpaceIconView icon={space.icon} />}
                label={space.name}
                ariaLabel="Space"
                title={`Space: ${space.name}`}
                data-testid="space-button"
                data-space-id={space.id}
              />
            }
          />
        )}

        {onboardingChecklist && setupPending && (
          <GettingStartedPopover
            layout="horizontal"
            tooltipSide="top"
            onboardingChecklist={onboardingChecklist}
            trigger={
              <ToolbarButton
                icon={<Handshake />}
                label="Setup"
                title="Getting started"
                badge={onboardingChecklist.remainingCount}
              />
            }
          />
        )}

        {sharedSlot?.({ layout: 'horizontal', tooltipSide: 'top' })}

        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <ToolbarButton icon={<MoreHorizontal />} label="More" title="More" />
          </DropdownMenuTrigger>
          {/* A fifth column for the pins, so they line up at the right edge, past the
              Layout submenu's chevron (column 4). Roomier rows than a plain menu: each
              row carries a pin target besides its own. */}
          <DropdownMenuContent
            side="top"
            align="end"
            className="min-w-[290px] grid-cols-[auto_1fr_auto_auto_auto] [&>[data-slot=dropdown-menu-item]]:py-2 [&>[data-slot=dropdown-menu-separator]]:my-1.5 [&>[data-slot=dropdown-menu-sub-trigger]]:py-2"
          >
            {entries.map((entry, i) => (
              <Fragment key={entry.id}>
                {i > 0 && entries[i - 1].section !== entry.section && <DropdownMenuSeparator />}
                {entry.kind === 'custom' ? entry.menuItem() : <MenuActionItem entry={entry} />}
              </Fragment>
            ))}
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
    </div>
  )
}

/** New project / New folder: the New submenu's content, and the New button's. */
function NewItems({ onCreateFolder }: { onCreateFolder: () => void }): React.JSX.Element {
  return (
    <>
      <DropdownMenuItem onSelect={() => useDialogStore.getState().openCreateProject()}>
        <Plus className="size-4" />
        <span>New project…</span>
      </DropdownMenuItem>
      <DropdownMenuItem onSelect={onCreateFolder}>
        <FolderPlus className="size-4" />
        <span>New folder</span>
      </DropdownMenuItem>
    </>
  )
}

/** "Layout ›" submenu: switch the sidebar between Tree and Tabs, plus auto-hide. */
export function SidebarLayoutSubmenu({
  current,
  pin
}: {
  current: string
  /** The pin toggle (`PinToggle`): its own column, after the chevron. */
  pin?: ReactNode
}): React.JSX.Element {
  const currentLabel = viewRegistry.find((v) => v.id === current)?.label ?? ''
  return (
    <DropdownMenuSub>
      <DropdownMenuSubTrigger>
        <LayoutIcon current={current} />
        <span>
          Layout <span className="text-muted-foreground">· {currentLabel}</span>
        </span>
        {pin}
      </DropdownMenuSubTrigger>
      <DropdownMenuSubContent className="min-w-[200px]">
        <SidebarLayoutItems current={current} />
      </DropdownMenuSubContent>
    </DropdownMenuSub>
  )
}

/** The current layout's icon. */
function LayoutIcon({ current }: { current: string }): React.JSX.Element | null {
  const Icon = viewRegistry.find((v) => v.id === current)?.icon
  return Icon ? <Icon className="size-4" /> : null
}

/** The layout choices and auto-hide: the submenu's content, and the pinned Layout button's. */
function SidebarLayoutItems({ current }: { current: string }): React.JSX.Element {
  const autoHide = useTabStore((s) => s.sidebarAutoHide)
  const autoHideShortcut = useShortcutDisplay('sidebar-auto-hide')
  return (
    <>
      {viewRegistry.map((v) => (
        <DropdownMenuItem key={v.id} onSelect={() => useTabStore.getState().setSidebarView(v.id)}>
          <v.icon className="size-4" />
          <span>{v.label}</span>
          {current === v.id && <Check className="size-4 col-start-3" />}
        </DropdownMenuItem>
      ))}
      <DropdownMenuSeparator />
      <DropdownMenuItem
        onSelect={(e) => {
          e.preventDefault()
          useTabStore.getState().setSidebarAutoHide(!autoHide)
        }}
      >
        <PanelLeftClose className="size-4" />
        <span>Auto-hide sidebar</span>
        {autoHideShortcut && <DropdownMenuShortcut>{autoHideShortcut}</DropdownMenuShortcut>}
        {autoHide && <Check className="size-4 col-start-3" />}
      </DropdownMenuItem>
    </>
  )
}

/** A pinned action entry as a footer button: pressed while its toggle is on. */
function PinnedActionButton({ entry }: { entry: SidebarMenuAction }): React.JSX.Element {
  const Icon = entry.icon
  const button = (
    <ToolbarButton
      icon={<Icon />}
      label={entry.label}
      title={entry.shortcut ? `${entry.label} (${entry.shortcut})` : entry.label}
      badge={entry.count}
      pressed={entry.checked}
      current={entry.current}
      disabled={entry.disabled}
      data-testid={`footer-pin-${entry.id}`}
      className={entry.className}
      onClick={entry.onSelect}
    />
  )
  return <>{entry.decorateButton ? entry.decorateButton(button) : button}</>
}

/**
 * One toolbar button: an icon, plus its label when active (`current`, or `pressed`) and
 * the row has room for it; otherwise the label is only the accessible name.
 * Forwards props so it can be a Radix trigger (`asChild`). `ariaLabel` names it when the
 * visible label varies (the Space button shows the space's name).
 */
function ToolbarButton({
  icon,
  label,
  ariaLabel,
  title,
  badge,
  pressed,
  current,
  className,
  ...props
}: {
  icon: ReactNode
  label: string
  ariaLabel?: string
  title: string
  badge?: number
  /** A toggle's state; undefined = not a toggle. */
  pressed?: boolean
  /** Opens the page that is shown now. */
  current?: boolean
} & React.ComponentProps<'button'>): React.JSX.Element {
  return (
    <button
      type="button"
      aria-label={ariaLabel ?? label}
      aria-pressed={pressed}
      aria-current={current ? 'page' : undefined}
      title={title}
      className={cn(
        'relative inline-flex h-8 min-w-8 shrink-0 items-center justify-center gap-1.5 rounded-md px-2 text-xs text-muted-foreground transition-colors hover:bg-accent/50 hover:text-foreground disabled:pointer-events-none disabled:opacity-50 aria-pressed:bg-accent aria-pressed:text-foreground aria-[current=page]:bg-accent aria-[current=page]:text-foreground data-[state=open]:bg-accent data-[state=open]:text-foreground [&_svg]:size-4',
        className
      )}
      {...props}
    >
      {icon}
      {(current || pressed) && (
        <span
          data-toolbar-label
          className="inline-block max-w-[120px] truncate group-data-[compact]/toolbar:sr-only"
        >
          {label}
        </span>
      )}
      {badge != null && badge > 0 && (
        <span className="absolute -top-0.5 right-0 min-w-4 rounded-full bg-primary px-1 text-[10px] font-semibold leading-4 text-primary-foreground">
          {badge}
        </span>
      )}
    </button>
  )
}
