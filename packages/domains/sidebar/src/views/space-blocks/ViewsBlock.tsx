import { useRef, useState } from 'react'
import {
  DndContext,
  PointerSensor,
  closestCenter,
  useSensor,
  useSensors,
  type DragEndEvent
} from '@dnd-kit/core'
import {
  SortableContext,
  rectSortingStrategy,
  useSortable,
  verticalListSortingStrategy
} from '@dnd-kit/sortable'
import { CSS } from '@dnd-kit/utilities'
import { MoreHorizontal, Pencil, Plus } from 'lucide-react'
import { cn, useNow } from '@slayzone/ui'
import { triageTasks } from '@slayzone/task-contracts'
import {
  configureView,
  useNeedsYouRules,
  VIEW_ICON,
  VIEW_TASK_FILTER_LABEL
} from '@slayzone/task/client'
import type { TerminalState } from '@slayzone/terminal-contracts'
import { useBlockedTaskIds, useTerminalStateStore } from '@slayzone/terminal'
import {
  useTabStore,
  viewBadgeCount,
  viewSummaryCounts,
  viewTaskFacts,
  type ViewDef,
  type ViewsBlock as ViewsBlockDef,
  type ViewTaskFacts
} from '@slayzone/tabs-state'
import {
  actionableReviewCount,
  reviewRowsInView,
  useReviewPrs
} from '@slayzone/worktrees/client/reviews'
import type { SidebarViewContext } from '../types'
import { BlockFrame, type BlockHost } from './BlockFrame'
import { mainStateOf } from './space-data'
import { viewDropIndex } from './viewDrop'

/**
 * A space's Views block (docs/plans/spaces-and-views.md): the views, in order (all, or
 * the ones the block picks), as a list, cards with a summary line, or chips — each with
 * its sidebar badge when the block shows counts (what it counts is the view's own
 * setting). A click shows one in the Home tab; a drag reorders them; ＋ adds one and opens its settings; ⋯
 * (or a double-click to rename in place) configures one; Edit opens the block's own
 * settings (Settings › Spaces, the block picked). ＋ and Edit sit in the title row (without
 * one, the block's settings are in Settings › Spaces only). Framed in a card next to the project cards unless the block turns that off.
 */

const NO_STATES: Record<string, TerminalState> = {}
const NO_FACTS: ReadonlyMap<string, ViewTaskFacts> = new Map()

/**
 * A Pull requests badge's count: the review inbox's PRs that ask me to act, of the view's
 * projects' repos. Mounted only for such a view, so nothing else reads GitHub.
 */
function PrsCount({
  view,
  children
}: {
  view: ViewDef
  children: (n: number) => React.ReactNode
}): React.ReactNode {
  const { rows } = useReviewPrs()
  return children(actionableReviewCount(reviewRowsInView(rows, view.projectIds)))
}

/**
 * A view's badge, always there while it counts (0 too): questions and pull requests to
 * act on in the attention colour, all tasks and nothing to count muted. Null: the block
 * or the view shows none.
 */
function Badge({ view, n }: { view: ViewDef; n: number | null }): React.JSX.Element | null {
  if (n === null) return null
  if (view.badge === 'prs')
    return <PrsCount view={view}>{(count) => <BadgeCount view={view} n={count} />}</PrsCount>
  return <BadgeCount view={view} n={n} />
}

function BadgeCount({ view, n }: { view: ViewDef; n: number }): React.JSX.Element {
  return (
    <span
      data-testid="sidebar-view-badge"
      data-count={n}
      className={cn(
        'shrink-0 rounded-full px-1.5 text-[10px] leading-4 font-semibold tabular-nums',
        (view.badge === 'needs' || view.badge === 'prs' || view.badge === 'triage') && n > 0
          ? 'bg-warning/15 text-warning-foreground'
          : 'bg-muted text-muted-foreground'
      )}
    >
      {n}
    </span>
  )
}

function ConfigureButton({ view }: { view: ViewDef }): React.JSX.Element {
  return (
    <button
      type="button"
      aria-label={`Configure ${view.name}`}
      data-testid="sidebar-view-configure"
      title="Configure view"
      onClick={(e) => {
        e.stopPropagation()
        configureView(view.id)
      }}
      className="invisible shrink-0 rounded p-0.5 text-muted-foreground hover:text-foreground group-hover:visible"
    >
      <MoreHorizontal className="size-3.5" />
    </button>
  )
}

