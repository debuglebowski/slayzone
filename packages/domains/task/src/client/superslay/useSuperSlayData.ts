import { createContext, useEffect, useState } from 'react'
import { isCompletedStatus, isTerminalStatus, type Project } from '@slayzone/projects-contracts'
import {
  isAgentRunning,
  isConditionGroup,
  superSlayProjectIds,
  nextSnoozeWake,
  superSlayQueue,
  useTabStore,
  waitingTasks,
  type SuperSlayConditions,
  type SuperSlayFacts,
  type SuperSlaySettings,
  type TallySnapshot,
  type WaitingTask
} from '@slayzone/tabs-state'
import { isAcknowledged, isTaskSnoozed, type Task } from '@slayzone/task-contracts'
import type { Tag } from '@slayzone/tags/shared'
import { useTaskBlockers, useTerminalStateStore } from '@slayzone/terminal'
import { useNow } from '@slayzone/ui'
import { useBoardReports, type BoardAsk } from '../views/useBoardReports'

/** setTimeout's longest delay; a later snooze re-arms when it fires. */
const MAX_TIMEOUT_MS = 2 ** 31 - 1

/** The board SuperSlay walks: every hub's tasks and projects, from the composing app. */
export interface SuperSlayBoard {
  tasks: readonly Task[]
  projects: readonly Pick<Project, 'id' | 'name' | 'color' | 'columns_config' | 'sort_order'>[]
  /** Every tag (the Tags condition and sort offer them); absent: none. */
  tags?: readonly Pick<Tag, 'id' | 'name' | 'color'>[]
  /** Each task's tag ids; absent: no task has tags. */
  taskTags?: ReadonlyMap<string, string[]>
}

const NO_TAGS: readonly string[] = []

/** Whether the rules read who orchestrates whom (the Orchestrated condition or sort). */
function usesControlled(settings: Pick<SuperSlaySettings, 'conditions' | 'sorts'>): boolean {
  const inTree = (g: SuperSlayConditions): boolean =>
    g.items.some((it) => (isConditionGroup(it) ? inTree(it) : it.field === 'controlled'))
  return inTree(settings.conditions) || settings.sorts.some((r) => r.field === 'controlled')
}

/**
 * The board for SuperSlay's settings page (its counts), from the composing app around
 * Settings. Absent: the page shows its settings without counts.
 */
export const SuperSlayBoardContext = createContext<SuperSlayBoard | null>(null)

export interface SuperSlayData {
  /** Every task waiting on you (whatever the settings), in board order. */
  waiting: WaitingTask<Task>[]
  /** The ones SuperSlay takes you through, in its order. */
  queue: WaitingTask<Task>[]
  /** What SuperSlay's rules read besides the tasks (a settings preview judges by them too). */
  facts: SuperSlayFacts
  /** Every open ask (the Inbox's), oldest first. */
  openAsks: readonly BoardAsk[]
  /** Tasks whose agent is working now, of SuperSlay's projects, in board order; none left out. */
  working: Task[]
  /** Open tasks left out of SuperSlay (`leftOutTaskIds`), in board order. */
  leftOut: Task[]
  /** Tasks whose agent is working now (every project). */
  workingCount: number
  /** Done, canceled, archived, or gone from the board. */
  closed: (taskId: string) => boolean
  /** A task's main agent state (`taskId:taskId`); undefined without one. */
  mainState: (taskId: string) => string | undefined
  /** The board as a session counts it (`tallySession`). */
  snapshot: () => TallySnapshot
}

/**
 * What SuperSlay shows and counts, read live: the board, every agent's state and what
 * blocks it, the open asks across hubs (the Inbox's read, shared with the sidebar), the
 * open tabs and, when the rules ask, who orchestrates whom. Rules: `@slayzone/tabs-state`
 * `superslay.ts`.
 */
export function useSuperSlayData(
  board: SuperSlayBoard,
  settings: SuperSlaySettings,
  /** Read the open asks (off: no task waits for an ask). */
  want: { asks: boolean } = { asks: true }
): SuperSlayData {
  const states = useTerminalStateStore((s) => s.byId)
  // Agents blocked on a question / permission: they wait on you whatever their state.
  const blockers = useTaskBlockers()
  const reports = useBoardReports({
    digest: false,
    asks: want.asks,
    controls: want.asks && usesControlled(settings)
  })
  const tabs = useTabStore((s) => s.tabs)
  // "Waiting at least 30 min" and Overdue move with the clock; a minute is fine enough.
  const clock = useNow(60_000)
  const columnsOf = new Map(board.projects.map((p) => [p.id, p.columns_config]))
  const stateOf = (taskId: string): string | undefined => states[`${taskId}:${taskId}`]
  // Done for waiting: completed or canceled (a canceled task waits on no one).
  const isClosed = (t: Task): boolean => isTerminalStatus(t.status, columnsOf.get(t.project_id))
  const openAskTaskIds = new Set(reports.openAsks.map((a) => a.taskId))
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
  const waiting = waitingTasks({
    tasks: board.tasks,
    stateOf,
    openAskTaskIds,
    blockers,
    isDone: isClosed,
    now
  })
  const facts: SuperSlayFacts = {
    now,
    controlledIds: new Set(reports.controls.map((c) => c.taskId)),
    openTabIds: new Set(tabs.flatMap((t) => (t.type === 'task' ? [t.taskId] : []))),
    tagsOf: (id) => board.taskTags?.get(id) ?? NO_TAGS
  }
  const queue = superSlayQueue(waiting, settings, facts)
  let workingCount = 0
  const working: Task[] = []
  const leftOut: Task[] = []
  const leftOutIds = new Set(settings.leftOutTaskIds)
  const projectIds = superSlayProjectIds(settings.conditions)
  for (const t of board.tasks) {
    if (t.archived_at) continue
    const out = leftOutIds.has(t.id)
    if (out && !isClosed(t)) leftOut.push(t)
    if (!isAgentRunning(stateOf(t.id))) continue
    workingCount++
    if (!out && (projectIds.length === 0 || projectIds.includes(t.project_id))) working.push(t)
  }

  const byId = new Map(board.tasks.map((t) => [t.id, t]))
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
      // Dealt with: done, archived or canceled, its agent working again (answered), or
      // acknowledged. Snoozed is put away for later, not dealt with (though it counts as
      // acknowledged for the group, `isAcknowledged`).
      settled: (id) => {
        const t = byId.get(id)
        return (
          !!t &&
          (!!t.archived_at ||
            isClosed(t) ||
            isAgentRunning(stateOf(id)) ||
            (isAcknowledged(t) && !isTaskSnoozed(t)))
        )
      }
    }
  }
  return {
    waiting,
    queue,
    facts,
    openAsks: reports.openAsks,
    working,
    leftOut,
    workingCount,
    closed,
    mainState: stateOf,
    snapshot
  }
}
