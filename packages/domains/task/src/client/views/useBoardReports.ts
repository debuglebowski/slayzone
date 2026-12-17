import type { TaskReportDigest } from '@slayzone/task-contracts'
import { useAcrossHubs } from './acrossHubs'

export interface BoardReports {
  /** Each task's headline (newest note or reply) and todos (tasks without reports absent). */
  digest: ReadonlyMap<string, TaskReportDigest>
  /** Who controls whom. */
  controls: ReadonlyArray<{ taskId: string; controllerId: string }>
}

const NO_DIGEST: ReadonlyMap<string, TaskReportDigest> = new Map()

/**
 * What a board across tasks shows of agents' reports and orchestration
 * (docs/plans/spaces-and-views.md): `reports.digest` for every task at once (never a
 * read per card) and `controls.list`. Read from every hub (`useAcrossHubs`), each only
 * while wanted, refreshed every 15 seconds and after the app's own writes.
 */
export function useBoardReports(want: { digest: boolean; controls: boolean }): BoardReports {
  // Every hub's (a view's board shows every hub's tasks); an older hub has none.
  const digest = useAcrossHubs({
    name: 'reports.digest',
    feature: 'task-reports',
    read: (client) => client.reports.digest.query(),
    // A task's headline and todos come from its reports (a deleted task is unnamed).
    refreshOn: ['reports'],
    enabled: want.digest
  })
  const controls = useAcrossHubs({
    name: 'controls.list',
    feature: 'task-reports',
    read: (client) => client.controls.list.query(),
    refreshOn: ['controls'],
    enabled: want.controls
  })
  const byTask = digest.data ? new Map(digest.data.map((d) => [d.taskId, d])) : NO_DIGEST
  return {
    digest: want.digest ? byTask : NO_DIGEST,
    controls: want.controls ? (controls.data ?? []) : []
  }
}
