/**
 * The review inbox's client data (review-inbox plan, phase 1): `useReviewPrs()` and the
 * "hide until it changes" store. The surfaces (view panel, space block, task chip) build
 * on these; the pure rules (sections, tabs) are `@slayzone/worktrees/shared`.
 */
import { lazyWithPreload } from '@slayzone/ui'

export {
  useReviewPrs,
  REVIEW_PRS_POLL_MS,
  type ReviewPrs,
  type ReviewPrRow,
  type ReviewPrTask,
  type UseReviewPrsOptions
} from './useReviewPrs'
export { deriveReviewRows, indexReviewLinks, type ReviewRows } from './review-rows'
export {
  useReviewHidden,
  hideReviewPr,
  unhideReviewPr,
  isReviewPrHiddenNow,
  REVIEW_HIDDEN_STORAGE_KEY
} from './hide-store'
export {
  actionableReviewCount,
  reviewRowsInView,
  reviewTabCounts,
  reviewSectionsOf
} from './review-panel-model'
export { shortAge } from './review-status'
export type { ReviewsPanelProps } from './ReviewsPanel'

/**
 * The Pull requests view panel, a lazy chunk of its own (it carries the PR view): the
 * composing app injects it as a view's `prs` panel.
 */
export const ReviewsPanel = lazyWithPreload(() =>
  import('./ReviewsPanel').then((m) => ({ default: m.ReviewsPanel }))
)
export {
  useReviewSelection,
  selectReviewPr,
  getReviewSelection,
  requestReviewPr,
  useReviewRequest,
  clearReviewRequest
} from './selection'
export { openReviewsView, findReviewsViewId, PRS_PANEL_KIND } from './open-view'
export {
  reviewNotices,
  reviewNoticeViews,
  reviewNoticeText,
  NOTIFYING_REVIEW_SECTIONS
} from './review-notices'
export { ReviewNotifier } from './ReviewNotifier'
export { PrStateIcon } from '../pr-state-icon'
