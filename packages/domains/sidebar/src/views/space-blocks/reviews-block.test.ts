import { describe, expect, it } from 'vitest'
import type { ReviewPrRow } from '@slayzone/worktrees/client/reviews'
import { reviewsForBlock } from './reviews-block'

const row = (url: string, section: ReviewPrRow['section'], projectId: string | null) =>
  ({
    pr: { url },
    section,
    source: null,
    project: projectId ? { hubId: 'h', projectId } : null,
    task: null
  }) as unknown as ReviewPrRow

const ROWS = [
  row('a', 'needs', 'p1'),
  row('b', 'needs', null),
  row('c', 'ret', 'p2'),
  row('d', 'ready', 'p1'),
  row('e', 'merging', 'p2')
]
const urls = (rows: ReviewPrRow[]) => rows.map((r) => r.pr.url)

describe('reviewsForBlock', () => {
  it('needs: review requests and returned PRs; all: every section, in order', () => {
    expect(urls(reviewsForBlock(ROWS, { show: 'needs', projectIds: null }))).toEqual([
      'a',
      'b',
      'c'
    ])
    expect(urls(reviewsForBlock(ROWS, { show: 'all', projectIds: null }))).toEqual([
      'a',
      'b',
      'c',
      'd',
      'e'
    ])
  })

  it('projects: only PRs of those projects (never one of no project); empty: none', () => {
    expect(urls(reviewsForBlock(ROWS, { show: 'all', projectIds: ['p1'] }))).toEqual(['a', 'd'])
    expect(urls(reviewsForBlock(ROWS, { show: 'needs', projectIds: ['p2'] }))).toEqual(['c'])
    expect(reviewsForBlock(ROWS, { show: 'all', projectIds: [] })).toEqual([])
  })
})
