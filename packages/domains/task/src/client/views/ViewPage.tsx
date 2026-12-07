import { useEffect, useEffectEvent, useRef, useState } from 'react'
import { EllipsisVertical, Plus, RotateCcw, SlidersHorizontal } from 'lucide-react'
import {
  findTab,
  isColumnVisible,
  isProjectViewPanelKind,
  parseTaskLayout,
  PROJECT_VIEW_PANEL_KINDS,
  VIEW_PANEL_KINDS,
  viewPresetLayout,
  webPageSettings,
  type PanelInstance,
  type TaskLayout,
  type ViewPanelKind
} from '@slayzone/task-contracts'
import {
  dashboardProjectOf,
  dashboardView,
  NEEDS_ME_VIEW_ID,
  soleProjectOf,
  useTabStore,
  type ViewDef
} from '@slayzone/tabs-state'
import {
  cn,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuPortal,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
  formatKeysForDisplay,
  matchesShortcut,
  resolveShortcutKeys,
  Tooltip,
  TooltipContent,
  TooltipTrigger,
  useShortcutStore,
  useStableCallback,
  withModalGuard
} from '@slayzone/ui'
import { TaskLayoutView } from '../layout/TaskLayoutView'
import { GroupToggles } from '../layout/header/GroupToggles'
import { HEADER_BUTTON_CLASS } from '../layout/header/headerButton'
import { columnMoveOf, layoutGroups } from '../layout/header/groups'
import { LayoutHostProvider, type LayoutHost } from '../layout/LayoutHostContext'
import { resolveLayoutStrip } from '../layout/strip'
import { useViewLayout } from './useViewLayout'
import {
  useViewArtifactFiles,
  VIEW_KIND_DEFS,
  VIEW_PANEL_GROUPS,
  VIEW_PANEL_REGISTRY
} from './viewPanels'
import { ViewContext } from './ViewContext'
import { useProjectDashboard, ViewProjectControls, ViewProjectGate } from './viewInjected'
import { requestInboxFocus } from './inboxFocus'
import { registerViewCommands, sendViewPanelCommand, viewPanelGitTab } from './viewPanelCommands'
import { ConfigureViewDialog, configureView } from './ConfigureViewDialog'
import { VIEW_TASK_FILTER_LABEL } from './viewIcons'

/**
 * A view in the Home tab (docs/plans/spaces-and-views.md, phase 2): a workspace of panels
 * like a task's — tab groups, dragging, resizing, ⋯ Add panel — over the view's panel
 * kinds, laid out by the same engine (TaskLayoutView under a layout host of its own).
 */

/** A placed Inbox panel of `layout`, if any. */
const inboxOf = (layout: TaskLayout): string | null =>
  Object.values(layout.instances).find((i) => i.kind === 'inbox' && findTab(layout, i.id))?.id ??
  null

/** Another view with an Inbox panel, Needs me first. */
const viewWithInbox = (views: readonly ViewDef[], except: string): ViewDef | null =>
  [...views]
    .sort((a, b) => Number(b.id === NEEDS_ME_VIEW_ID) - Number(a.id === NEEDS_ME_VIEW_ID))
    .find((v) => v.id !== except && inboxOf(v.layout ?? viewPresetLayout(v.preset)) !== null) ??
  null

const NO_OWNERSHIP = {
  hasOtherOwner: () => false,
  claim: () => undefined,
  claimAndCloseOther: () => undefined
}

export function ViewPage({
  viewId,
  isActive
}: {
  viewId: string
  isActive: boolean
}): React.JSX.Element | null {
  const dashboardOf = dashboardProjectOf(viewId)
  return dashboardOf ? (
    <DashboardPage projectId={dashboardOf} isActive={isActive} />
  ) : (
    <SavedViewPage viewId={viewId} isActive={isActive} />
  )
}

/** A layout as compared with what a project stores: through JSON and the parser. */
const layoutKey = (layout: TaskLayout | null): string =>
  JSON.stringify(layout === null ? null : parseTaskLayout(JSON.parse(JSON.stringify(layout))))

/** The dashboard layouts this window saved lately: their echo is not someone else's. */
const savedHere: string[] = []
const SAVED_HERE_MAX = 50
function rememberSaved(key: string): void {
  savedHere.push(key)
  if (savedHere.length > SAVED_HERE_MAX) savedHere.shift()
}

