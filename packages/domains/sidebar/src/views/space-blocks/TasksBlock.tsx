import { useEffect, useMemo, useRef, useState, type MouseEvent as ReactMouseEvent } from 'react'
import { useWorktreeColors } from '@slayzone/worktrees/client/useWorktreeColors'
import { useShownComputerPlaces } from './computer-places'
import { cn, useNow } from '@slayzone/ui'
import type { Task } from '@slayzone/task-contracts'
import type { TerminalState } from '@slayzone/terminal-contracts'
import { useTerminalStateStore } from '@slayzone/terminal'
import { useTabStore, type TasksBlock as TasksBlockDef } from '@slayzone/tabs-state'
import type { SidebarViewContext } from '../types'
import {
  needsReason,
  needsYouSince,
  sectionsForBlock,
  shortAgeLabel,
  showsWaitingTime,
  tasksForBlock,
  WAITING_BUCKETS
} from '../taskLists'
import { TaskSections, TG_ROW_HEIGHT, type TaskBranchCtx } from '../tree-view'
import { BlockFrame, type BlockHost } from './BlockFrame'
import { mainStateOf, useTagsByTaskId, type SpaceData } from './space-data'
import { useHeldOrder } from './useHeldOrder'
import { useSectionArrivals } from './useSectionArrivals'

const NO_TASKS: Task[] = []
const NO_KEYS: string[] = []
const NO_STATES: Record<string, TerminalState> = {}
const EMPTY_SET: Set<string> = new Set()
const EMPTY_MAP: Map<string, Task[]> = new Map()
const EMPTY_SESSION_TASK_IDS = new Set<string>()
const NOOP = (): void => {
  // List rows have no sub-tasks to fold.
}

/**
 * A space's Tasks block: a list of tasks from every project (see `TasksBlockConfig`) —
 * what needs you, running agents, pinned tasks, open tabs or any filtered list —
 * grouped, ordered and limited as the block says. Rows are the tree's task rows: click
 * opens, ⌘-click / ⇧-click select (for the bulk menu), double-click renames.
 */
