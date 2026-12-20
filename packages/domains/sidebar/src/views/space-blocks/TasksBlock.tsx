import { useEffect, useMemo, useRef, useState, type MouseEvent as ReactMouseEvent } from 'react'
import { useWorktreeColors } from '@slayzone/worktrees/client/useWorktreeColors'
import { useShownComputerPlaces } from './computer-places'
import { cn, useNow } from '@slayzone/ui'
import { useNeedsYouRules } from '@slayzone/task/client'
import type { Task } from '@slayzone/task-contracts'
import type { TerminalState } from '@slayzone/terminal-contracts'
import { useBlockedTaskIds, useTerminalStateStore } from '@slayzone/terminal'
import {
  listsWhatWaitsOnYou,
  tasksBlockReadsAgentGroup,
  useTabStore,
  type TasksBlock as TasksBlockDef
} from '@slayzone/tabs-state'
import type { SidebarViewContext } from '../types'
import {
  agentBucket,
  scopeOfTasks,
  stageOfTasks,
  nestSections,
  rowTimeSince,
  rowTimeTitle,
  sectionsForBlock,
  shortAgeLabel,
  tasksForBlock
} from '../taskLists'
import { sectionRows, TaskSections, TG_ROW_HEIGHT, type TaskBranchCtx } from '../tree-view'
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
  // Agent states matter to conditions on agents, the waiting order, the agent grouping
  // and the rows' time (`tasksBlockReadsAgentGroup`); otherwise a stable empty map, so
  // terminal changes don't re-render the list.
  const needsStates = tasksBlockReadsAgentGroup(config)
  const liveStates = useTerminalStateStore((s) =>
    needsStates && !agentStates ? s.byId : NO_STATES
  )
  const stateOf = mainStateOf(agentStates ?? liveStates)
  // Blockers (an agent on a question / permission) put a task in Needs you whatever
  // its state (`agentGroup`). A preview (mock states) has none.
  const blockedSessions = useBlockedTaskIds()
  const blockedOf = (taskId: string): boolean => !agentStates && blockedSessions.has(taskId)
  // A done task never needs you (`agentGroup`); the Needs you rules say who else may.
  const stageOf = stageOfTasks(doneTaskIds, ctx.columnsByProjectId)
  const needsYou = useNeedsYouRules()
  const scopeOf = scopeOfTasks(needsYou, ctx.columnsByProjectId, taskTags)
  const now = useNow(60_000)

  const listed = tasksForBlock(config, {
    tasks,
    stateOf,
    blockedOf,
    pinnedIds: data.pinnedSet,
    sessionTaskIds: ctx.sessionTaskIds ?? EMPTY_SESSION_TASK_IDS,
    openTabTaskIds: data.openTabOrder,
    doneTaskIds,
    columnsByProjectId: ctx.columnsByProjectId,
    needsYou,
    taskTags,
    activeProjectIds: data.activeProjectIds,
    now: new Date(now)
  })
  // Ordered by when each task started waiting on you: held still while you're in it.
  const waiting = config.sort === 'waiting' && config.groupBy !== 'recent'
  const waitsOnYou = listsWhatWaitsOnYou(config.conditions)
  const manual = config.sort === 'manual' && config.groupBy !== 'recent'
  // Grouped by agent with the manual order: Needs you placed by when each task started
  // waiting on you (`sectionsForBlock`).
  const waitingSections = config.groupBy === 'agent' && manual
  // The manual order is the tree's: tasks arriving in a section are placed as the
  // block's `arrivals` says.
  const placeArrivals = manual
  const listRef = useRef<HTMLDivElement>(null)
  // Every arrival in a section glows; the list holds still while you're in it.
  const placed = useSectionArrivals(
    block.id,
    sectionsForBlock(listed, config, {
      stateOf,
      blockedOf,
      doneTaskIds,
      columnsByProjectId: ctx.columnsByProjectId,
      taskTags,
      needsYou,
      pinnedIds: data.pinnedSet,
      blockedIds: blockedTaskIds,
      projects: data.sortedProjects,
      now: new Date(now)
    }),
    { place: placeArrivals, track: !host.preview, mode: config.arrivals },
    listRef
  )
  const { sections: heldSections, handlers: holdHandlers } = useHeldOrder(
    placed,
    (waiting || waitingSections || (placeArrivals && config.arrivals !== 'in-place')) &&
      !host.preview
  )
  // Sub-tasks under their parents (`nestSections`); a folded parent's (the tree's own
  // `tree_collapsed`) left out of what's drawn, its chevron kept.
  const nested = config.nestSubtasks ? nestSections(heldSections, data.tasksById) : null
  const sections = nested?.sections ?? heldSections
  const tasksWithChildren = nested ? new Set(nested.childrenByParent.keys()) : EMPTY_SET
  const childrenByParent = nested
    ? new Map([...nested.childrenByParent].filter(([id]) => !data.collapsedSet.has(id)))
    : EMPTY_MAP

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

  // Rows top to bottom (a ⇧-click range is a run of them); a folded parent's sub-tasks left out.
  const flatIds = sections.flatMap((s) => sectionRows(s, childrenByParent).map((r) => r.task.id))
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
  // Each row's time ("4m", "2h", "3d"), ticking with `now`: waiting on you, in its
  // agent's state, else its last activity (`rowTimeSince`); its tooltip says which
  // (`rowTimeTitle`).
  const ages = config.time
    ? new Map(
        sections.flatMap((s) =>
          s.tasks.flatMap((t) => {
            const mainState = stateOf(t.id, t.main_agent_tab_id ?? t.id)
            const blocked = blockedOf(t.id)
            const bucket = agentBucket(t, mainState, blocked, stageOf(t), scopeOf(t))
            const since = rowTimeSince(t, bucket)
            if (since == null) return []
            const age = {
              label: shortAgeLabel(since, now),
              title: rowTimeTitle(bucket, mainState, blocked, since, now)
            }
            return [[t.id, age] as const]
          })
        )
      )
    : undefined

  const rowCtx: TaskBranchCtx = {
    childrenByParent,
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
    treeGroupSnoozed: display.treeGroupSnoozed,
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
    tasksWithChildren,
    collapsedTaskIds: data.collapsedSet,
    onToggleCollapse: (id) => {
      if (!host.preview) ctx.onSetCollapsed?.(id, !data.collapsedSet.has(id))
    },
    guideRootDepth: nested ? 1 : 0,
    rowHeight: TG_ROW_HEIGHT,
    projectsById: data.projectsById,
    statusLines,
    ages
  }

  return (
    <BlockFrame
      block={block}
      host={host}
      count={listed.length}
      empty={listed.length === 0}
      emptyText="Nothing to show"
      tone={waitsOnYou ? 'warning' : undefined}
      className={cn('mb-3', waitsOnYou && 'rounded-lg bg-surface-1 pb-1')}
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
