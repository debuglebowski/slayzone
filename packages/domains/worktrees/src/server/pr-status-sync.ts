/**
 * "Move a task with its pull request" — the pure decision behind the hub watcher's
 * status moves (pr-merge-done-watcher.ts). No I/O. Merged → done keeps its own,
 * older decision (pr-merge-done.ts `decideMergedPrCompletions`); this one turns each
 * observation into the PR's phase and tells whether it is a PR EVENT:
 *
 *  - a phase is an event when it differs from the phase last seen for the same PR —
 *    so a card the user moved by hand stays where they put it until the PR does
 *    something new;
 *  - a PR first seen for a task (or a different PR than the one last seen) is an
 *    event only when it was opened after the project started watching statuses:
 *    switching the feature on (or upgrading into it) never moves old tasks in bulk;
 *    it only records their phase (the card shows it);
 *  - a PR several tasks reach through one shared branch checkout is nobody's (the
 *    same rule as merges); a task whose project is not watching is skipped.
 */
import { getDoneStatus, resolveStatusId, type ColumnConfig } from '@slayzone/projects-contracts'
import {
  PR_TARGET_DONE,
  PR_TARGET_STAY,
  type PrPhase,
  type PrStatusTarget
} from '@slayzone/task-contracts'
import {
  ambiguousBranchPrs,
  isAmbiguousBranchPr,
  parseHubTime,
  samePr,
  type ObservedPr,
  type PrObservation
} from './pr-merge-done'

export function prPhaseOf(pr: ObservedPr): PrPhase {
  if (pr.state === 'MERGED') return 'merged'
  if (pr.state === 'CLOSED') return 'closed'
  if (pr.isDraft) return 'draft'
  if (pr.reviewDecision === 'CHANGES_REQUESTED') return 'changes_requested'
  if (pr.reviewDecision === 'APPROVED') return 'approved'
  return 'ready'
}

/** The phase last recorded for a task, and of which PR. */
export interface PrSeen {
  prUrl: string
  phase: PrPhase
}

export interface PhaseChangeInput {
  observations: readonly PrObservation[]
  /** Per task: when its project started watching statuses (ms). Missing = not watching. */
  statusWatchingSince: ReadonlyMap<string, number>
  lastSeen: ReadonlyMap<string, PrSeen>
}

export interface PrPhaseChange {
  taskId: string
  prUrl: string
  prNumber: number
  phase: PrPhase
  /** A PR event: the mapping may move the task. False = record the phase only. */
  event: boolean
}

export function decidePrPhaseChanges(input: PhaseChangeInput): { changes: PrPhaseChange[] } {
  const ambiguous = ambiguousBranchPrs(input.observations)
  const changes: PrPhaseChange[] = []
  for (const o of input.observations) {
    if (!o.pr || isAmbiguousBranchPr(o, ambiguous)) continue
    const since = input.statusWatchingSince.get(o.taskId)
    if (since === undefined) continue
    const phase = prPhaseOf(o.pr)
    const seen = input.lastSeen.get(o.taskId)
    let event: boolean
    if (seen && samePr(seen.prUrl, o.pr.url)) {
      if (seen.phase === phase) continue
      event = true
    } else {
      const created = parseHubTime(o.pr.createdAt)
      event = created !== null && created > since
    }
    changes.push({ taskId: o.taskId, prUrl: o.pr.url, prNumber: o.pr.number, phase, event })
  }
  return { changes }
}

/**
 * The status a mapping target means in a project: null for `stay`, the completed
 * column for `done`, else the column by id, label or slug (`resolveStatusId`) — null
 * when the project has no such column (no move).
 */
export function resolvePrStatusTarget(
  target: PrStatusTarget,
  columns: ColumnConfig[] | null | undefined
): string | null {
  if (target === PR_TARGET_STAY) return null
  if (target === PR_TARGET_DONE) return getDoneStatus(columns)
  return resolveStatusId(target, columns)
}