/** Drags start from a view, never from its name being renamed in place. */
class ViewPointerSensor extends PointerSensor {
  static activators = [
    {
      eventName: 'onPointerDown' as const,
      handler: ({ nativeEvent }: { nativeEvent: PointerEvent }): boolean =>
        nativeEvent.isPrimary &&
        nativeEvent.button === 0 &&
        !(nativeEvent.target as HTMLElement | null)?.closest('input')
    }
  ]
}

/** A dragged view's position while it moves. */
function dragStyle(
  transform: Parameters<typeof CSS.Translate.toString>[0],
  transition: string | undefined
): React.CSSProperties {
  return { transform: CSS.Translate.toString(transform), transition }
}

/** The view's name, renamed in place on a double-click. */
function ViewName({
  view,
  preview,
  className
}: {
  view: ViewDef
  preview: boolean
  className?: string
}): React.JSX.Element {
  const [editing, setEditing] = useState(false)
  const [draft, setDraft] = useState(view.name)
  const commit = (): void => {
    useTabStore.getState().renameView(view.id, draft)
    setEditing(false)
  }
  if (editing)
    return (
      <input
        autoFocus
        aria-label="View name"
        value={draft}
        onChange={(e) => setDraft(e.target.value)}
        onBlur={commit}
        onKeyDown={(e) => {
          if (e.key === 'Enter') commit()
          if (e.key === 'Escape') {
            setDraft(view.name)
            setEditing(false)
          }
        }}
        className="min-w-0 flex-1 rounded bg-input px-1 text-sm text-foreground outline-none"
      />
    )
  return (
    <button
      type="button"
      className={cn('min-w-0 flex-1 truncate text-left', className)}
      onClick={() => !preview && useTabStore.getState().openView(view.id)}
      onDoubleClick={() => {
        if (preview) return
        setDraft(view.name)
        setEditing(true)
      }}
    >
      {view.name}
    </button>
  )
}

function ViewRow({
  view,
  count,
  active,
  preview
}: {
  view: ViewDef
  /** Its badge's count; null: no badge. */
  count: number | null
  active: boolean
  preview: boolean
}): React.JSX.Element {
  const Icon = VIEW_ICON[view.icon]
  // Drag to reorder (none in the builder preview).
  const { setNodeRef, transform, transition, isDragging, listeners } = useSortable({
    id: view.id,
    disabled: preview
  })
  return (
    <div
      ref={setNodeRef}
      style={dragStyle(transform, transition)}
      {...(preview ? {} : listeners)}
      data-testid="sidebar-view-row"
      data-view-id={view.id}
      data-active={active}
      className={cn(
        // Names in the foreground colour (they are what you click), icons muted.
        'group mx-1 flex h-8 items-center gap-2 rounded-md px-2 text-sm text-foreground transition-colors',
        active ? 'bg-accent' : 'hover:bg-accent/50',
        isDragging && 'relative z-10 shadow-lg'
      )}
    >
      <Icon className="size-3.5 shrink-0 text-muted-foreground" />
      <ViewName view={view} preview={preview} />
      {!preview && <ConfigureButton view={view} />}
      {/* The count at the far right, past ⋯. */}
      <Badge view={view} n={count} />
    </div>
  )
}

/** What a card's second line says: who needs you, what runs, and where. */
function summaryOf(
  view: ViewDef,
  counts: { needsYou: number; running: number },
  projects: string | undefined
): string {
  const parts = [
    counts.needsYou > 0 ? `${counts.needsYou} need you` : '',
    counts.running > 0 ? `${counts.running} running` : '',
    projects ?? '',
    view.taskFilters.map((f) => VIEW_TASK_FILTER_LABEL[f]).join(', ')
  ].filter(Boolean)
  return parts.length > 0 ? parts.join(' · ') : 'Nothing waiting'
}

