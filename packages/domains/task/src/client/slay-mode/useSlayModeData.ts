import { createContext, useEffect, useState } from 'react'
import { isCompletedStatus, isTerminalStatus, type Project } from '@slayzone/projects-contracts'
import {
  activeProjectIds,
  isAgentRunning,
  isConditionGroup,
  slayModeProjectIds,
  nextSnoozeWake,
  ownSlayModeRules,
  smartContextFromRest,
  snoozedAndBlockedTasks,
  slayModeMayTake,
  slayModeQueue,
  slayModeSpace,
  slayModeTakes,
  spaceTaskIds,
  spaceTaskOrder,
  useTabStore,
  waitingTasks,
  type SlayModeConditions,
  type SlayModeFacts,
  type SlayModeRules,
  type SlayModeSettings,
  type Space,
  type SpaceOrderInput,
  type TallySnapshot,
  type WaitingTask
} from '@slayzone/tabs-state'
import {
  boardNeedsYouContext,
  isTaskSnoozed,
  taskNeedsYouScope,
  taskStage,
  refineTasks,
  triageTasks,
  type Task
} from '@slayzone/task-contracts'
import type { RestState } from '@slayzone/rest'
import type { Tag } from '@slayzone/tags/shared'
import { useTaskBlockers, useTerminalStateStore } from '@slayzone/terminal'
import { useNow } from '@slayzone/ui'
import { useNeedsYouRules } from '../needs-you/useNeedsYouRules'
import { useBoardReports } from '../views/useBoardReports'
import { useSlayMode } from './slayModeStore'

/** setTimeout's longest delay; a later snooze re-arms when it fires. */
const MAX_TIMEOUT_MS = 2 ** 31 - 1

/** The board Slay Mode walks: every hub's tasks and projects, from the composing app. */
export interface SlayModeBoard {
  tasks: readonly Task[]
  projects: readonly (Pick<
    Project,
    'id' | 'name' | 'color' | 'columns_config' | 'sort_order' | 'estimate_scale'
  > &
    Partial<Pick<Project, 'starred'>>)[]
  /** Every tag (the Tags condition and sort offer them); absent: none. */
  tags?: readonly Pick<Tag, 'id' | 'name' | 'color' | 'project_id'>[]
  /** Each task's tag ids; absent: no task has tags. */
  taskTags?: ReadonlyMap<string, string[]>
  /** Tasks blocked now — by hand, by a task not yet there, by a task on another hub;
   *  absent: only the flag set by hand is known. */
  blockedTaskIds?: ReadonlySet<string>
  /** Tasks with a live agent session, as the sidebar's blocks read them; absent: none. */
  sessionTaskIds?: ReadonlySet<string>
}

const NO_TAGS: readonly string[] = []
const NO_IDS: ReadonlySet<string> = new Set()
const NO_SPACES: readonly Space[] = []

/** Whether the rules read who orchestrates whom (the Orchestrated condition or sort). */
function usesControlled(settings: Pick<SlayModeSettings, 'conditions' | 'sorts'>): boolean {
  const inTree = (g: SlayModeConditions): boolean =>
    g.items.some((it) => (isConditionGroup(it) ? inTree(it) : it.field === 'controlled'))
  return inTree(settings.conditions) || settings.sorts.some((r) => r.field === 'controlled')
}

/**
 * The board for Slay Mode's settings page (its counts), from the composing app around
 * Settings. Absent: the page shows its settings without counts.
 */
export const SlayModeBoardContext = createContext<SlayModeBoard | null>(null)

