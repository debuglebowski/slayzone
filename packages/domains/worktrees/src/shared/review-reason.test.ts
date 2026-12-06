/** The status word at the end of a review-inbox row (`reviewReasonOf`). */
import { describe, expect, it } from 'vitest'
import type { ReviewPr } from './review-prs'
import { reviewReasonOf } from './review-reason'

function pr(o: Partial<ReviewPr> = {}): ReviewPr {
  return {
    url: 'https://github.com/acme/widgets/pull/1',
    number: 1,
    title: 't',
    body: '',
    repository: 'acme/widgets',
    author: 'philip',
    isDraft: false,
    state: 'OPEN',
    mergedAt: null,
    updatedAt: '2026-12-06T09:00:00Z',
    headRefName: 'feat/x',
    baseRefName: 'main',
    isCrossRepository: false,
    additions: 0,
    deletions: 0,
    changedFiles: 0,
    reviewDecision: null,
    checks: { state: null, failing: [], total: 0 },
    mergeQueuePosition: null,
    reviews: [],
    reviewRequests: [],
    viewerIsAuthor: false,
    requestedOfMe: 'direct',
    ...o
  }
}

describe('reviewReasonOf', () => {
  it('needs: team, re-review after my own review, else review — all in the attention colour', () => {
    expect(reviewReasonOf(pr(), 'needs', 'me')).toEqual({ label: 'review', tone: 'warning' })
    expect(reviewReasonOf(pr({ requestedOfMe: 'team' }), 'needs', 'me')).toEqual({
      label: 'team',
      tone: 'warning'
    })
    const reviewed = pr({
      reviews: [{ login: 'Me', state: 'COMMENTED', submittedAt: '2026-12-05T09:00:00Z' }]
    })
    expect(reviewReasonOf(reviewed, 'needs', 'me').label).toBe('re-review')
    // The viewer unknown: never a re-review.
    expect(reviewReasonOf(reviewed, 'needs', null).label).toBe('review')
    // A review not yet submitted (no date) still counts as mine.
    const pending = pr({ reviews: [{ login: 'me', state: 'PENDING', submittedAt: null }] })
    expect(reviewReasonOf(pending, 'needs', 'ME').label).toBe('re-review')
    // Someone else's review: not a re-review.
    const others = pr({
      reviews: [{ login: 'ana', state: 'APPROVED', submittedAt: '2026-12-05T09:00:00Z' }]
    })
    expect(reviewReasonOf(others, 'needs', 'me').label).toBe('review')
  })

  it('my PRs: changes, approved or checks failing, waiting, draft, merged or queued', () => {
    expect(reviewReasonOf(pr(), 'ret', 'me')).toEqual({ label: 'changes', tone: 'destructive' })
    expect(reviewReasonOf(pr(), 'ready', 'me')).toEqual({ label: 'approved', tone: 'success' })
    expect(
      reviewReasonOf(pr({ checks: { state: 'FAILURE', failing: ['ci'], total: 2 } }), 'ready', 'me')
    ).toEqual({ label: 'checks failing', tone: 'destructive' })
    expect(reviewReasonOf(pr(), 'wait', 'me')).toEqual({ label: 'waiting', tone: 'muted' })
    expect(reviewReasonOf(pr(), 'drafts', 'me')).toEqual({ label: 'draft', tone: 'muted' })
    expect(reviewReasonOf(pr({ mergeQueuePosition: 2 }), 'merging', 'me')).toEqual({
      label: 'queue #2',
      tone: 'merged'
    })
    expect(reviewReasonOf(pr({ state: 'MERGED' }), 'merging', 'me').label).toBe('merged')
    // Merged wins over a stale queue position.
    expect(
      reviewReasonOf(pr({ state: 'MERGED', mergeQueuePosition: 1 }), 'merging', 'me').label
    ).toBe('merged')
    // Pending or passing checks: approved.
    expect(
      reviewReasonOf(pr({ checks: { state: 'PENDING', failing: [], total: 1 } }), 'ready', 'me')
        .label
    ).toBe('approved')
  })
})
