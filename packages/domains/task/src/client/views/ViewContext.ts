import { createContext, use } from 'react'
import { useTerminalStateStore } from '@slayzone/terminal'
import type { TerminalState } from '@slayzone/terminal-contracts'
import {
  viewShowsRow,
  viewTaskFacts,
  type ViewRowHints,
  type ViewTaskFilter,
  type ViewTaskSource
} from '@slayzone/tabs-state'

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
   * Open an ask in an Inbox: this view's Inbox panel, else a view that has one (Needs
   * me first), else a new Inbox panel here beside `nextTo`.
   */
  showInbox: (askId: string, nextTo?: string) => void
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
 * The board a view's tasks are judged on (tasks, their projects' columns, tags, open
 * asks) and the projects it can be scoped to, from the composing app — the same data
 * its sidebar has, across hubs. Absent: nothing is known about any task, so only the
 * scope (from a row's own project) can be judged.
 */
export interface ViewBoard extends ViewTaskSource {
  projects: readonly { id: string; name: string; color: string; sort_order?: number | null }[]
}

export const ViewBoardContext = createContext<ViewBoard | null>(null)

/**
 * Whether a task's row belongs in the current view: the task is in one of the view's
 * projects (when it has any) and passes any of its task filters (Needs me · Running · In
 * review · Bugs; none: all tasks). Pass what the row itself knows (`projectId`, `asking`
 * for an open ask): it decides for a task the board has not loaded (yet).
 */
export type ViewRowFilter = (taskId: string, row?: ViewRowHints) => boolean

const PASS_ALL: ViewRowFilter = () => true
const NO_STATES: Record<string, TerminalState> = {}

/**
 * THE filter every view panel applies to its rows (Inbox, Activity, Tasks, Timeline,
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
  // Agent states only matter to the Running filter; otherwise a stable empty map, so agent
  // state changes don't re-render every panel.
  const states = useTerminalStateStore((s) =>
    view?.taskFilters.includes('running') ? s.byId : NO_STATES
  )
  if (!view || (view.projectIds.length === 0 && view.taskFilters.length === 0)) return PASS_ALL
  const facts = source
    ? viewTaskFacts(source, (taskId) => states[`${taskId}:${taskId}`])
    : new Map<string, never>()
  const settings = { projectIds: view.projectIds, taskFilters: view.taskFilters }
  return (taskId, row) => viewShowsRow(settings, facts.get(taskId), row)
}
