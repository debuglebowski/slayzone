import { createContext, use } from 'react'
import { useNow } from '@slayzone/ui'
import { useBlockedTaskIds, useTerminalStateStore } from '@slayzone/terminal'
import type { TerminalState } from '@slayzone/terminal-contracts'
import type { Task } from '@slayzone/task-contracts'
import {
  needsYouSince,
  viewShowsRow,
  viewTaskFacts,
  type ViewRowHints,
  type ViewTaskRow,
  type ViewTaskFilter,
  type ViewTaskSource
} from '@slayzone/tabs-state'
import { useNeedsYouRules } from '../needs-you/useNeedsYouRules'

/** What a view's panels know of their view (ViewPage provides it). */
export interface ViewPanelContext {
  viewId: string
  /** The view's projects; empty: all projects. */
  projectIds: string[]
  /** Which of those projects' tasks the view shows (Configure view › Tasks); empty: all. */
  taskFilters: ViewTaskFilter[]
  /** A column or divider drag is live: native views hide meanwhile. */
  isResizing: boolean
  /**
   * The title row's place for the Tasks board's Filter and Display when the board is
   * the page alone (as the project Home showed them); null until mounted.
   */
  toolbarSlot: HTMLElement | null
}

export const ViewContext = createContext<ViewPanelContext | null>(null)

export function useViewContext(): ViewPanelContext {
  const value = use(ViewContext)
  if (!value) throw new Error('useViewContext: no view above this panel')
  return value
}

/**
 * The board a view's tasks are judged on (tasks, their projects' columns, tags; with
 * the agents' state, from the terminal store) and the projects it can be scoped to, from the composing app — the same data
 * its sidebar has, across hubs. Absent: nothing is known about any task, so only the
 * scope (from a row's own project) can be judged.
 */
export interface ViewBoard extends ViewTaskSource {
  projects: readonly { id: string; name: string; color: string; sort_order?: number | null }[]
  /** Every tag (any project), with its colour where known (a picker shows it). */
  tags?: readonly { id: string; name: string; color?: string }[]
}

export const ViewBoardContext = createContext<ViewBoard | null>(null)

/**
 * Whether a task's row belongs in the current view: the task is in one of the view's
 * projects (when it has any) and passes any of its task filters (Needs me · Running · In
 * review · Bugs; none: all tasks). Pass what the row itself knows (`projectId`): it
 * decides for a task the board has not loaded (yet).
 */
export type ViewRowFilter = (taskId: string, row?: ViewRowHints) => boolean

const PASS_ALL: ViewRowFilter = () => true
const NO_STATES: Record<string, TerminalState> = {}

/**
 * THE filter every view panel applies to its rows (Activity, Tasks, Timeline,
 * Orchestrator…), so a view's settings mean the same in all of them:
 *
 * ```tsx
 * const inView = useViewTaskFilter()
 * const rows = all.filter((r) => inView(r.taskId, { projectId: r.projectId }))
 * ```
 *
 * Outside a view (a panel shown elsewhere) it lets everything through. Rules:
 * `@slayzone/tabs-state` `view-tasks.ts` (`viewShowsTask`).
 */
export function useViewTaskFilter(): ViewRowFilter {
  const view = use(ViewContext)
  const source = use(ViewBoardContext)
  // Agent states only matter to the Running and Needs me filters; otherwise a stable empty
  // map, so agent state changes don't re-render every panel.
  const states = useTerminalStateStore((s) =>
    view?.taskFilters.includes('running') || view?.taskFilters.includes('needs')
      ? s.byId
      : NO_STATES
  )
  const blocked = useBlockedTaskIds()
  const needsYou = useNeedsYouRules()
  if (!view || (view.projectIds.length === 0 && view.taskFilters.length === 0)) return PASS_ALL
  const facts = source
    ? viewTaskFacts(
        { ...source, needsYou },
        (taskId, tabId = taskId) => states[`${taskId}:${tabId}`],
        (taskId) => blocked.has(taskId)
      )
    : new Map<string, never>()
  const settings = { projectIds: view.projectIds, taskFilters: view.taskFilters }
  return (taskId, row) => viewShowsRow(settings, facts.get(taskId), row)
}

/** The row fields saying since when a task needs you (`needsYouSince`), when the board has them. */
type SinceFields = Partial<
  Pick<
    Task,
    | 'needs_attention'
    | 'needs_attention_at'
    | 'agent_state_at'
    | 'last_interaction_at'
    | 'untouched'
    | 'created_at'
    | 'accepted_at'
  >
>

/**
 * Since when (epoch ms) each task of the view's board needs you, if it does now (Needs
 * you: the agent group by the Needs you rules); null when it does not. Unknown tasks: null.
 * When it began: `needsYouSince` (flagged unread, else its agent's last change), else now.
 */
export function useViewWaitingSince(): (taskId: string) => number | null {
  const source = use(ViewBoardContext)
  const states = useTerminalStateStore((s) => s.byId)
  const blocked = useBlockedTaskIds()
  const needsYou = useNeedsYouRules()
  // Fresh each minute at least: a task stays waiting from the same moment.
  const now = useNow(60_000)
  const since = waitingSinceOf(source && { ...source, needsYou }, states, blocked, now)
  return (taskId) => since.get(taskId) ?? null
}

/** {@link useViewWaitingSince}'s answers: each task in Needs you → since when. */
function waitingSinceOf(
  source: ViewBoard | null,
  states: Readonly<Record<string, TerminalState>>,
  blocked: ReadonlySet<string>,
  now: number
): Map<string, number> {
  const since = new Map<string, number>()
  if (!source) return since
  const facts = viewTaskFacts(
    source,
    (taskId, tabId = taskId) => states[`${taskId}:${tabId}`],
    (taskId) => blocked.has(taskId),
    now
  )
  for (const t of source.tasks) {
    if (!facts.get(t.id)?.needsYou) continue
    const row = t as ViewTaskRow & SinceFields
    const at = needsYouSince({
      needs_attention: row.needs_attention ?? false,
      needs_attention_at: row.needs_attention_at ?? null,
      agent_state_at: row.agent_state_at ?? null,
      last_interaction_at: row.last_interaction_at ?? null,
      untouched: row.untouched ?? false,
      accepted_at: row.accepted_at ?? null,
      created_at: row.created_at ?? ''
    })
    since.set(t.id, at ?? now)
  }
  return since
}
