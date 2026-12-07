/**
 * Which tasks a merged pull request completes — the pure decision behind the hub's
 * "mark a task done when its PR merges" watcher (pr-merge-done-watcher.ts). No I/O:
 * the watcher gathers the tasks, their PRs' states and the hub's records, and acts
 * on what this returns.
 *
 * A task's PR is its manually linked `pr_url`, else the PR gh resolves for the branch
 * checked out in the task's own folder — the same precedence as the PR panel.
 *
 * The rule: complete a task when its PR is MERGED and the merge happened while
 * (a) the task's project was watching (`watchingSince`: switching the setting on, for
 * the hub or one project, or upgrading into it, never completes old tasks in bulk) and (b) the task was open (after it was
 * created or last reopened: a branch reused from an old merged PR, or a task the user
 * reopened after the merge, stays open). Each (task, PR) is completed once, ever: a
 * task the user reopens after we completed it is never closed again for that PR.
 * A merge time is the transition itself, so a merge that happened while the hub was
 * down is still seen when it comes back — no OPEN observation needed.
 *
 * Several tasks resolving the SAME PR through their branch (a shared folder) is
 * ambiguous: none of them is completed by it. An explicit link always counts.
 */
import { canonicalPrUrl } from '@slayzone/task-contracts'

/** An open task the watcher checks. */
export interface PrWatchTask {
  id: string
  projectId: string
  /** The manually linked PR; wins over the branch's. */
  prUrl: string | null
  /** A worktree or custom folder of its own: its branch's PR is its PR. */
  hasOwnCheckout: boolean
}

export type PrSource = 'linked' | 'branch'

/** A PR as gh reports it. */
export interface ObservedPr {
  url: string
  number: number
  state: 'OPEN' | 'CLOSED' | 'MERGED'
  mergedAt: string | null
  isDraft: boolean
  /** gh's `reviewDecision`: APPROVED, CHANGES_REQUESTED, REVIEW_REQUIRED; null = none. */
  reviewDecision: string | null
  /** When the PR was opened; null = unknown. */
  createdAt: string | null
}

/** What gh answered for one task: its PR, or none (no PR, not reachable). */
export interface PrObservation {
  taskId: string
  source: PrSource
  pr: ObservedPr | null
}

/** One task's check, or the reason it could not be made (counts toward backoff). */
export type PrObservationResult = PrObservation | { taskId: string; error: unknown }

export interface MergeDoneInput {
  /** Per task: when its project started watching (ms). Missing = not watching. */
  watchingSince: ReadonlyMap<string, number>
  observations: readonly PrObservation[]
  /** When each task was created or last reopened (ms). Missing = unknown = not open. */
  openSince: ReadonlyMap<string, number>
  /** {@link completionKey}s already completed. */
  completed: ReadonlySet<string>
}

export interface MergeDoneAction {
  taskId: string
  prUrl: string
  prNumber: number
  mergedAt: string
  source: PrSource
}

export type MergeDoneSkipReason =
  | 'not-watching'
  | 'unknown-merge-time'
  | 'merged-before-watching'
  | 'merged-before-task-opened'
  | 'already-completed'
  | 'ambiguous-branch-pr'

export interface MergeDoneDecision {
  complete: MergeDoneAction[]
  skipped: Array<{ taskId: string; prUrl: string; reason: MergeDoneSkipReason }>
}

/** The identity of one completion: a task and a PR (canonical). */
export function completionKey(taskId: string, prUrl: string): string {
  return `${taskId}\n${canonicalPrUrl(prUrl) ?? prUrl.trim().toLowerCase()}`
}

const prKey = (url: string): string => canonicalPrUrl(url) ?? url.trim().toLowerCase()

/** Same PR, however its url was written (`/files`, case). */
export const samePr = (a: string, b: string): boolean => prKey(a) === prKey(b)

/** Tasks reaching one PR through a shared branch checkout: none of them owns it. */
export function ambiguousBranchPrs(observations: readonly PrObservation[]): Set<string> {
  const count = new Map<string, number>()
  for (const o of observations)
    if (o.pr && o.source === 'branch')
      count.set(prKey(o.pr.url), (count.get(prKey(o.pr.url)) ?? 0) + 1)
  return new Set([...count].filter(([, n]) => n > 1).map(([k]) => k))
}

export const isAmbiguousBranchPr = (o: PrObservation, ambiguous: ReadonlySet<string>): boolean =>
  o.source === 'branch' && !!o.pr && ambiguous.has(prKey(o.pr.url))

export function decideMergedPrCompletions(input: MergeDoneInput): MergeDoneDecision {
  const decision: MergeDoneDecision = { complete: [], skipped: [] }
  const merged = input.observations.filter(
    (o): o is PrObservation & { pr: ObservedPr } => o.pr?.state === 'MERGED'
  )
  const branchTasksPerPr = new Map<string, number>()
  for (const o of merged)
    if (o.source === 'branch')
      branchTasksPerPr.set(prKey(o.pr.url), (branchTasksPerPr.get(prKey(o.pr.url)) ?? 0) + 1)

  for (const { taskId, source, pr } of merged) {
    const skip = (reason: MergeDoneSkipReason) =>
      decision.skipped.push({ taskId, prUrl: pr.url, reason })
    const mergedAt = parseHubTime(pr.mergedAt)
    const watchingSince = input.watchingSince.get(taskId)
    if (watchingSince === undefined) skip('not-watching')
    else if (mergedAt === null) skip('unknown-merge-time')
    else if (source === 'branch' && (branchTasksPerPr.get(prKey(pr.url)) ?? 0) > 1)
      skip('ambiguous-branch-pr')
    else if (input.completed.has(completionKey(taskId, pr.url))) skip('already-completed')
    else if (mergedAt <= watchingSince) skip('merged-before-watching')
    else if (mergedAt <= (input.openSince.get(taskId) ?? Number.POSITIVE_INFINITY))
      skip('merged-before-task-opened')
    else
      decision.complete.push({
        taskId,
        prUrl: pr.url,
        prNumber: pr.number,
        mergedAt: pr.mergedAt as string,
        source
      })
  }
  return decision
}

/**
 * A hub or GitHub time as epoch ms: ISO with a zone as given, SQLite `datetime()`
 * text (`YYYY-MM-DD HH:MM:SS`, no zone) as the UTC it is. Null when unreadable.
 */
export function parseHubTime(value: string | null | undefined): number | null {
  if (!value) return null
  const text = value.trim().replace(' ', 'T')
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(text)) return null
  const zoned = /(Z|[+-]\d{2}:?\d{2})$/i.test(text) ? text : `${text}Z`
  const ms = Date.parse(zoned)
  return Number.isNaN(ms) ? null : ms
}