function ViewCard({
  view,
  count,
  summary,
  active,
  preview
}: {
  view: ViewDef
  /** Its badge's count; null: no badge. */
  count: number | null
  summary: string
  active: boolean
  preview: boolean
}): React.JSX.Element {
  const Icon = VIEW_ICON[view.icon]
  // Drag to reorder (none in the builder preview).
  const { setNodeRef, transform, transition, isDragging, listeners } = useSortable({
    id: view.id,
    disabled: preview
  })
  return (
    <div
      ref={setNodeRef}
      style={dragStyle(transform, transition)}
      {...(preview ? {} : listeners)}
      data-testid="sidebar-view-row"
      data-view-id={view.id}
      data-active={active}
      data-style="cards"
      className={cn(
        'group mx-1 mb-0.5 rounded-lg border px-2.5 py-1.5 text-sm text-foreground transition-colors',
        active ? 'border-ring bg-accent' : 'border-transparent hover:bg-accent/50',
        isDragging && 'relative z-10 shadow-lg'
      )}
    >
      <div className="flex items-center gap-2">
        <Icon className="size-3.5 shrink-0 text-muted-foreground" />
        <ViewName view={view} preview={preview} className="font-medium text-foreground" />
        {!preview && <ConfigureButton view={view} />}
        {/* The count at the far right, past ⋯. */}
        <Badge view={view} n={count} />
      </div>
      <div
        data-testid="sidebar-view-summary"
        className="mt-0.5 truncate pl-5.5 text-[11px] text-muted-foreground"
      >
        {summary}
      </div>
    </div>
  )
}

function ViewChip({
  view,
  count,
  active,
  preview
}: {
  view: ViewDef
  /** Its badge's count; null: no badge. */
  count: number | null
  active: boolean
  preview: boolean
}): React.JSX.Element {
  const Icon = VIEW_ICON[view.icon]
  // Drag to reorder (none in the builder preview).
  const { setNodeRef, transform, transition, isDragging, listeners } = useSortable({
    id: view.id,
    disabled: preview
  })
  return (
    <button
      ref={setNodeRef}
      style={dragStyle(transform, transition)}
      {...(preview ? {} : listeners)}
      type="button"
      data-testid="sidebar-view-row"
      data-view-id={view.id}
      data-active={active}
      data-style="chips"
      title={`${view.name} · right-click to configure`}
      onClick={() => !preview && useTabStore.getState().openView(view.id)}
      onContextMenu={(e) => {
        if (preview) return
        e.preventDefault()
        configureView(view.id)
      }}
      className={cn(
        'inline-flex h-8 max-w-full items-center gap-2 rounded-full border px-3 text-[13px] text-foreground transition-colors',
        active ? 'border-ring bg-accent' : 'border-border hover:bg-accent/50',
        isDragging && 'relative z-10 shadow-lg'
      )}
    >
      <Icon className="size-3.5 shrink-0 text-muted-foreground" />
      <span className="truncate">{view.name}</span>
      <Badge view={view} n={count} />
    </button>
  )
}

/**
 * One view as a tab of a segmented control (the Tabs style): its icon over its name, its
 * count in the corner. Right-click configures it, as a chip.
 */
function ViewTab({
  view,
  count,
  active,
  preview
}: {
  view: ViewDef
  /** Its badge's count; null: no badge. */
  count: number | null
  active: boolean
  preview: boolean
}): React.JSX.Element {
  const Icon = VIEW_ICON[view.icon]
  // Drag to reorder (none in the builder preview).
  const { setNodeRef, transform, transition, isDragging, listeners } = useSortable({
    id: view.id,
    disabled: preview
  })
  return (
    <button
      ref={setNodeRef}
      style={dragStyle(transform, transition)}
      {...(preview ? {} : listeners)}
      type="button"
      data-testid="sidebar-view-row"
      data-view-id={view.id}
      data-active={active}
      data-style="tabs"
      title={`${view.name} · right-click to configure`}
      onClick={() => !preview && useTabStore.getState().openView(view.id)}
      onContextMenu={(e) => {
        if (preview) return
        e.preventDefault()
        configureView(view.id)
      }}
      className={cn(
        'flex min-w-0 flex-col items-center gap-[3px] rounded-md px-1.5 py-1.5 text-[11px] transition-colors',
        active
          ? 'bg-accent font-medium text-foreground shadow-sm'
          : 'text-muted-foreground hover:bg-accent/50 hover:text-foreground',
        isDragging && 'z-10 shadow-lg'
      )}
    >
      {/* The count sits on the icon's top-right corner, as a superscript. */}
      <span className="relative shrink-0">
        <Icon className="size-4" />
        {count !== null &&
          (view.badge === 'prs' ? (
            <PrsCount view={view}>{(n) => <CornerCount view={view} n={n} />}</PrsCount>
          ) : (
            <CornerCount view={view} n={count} />
          ))}
      </span>
      <span className="max-w-full truncate">{view.name}</span>
    </button>
  )
}

