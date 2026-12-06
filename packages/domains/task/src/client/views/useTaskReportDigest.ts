import {
  reportNeeds,
  shownSpace,
  useTabStore,
  type OpenAskRow,
  type ReportNeeds
} from '@slayzone/tabs-state'
import { isStatusReportType, statusLine } from '@slayzone/task-contracts'
import { useHubReports } from './hubReports'

/** What is on screen and what notifies, read from the tab store (`reportNeeds`). */
function useReportNeeds(): ReportNeeds {
  const space = useTabStore(shownSpace)
  const views = useTabStore((s) => s.views)
  const activeViewId = useTabStore((s) => s.activeViewId)
  return reportNeeds({ space, views, activeViewId })
}

/**
 * What the sidebar shows from agent reports (docs/plans/spaces-and-views.md): each
 * task's status line — its newest status report — the tasks with an open ask (a Tasks
 * block's reason "asks", Needs me) and the open asks themselves (a view's badge counts
 * them, one per question, like its Inbox). Read from every hub the user is
 * signed in to, and only while something shows them (`reportNeeds`); otherwise both
 * are absent and nothing shows them.
 */
export function useTaskReportDigest(): {
  statusLines: ReadonlyMap<string, string> | undefined
  openAsks: ReadonlySet<string> | undefined
  asks: readonly OpenAskRow[] | undefined
} {
  const needs = useReportNeeds()
  const reports = useHubReports({ asks: needs.asks, recent: needs.recent })
  let statusLines: Map<string, string> | undefined
  if (needs.lines && reports.recent) {
    statusLines = new Map()
    // Newest first per hub (a task is on one hub): the first status report per task
    // (note, done, blocked) is its headline.
    for (const r of reports.recent) {
      if (isStatusReportType(r.type) && r.text && !statusLines.has(r.taskId))
        statusLines.set(r.taskId, statusLine(r.type, r.text))
    }
  }
  const openAsks = reports.asks ? new Set(reports.asks.map((a) => a.taskId)) : undefined
  return { statusLines, openAsks, asks: reports.asks }
}
