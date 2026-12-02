import { useState } from 'react'
import { Plus, SlidersHorizontal } from 'lucide-react'
import {
  findTab,
  isColumnVisible,
  isProjectViewPanelKind,
  VIEW_PANEL_KINDS,
  viewPresetLayout,
  webPageSettings,
  type TaskLayout,
  type ViewPanelKind
} from '@slayzone/task-contracts'
import { NEEDS_ME_VIEW_ID, useTabStore, type ViewDef } from '@slayzone/tabs-state'
import {
  Button,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuPortal,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
  useStableCallback
} from '@slayzone/ui'
import { TaskLayoutView } from '../layout/TaskLayoutView'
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
import { requestInboxFocus } from './inboxFocus'
import { ConfigureViewDialog, configureView } from './ConfigureViewDialog'
import { VIEW_ICON, VIEW_SHOW_LABEL } from './viewIcons'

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
  isActive
}: {
  def: ViewDef
  stored: Parameters<typeof useViewLayout>[0]
  isActive: boolean
}): React.JSX.Element {
  const { id: viewId, name, scope, show } = def
  const ViewIconView = VIEW_ICON[def.icon]
  const view = useViewLayout(stored, def.preset, (layout) =>
    useTabStore.getState().setViewLayout(viewId, layout)
  )
  // The view's own files: Add panel ▸ Artifact, and Artifact panels' tab labels.
  const files = useViewArtifactFiles(viewId)
  const { layout } = view
  const [width, setWidth] = useState(0)
  const [isResizing, setIsResizing] = useState(false)
  const [focusedPanel, setFocusedPanel] = useState<string | null>(null)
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

  const addPanel = (
    kind: ViewPanelKind,
    nextTo?: string,
    settings?: Record<string, unknown>,
    opts?: { split?: boolean }
  ): void => {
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

  return (
    <div data-testid="view-page" data-view-id={viewId} className="flex h-full min-h-0 flex-col">
      <div className="flex h-12 shrink-0 items-center gap-2 border-b border-border px-4">
        <ViewIconView className="size-4 shrink-0 text-muted-foreground" />
        <span data-testid="view-title" className="truncate text-sm font-semibold text-foreground">
          {name}
        </span>
        {show !== 'all' && (
          <button
            type="button"
            data-testid="view-show-chip"
            title="Show filter · click to configure"
            onClick={() => configureView(viewId)}
            className="shrink-0 rounded-md border border-border px-1.5 py-0.5 text-[11px] text-muted-foreground hover:text-foreground"
          >
            {VIEW_SHOW_LABEL[show]}
          </button>
        )}
        <Button
          size="icon"
          variant="ghost"
          className="size-7 shrink-0"
          aria-label="Configure view"
          title="Configure this view"
          data-testid="view-configure"
          onClick={() => configureView(viewId)}
        >
          <SlidersHorizontal className="size-3.5" />
        </Button>
        <span className="flex-1" />
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button size="sm" variant="ghost" data-testid="view-add-panel">
              <Plus className="size-3.5" />
              Add panel
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="w-60">
            {VIEW_PANEL_GROUPS.map((group) => {
              // One file at a time: Artifact is a submenu of the view's files, below.
              // A project's own panels need the view to show one project.
              const kinds = VIEW_PANEL_KINDS.filter(
                (k) =>
                  k !== 'artifact' &&
                  VIEW_KIND_DEFS[k].group === group &&
                  (scope !== null || !isProjectViewPanelKind(k))
              )
              if (kinds.length === 0 && VIEW_KIND_DEFS.artifact.group !== group) return null
              return (
                <DropdownMenuGroup key={group}>
                  <DropdownMenuLabel className="text-[11px] font-medium text-muted-foreground">
                    {group}
                  </DropdownMenuLabel>
                  {kinds.map((kind) => (
                    <AddPanelItem key={kind} kind={kind} onAdd={() => addPanel(kind)} />
                  ))}
                  {VIEW_KIND_DEFS.artifact.group === group &&
                    (files.length === 0 ? (
                      // No file yet: the panel asks for one once there is.
                      <AddPanelItem
                        kind="artifact"
                        hint="one file"
                        onAdd={() => addPanel('artifact')}
                      />
                    ) : (
                      <DropdownMenuSub>
                        <DropdownMenuSubTrigger data-testid="view-add-artifact">
                          <KindIcon kind="artifact" />
                          <span className="flex-1">{VIEW_KIND_DEFS.artifact.label}</span>
                          <span className="text-[11px] text-muted-foreground">one file</span>
                        </DropdownMenuSubTrigger>
                        <DropdownMenuPortal>
                          <DropdownMenuSubContent className="w-max min-w-48 max-w-80 max-h-80 overflow-y-auto">
                            {files.map((file) => (
                              <DropdownMenuItem
                                key={file.id}
                                data-testid={`view-add-artifact-${file.id}`}
                                onSelect={() =>
                                  addPanel('artifact', undefined, { artifactId: file.id })
                                }
                              >
                                <KindIcon kind="artifact" />
                                <span className="truncate">{file.title}</span>
                              </DropdownMenuItem>
                            ))}
                          </DropdownMenuSubContent>
                        </DropdownMenuPortal>
                      </DropdownMenuSub>
                    ))}
                </DropdownMenuGroup>
              )
            })}
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
      <ViewContext value={{ viewId, scope, show, isResizing, showInbox }}>
        <LayoutHostProvider value={host}>
          {/* Padding outside the measured box: the strip gets exactly the width it fills. */}
          <div className="flex min-h-0 flex-1 p-4">
            <div
              ref={measure}
              data-testid="view-strip"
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
    </div>
  )
}

function KindIcon({ kind }: { kind: ViewPanelKind }): React.JSX.Element {
  const def = VIEW_KIND_DEFS[kind]
  const Icon = def.icon
  return <Icon className={`size-3.5 ${def.iconClassName}`} />
}

function AddPanelItem({
  kind,
  hint = VIEW_KIND_DEFS[kind].hint,
  onAdd
}: {
  kind: ViewPanelKind
  hint?: string
  onAdd: () => void
}): React.JSX.Element {
  return (
    <DropdownMenuItem data-testid={`view-add-${kind}`} onSelect={onAdd}>
      <KindIcon kind={kind} />
      <span className="flex-1">{VIEW_KIND_DEFS[kind].label}</span>
      {hint && <span className="text-[11px] text-muted-foreground">{hint}</span>}
    </DropdownMenuItem>
  )
}
