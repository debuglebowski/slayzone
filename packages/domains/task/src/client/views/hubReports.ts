import type { TaskTrpcClient } from '../trpc'
import { useAcrossHubs } from './acrossHubs'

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

export function useHubReports(want: { recent: boolean }): HubReports {
  const recent = useAcrossHubs({
    name: 'reports.recent',
    input: RECENT,
    feature: 'task-reports',
    read: (client) => client.reports.recent.query(RECENT),
    // Reports, and the task title and controller each carries.
    refreshOn: ['reports', 'controls', 'row'],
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
