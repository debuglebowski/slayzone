import { describe, expect, it } from 'vitest'
import type { ReviewPr } from '../../shared/review-prs'
import { reviewStatusWord, shortAge, syncedLabel } from './review-status'

const pr = (over: Partial<ReviewPr> = {}) =>
  ({
    requestedOfMe: 'direct',
    reviews: [],
    checks: { state: 'SUCCESS', failing: [], total: 1 },
    state: 'OPEN',
    mergeQueuePosition: null,
    ...over
  }) as ReviewPr

describe('reviewStatusWord', () => {
  it('needs: review, re-review when I reviewed before, team for a team request', () => {
    expect(reviewStatusWord(pr(), 'needs', 'me')).toEqual({ label: 'review', tone: 'attention' })
    expect(
      reviewStatusWord(
        pr({ reviews: [{ login: 'Me', state: 'COMMENTED', submittedAt: null }] }),
        'needs',
        'me'
      ).label
    ).toBe('re-review')
    expect(reviewStatusWord(pr({ requestedOfMe: 'team' }), 'needs', 'me').label).toBe('team')
  })

  it('created sections: changes, approved / check failing, waiting, draft, merged / queue', () => {
    expect(reviewStatusWord(pr(), 'ret', 'me')).toEqual({ label: 'changes', tone: 'bad' })
    expect(reviewStatusWord(pr(), 'ready', 'me')).toEqual({ label: 'approved', tone: 'good' })
    expect(
      reviewStatusWord(
        pr({ checks: { state: 'FAILURE', failing: ['ci'], total: 1 } }),
        'ready',
        'me'
      )
    ).toEqual({ label: 'check failing', tone: 'bad' })
    expect(reviewStatusWord(pr(), 'wait', 'me').label).toBe('waiting')
    expect(reviewStatusWord(pr(), 'drafts', 'me').label).toBe('draft')
    expect(reviewStatusWord(pr({ state: 'MERGED' }), 'merging', 'me').label).toBe('merged')
    expect(reviewStatusWord(pr({ mergeQueuePosition: 2 }), 'merging', 'me').label).toBe('queue #2')
  })
})

describe('shortAge / syncedLabel', () => {
  const now = Date.parse('2026-12-06T12:00:00Z')
  it('minutes, hours, days, weeks', () => {
    expect(shortAge('2026-12-06T11:59:40Z', now)).toBe('now')
    expect(shortAge('2026-12-06T11:55:00Z', now)).toBe('5m')
    expect(shortAge('2026-12-06T09:00:00Z', now)).toBe('3h')
    expect(shortAge('2026-12-04T12:00:00Z', now)).toBe('2d')
    expect(shortAge('2026-11-15T12:00:00Z', now)).toBe('3w')
    expect(shortAge(null, now)).toBe('')
  })
  it('synced', () => {
    expect(syncedLabel(null, now)).toBe('Not synced yet')
    expect(syncedLabel('2026-12-06T11:59:30Z', now)).toBe('Synced just now')
    expect(syncedLabel('2026-12-06T11:58:00Z', now)).toBe('Synced 2 min ago')
  })
})
