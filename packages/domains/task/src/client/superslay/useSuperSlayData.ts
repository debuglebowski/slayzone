import { createContext, useEffect, useState } from 'react'
import { isCompletedStatus, isTerminalStatus, type Project } from '@slayzone/projects-contracts'
import {
  isAgentRunning,
  superSlayQueue,
  waitingTasks,
  type SuperSlaySettings,
  type TallySnapshot,
  type WaitingTask
} from '@slayzone/tabs-state'
import { isAcknowledged, type Task } from '@slayzone/task-contracts'
import { useBlockedTaskIds, useTerminalStateStore } from '@slayzone/terminal'
import { useBoardReports, type BoardAsk } from '../views/useBoardReports'

/** setTimeout's longest delay; a later snooze re-arms when it fires. */
const MAX_TIMEOUT_MS = 2 ** 31 - 1

/** The board SuperSlay walks: every hub's tasks and projects, from the composing app. */
export interface SuperSlayBoard {
  tasks: readonly Task[]
  projects: readonly Pick<Project, 'id' | 'name' | 'color' | 'columns_config' | 'sort_order'>[]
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
  /** Every open ask (the Inbox's), oldest first. */
  openAsks: readonly BoardAsk[]
  /** Tasks whose agent is working now, of SuperSlay's projects, in board order. */
  working: Task[]
  /** Tasks whose agent is working now (every project). */
  workingCount: number
  /** Done, canceled, archived, or gone from the board. */
  closed: (taskId: string) => boolean
  /** The board as a session counts it (`tallySession`). */
  snapshot: () => TallySnapshot
}

/**
 * What SuperSlay shows and counts, read live: the board, every agent's state, the open
 * asks across hubs (the Inbox's read, shared with the sidebar) and, when orchestrated
 * tasks are skipped, who controls whom. Rules: `@slayzone/tabs-state` `superslay.ts`.
 */
export function useSuperSlayData(
  board: SuperSlayBoard,
  settings: SuperSlaySettings,
  /** Read the open asks (off: no task waits for an ask). */
  want: { asks: boolean } = { asks: true }
): SuperSlayData {
  const states = useTerminalStateStore((s) => s.byId)
  // Agents blocked on a question / permission: they wait on you whatever their state.
  const blockedTaskIds = useBlockedTaskIds()
  const reports = useBoardReports({
    digest: false,
    asks: want.asks,
    controls: want.asks && settings.skipControlled
  })
  const columnsOf = new Map(board.projects.map((p) => [p.id, p.columns_config]))
  const stateOf = (taskId: string): string | undefined => states[`${taskId}:${taskId}`]
  // Done for waiting: completed or canceled (a canceled task waits on no one).
  const isClosed = (t: Task): boolean => isTerminalStatus(t.status, columnsOf.get(t.project_id))
  const openAskTaskIds = new Set(reports.openAsks.map((a) => a.taskId))
  // Snoozed tasks wait on no one until their snooze lapses: the clock moves on then.
  const [now, setNow] = useState(() => Date.now())
  let wakeAt: number | null = null
  for (const t of board.tasks) {
    const until = t.snoozed_until ? Date.parse(t.snoozed_until) : NaN
    if (until > now && (wakeAt === null || until < wakeAt)) wakeAt = until
  }
  useEffect(() => {
    if (wakeAt === null) return
    const delay = Math.min(MAX_TIMEOUT_MS, Math.max(0, wakeAt - Date.now()) + 50)
    const timer = window.setTimeout(() => setNow(Date.now()), delay)
    return () => window.clearTimeout(timer)
  }, [wakeAt, now])
  const waiting = waitingTasks({
    tasks: board.tasks,
    stateOf,
    openAskTaskIds,
    blockedTaskIds,
    isDone: isClosed,
    now
  })
  const controlledIds = new Set(reports.controls.map((c) => c.taskId))
  const queue = superSlayQueue(waiting, settings, controlledIds)
  let workingCount = 0
  const working: Task[] = []
  for (const t of board.tasks) {
    if (t.archived_at || !isAgentRunning(stateOf(t.id))) continue
    workingCount++
    if (!settings.projectIds || settings.projectIds.includes(t.project_id)) working.push(t)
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
      // acknowledged.
      settled: (id) => {
        const t = byId.get(id)
        return (
          !!t &&
          (!!t.archived_at || isClosed(t) || isAgentRunning(stateOf(id)) || isAcknowledged(t))
        )
      }
    }
  }
  return { waiting, queue, openAsks: reports.openAsks, working, workingCount, closed, snapshot }
}