export interface SlayModeData {
  /** The space whose sidebar blocks Slay Mode follows (`slayModeSpace`), when they list any
   *  task; null: conditions pick (`rules`). */
  space: { name: string } | null
  /** The conditions and order that pick without `space`: the space's own Slay Mode rules
   *  (`ownSlayModeRules`), else the settings'. */
  rules: SlayModeRules
  /** The space the sidebar shows, whether it lists tasks or not; null: none (spaces off). */
  spaceId: string | null
  /** How many tasks wait on you in a space, as Slay Mode would take them there. */
  waitingIn: (space: Space) => number
  /** The projects Slay Mode's tasks are of; empty: every project. */
  projectIds: string[]
  /** Every task waiting on you (whatever the settings), in board order. */
  waiting: WaitingTask<Task>[]
  /** The ones Slay Mode takes you through, in its order. */
  queue: WaitingTask<Task>[]
  /** What Slay Mode's rules read besides the tasks (a settings preview judges by them too). */
  facts: SlayModeFacts
  /** Tasks whose agent is working now, of Slay Mode's projects (a space's own rules: the ones
   *  they could take), in board order; none left out, snoozed or blocked (they join Needs you when they stop). */
  working: Task[]
  /** Snoozed tasks Slay Mode takes once they wake, soonest first (`snoozedAndBlockedTasks`). */
  snoozed: Task[]
  /** Blocked tasks Slay Mode takes once what blocks them clears, soonest first. */
  blocked: Task[]
  /** Open tasks left out of Slay Mode (`leftOutTaskIds`), in board order. */
  leftOut: Task[]
  /** Tasks whose agent is working now (every project). */
  workingCount: number
  /**
   * Triage: tasks in triage (not yet accepted, not snoozed) of the space or, without one,
   * Slay Mode's projects,
   * newest first (`triageTasks`) — what Triage mode walks.
   */
  inbox: Task[]
  /**
   * Refine: tasks of the space or, without one, Slay Mode's projects in Todo, then Backlog, by priority
   * (`refineTasks`) — what Refine mode walks (its Not now ones last: `notNowLast`).
   */
  refine: Task[]
  /** Done, canceled, archived, or gone from the board. */
  closed: (taskId: string) => boolean
  /** A task's main agent state (`taskId:taskId`); undefined without one. */
  mainState: (taskId: string) => string | undefined
  /** The board as a session counts it (`tallySession`). */
  snapshot: () => TallySnapshot
}

/**
 * What Slay Mode shows and counts, read live: the board, every agent's state and what
 * blocks it (Needs you: by the Needs you rules), the open tabs and, when the rules ask, who
 * orchestrates whom. Rules: `@slayzone/tabs-state`
 * `slay-mode.ts`.
 */
