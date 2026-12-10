import { reportNeeds, shownSpace, useTabStore, type ReportNeeds } from '@slayzone/tabs-state'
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
 * task's status line — its newest status report (a note, or the reply its agent ended
 * its last turn with). Read from every hub the user is signed in to, and only while
 * something shows them (`reportNeeds`); otherwise absent and nothing shows them.
 */
export function useTaskReportDigest(): {
  statusLines: ReadonlyMap<string, string> | undefined
} {
  const needs = useReportNeeds()
  const reports = useHubReports({ recent: needs.recent })
  let statusLines: Map<string, string> | undefined
  if (needs.lines && reports.recent) {
    statusLines = new Map()
    // Newest first per hub (a task is on one hub): the first status report per task
    // (note, reply; a stored done or blocked) is its headline.
    for (const r of reports.recent) {
      if (isStatusReportType(r.type) && r.text && !statusLines.has(r.taskId))
        statusLines.set(r.taskId, statusLine(r.type, r.text))
    }
  }
  return { statusLines }
}