/** A tab's count, a superscript on its icon's corner. */
function CornerCount({ view, n }: { view: ViewDef; n: number }): React.JSX.Element {
  return (
    <span
      data-testid="sidebar-view-badge"
      data-count={n}
      className={cn(
        'absolute -top-1 left-full ml-0.5 text-[9.5px] leading-none font-bold tabular-nums',
        (view.badge === 'needs' || view.badge === 'prs' || view.badge === 'triage') && n > 0
          ? 'text-warning'
          : 'text-muted-foreground'
      )}
    >
      {n}
    </span>
  )
}

/** ＋ New view and ✎ Edit (the block's settings) as small icon buttons: the title row's actions. */
function TitleActions({
  onAdd,
  onEdit
}: {
  onAdd: () => void
  onEdit: (() => void) | null
}): React.JSX.Element {
  const button = 'rounded p-0.5 text-muted-foreground/60 hover:text-foreground'
  return (
    <span className="flex items-center gap-0.5">
      <button
        type="button"
        aria-label="New view"
        data-testid="sidebar-new-view"
        onClick={onAdd}
        className={button}
      >
        <Plus className="size-3.5" />
      </button>
      {onEdit && (
        <button
          type="button"
          aria-label="Edit Views block"
          title="Edit Views block"
          data-testid="sidebar-edit-views"
          onClick={onEdit}
          className={button}
        >
          <Pencil className="size-3" />
        </button>
      )}
    </span>
  )
}

interface ViewsBlockProps {
  block: ViewsBlockDef
  host: BlockHost
  /** The sidebar's data: what the badges and card summaries count. */
  ctx: SidebarViewContext
  /** Preview only: agent states (`taskId:taskId` → state) instead of the live ones. */
  agentStates?: Record<string, TerminalState>
}

/**
 * The block, while views are on (Settings › Views). Off, the sidebar shows nothing for
 * it; the space builder's preview keeps it, saying so, so it can still be picked.
 */
export function ViewsBlock(props: ViewsBlockProps): React.JSX.Element | null {
  const enabled = useTabStore((s) => s.viewsEnabled)
  if (enabled) return <ViewsBlockOn {...props} />
  if (!props.host.preview) return null
  return (
    <BlockFrame
      block={props.block}
      host={props.host}
      count={0}
      empty
      emptyText="Views are off: turn them on in Settings › Views"
      variant={props.block.config.card ? 'card' : 'plain'}
      className="mb-3"
    >
      {null}
    </BlockFrame>
  )
}

