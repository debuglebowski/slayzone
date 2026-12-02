import type { TaskTrpcClient } from '../trpc'
import { useAcrossHubs } from './acrossHubs'

/**
 * Agent reports across every hub (docs/plans/spaces-and-views.md, "Data across tasks"):
 * each hub's open asks and newest reports, read from that hub and tagged with it. What
 * the sidebar (status lines, reasons, view badges) and view notifications read, so a
 * task on a remote hub counts like one on the default hub.
 *
 * Reads go through `useAcrossHubs`: shared with the Inbox (same reads), polled, and
 * never sent to a hub older than `task-reports`.
 */

type AsksOut = Awaited<ReturnType<TaskTrpcClient['reports']['asks']['query']>>
type RecentOut = Awaited<ReturnType<TaskTrpcClient['reports']['recent']['query']>>

export type HubAsk = AsksOut[number] & { hubId: string }
export type HubReport = RecentOut[number] & { hubId: string }

/** One hub's reports; a list is absent until read (or when not wanted). */
export interface HubReportsOf {
  hubId: string
  asks: HubAsk[] | undefined
  recent: HubReport[] | undefined
}

export interface HubReports {
  /** Every hub's open asks, oldest first per hub; absent until one hub answered. */
  asks: HubAsk[] | undefined
  /** Every hub's newest reports (newest first per hub); absent until one hub answered. */
  recent: HubReport[] | undefined
  byHub: HubReportsOf[]
}

const RECENT_LIMIT = 200
const OPEN = { state: 'open' } as const
const RECENT = { limit: RECENT_LIMIT } as const

/** Every hub's open asks: the read the Inbox, the board and task chips share. */
export function useOpenAsksAcrossHubs(enabled = true) {
  return useAcrossHubs({
    name: 'reports.asks',
    input: OPEN,
    feature: 'task-reports',
    read: (client) => client.reports.asks.query(OPEN),
    enabled
  })
}

export function useHubReports(want: { asks: boolean; recent: boolean }): HubReports {
  const asks = useOpenAsksAcrossHubs(want.asks)
  const recent = useAcrossHubs({
    name: 'reports.recent',
    input: RECENT,
    feature: 'task-reports',
    read: (client) => client.reports.recent.query(RECENT),
    enabled: want.recent
  })
  const byHub: HubReportsOf[] = asks.byHub.map(({ hubId, rows }, i) => ({
    hubId,
    asks: want.asks ? rows : undefined,
    recent: want.recent ? recent.byHub[i]?.rows : undefined
  }))
  return {
    asks: want.asks ? asks.data : undefined,
    recent: want.recent ? recent.data : undefined,
    byHub
  }
}