export function useSlayModeData(
  board: SlayModeBoard,
  settings: SlayModeSettings,
  want: {
    /** Read who orchestrates whom when the rules ask. Default on; off while Slay Mode is out of sight. */
    controls?: boolean
    /** Where the user's rest stands (`useRest`), for the Smart rule; null: not known. */
    rest?: RestState | null
  } = {}
): SlayModeData {
  const states = useTerminalStateStore((s) => s.byId)
  // Agents blocked on a question / permission: they wait on you whatever their state.
  const blockers = useTaskBlockers()
  // Which tasks can need you at all (Settings › Needs you).
  const needsYou = useNeedsYouRules()
  const shown = useTabStore(slayModeSpace)
  // The spaces with Slay Mode rules of their own (the space menu counts each one's tasks).
  const ownRules = useTabStore((s) => (s.spacesEnabled ? s.spaces : NO_SPACES)).flatMap(
    (space) => ownSlayModeRules(space) ?? []
  )
  const reports = useBoardReports({
    digest: false,
    controls: (want.controls ?? true) && [settings, ...ownRules].some(usesControlled)
  })
  const tabs = useTabStore((s) => s.tabs)
  const arrivals = useTabStore((s) => s.taskSectionArrivals)
  // Not now (N): put back for this session.
  const notNow = useSlayMode((s) => s.notNow)
  // "Waiting at least 30 min" and Overdue move with the clock; a minute is fine enough.
  const clock = useNow(60_000)
  const columnsOf = new Map(board.projects.map((p) => [p.id, p.columns_config]))
  const mainTabOf = new Map(board.tasks.map((task) => [task.id, task.main_agent_tab_id ?? task.id]))
  const stateOf = (taskId: string): string | undefined =>
    states[`${taskId}:${mainTabOf.get(taskId) ?? taskId}`]
  // Done for waiting: completed or canceled (a canceled task waits on no one).
  const isClosed = (t: Task): boolean => isTerminalStatus(t.status, columnsOf.get(t.project_id))
  // Snoozed tasks wait on no one until their snooze lapses: the clock moves on then.
  const [wokeAt, setWokeAt] = useState(0)
  const now = Math.max(clock, wokeAt)
  const wakeAt = nextSnoozeWake(board.tasks, now)
  useEffect(() => {
    if (wakeAt === null) return
    const delay = Math.min(MAX_TIMEOUT_MS, Math.max(0, wakeAt - Date.now()) + 50)
    const timer = window.setTimeout(() => setWokeAt(Date.now()), delay)
    return () => window.clearTimeout(timer)
  }, [wakeAt, now])
  const needsYouCtx = boardNeedsYouContext(
    needsYou,
    (projectId) => columnsOf.get(projectId),
    (taskId) => board.taskTags?.get(taskId) ?? NO_TAGS
  )
  const waitingInput = {
    tasks: board.tasks,
    stateOf,
    blockers,
    blockedIds: board.blockedTaskIds,
    stageOf: (t: Task) => taskStage(t.status, columnsOf.get(t.project_id), isClosed(t)),
    scopeOf: (t: Task) => taskNeedsYouScope(t, needsYouCtx),
    now
  }
  const waiting = waitingTasks(waitingInput)
  const byId = new Map(board.tasks.map((t) => [t.id, t]))
  const openTabTaskIds = tabs.flatMap((t) => (t.type === 'task' ? [t.taskId] : []))
  const openTabIds = new Set(openTabTaskIds)
  const sessionTaskIds = board.sessionTaskIds ?? NO_IDS
  // The space's tasks, by its blocks' own rules: `held` as they stand now, in the order the
  // sidebar shows them; `coming` as they would stand once they need you (working, snoozed,
  // blocked and not yet started ones).
  const spaceInput: SpaceOrderInput = {
    tasks: board.tasks,
    projects: [...board.projects].sort((a, b) => (a.sort_order ?? 0) - (b.sort_order ?? 0)),
    openTabTaskIds,
    blockedIds: board.blockedTaskIds,
    arrivals,
    stateOf: (taskId, tabId = taskId) => states[`${taskId}:${tabId}`],
    blockedOf: (taskId) => blockers.has(taskId),
    pinnedIds: new Set(board.tasks.flatMap((t) => (t.pinned ? [t.id] : []))),
    openTabSet: openTabIds,
    // Done as the sidebar has it: completed (a canceled task is not).
    doneTaskIds: new Set(
      board.tasks.flatMap((t) =>
        isCompletedStatus(t.status, columnsOf.get(t.project_id)) ? [t.id] : []
      )
    ),
    columnsByProjectId: columnsOf,
    needsYou,
    sessionTaskIds,
    taskTags: board.taskTags,
    activeProjectIds: activeProjectIds(board.tasks, board.projects, openTabIds, sessionTaskIds),
    now: new Date(now)
  }
  const order = shown && spaceTaskOrder(shown, spaceInput)
  const held = order && new Set(order)
  const coming = shown && spaceTaskIds(shown, spaceInput, { needsYou: true })
  // Rules of its own: they pick from every task and order them; the blocks still say what
  // Triage and Refine walk.
  const own = ownSlayModeRules(shown)
  const { leftOutTaskIds } = settings
  const rules: SlayModeRules = { ...(own ?? settings), leftOutTaskIds }
  const facts: SlayModeFacts = {
    now,
    spaceTaskIds: own ? null : held,
    emptyProjectTakesNone: !!own,
    controlledIds: new Set(reports.controls.map((c) => c.taskId)),
    openTabIds,
    tagsOf: (id) => board.taskTags?.get(id) ?? NO_TAGS,
    // The Smart rule: the next meeting and the rest meter, as the hub pushes them, and
    // each wait's next turn time estimate, as its agent said.
    smart: {
      ...smartContextFromRest(want.rest ?? null, now),
      nextTurnTimeEstimateOf: (id) => byId.get(id)?.next_turn_time_estimate_minutes ?? null
    }
  }
  const queue = slayModeQueue(waiting, rules, facts, notNow)
  const waitingIn = (space: Space): number => {
    const itsOwn = ownSlayModeRules(space)
    const itsRules = { ...(itsOwn ?? settings), leftOutTaskIds }
    const inIt: SlayModeFacts = {
      ...facts,
      spaceTaskIds: itsOwn ? null : spaceTaskIds(space, spaceInput),
      emptyProjectTakesNone: !!itsOwn
    }
    return waiting.filter((w) => slayModeTakes(itsRules, w, inIt)).length
  }
  const { snoozed, blocked } = snoozedAndBlockedTasks(waitingInput, rules, {
    ...facts,
    spaceTaskIds: own ? null : coming
  })
  const away = new Set([...snoozed, ...blocked].map((t) => t.id))
  let workingCount = 0
  const working: Task[] = []
  const leftOut: Task[] = []
  const leftOutIds = new Set(leftOutTaskIds)
  const conditionProjectIds = held ? [] : slayModeProjectIds(settings.conditions)
  const projectIds = own
    ? slayModeProjectIds(own.conditions).sort()
    : coming
      ? [...new Set(board.tasks.flatMap((t) => (coming.has(t.id) ? [t.project_id] : [])))].sort()
      : conditionProjectIds
  const inSpace = (t: Task): boolean => !held || held.has(t.id) || !!coming?.has(t.id)
  const takes = (t: Task): boolean =>
    own
      ? slayModeMayTake(rules, t, facts)
      : inSpace(t) &&
        (conditionProjectIds.length === 0 || conditionProjectIds.includes(t.project_id))
  for (const t of board.tasks) {
    if (t.archived_at) continue
    const out = leftOutIds.has(t.id)
    if (out && !isClosed(t)) leftOut.push(t)
    if (!isAgentRunning(stateOf(t.id))) continue
    workingCount++
    if (!out && !away.has(t.id) && takes(t)) working.push(t)
  }

  // What Triage and Refine walk while nothing needs you: the space's tasks too.
  const pool = held ? board.tasks.filter(inSpace) : board.tasks
  const inbox = triageTasks(pool, columnsOf, new Date(now), conditionProjectIds)
  const refine = refineTasks(pool, columnsOf, new Date(now), { projectIds: conditionProjectIds })

  const closed = (id: string): boolean => {
    const t = byId.get(id)
    return !t || !!t.archived_at || isClosed(t)
  }

  const snapshot = (): TallySnapshot => {
    const openIds = new Set<string>()
    const doneIds = new Set<string>()
    for (const t of board.tasks) {
      if (isCompletedStatus(t.status, columnsOf.get(t.project_id))) doneIds.add(t.id)
      else if (!t.archived_at && !isClosed(t)) openIds.add(t.id)
    }
    return {
      waitingIds: new Set(waiting.map((w) => w.task.id)),
      openIds,
      doneIds,
      closed: (id) => byId.has(id) && closed(id),
      // A task that stopped waiting was dealt with: done, archived or canceled, its agent
      // working again (answered), or out of Needs you by your hand (back to Todo, blocked,
      // out of the rules). Snoozed is put away for later, not dealt with.
      settled: (id) => {
        const t = byId.get(id)
        return (
          !!t &&
          (!!t.archived_at || isClosed(t) || isAgentRunning(stateOf(id)) || !isTaskSnoozed(t, now))
        )
      }
    }
  }
  return {
    space: held && shown && !own ? { name: shown.name } : null,
    rules,
    spaceId: shown?.id ?? null,
    waitingIn,
    projectIds,
    waiting,
    queue,
    facts,
    working,
    snoozed,
    blocked,
    leftOut,
    workingCount,
    inbox,
    refine,
    closed,
    mainState: stateOf,
    snapshot
  }
}
