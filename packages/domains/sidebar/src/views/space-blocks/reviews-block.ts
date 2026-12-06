import type { ReviewsBlockConfig } from '@slayzone/tabs-state'
import type { ReviewSection } from '@slayzone/worktrees/shared'
import type { ReviewPrRow } from '@slayzone/worktrees/client/reviews'

/** The sections a Reviews block shows for "Needs me": review requests and PRs returned to me. */
export const REVIEWS_NEEDS_SECTIONS: readonly ReviewSection[] = ['needs', 'ret']

/**
 * The PRs a Reviews block counts and lists, in the inbox's order (`rows` are in section
 * order already): the sections its show picks, of its projects (null: every PR, those
 * of no project too; a list: only PRs of those projects).
 */
export function reviewsForBlock(
  rows: readonly ReviewPrRow[],
  config: Pick<ReviewsBlockConfig, 'show' | 'projectIds'>
): ReviewPrRow[] {
  const projects = config.projectIds ? new Set(config.projectIds) : null
  return rows.filter(
    (r) =>
      (config.show === 'all' || REVIEWS_NEEDS_SECTIONS.includes(r.section)) &&
      (!projects || (r.project !== null && projects.has(r.project.projectId)))
  )
}
