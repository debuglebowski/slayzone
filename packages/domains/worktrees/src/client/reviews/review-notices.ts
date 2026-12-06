/**
 * Which PRs a review notification is about (review-inbox plan, phase 5), pure: a PR
 * that newly enters "Needs your review" or "Returned to you", taken by a view whose
 * Notify me is `prs` and which holds a Pull requests panel.
 *
 * - The first read is history: nothing in it notifies (`before` null).
 * - "Newly" is against the last read: a PR not there, or there in another section. One
 *   that leaves and comes back (asked again after my review) notifies again.
 * - A view takes the PRs its panel shows: its projects' (`reviewRowsInView`), and no
 *   team request when every Pull requests panel in it has "Only requests to me" on.
 *
 * @module worktrees/client/reviews/review-notices
 */
import type { ViewDef } from '@slayzone/tabs-state'
import { viewPresetLayout } from '@slayzone/task-contracts'
import type { ReviewSection } from '../../shared/review-prs'
import { PRS_PANEL_KIND } from './open-view'
import { reviewRowsInView } from './review-panel-model'
import type { ReviewPrRow } from './review-rows'

/** The sections whose newcomers notify: they ask me to act. */
export const NOTIFYING_REVIEW_SECTIONS: readonly ReviewSection[] = ['needs', 'ret']

/** A view that wants review notifications, as they need it. */
export interface ReviewNoticeView {
  id: string
  projectIds: readonly string[]
  /** Every Pull requests panel in it shows only requests to me by name. */
  onlyDirect: boolean
}

/** The views whose Notify me is Pull requests and that hold a Pull requests panel. */
export function reviewNoticeViews(views: readonly ViewDef[]): ReviewNoticeView[] {
  const out: ReviewNoticeView[] = []
  for (const view of views) {
    if (view.notify !== 'prs') continue
    const layout = view.layout ?? viewPresetLayout(view.preset)
    // A string compare: the kind is new, older saved layouts don't know it.
    const panels = Object.values(layout.instances).filter(
      (i) => (i.kind as string) === PRS_PANEL_KIND
    )
    if (panels.length === 0) continue
    out.push({
      id: view.id,
      projectIds: view.projectIds,
      onlyDirect: panels.every((p) => p.settings?.onlyDirect === true)
    })
  }
  return out
}

/** Each PR's section in a read: what the next read is compared with. */
export function reviewSectionsByUrl(rows: readonly ReviewPrRow[]): Map<string, ReviewSection> {
  return new Map(rows.map((r) => [r.pr.url, r.section]))
}

/** The first view that takes `row` (sidebar order); null: none. */
export function reviewNoticeViewOf(
  row: ReviewPrRow,
  views: readonly ReviewNoticeView[]
): ReviewNoticeView | null {
  for (const view of views) {
    if (view.onlyDirect && row.pr.requestedOfMe === 'team') continue
    if (reviewRowsInView([row], view.projectIds).length > 0) return view
  }
  return null
}

/** The rows that newly need me since `before`, each with the view it notifies through. */
export function reviewNotices(
  before: ReadonlyMap<string, ReviewSection> | null,
  rows: readonly ReviewPrRow[],
  views: readonly ReviewNoticeView[]
): { row: ReviewPrRow; view: ReviewNoticeView }[] {
  if (!before) return []
  const out: { row: ReviewPrRow; view: ReviewNoticeView }[] = []
  for (const row of rows) {
    if (!NOTIFYING_REVIEW_SECTIONS.includes(row.section)) continue
    if (before.get(row.pr.url) === row.section) continue
    const view = reviewNoticeViewOf(row, views)
    if (view) out.push({ row, view })
  }
  return out
}

/** The notification's words: "Review requested" / "Returned to you" and the PR. */
export function reviewNoticeText(row: ReviewPrRow): { title: string; body: string } {
  const ref = `${row.pr.repository}#${row.pr.number}`
  if (row.section === 'ret')
    return { title: 'Changes requested on your PR', body: `${ref}: ${row.pr.title}` }
  const team = row.pr.requestedOfMe === 'team' ? ' (your team)' : ''
  return { title: `Review requested${team}`, body: `${ref}: ${row.pr.title}` }
}
