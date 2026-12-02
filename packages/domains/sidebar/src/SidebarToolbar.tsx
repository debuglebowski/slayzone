import { Fragment, type ReactNode } from 'react'
import {
  BarChart3,
  Check,
  ChevronsDownUp,
  ChevronsUpDown,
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
  SlidersHorizontal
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
import { useTabStore, type Space } from '@slayzone/tabs-state'
import type { Project } from '@slayzone/projects-contracts'
import { SpaceMenu, useActiveSpace } from './spaces/SpaceMenu'
import { SpaceIconView } from './spaces/space-icons'
import { TreeViewSettings } from './spaces/TreeViewSettings'
import { GettingStartedPopover } from './GettingStartedPopover'
import { viewRegistry } from './views/registry'
import type { OnboardingChecklistState, SidebarFooterSlot } from './types'
import {
  MenuActionItem,
  PinToggle,
  PinnedButtonMenu,
  type SidebarMenuAction,
  type SidebarMenuEntry
} from './toolbar-menu'

/**
 * The tree view's bottom toolbar: New, Search, Space (when spaces switch from a footer
 * menu) or View (the tree's settings, while spaces are off), Setup and More, evenly
 * spaced.
 * Each button shows its label once the sidebar is wide enough (container query on
 * the footer). Everything the old footer icon row and its More menu offered lives
 * here; host-only entries (explode mode, agent panels, restart to update) come in
 * through `moreItems`. Any More entry can be pinned to the row as a button of its own
 * (`sidebarFooterPins`); pinned ones sit before More, in menu order.
 */
export function SidebarToolbar({
  projects,
  onboardingChecklist,
  onSettings,
  onUsageAnalytics,
  onLeaderboard,
  onCreateProjectGroup,
  convexConfigured,
  moreItems,
  sharedSlot,
  leadingSlot,
  onManageSpaces,
  space: spaceOverride
}: {
  projects: Project[]
  onboardingChecklist: OnboardingChecklistState | null
  onSettings: () => void
  onUsageAnalytics: () => void
  onLeaderboard: () => void
  onCreateProjectGroup?: (name?: string) => void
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
  const activeSpace = useActiveSpace()
  const space = spaceOverride ?? activeSpace
  const spacesEnabled = useTabStore((s) => s.spacesEnabled)
  const switcher = useTabStore((s) => s.spaceSwitcher)
  const pins = useTabStore((s) => s.sidebarFooterPins)
  const openProjects = useTabStore((s) => s.treeOpenProjects)
  const anyOpen = projects.some((p) => openProjects[p.id])
  const setupPending =
    onboardingChecklist !== null &&
    onboardingChecklist.hasRemaining &&
    !onboardingChecklist.dismissed

  const entries: SidebarMenuEntry[] = [
    {
      id: 'collapse-all',
      section: 'tree',
      label: anyOpen ? 'Collapse all' : 'Expand all',
      icon: anyOpen ? ChevronsDownUp : ChevronsUpDown,
      onSelect: () =>
        useTabStore.getState().setTreeProjectsOpen(
          projects.map((p) => p.id),
          !anyOpen
        )
    },
    {
      id: 'layout',
      kind: 'custom',
      section: 'tree',
      label: 'Layout',
      menuItem: () => (
        <SidebarLayoutSubmenu
          current={sidebarView}
          pin={<PinToggle id="layout" label="Layout" className="col-start-3" />}
        />
      ),
      button: () => (
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <ToolbarButton
              icon={<LayoutIcon current={sidebarView} />}
              label="Layout"
              title="Layout"
              data-testid="footer-pin-layout"
            />
          </DropdownMenuTrigger>
          <DropdownMenuContent side="top" align="start" className="min-w-[200px]">
            <SidebarLayoutItems current={sidebarView} />
          </DropdownMenuContent>
        </DropdownMenu>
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
    {
      id: 'settings',
      section: 'app',
      label: 'Settings',
      icon: Settings,
      shortcut: settingsShortcut,
      onSelect: onSettings
    },
    {
      id: 'keyboard-shortcuts',
      section: 'app',
      label: 'Keyboard Shortcuts',
      icon: Keyboard,
      onSelect: () => useDialogStore.getState().openShortcuts()
    },
    ...(onboardingChecklist && !setupPending
      ? [
          {
            id: 'getting-started',
            kind: 'custom' as const,
            section: 'app',
            label: 'Getting started',
            menuItem: () => (
              <GettingStartedPopover
                layout="horizontal"
                tooltipSide="top"
                onboardingChecklist={onboardingChecklist}
                trigger={
                  <DropdownMenuItem className="group/item" onSelect={(e) => e.preventDefault()}>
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
      onSelect: onUsageAnalytics
    },
    ...(convexConfigured
      ? [
          {
            id: 'leaderboard',
            section: 'info',
            label: 'Leaderboard',
            icon: Trophy,
            onSelect: onLeaderboard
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
      : [])
  ]
  const pinned = entries.filter((e) => e.pinnable !== false && pins.includes(e.id))

  return (
    <div className="@container/toolbar w-full">
      <div className="flex items-center justify-around gap-1 px-1">
        {leadingSlot}
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <ToolbarButton icon={<Plus />} label="New" title="New project or folder" />
          </DropdownMenuTrigger>
          <DropdownMenuContent side="top" align="start" className="min-w-[200px]">
            <DropdownMenuItem onSelect={() => useDialogStore.getState().openCreateProject()}>
              <Plus className="size-4" />
              <span>New project…</span>
            </DropdownMenuItem>
            {onCreateProjectGroup && (
              <DropdownMenuItem onSelect={() => onCreateProjectGroup()}>
                <FolderPlus className="size-4" />
                <span>New folder</span>
              </DropdownMenuItem>
            )}
          </DropdownMenuContent>
        </DropdownMenu>

        <ToolbarButton
          icon={<Search />}
          label="Search"
          title={searchShortcut ? `Search (${searchShortcut})` : 'Search'}
          onClick={() => useDialogStore.getState().openSearch()}
        />

        {!spacesEnabled && (
          <TreeViewSettings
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

        {pinned.map((entry) => (
          <PinnedButtonMenu key={entry.id} id={entry.id}>
            {entry.kind === 'custom' ? entry.button() : <PinnedActionButton entry={entry} />}
          </PinnedButtonMenu>
        ))}

        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <ToolbarButton icon={<MoreHorizontal />} label="More" title="More" />
          </DropdownMenuTrigger>
          <DropdownMenuContent side="top" align="end" className="min-w-[250px]">
            {entries.map((entry, i) => (
              <Fragment key={entry.id}>
                {i > 0 && entries[i - 1].section !== entry.section && <DropdownMenuSeparator />}
                {entry.kind === 'custom' ? (
                  entry.menuItem()
                ) : (
                  <MenuActionItem entry={entry} />
                )}
              </Fragment>
            ))}
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
    </div>
  )
}

/** "Layout ›" submenu: switch the sidebar between Tree and Tabs, plus auto-hide. */
export function SidebarLayoutSubmenu({
  current,
  pin
}: {
  current: string
  /** The pin toggle (`PinToggle`), placed before the chevron. */
  pin?: ReactNode
}): React.JSX.Element {
  const currentLabel = viewRegistry.find((v) => v.id === current)?.label ?? ''
  return (
    <DropdownMenuSub>
      <DropdownMenuSubTrigger className="group/item">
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
  return (
    <ToolbarButton
      icon={<Icon />}
      label={entry.label}
      title={entry.shortcut ? `${entry.label} (${entry.shortcut})` : entry.label}
      badge={entry.count}
      pressed={entry.checked}
      disabled={entry.disabled}
      data-testid={`footer-pin-${entry.id}`}
      className={entry.className}
      onClick={entry.onSelect}
    />
  )
}

/**
 * One toolbar button: an icon, plus its label when the toolbar is at least 420px wide.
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
} & React.ComponentProps<'button'>): React.JSX.Element {
  return (
    <button
      type="button"
      aria-label={ariaLabel ?? label}
      aria-pressed={pressed}
      title={title}
      className={cn(
        'relative inline-flex h-8 min-w-8 shrink-0 items-center justify-center gap-1.5 rounded-md px-2 text-xs text-muted-foreground transition-colors hover:bg-accent/50 hover:text-foreground disabled:pointer-events-none disabled:opacity-50 aria-pressed:bg-accent aria-pressed:text-foreground data-[state=open]:bg-accent data-[state=open]:text-foreground [&_svg]:size-4',
        className
      )}
      {...props}
    >
      {icon}
      <span className="hidden max-w-[120px] truncate @[420px]/toolbar:inline">{label}</span>
      {badge != null && badge > 0 && (
        <span className="absolute -top-0.5 right-0 min-w-4 rounded-full bg-primary px-1 text-[10px] font-semibold leading-4 text-primary-foreground">
          {badge}
        </span>
      )}
    </button>
  )
}
