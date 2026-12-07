import { describe, expect, it } from 'vitest'
import type { ReviewPr, ReviewSection } from '../../shared/review-prs'
import {
  actionableReviewCount,
  reviewHubIdsOf,
  reviewNavOrder,
  reviewRowsInView,
  reviewSectionsOf,
  reviewStep,
  reviewTabCounts
} from './review-panel-model'
import type { ReviewPrRow } from './review-rows'

const row = (n: number, section: ReviewSection, projectId: string | null): ReviewPrRow => ({
  pr: { url: `https://github.com/a/b/pull/${n}`, number: n } as ReviewPr,
  section,
  source: null,
  project: projectId ? { hubId: 'h', projectId } : null,
  task: null
})

const rows = [
  row(1, 'needs', 'p1'),
  row(2, 'needs', null),
  row(3, 'ret', 'p2'),
  row(4, 'ready', 'p1'),
  row(5, 'wait', 'p1'),
  row(6, 'merging', 'p2')
]

describe('review panel model', () => {
  it("a view of some projects shows only their repos' PRs", () => {
    expect(reviewRowsInView(rows, []).length).toBe(6)
    expect(reviewRowsInView(rows, ['p1']).map((r) => r.pr.number)).toEqual([1, 4, 5])
  })

  it('counts: per tab, and the actionable ones', () => {
    expect(reviewTabCounts(rows)).toEqual({ review: 2, created: 4 })
    expect(actionableReviewCount(rows)).toBe(4)
  })

  it("a tab's sections in order, empty ones kept", () => {
    expect(reviewSectionsOf(rows, 'created').map((s) => [s.section, s.rows.length])).toEqual([
      ['ret', 1],
      ['ready', 1],
      ['wait', 1],
      ['drafts', 0],
      ['merging', 1]
    ])
  })

  it('J/K walks the tab, skipping collapsed sections, clamped at the ends', () => {
    const order = reviewNavOrder(rows, 'created', new Set(['ready']))
    expect(order.map((r) => r.pr.number)).toEqual([3, 5, 6])
    expect(reviewStep(order, null, 1)?.pr.number).toBe(3)
    expect(reviewStep(order, order[0].pr.url, 1)?.pr.number).toBe(5)
    expect(reviewStep(order, order[2].pr.url, 1)?.pr.number).toBe(6)
    expect(reviewStep(order, order[0].pr.url, -1)?.pr.number).toBe(3)
    expect(reviewStep([], null, 1)).toBeNull()
  })

  it("a view asks its projects' hubs; a view of all projects (or none known) every hub", () => {
    const hubOf = new Map([
      ['p1', 'local'],
      ['p2', 'work'],
      ['p3', 'work']
    ])
    expect(reviewHubIdsOf(['p2', 'p3'], hubOf)).toEqual(['work'])
    expect(reviewHubIdsOf(['p1', 'p2', 'gone'], hubOf)).toEqual(['local', 'work'])
    expect(reviewHubIdsOf([], hubOf)).toBeUndefined()
    expect(reviewHubIdsOf(['gone'], hubOf)).toBeUndefined()
  })
})
