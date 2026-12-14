import { isGhNotSignedInAnswer } from '../shared/gh-not-signed-in'

/** How often a shown task's branch + PR re-read while reads work. */
export const BRANCH_PR_POLL_MS = 30_000
/** The longest wait between re-reads after failures in a row. */
export const BRANCH_PR_BACKOFF_CAP_MS = 15 * 60_000

/** The query state `branchPrPollMs` reads (react-query's `Query#state`). */
export interface BranchPrPollQuery {
  state: {
    dataUpdatedAt: number
    errorUpdatedAt: number
    errorUpdateCount: number
    error: unknown
  }
}

/**
 * `errorUpdateCount` of each failing query when its current run of failures began
 * (minus one). React-query resets `fetchFailureCount` at every fetch start, so it
 * never counts past one here (no retries); the run is counted from its errors total.
 * Keyed by the query object: gone with it.
 */
const runStart = new WeakMap<object, number>()

/** Failures in a row since the query's last read that worked (0 while it works). */
function failuresInARow(query: BranchPrPollQuery): number {
  const { dataUpdatedAt, errorUpdatedAt, errorUpdateCount } = query.state
  if (errorUpdateCount === 0 || dataUpdatedAt >= errorUpdatedAt) {
    runStart.delete(query)
    return 0
  }
  let start = runStart.get(query)
  if (start === undefined) {
    // The first failure of this run seen: count from it.
    start = errorUpdateCount - 1
    runStart.set(query, start)
  }
  return errorUpdateCount - start
}

/**
 * The next poll wait of a task's branch / PR read (react-query `refetchInterval`).
 * Call it on every query update (it keeps the count of failures in a row):
 * - reads work → {@link BRANCH_PR_POLL_MS};
 * - after n failures in a row (auth, network) → doubled n times, capped at
 *   {@link BRANCH_PR_BACKOFF_CAP_MS};
 * - the hub said gh is not signed in on that computer → no timer at all. Only a
 *   change re-reads it: the task shown again, the window focused again, a refresh.
 */
export function branchPrPollMs(query: BranchPrPollQuery): number | false {
  const failures = failuresInARow(query)
  if (failures === 0) return BRANCH_PR_POLL_MS
  if (isGhNotSignedInAnswer(query.state.error)) return false
  return Math.min(BRANCH_PR_POLL_MS * 2 ** Math.min(failures, 30), BRANCH_PR_BACKOFF_CAP_MS)
}
