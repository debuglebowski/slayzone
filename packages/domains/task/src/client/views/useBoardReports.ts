import type { TaskReportDigest } from '@slayzone/task-contracts'
import { useAcrossHubs } from './acrossHubs'
import { askHolder } from './askHolder'
import { useOpenAsksAcrossHubs } from './hubReports'

/** One open ask as a board shows it: whose it is and who holds it (null: you). */
export interface BoardAsk {
  id: string
  taskId: string
  createdAt: string
  holderId: string | null
  holderTitle: string | null
}

export interface BoardReports {
  /** Each task's newest note, open asks and todos (tasks without reports absent). */
  digest: ReadonlyMap<string, TaskReportDigest>
  /** Open asks, oldest first. */
  openAsks: readonly BoardAsk[]
  /** Who controls whom. */
  controls: ReadonlyArray<{ taskId: string; controllerId: string }>
}

const NO_DIGEST: ReadonlyMap<string, TaskReportDigest> = new Map()

/**
 * What a board across tasks shows of agents' reports and orchestration
 * (docs/plans/spaces-and-views.md): `reports.digest` for every task at once (never a
 * read per card), the open asks with who holds each (the Inbox's query, shared with it)
 * and `controls.list`. Read from every hub like the Inbox (`useAcrossHubs`), each only
 * while wanted, refreshed every 15 seconds and after the app's own writes.
 */
export function useBoardReports(want: {
  digest: boolean
  asks: boolean
  controls: boolean
}): BoardReports {
  // Every hub's (a view's board shows every hub's tasks); an older hub has none.
  const digest = useAcrossHubs({
    name: 'reports.digest',
    feature: 'task-reports',
    read: (client) => client.reports.digest.query(),
    enabled: want.digest
  })
  const asks = useOpenAsksAcrossHubs(want.asks)
  const controls = useAcrossHubs({
    name: 'controls.list',
    feature: 'task-reports',
    read: (client) => client.controls.list.query(),
    enabled: want.controls
  })
  const byTask = digest.data ? new Map(digest.data.map((d) => [d.taskId, d])) : NO_DIGEST
  const openAsks = [...(asks.data ?? [])]
    // Oldest first across hubs.
    .sort((a, b) => a.createdAt.localeCompare(b.createdAt))
    .map((a) => {
      const holder = askHolder(a)
      return {
        id: a.id,
        taskId: a.taskId,
        createdAt: a.createdAt,
        holderId: holder?.id ?? null,
        holderTitle: holder?.title ?? null
      }
    })
  return {
    digest: want.digest ? byTask : NO_DIGEST,
    openAsks: want.asks ? openAsks : [],
    controls: want.controls ? (controls.data ?? []) : []
  }
}
