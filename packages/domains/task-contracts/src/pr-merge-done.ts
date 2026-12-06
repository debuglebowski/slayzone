/**
 * "Mark a task done when its pull request merges" — the setting and the PR identity
 * the hub's watcher (`@slayzone/worktrees` `pr-merge-done-*`) and the settings UI
 * share.
 */

/**
 * Hub setting a project may override: '0' = off. Unset = on (the default). When each
 * project's effective value turned on is kept per project (`project_pr_merge_watch`).
 */
export const PR_MERGE_MARKS_DONE_SETTING = 'pr_merge_marks_done'

/** The switch's value: on unless explicitly switched off. */
export function parsePrMergeMarksDone(value: string | null | undefined): boolean {
  if (value === null || value === undefined || value === '') return true
  return !(value === '0' || value.toLowerCase() === 'false')
}

/**
 * One PR, however its url was written: `https://host/owner/repo/pull/N`, lower-cased,
 * without trailing segments (`/files`, a fragment). Null for anything that is not a PR
 * url.
 */
export function canonicalPrUrl(url: string): string | null {
  const m = url
    .trim()
    .match(/^(https?):\/\/([^/\s]+)\/([^/\s]+)\/([^/\s]+)\/pull\/(\d+)(?:[/?#].*)?$/i)
  if (!m) return null
  const [, scheme, host, owner, repo, number] = m
  return `${scheme.toLowerCase()}://${host}/${owner}/${repo}/pull/${number}`.toLowerCase()
}