function ViewsBlockOn({ block, host, ctx, agentStates }: ViewsBlockProps): React.JSX.Element {
  const allViews = useTabStore((s) => s.views)
  const activeViewId = useTabStore((s) => s.activeViewId)
  const homeShown = useTabStore(
    (s) => s.activeView === 'tabs' && s.tabs[s.activeTabIndex]?.type === 'home'
  )
  const { style, counts, card } = block.config
  const picked = block.config.viewIds ? new Set(block.config.viewIds) : null
  const views = picked ? allViews.filter((v) => picked.has(v.id)) : allViews
  const cards = style === 'cards'
  // Agent states matter to a Needs you or running count (a Needs you badge, a badge of a
  // view filtered on agents, a card's summary); otherwise a stable empty map, so agent
  // changes don't re-render the block.
  const readsAgents = (v: ViewDef): boolean =>
    v.badge === 'needs' ||
    (v.badge === 'all' && (v.taskFilters.includes('running') || v.taskFilters.includes('needs')))
  const needsStates = cards || (counts && views.some(readsAgents))
  const liveStates = useTerminalStateStore((s) =>
    needsStates && !agentStates ? s.byId : NO_STATES
  )
  // Blockers (an agent on a question / permission) put a task in Needs you whatever its
  // state (`agentGroup`). A preview (mock states) has none.
  const blockedSessions = useBlockedTaskIds()
  const needsYou = useNeedsYouRules()
  const facts =
    counts || cards
      ? viewTaskFacts(
          {
            tasks: ctx.tasks,
            columnsByProjectId: ctx.columnsByProjectId,
            tags: ctx.tags,
            taskTags: ctx.taskTags,
            needsYou
          },
          mainStateOf(agentStates ?? liveStates),
          (taskId) => !agentStates && blockedSessions.has(taskId)
        )
      : NO_FACTS
  // A Pull requests badge counts PRs, not tasks: its own component reads them (`PrsCount`).
  // A Needs you badge counts the view's tasks in Needs you. A Triage badge counts the view's projects' tasks in triage (snoozed ones wake on the
  // minute's clock).
  const now = useNow(60_000, { enabled: counts && views.some((v) => v.badge === 'triage') })
  const triageCountOf = (v: ViewDef): number =>
    v.badge === 'triage'
      ? triageTasks(ctx.tasks, ctx.columnsByProjectId ?? new Map(), new Date(now), v.projectIds)
          .length
      : 0
  const countOf = (v: ViewDef): number | null =>
    counts && v.badge !== 'off' ? viewBadgeCount(v, facts, 0, triageCountOf(v)) : null
  // Its projects: one or two by name, more by count; none for all projects.
  const projectsOf = (v: ViewDef): string | undefined => {
    if (v.projectIds.length === 0) return undefined
    if (v.projectIds.length > 2) return `${v.projectIds.length} projects`
    const names = v.projectIds.flatMap((id) => ctx.projects.find((p) => p.id === id)?.name ?? [])
    return names.join(', ') || undefined
  }
  const isActive = (v: ViewDef): boolean => homeShown && activeViewId === v.id

  const add = (): void => {
    if (host.preview) return
    configureView(useTabStore.getState().createView())
  }
  // The block's settings: Settings › Spaces, this block picked (its popover open).
  const edit =
    host.preview || !ctx.onManageSpaces
      ? null
      : (): void => {
          useTabStore.getState().focusStudioBlock(host.spaceId, block.id)
          ctx.onManageSpaces?.()
        }

  // Drag to reorder: onto another view's place among all of them. The click that ends a
  // drag doesn't also open the view.
  const sensors = useSensors(
    useSensor(ViewPointerSensor, { activationConstraint: { distance: 4 } })
  )
  const dragged = useRef(false)
  const drop = ({ active, over }: DragEndEvent): void => {
    const to = viewDropIndex(allViews, String(active.id), over ? String(over.id) : null)
    if (to !== null) useTabStore.getState().moveView(String(active.id), to)
    setTimeout(() => {
      dragged.current = false
    })
  }

  return (
    <BlockFrame
      block={block}
      host={host}
      count={views.length}
      empty={views.length === 0}
      emptyText="No views yet"
      // Tabs are their own framed control (a segmented bar), never inside a second card.
      variant={card && style !== 'tabs' ? 'card' : 'plain'}
      className="mb-3"
      actions={<TitleActions onAdd={add} onEdit={edit} />}
    >
      <div data-testid="sidebar-views" data-style={style}>
        <DndContext
          sensors={sensors}
          collisionDetection={closestCenter}
          onDragStart={() => {
            dragged.current = true
          }}
          onDragEnd={drop}
          onDragCancel={() => {
            dragged.current = false
          }}
        >
          <SortableContext
            items={views.map((v) => v.id)}
            strategy={
              style === 'chips' || style === 'tabs'
                ? rectSortingStrategy
                : verticalListSortingStrategy
            }
          >
            <div
              onClickCapture={(e) => {
                if (!dragged.current) return
                e.preventDefault()
                e.stopPropagation()
              }}
              className={cn(
                style === 'chips' && views.length > 0 && 'flex flex-wrap gap-1.5 px-2 pt-0.5 pb-1',
                // Tabs: one segmented row, wrapping to more rows when the views don't fit.
                style === 'tabs' &&
                  views.length > 0 &&
                  'grid grid-cols-[repeat(auto-fit,minmax(4.5rem,1fr))] gap-0.5 rounded-lg border border-border bg-surface-1 p-[3px]'
              )}
            >
              {views.map((v) =>
                style === 'tabs' ? (
                  <ViewTab
                    key={v.id}
                    view={v}
                    count={countOf(v)}
                    active={isActive(v)}
                    preview={host.preview}
                  />
                ) : style === 'chips' ? (
                  <ViewChip
                    key={v.id}
                    view={v}
                    count={countOf(v)}
                    active={isActive(v)}
                    preview={host.preview}
                  />
                ) : cards ? (
                  <ViewCard
                    key={v.id}
                    view={v}
                    count={countOf(v)}
                    summary={summaryOf(v, viewSummaryCounts(v, facts.values()), projectsOf(v))}
                    active={isActive(v)}
                    preview={host.preview}
                  />
                ) : (
                  <ViewRow
                    key={v.id}
                    view={v}
                    count={countOf(v)}
                    active={isActive(v)}
                    preview={host.preview}
                  />
                )
              )}
            </div>
          </SortableContext>
        </DndContext>
      </div>
    </BlockFrame>
  )
}