export function TasksBlock({
  ctx,
  block,
  host,
  data,
  agentStates
}: {
  ctx: SidebarViewContext
  block: TasksBlockDef
  host: BlockHost
  data: SpaceData
  /** Preview only: agent states (`taskId:taskId` → state) instead of the live ones. */
  agentStates?: Record<string, TerminalState>
}): React.JSX.Element | null {
  const config = block.config
  const display = config.display
  // Folded sections, kept per block (a preview shows them as the sidebar has them).
  const foldedKeys = useTabStore((s) => s.taskSectionsCollapsed[block.id] ?? NO_KEYS)
  const collapsedSections = useMemo(() => new Set(foldedKeys), [foldedKeys])
  const { tasks, projects, doneTaskIds, taskTags, tags, blockedTaskIds } = ctx
  const sessionTaskIds = ctx.sessionTaskIds ?? EMPTY_SESSION_TASK_IDS
  // Agent states matter to what needs you, running agents, the agent grouping and the
  // reason; otherwise a stable empty map, so terminal changes don't re-render the list.
  const needsStates =
    config.show === 'needs' ||
    config.show === 'running' ||
    config.groupBy === 'agent' ||
    config.reason
  const liveStates = useTerminalStateStore((s) =>
    needsStates && !agentStates ? s.byId : NO_STATES
  )
  const stateOf = mainStateOf(agentStates ?? liveStates)
  const now = useNow(60_000)

  const listed = tasksForBlock(config, {
    tasks,
    stateOf,
    pinnedIds: data.pinnedSet,
    sessionTaskIds,
    openTabTaskIds: data.openTabOrder,
    doneTaskIds,
    taskTags,
    activeProjectIds: data.activeProjectIds,
    now: new Date(now)
  })
  const needs = config.show === 'needs'
  const manual = config.sort === 'manual' && config.groupBy !== 'recent'
  // Grouped by agent with the manual order: Needs you / Idle placed by when each task
  // started waiting on you (`sectionsForBlock`), with its age on the row.
  const waitingSections = config.groupBy === 'agent' && manual
  // Lists whose manual order is the tree's: tasks arriving in a section are placed as
  // the block's `arrivals` says (pinned / open tabs keep their own order; what needs
  // you is placed by the hub's times).
  const placeArrivals = manual && (config.show === 'all' || config.show === 'running')
  const listRef = useRef<HTMLDivElement>(null)
  // Every arrival in a section glows; the list holds still while you're in it.
  const placed = useSectionArrivals(
    block.id,
    sectionsForBlock(listed, config, {
      stateOf,
      pinnedIds: data.pinnedSet,
      blockedIds: blockedTaskIds,
      projects: data.sortedProjects,
      now: new Date(now)
    }),
    { place: placeArrivals, track: !host.preview, mode: config.arrivals },
    listRef
  )
  const { sections, handlers: holdHandlers } = useHeldOrder(
    placed,
    (needs || waitingSections || (placeArrivals && config.arrivals !== 'in-place')) && !host.preview
  )

  const tagsByTaskId = useTagsByTaskId(display.treeShowTags, tags, taskTags)
  const worktreeColors = useWorktreeColors(display.treeShowWorktree ? tasks : NO_TASKS, projects)
  const computerPlaces = useShownComputerPlaces(display.treeShowComputer, tasks, projects)

  // Row selection is the block's own: a range is a run of this list.
  const [selectedTaskIds, setSelectedTaskIds] = useState<Set<string>>(() => new Set())
  const [anchorId, setAnchorId] = useState<string | null>(null)
  const [editingTaskId, setEditingTaskId] = useState<string | null>(null)
  const hasSelection = selectedTaskIds.size > 0
  useEffect(() => {
    if (!hasSelection) return
    const onKeyDown = (e: KeyboardEvent): void => {
      if (e.key !== 'Escape' || e.defaultPrevented) return
      const el = document.activeElement as HTMLElement | null
      if (el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.isContentEditable))
        return
      setSelectedTaskIds(new Set())
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [hasSelection])

  const flatIds = sections.flatMap((s) => s.tasks.map((t) => t.id))
  const onRowSelectClick = (event: ReactMouseEvent<HTMLButtonElement>, taskId: string): void => {
    if (host.preview) return
    if (event.shiftKey && anchorId && anchorId !== taskId) {
      event.preventDefault()
      const a = flatIds.indexOf(anchorId)
      const b = flatIds.indexOf(taskId)
      if (a < 0 || b < 0) return
      const [lo, hi] = a < b ? [a, b] : [b, a]
      setSelectedTaskIds(new Set(flatIds.slice(lo, hi + 1)))
      return
    }
    if (event.metaKey || event.ctrlKey) {
      event.preventDefault()
      setSelectedTaskIds((prev) => {
        const next = new Set(prev)
        if (next.has(taskId)) next.delete(taskId)
        else next.add(taskId)
        return next
      })
      setAnchorId(taskId)
      return
    }
    setSelectedTaskIds(new Set([taskId]))
    setAnchorId(taskId)
    ctx.onTaskClick?.(taskId)
  }
  const commitEdit = (id: string, value: string): void => {
    setEditingTaskId(null)
    const trimmed = value.trim()
    if (!trimmed || trimmed === (data.tasksById.get(id)?.title ?? '').trim()) return
    ctx.onTaskFieldUpdate?.(id, { title: trimmed })
  }

  const statusLines = config.statusLine ? ctx.taskStatusLines : undefined
  const reasons = config.reason
    ? new Map(
        listed.flatMap((t) => {
          const why = needsReason(t, stateOf(t.id), ctx.taskOpenAsks?.has(t.id) ?? false)
          return why ? [[t.id, why] as const] : []
        })
      )
    : undefined
  // How long each task has needed you ("4m", "2h", "3d"), ticking with `now`.
  const waiting = !showsWaitingTime(config)
    ? null
    : needs
      ? listed
      : waitingSections
        ? sections.flatMap((s) => (WAITING_BUCKETS.has(s.key) ? s.tasks : []))
        : null
  const ages = waiting
    ? new Map(
        waiting.flatMap((t) => {
          const since = needsYouSince(t)
          return since != null ? [[t.id, shortAgeLabel(since, now)] as const] : []
        })
      )
    : undefined

  const rowCtx: TaskBranchCtx = {
    childrenByParent: EMPTY_MAP,
    activeTaskId: data.activeTaskId,
    openTabTaskIds: data.openTabTaskIds,
    doneTaskIds,
    taskProgress: ctx.taskProgress,
    columnsByProjectId: ctx.columnsByProjectId,
    pinnedSet: data.pinnedSet,
    selectedTaskIds,
    selectedTaskIdArr: [...selectedTaskIds],
    activeDragTaskId: null,
    treeShowStatus: display.treeShowStatus,
    treeShowPriority: display.treeShowPriority,
    treeShowWorktree: display.treeShowWorktree,
    worktreeColors,
    computerPlaces,
    tagsByTaskId,
    blockedBadgeTaskIds: (display.treeShowBlockedBadge && blockedTaskIds) || EMPTY_SET,
    treeCrossOutDone: display.treeCrossOutDone,
    treeGroupBy: 'none',
    treeGroupPinned: display.treeGroupPinned,
    treeGroupBlocked: display.treeGroupBlocked,
    blockedTaskIds,
    onTaskClick: ctx.onTaskClick,
    onRowSelectClick,
    onCloseTab: ctx.onCloseTab,
    onCloseTabAndShutdownAgent: ctx.onCloseTabAndShutdownAgent,
    onOpenTaskInBackground: ctx.onOpenTaskInBackground,
    taskContextMenuRender: ctx.taskContextMenuRender,
    taskBulkContextMenuRender: ctx.taskBulkContextMenuRender,
    dragEnabled: false,
    editingTaskId,
    onStartEdit: (id) => !host.preview && setEditingTaskId(id),
    onCommitEdit: commitEdit,
    onCancelEdit: () => setEditingTaskId(null),
    tasksWithChildren: EMPTY_SET,
    collapsedTaskIds: EMPTY_SET,
    onToggleCollapse: NOOP,
    rowHeight: TG_ROW_HEIGHT,
    projectsById: data.projectsById,
    statusLines,
    reasons,
    ages
  }

  return (
    <BlockFrame
      block={block}
      host={host}
      count={listed.length}
      empty={listed.length === 0}
      emptyText="Nothing to show"
      tone={needs ? 'warning' : undefined}
      className={cn('mb-3', needs && 'rounded-lg bg-surface-1 pb-1')}
    >
      <div ref={listRef} data-testid="tasks-block-list" {...holdHandlers}>
        <TaskSections
          sections={sections}
          groupBy={config.groupBy}
          ctx={rowCtx}
          collapsed={collapsedSections}
          onToggle={(key, folded) => {
            if (!host.preview) useTabStore.getState().setTaskSectionCollapsed(block.id, key, folded)
          }}
        />
      </div>
    </BlockFrame>
  )
}