/**
 * A project's dashboard (its 🏠): kept on the project and shared by its members, never
 * in the views list. A change someone else saved (another member, another window) is
 * shown from then on; this window's own saves coming back change nothing.
 */
function DashboardPage({
  projectId,
  isActive
}: {
  projectId: string
  isActive: boolean
}): React.JSX.Element | null {
  const dashboard = useProjectDashboard(projectId)
  const stored = dashboard?.layout == null ? null : parseTaskLayout(dashboard.layout)
  const key = JSON.stringify(stored)
  // What the workspace started from, and its generation (a new one starts it afresh).
  const [shown, setShown] = useState({ key, start: stored, generation: 0 })
  if (key !== shown.key)
    setShown(
      savedHere.includes(key)
        ? { ...shown, key }
        : { key, start: stored, generation: shown.generation + 1 }
    )
  if (!dashboard) return null
  const save = (layout: TaskLayout | null): void => {
    rememberSaved(layoutKey(layout))
    dashboard.save(layout)
  }
  return (
    <ViewWorkspace
      key={`workspace:dashboard:${projectId}:${shown.generation}`}
      def={dashboardView({ id: projectId, name: dashboard.name }, stored)}
      stored={shown.start}
      isActive={isActive}
      save={save}
      onResetLayout={() => {
        save(null)
        setShown({ key: shown.key, start: null, generation: shown.generation + 1 })
      }}
    />
  )
}

function SavedViewPage({
  viewId,
  isActive
}: {
  viewId: string
  isActive: boolean
}): React.JSX.Element | null {
  const view = useTabStore((s) => s.views.find((v) => v.id === viewId) ?? null)
  if (!view) return null
  // A view's layout state starts from what it saved: a new view id is a new page.
  return (
    <>
      <ViewWorkspace
        key={`workspace:${view.id}`}
        def={view}
        stored={view.layout}
        isActive={isActive}
      />
      {/* Keyed: another view's settings (a duplicate opens its copy's) start afresh. */}
      <ConfigureViewDialog key={`settings:${view.id}`} view={view} />
    </>
  )
}

