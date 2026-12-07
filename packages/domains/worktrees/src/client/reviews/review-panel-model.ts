/**
 * The Pull requests panel's pure model: which rows a view shows, each tab's count, the
 * sections of a tab, and the order J/K walks. Rows come from `useReviewPrs` (visible,
 * in section order, newest first within one).
 *
 * @module worktrees/client/reviews/review-panel-model
 */
import {
  ACTIONABLE_REVIEW_SECTIONS,
  REVIEW_TABS,
  reviewTabOf,
  type ReviewSection,
  type ReviewTabId
} from '../../shared/review-prs'
import type { ReviewPrRow } from './review-rows'

/**
 * The rows a view shows: every one for a view of all projects; else only the PRs of
 * its projects' repos (an "Other" PR belongs to none of them).
 */
export function reviewRowsInView(
  rows: readonly ReviewPrRow[],
  projectIds: readonly string[]
): ReviewPrRow[] {
  if (projectIds.length === 0) return [...rows]
  return rows.filter((r) => r.project !== null && projectIds.includes(r.project.projectId))
}

/**
 * The hubs a view of `projectIds` asks for PRs: its projects' hubs, in order, once
 * each. Undefined (every hub signed in) for a view of all projects, and while none of
 * its projects' hubs is known yet.
 */
export function reviewHubIdsOf(
  projectIds: readonly string[],
  hubIdByProject: ReadonlyMap<string, string>
): string[] | undefined {
  const hubIds = [...new Set(projectIds.flatMap((id) => hubIdByProject.get(id) ?? []))]
  return hubIds.length > 0 ? hubIds : undefined
}

/** How many PRs ask me to act (needs + returned + approved): the view's badge. */
export function actionableReviewCount(rows: readonly ReviewPrRow[]): number {
  return rows.filter((r) => ACTIONABLE_REVIEW_SECTIONS.includes(r.section)).length
}

export function reviewTabCounts(rows: readonly ReviewPrRow[]): Record<ReviewTabId, number> {
  const counts: Record<ReviewTabId, number> = { review: 0, created: 0 }
  for (const r of rows) counts[reviewTabOf(r.section)] += 1
  return counts
}

export interface ReviewSectionRows {
  section: ReviewSection
  rows: ReviewPrRow[]
}

/** The tab's sections in order, each with its rows (empty ones too: a board column). */
export function reviewSectionsOf(
  rows: readonly ReviewPrRow[],
  tab: ReviewTabId
): ReviewSectionRows[] {
  const sections = REVIEW_TABS.find((t) => t.id === tab)?.sections ?? []
  return sections.map((section) => ({ section, rows: rows.filter((r) => r.section === section) }))
}

/** What J/K walks: the tab's rows in order, a collapsed section's left out. */
export function reviewNavOrder(
  rows: readonly ReviewPrRow[],
  tab: ReviewTabId,
  collapsed: ReadonlySet<ReviewSection>
): ReviewPrRow[] {
  return reviewSectionsOf(rows, tab).flatMap((s) => (collapsed.has(s.section) ? [] : s.rows))
}

/** The row `step` away from `current` (clamped); the first one when nothing is picked. */
export function reviewStep(
  order: readonly ReviewPrRow[],
  current: string | null,
  step: number
): ReviewPrRow | null {
  if (order.length === 0) return null
  const at = order.findIndex((r) => r.pr.url === current)
  if (at < 0) return order[0]
  return order[Math.min(Math.max(at + step, 0), order.length - 1)]
}
