import type { TaskTrpcClient } from '../trpc'
import { type DeltaRead, useAcrossHubs } from './acrossHubs'

/**
 * Agent reports across every hub (docs/plans/spaces-and-views.md, "Data across tasks"):
 * each hub's newest reports, read from that hub and tagged with it. What the sidebar
 * (status lines) and view notifications read, so a task on a remote hub counts like one
 * on the default hub.
 *
 * Reads go through `useAcrossHubs`: polled, and never sent to a hub older than
 * `task-reports`.
 */

type RecentOut = Awaited<ReturnType<TaskTrpcClient['reports']['recent']['query']>>

export type HubReport = RecentOut[number] & { hubId: string }

/** One hub's reports; absent until read (or when not wanted). */
export interface HubReportsOf {
  hubId: string
  recent: HubReport[] | undefined
}

export interface HubReports {
  /** Every hub's newest reports (newest first per hub); absent until one hub answered. */
  recent: HubReport[] | undefined
  byHub: HubReportsOf[]
}

const RECENT_LIMIT = 200
const RECENT = { limit: RECENT_LIMIT } as const

type RecentRow = RecentOut[number]
type TaskRefOf = Pick<RecentRow, 'taskTitle' | 'projectId' | 'controllerId' | 'controllerTitle'>

/**
 * The newest reports kept fresh by deltas (`reports.recentSince`, `reports-recent-delta`):
 * read whole once, then each change adds the reports since and re-reads the refs of held
 * tasks whose row or controller changed (a rename shows, a deleted or archived task's
 * reports leave). A change touching no held task and adding no report asks nothing.
 */
export const RECENT_DELTA: DeltaRead<RecentRow> = {
  feature: 'reports-recent-delta',
  read: async (client, held, change) => {
    if (!held) {
      const page = await client.reports.recentSince.query(RECENT)
      return { rows: page.reports, cursor: page.cursor }
    }
    const heldTasks = new Set(held.rows.map((r) => r.taskId))
    const refsFor = change.touched.filter((id) => heldTasks.has(id))
    if (!change.news && refsFor.length === 0) return held
    const page = await client.reports.recentSince.query({
      ...RECENT,
      after: held.cursor,
      ...(refsFor.length > 0 ? { refsFor } : {})
    })
    if (page.full) return { rows: page.reports, cursor: page.cursor }
    return { rows: mergeRecent(held.rows, page.reports, refsFor, page.refs), cursor: page.cursor }
  }
}

/**
 * `held` with `added` (newest first, one row per id), the refs of `asked` tasks applied (an
 * asked task with no ref is gone: its rows leave), cut to the newest {@link RECENT_LIMIT}.
 */
export function mergeRecent(
  held: readonly RecentRow[],
  added: readonly RecentRow[],
  asked: readonly string[],
  refs: Record<string, TaskRefOf | null | undefined>
): RecentRow[] {
  const askedSet = new Set(asked)
  const seen = new Set<string>()
  const out: RecentRow[] = []
  for (const row of [...added, ...held]) {
    if (seen.has(row.id)) continue
    seen.add(row.id)
    if (askedSet.has(row.taskId)) {
      const ref = refs[row.taskId]
      if (!ref) continue
      out.push({ ...row, ...ref })
    } else out.push(row)
  }
  out.sort((a, b) => (a.createdAt < b.createdAt ? 1 : a.createdAt > b.createdAt ? -1 : 0))
  return out.slice(0, RECENT_LIMIT)
}

export function useHubReports(want: { recent: boolean }): HubReports {
  const recent = useAcrossHubs({
    name: 'reports.recent',
    input: RECENT,
    feature: 'task-reports',
    read: (client) => client.reports.recent.query(RECENT),
    // Reports, and the task title and controller each carries.
    refreshOn: ['reports', 'controls', 'row'],
    delta: RECENT_DELTA,
    enabled: want.recent
  })
  return {
    recent: want.recent ? recent.data : undefined,
    byHub: recent.byHub.map(({ hubId, rows }) => ({
      hubId,
      recent: want.recent ? rows : undefined
    }))
  }
}
