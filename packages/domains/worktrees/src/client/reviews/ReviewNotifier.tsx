/**
 * Review notifications (review-inbox plan, phase 5): a desktop notification when a PR
 * newly needs my review or is returned to me, for a view whose Notify me is "Pull
 * requests" and which holds a Pull requests panel (`reviewNotices`). The task half of
 * views' Notify me is `ViewNotifier`; both go through `showDesktopNotification`.
 *
 * - Reads only while such a view exists (and views are on): `useReviewPrs`, the same
 *   query (and cache) as the panel and the Reviews block.
 * - The first answer is history; a failed read changes nothing (no flood after it).
 * - A PR already on screen in a focused window (its view shown) stays quiet.
 * - A click raises the window and opens the view at that PR (`openReviewsView`).
 *
 * The composing app mounts it once, beside `ViewNotifier`.
 *
 * @module worktrees/client/reviews/ReviewNotifier
 */
import { useEffect, useRef } from 'react'
import { useTabStore } from '@slayzone/tabs-state'
import { showDesktopNotification } from '@slayzone/task/client'
import { useStableCallback } from '@slayzone/ui'
import type { ReviewSection } from '../../shared/review-prs'
import { openReviewsView } from './open-view'
import {
  reviewNoticeText,
  reviewNotices,
  reviewNoticeViews,
  reviewSectionsByUrl
} from './review-notices'
import { useTRPCClient } from './trpc'
import { useReviewPrs } from './useReviewPrs'

export function ReviewNotifier(): null {
  const views = useTabStore((s) => s.views)
  const viewsEnabled = useTabStore((s) => s.viewsEnabled)
  const noticeViews = viewsEnabled ? reviewNoticeViews(views) : []
  const enabled = noticeViews.length > 0
  const data = useReviewPrs({ enabled })
  const trpcClient = useTRPCClient()
  // Each PR's section at the last good read; null: none yet (the next one is history).
  const before = useRef<Map<string, ReviewSection> | null>(null)

  const check = useStableCallback(() => {
    if (!enabled) {
      before.current = null
      return
    }
    if (data.loading || data.error || data.syncedAt === null) return
    const fresh = reviewNotices(before.current, data.rows, noticeViews)
    before.current = reviewSectionsByUrl(data.rows)
    if (fresh.length === 0) return
    const tabs = useTabStore.getState()
    const tab = tabs.tabs[tabs.activeTabIndex]
    const shownView =
      typeof document !== 'undefined' && document.hasFocus() && tab?.type === 'home'
        ? tabs.activeViewId
        : null
    for (const { row, view } of fresh) {
      if (view.id === shownView) continue
      const text = reviewNoticeText(row)
      showDesktopNotification({ ...text, tag: `review:${row.section}:${row.pr.url}` }, () => {
        void trpcClient.app.window.raise.mutate().catch(() => undefined)
        openReviewsView(row.pr.url)
      })
    }
  })
  // After every render: a render is new data (or new views); a check of nothing new is
  // a few map lookups.
  useEffect(() => check())
  return null
}