function ViewWorkspace({
  def,
  stored,
  isActive,
  save,
  onResetLayout
}: {
  def: ViewDef
  stored: Parameters<typeof useViewLayout>[0]
  isActive: boolean
  /** Where its layout is kept; default: the view in the tab store. */
  save?: (layout: TaskLayout) => void
  /** A project's dashboard: its layout started afresh (it has no settings to configure). */
  onResetLayout?: () => void
}): React.JSX.Element {
  const { id: viewId, name, projectIds, taskFilters } = def
  // The one project its project panels, shortcuts and file palette act on: none when the
  // view shows several projects, or all.
  const project = soleProjectOf(def)
  const view = useViewLayout(stored, def.preset, (layout) =>
    save ? save(layout) : useTabStore.getState().setViewLayout(viewId, layout)
  )
  // The view's own files: Add panel ▸ Artifact, and Artifact panels' tab labels.
  const files = useViewArtifactFiles(viewId)
  const { layout } = view
  const [width, setWidth] = useState(0)
  const [isResizing, setIsResizing] = useState(false)
  const [focusedPanel, setFocusedPanel] = useState<string | null>(null)
  // Where a lone Tasks board puts its Filter and Display: the title row, as on Home.
  const [toolbarSlot, setToolbarSlot] = useState<HTMLElement | null>(null)
  // Measured with a callback ref: the container exists from the first render.
  const measure = useStableCallback((node: HTMLDivElement | null) => {
    if (!node) return
    setWidth(node.clientWidth)
    const ro = new ResizeObserver(() => setWidth(node.clientWidth))
    ro.observe(node)
    return () => ro.disconnect()
  })
  const strip = resolveLayoutStrip(layout, width)
  const visible = layout.columns.filter(isColumnVisible)
  const visibleTabs = visible.flatMap((c) =>
    c.slots.filter((s) => !s.hidden).flatMap((s) => s.tabs.filter((t) => !t.hidden))
  )

  const panelMode = useTabStore((s) => s.taskHeaderPanelMode)
  const panelAlign = useTabStore((s) => s.taskHeaderPanelAlign)
  const tabNames = { webPanels: [], artifacts: files }
  const metaOf = (instance: PanelInstance) => {
    const kind = instance.kind as ViewPanelKind
    return {
      ...VIEW_PANEL_REGISTRY.tabMeta(instance, tabNames),
      iconClassName: VIEW_KIND_DEFS[kind]?.iconClassName
    }
  }
  // The header's toggles: one per group, as in a task's title row.
  const groups = layoutGroups(layout, {
    webPanels: [],
    artifacts: files,
    isTabListed: (instance) => instance.kind in VIEW_KIND_DEFS,
    tabMeta: metaOf
  })

  // A group's shortcut: its project panel's (⌘E Editor, ⌘G Git…), as on the project's Home.
  const shortcutOverrides = useShortcutStore((s) => s.overrides)
  const kindShortcut = (kind: string): string | undefined =>
    project && isProjectViewPanelKind(kind)
      ? VIEW_KIND_DEFS[kind as ViewPanelKind].shortcutId
      : undefined
  const groupShortcut = (group: (typeof groups)[number]): string | null => {
    for (const id of group.instanceIds) {
      const shortcutId = kindShortcut(layout.instances[id]?.kind ?? '')
      if (shortcutId)
        return formatKeysForDisplay(resolveShortcutKeys(shortcutOverrides, shortcutId))
    }
    return null
  }

  const addPanel = (
    kind: ViewPanelKind,
    nextTo?: string,
    settings?: Record<string, unknown>,
    opts?: { split?: boolean }
  ): string => {
    const near = nextTo ? findTab(layout, nextTo) : null
    const slotId = near ? layout.columns[near.columnIndex].slots[near.slotIndex].id : null
    const id = view.addInstance(
      kind,
      slotId ? { type: 'tab', slotId } : { type: 'column' },
      settings ?? (kind === 'web' ? webPageSettings() : undefined)
    )
    // Split beside: the new panel joins `nextTo`'s pill.
    if (opts?.split && nextTo) view.joinTab(id, nextTo)
    setFocusedPanel(id)
    return id
  }

  const showInbox = (askId: string, nextTo?: string): void => {
    const here = inboxOf(layout)
    if (here) {
      view.activateTab(here)
      setFocusedPanel(here)
      requestInboxFocus(viewId, askId)
      return
    }
    const other = viewWithInbox(useTabStore.getState().views, viewId)
    if (other) {
      requestInboxFocus(other.id, askId)
      useTabStore.getState().openView(other.id)
      return
    }
    addPanel('inbox', nextTo)
    requestInboxFocus(viewId, askId)
  }

  // A project panel of `kind`: where it is, and whether it is on screen (its group
  // shown, it the group's shown tab).
  const placeOf = (
    kind: ViewPanelKind
  ): { instanceId: string; slotId: string; onScreen: boolean } | null => {
    const group = groups.find((g) =>
      g.instanceIds.some((id) => layout.instances[id]?.kind === kind)
    )
    if (!group) return null
    const instanceId =
      group.instanceIds.find((id) => layout.instances[id]?.kind === kind) ?? group.iconInstance.id
    const at = findTab(layout, instanceId)
    const isShownTab =
      at !== null &&
      layout.columns[at.columnIndex].slots[at.slotIndex].activeInstanceId === instanceId
    return { instanceId, slotId: group.slotId, onScreen: group.active && isShownTab }
  }
  /** Put the kind's panel on screen (added when the view has none); its instance id. */
  const showKind = (kind: ViewPanelKind): string => {
    const place = placeOf(kind)
    if (!place) return addPanel(kind)
    if (!place.onScreen) {
      view.setGroupVisible(place.slotId, true)
      view.activateTab(place.instanceId)
    }
    setFocusedPanel(place.instanceId)
    return place.instanceId
  }

  // Those shortcuts, as on the project's Home: show the kind's panel, or hide it when
  // shown. Git (⌘G) and Git diff (⌘⇧G) open Git on its General / Changes tab; on screen
  // on another tab, they switch to theirs. Editor search (⌘⇧F) shows the Editor's search.
  const onShortcut = useEffectEvent((e: KeyboardEvent): void => {
    const { isRecording, getKeys } = useShortcutStore.getState()
    if (isRecording || !project) return
    const pressed = (id: string | undefined): boolean => !!id && matchesShortcut(e, getKeys(id))
    if (pressed('editor-search')) {
      e.preventDefault()
      sendViewPanelCommand(showKind('editor'), { type: 'toggle-search' })
      return
    }
    const gitTab = pressed('panel-git-diff') ? 'changes' : pressed('panel-git') ? 'general' : null
    if (gitTab) {
      e.preventDefault()
      const place = placeOf('git')
      if (place?.onScreen) {
        if (viewPanelGitTab(place.instanceId) === gitTab) {
          view.setGroupVisible(place.slotId, false)
          return
        }
        sendViewPanelCommand(place.instanceId, { type: 'git-tab', tab: gitTab })
        return
      }
      sendViewPanelCommand(showKind('git'), { type: 'git-tab', tab: gitTab })
      return
    }
    const kind = PROJECT_VIEW_PANEL_KINDS.find((k) => k !== 'git' && pressed(kindShortcut(k)))
    if (!kind) return
    e.preventDefault()
    const place = placeOf(kind)
    if (place?.onScreen) view.setGroupVisible(place.slotId, false)
    else showKind(kind)
  })
  useEffect(() => {
    if (!isActive || !project) return
    const onKeyDown = withModalGuard((e: KeyboardEvent): void => onShortcut(e))
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [isActive, project])

  // The search palette opens a file here: in the view's Editor, as on the project's Home.
  const openFile = useStableCallback((filePath: string): void => {
    sendViewPanelCommand(showKind('editor'), { type: 'open-file', filePath })
  })
  useEffect(
    () => (project ? registerViewCommands(viewId, { openFile }) : undefined),
    [viewId, project, openFile]
  )

  const host: LayoutHost<ViewPanelKind> = {
    isActive,
    shortcutActive: isActive,
    canEdit: true,
    panels: {
      ownership: NO_OWNERSHIP,
      focusedPanel,
      multipleVisiblePanels: visibleTabs.length > 1,
      resolvedWidths: strip.resolved.widths,
      panelOrderIdx: strip.plan.order,
      canAddPanels: true,
      addPanel,
      updateInstanceSettings: view.updateInstanceSettings
    },
    tabNames: { webPanels: [], artifacts: files },
    registry: VIEW_PANEL_REGISTRY
  }

  // Like a task's title row: the view's name, then its panels' toggles.
  const header = (
    <header className="mx-4 mt-4 shrink-0">
      <div
        className={cn(
          'flex items-center gap-3 window-no-drag',
          panelAlign === 'left' ? 'justify-start' : 'justify-between'
        )}
      >
        <div className="flex h-10 min-w-0 items-center gap-2">
          <span
            data-testid="view-title"
            className="truncate text-2xl leading-8 font-bold text-foreground"
          >
            {name}
          </span>
          {taskFilters.length > 0 && (
            <button
              type="button"
              data-testid="view-show-chip"
              title="Task filter · click to configure"
              onClick={() => configureView(viewId)}
              className="shrink-0 rounded-md border border-border px-1.5 py-0.5 text-[11px] text-muted-foreground hover:text-foreground"
            >
              {taskFilters.map((f) => VIEW_TASK_FILTER_LABEL[f]).join(' · ')}
            </button>
          )}
        </div>
        <div className="flex min-w-0 items-center gap-1">
          {project && <ViewProjectControls projectId={project} />}
          <div
            ref={setToolbarSlot}
            data-testid="view-toolbar-slot"
            className="peer flex items-center empty:hidden"
          />
          {/* Between the board's Filter and Display and the panel toggles (none: no dot). */}
          <span
            aria-hidden
            data-testid="view-toolbar-dot"
            className="mx-1.5 size-1 shrink-0 rounded-full bg-muted-foreground/6 peer-empty:hidden"
          />
          <GroupToggles
            groups={groups}
            webPanels={[]}
            mode={panelMode === 'menu' ? 'menu' : 'toggles'}
            align={panelAlign === 'left' ? 'start' : 'end'}
            onToggle={(group, active) => {
              view.setGroupVisible(group.slotId, active)
              if (active) setFocusedPanel(group.iconInstance.id)
            }}
            shortcutOf={groupShortcut}
            onReorder={(_ordered, move) => {
              const m = columnMoveOf(layout, groups, move.id, move.overId)
              if (m) view.moveColumn(m.columnId, m.toIndex)
            }}
            onRename={view.renameGroup}
            onClose={(group) => {
              for (const id of group.instanceIds) view.closeTab(id)
            }}
            instanceOf={(id) => layout.instances[id]}
            artifacts={files}
            metaOf={metaOf}
            onRenameTab={view.renameTab}
            onCloseTab={view.closeTab}
            onMoveToOwnGroup={(id) => view.splitTab(id, 'right')}
          />
          {groups.length > 0 && (
            <span
              aria-hidden
              className="mx-1.5 size-1 shrink-0 rounded-full bg-muted-foreground/6"
            />
          )}
          <ViewMenu
            viewId={viewId}
            align={panelAlign === 'left' ? 'start' : 'end'}
            scoped={project !== null}
            files={files}
            onAdd={addPanel}
            onResetLayout={onResetLayout}
          />
        </div>
      </div>
    </header>
  )

  return (
    <div data-testid="view-page" data-view-id={viewId} className="flex h-full min-h-0 flex-col">
      <ViewProjectGate projectId={project} header={header}>
        <ViewContext
          value={{ viewId, projectIds, taskFilters, isResizing, showInbox, toolbarSlot }}
        >
          <LayoutHostProvider value={host}>
            {/* Padding outside the measured box: the strip gets exactly the width it fills. */}
            <div className="flex min-h-0 flex-1 p-4">
              <div
                ref={measure}
                data-testid="view-strip"
                data-layout-root
                className="flex min-h-0 min-w-0 flex-1 overflow-x-auto"
              >
                <TaskLayoutView
                  layout={layout}
                  strip={strip}
                  containerWidth={width}
                  webPanelIds={[]}
                  empty={visibleTabs.length === 0}
                  onResize={view.resizeColumnsLive}
                  onResizeStart={() => setIsResizing(true)}
                  onResizeEnd={() => {
                    setIsResizing(false)
                    view.commitSizes()
                  }}
                  onResetSizes={view.resetAllSizes}
                  actions={{
                    activateTab: (id) => {
                      setFocusedPanel(id)
                      view.activateTab(id)
                    },
                    requestCloseTab: view.closeTab,
                    hideTab: view.hideTab,
                    renameTab: view.renameTab,
                    splitTab: view.splitTab,
                    joinTab: view.joinTab,
                    unjoinTab: view.unjoinTab,
                    resizeSlots: view.resizeSlots
                  }}
                  onDrop={view.dropPanel}
                  onDraggingChange={setIsResizing}
                />
              </div>
            </div>
          </LayoutHostProvider>
        </ViewContext>
      </ViewProjectGate>
    </div>
  )
}

function KindIcon({ kind }: { kind: ViewPanelKind }): React.JSX.Element {
  const def = VIEW_KIND_DEFS[kind]
  return <def.icon className={cn('size-4', def.iconClassName)} />
}

/**
 * The title row's ⋮ view menu, like a task's: Add panel › (the view's panel kinds in
 * sections, as a task's Add panel ›), then Configure view….
 */
function ViewMenu({
  viewId,
  align,
  scoped,
  files,
  onAdd,
  onResetLayout
}: {
  viewId: string
  align: 'start' | 'end'
  /** The view shows one project: its own panels (Editor, Git…) are offered. */
  scoped: boolean
  files: readonly { id: string; title: string }[]
  onAdd: (kind: ViewPanelKind, nextTo?: string, settings?: Record<string, unknown>) => void
  /** A project's dashboard: Reset layout in place of Configure view. */
  onResetLayout?: () => void
}): React.JSX.Element {
  const [open, setOpen] = useState(false)
  // A pick moves on to what it opened (the new panel, the settings dialog): focus must
  // not come back to ⋮, whose tooltip would then sit over the new panel.
  const picked = useRef(false)
  const add = (kind: ViewPanelKind, settings?: Record<string, unknown>): void => {
    picked.current = true
    onAdd(kind, undefined, settings)
  }
  // Artifact is one file: offered per file, under Artifacts (as in a task).
  const sections = VIEW_PANEL_GROUPS.map((group) => ({
    group,
    kinds: VIEW_PANEL_KINDS.filter(
      (k) =>
        k !== 'artifact' &&
        VIEW_KIND_DEFS[k].group === group &&
        (scoped || !isProjectViewPanelKind(k))
    )
  })).filter((s) => s.kinds.length > 0)
  const item = (kind: ViewPanelKind): React.ReactNode =>
    kind === 'artifacts' && files.length > 0 ? (
      <DropdownMenuSub key={kind}>
        <DropdownMenuSubTrigger
          data-testid="view-add-artifacts"
          // A click on Artifacts itself adds the panel of every file; hover (or →)
          // opens the submenu for one.
          onClick={(e) => {
            e.preventDefault()
            add('artifacts')
            setOpen(false)
          }}
        >
          <KindIcon kind="artifacts" />
          <span className="truncate">{VIEW_KIND_DEFS.artifacts.label}</span>
        </DropdownMenuSubTrigger>
        <DropdownMenuPortal>
          <DropdownMenuSubContent className="w-max min-w-48 max-w-80 max-h-80 overflow-y-auto">
            <DropdownMenuItem
              data-testid="view-add-artifacts-all"
              onSelect={() => add('artifacts')}
            >
              <KindIcon kind="artifacts" />
              <span className="truncate">All files</span>
            </DropdownMenuItem>
            <DropdownMenuSeparator />
            {files.map((file) => (
              <DropdownMenuItem
                key={file.id}
                data-testid={`view-add-artifact-${file.id}`}
                onSelect={() => add('artifact', { artifactId: file.id })}
              >
                <KindIcon kind="artifact" />
                <span className="truncate">{file.title}</span>
              </DropdownMenuItem>
            ))}
          </DropdownMenuSubContent>
        </DropdownMenuPortal>
      </DropdownMenuSub>
    ) : (
      <DropdownMenuItem key={kind} data-testid={`view-add-${kind}`} onSelect={() => add(kind)}>
        <KindIcon kind={kind} />
        <span className="truncate">{VIEW_KIND_DEFS[kind].label}</span>
      </DropdownMenuItem>
    )
  return (
    <DropdownMenu open={open} onOpenChange={setOpen}>
      <Tooltip>
        <TooltipTrigger asChild>
          <DropdownMenuTrigger asChild>
            <button
              type="button"
              aria-label="View menu"
              data-testid="view-menu"
              className={HEADER_BUTTON_CLASS}
            >
              <EllipsisVertical className="size-4" />
            </button>
          </DropdownMenuTrigger>
        </TooltipTrigger>
        <TooltipContent side="bottom">View menu</TooltipContent>
      </Tooltip>
      <DropdownMenuContent
        align={align}
        data-testid="view-menu-content"
        className="w-max min-w-56"
        onCloseAutoFocus={(e) => {
          if (picked.current) e.preventDefault()
          picked.current = false
        }}
      >
        <DropdownMenuSub>
          <DropdownMenuSubTrigger data-testid="view-add-panel">
            <Plus className="size-4" />
            <span>Add panel</span>
          </DropdownMenuSubTrigger>
          <DropdownMenuPortal>
            <DropdownMenuSubContent
              data-testid="view-add-panel-content"
              className="w-max min-w-60 max-w-80 max-h-(--radix-dropdown-menu-content-available-height) overflow-y-auto"
            >
              {sections.map((section, i) => (
                <DropdownMenuGroup key={section.group} aria-label={section.group}>
                  {i > 0 && <DropdownMenuSeparator />}
                  <DropdownMenuLabel className="text-xs text-muted-foreground">
                    {section.group}
                  </DropdownMenuLabel>
                  {section.kinds.map(item)}
                </DropdownMenuGroup>
              ))}
            </DropdownMenuSubContent>
          </DropdownMenuPortal>
        </DropdownMenuSub>
        <DropdownMenuSeparator />
        {onResetLayout ? (
          <DropdownMenuItem data-testid="view-reset-layout" onSelect={onResetLayout}>
            <RotateCcw className="size-4" />
            <span>Reset layout</span>
          </DropdownMenuItem>
        ) : (
          <DropdownMenuItem
            data-testid="view-configure"
            onSelect={() => {
              picked.current = true
              configureView(viewId)
            }}
          >
            <SlidersHorizontal className="size-4" />
            <span>Configure view…</span>
          </DropdownMenuItem>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
