/**
 * Review notifications (`reviewNotices`): the first read is history; a PR newly in
 * Needs your review or Returned to you notifies once, through a view whose Notify me is
 * Pull requests and that holds a Pull requests panel taking it.
 */
import { describe, expect, it } from 'vitest'
import type { ViewDef } from '@slayzone/tabs-state'
import { viewPresetLayout } from '@slayzone/task-contracts'
import type { ReviewPr, ReviewSection } from '../../shared/review-prs'
import {
  reviewNoticeText,
  reviewNotices,
  reviewNoticeViews,
  reviewSectionsByUrl,
  type ReviewNoticeView
} from './review-notices'
import type { ReviewPrRow } from './review-rows'

const row = (
  n: number,
  section: ReviewSection,
  projectId: string | null,
  requestedOfMe: ReviewPr['requestedOfMe'] = 'direct'
): ReviewPrRow => ({
  pr: {
    url: `https://github.com/a/b/pull/${n}`,
    number: n,
    repository: 'a/b',
    title: `PR ${n}`,
    requestedOfMe
  } as ReviewPr,
  section,
  project: projectId ? { hubId: 'h', projectId } : null,
  task: null
})

const all: ReviewNoticeView = { id: 'v', projectIds: [], onlyDirect: false }
const nums = (out: { row: ReviewPrRow }[]): number[] => out.map((o) => o.row.pr.number)

function view(id: string, over: Partial<ViewDef> = {}, onlyDirect?: boolean): ViewDef {
  const layout = viewPresetLayout('reviews')
  const instances = Object.fromEntries(
    Object.entries(layout.instances).map(([k, i]) => [
      k,
      { ...i, settings: onlyDirect ? { onlyDirect: true } : {} }
    ])
  )
  return {
    id,
    name: id,
    icon: 'pr',
    projectIds: [],
    taskFilters: [],
    badge: 'prs',
    notify: 'prs',
    phone: false,
    preset: 'reviews',
    layout: { ...layout, instances } as ViewDef['layout'],
    ...over
  }
}

describe('reviewNoticeViews', () => {
  it('views notifying pull requests that hold a Pull requests panel', () => {
    const views = [
      view('quiet', { notify: 'off' }),
      view('asks', { notify: 'asks' }),
      view('no-panel', { layout: viewPresetLayout('inbox'), preset: 'inbox' }),
      // No saved layout: its preset's.
      view('preset', { layout: null }),
      view('direct', {}, true)
    ]
    expect(reviewNoticeViews(views)).toEqual([
      { id: 'preset', projectIds: [], onlyDirect: false },
      { id: 'direct', projectIds: [], onlyDirect: true }
    ])
  })
})

describe('reviewNotices', () => {
  it('the first read is history', () => {
    expect(reviewNotices(null, [row(1, 'needs', 'p1')], [all])).toEqual([])
  })

  it('a PR new to needs or ret notifies; other sections and unchanged ones do not', () => {
    const before = reviewSectionsByUrl([row(1, 'needs', 'p1'), row(2, 'wait', 'p1')])
    const now = [
      row(1, 'needs', 'p1'), // still there
      row(2, 'ret', 'p1'), // returned to me
      row(3, 'needs', null), // a new request
      row(4, 'ready', 'p1') // new, but approved
    ]
    expect(nums(reviewNotices(before, now, [all]))).toEqual([2, 3])
    // Asked again after it left: again.
    const left = reviewSectionsByUrl([row(2, 'ret', 'p1')])
    expect(nums(reviewNotices(left, [row(1, 'needs', 'p1')], [all]))).toEqual([1])
  })

  it("only through a view taking it: its projects; a team request not for 'only to me'", () => {
    const before = new Map<string, ReviewSection>()
    const now = [row(1, 'needs', 'p1'), row(2, 'needs', 'p2', 'team'), row(3, 'needs', null)]
    const p1: ReviewNoticeView = { id: 'p1', projectIds: ['p1'], onlyDirect: false }
    expect(nums(reviewNotices(before, now, [p1]))).toEqual([1])
    const direct: ReviewNoticeView = { id: 'd', projectIds: [], onlyDirect: true }
    expect(nums(reviewNotices(before, now, [direct]))).toEqual([1, 3])
    // The first view taking it (sidebar order) is the one it notifies through.
    const out = reviewNotices(before, now, [p1, all])
    expect(out.map((o) => [o.row.pr.number, o.view.id])).toEqual([
      [1, 'p1'],
      [2, 'v'],
      [3, 'v']
    ])
    expect(reviewNotices(before, now, [])).toEqual([])
  })

  it('words', () => {
    expect(reviewNoticeText(row(7, 'needs', null))).toEqual({
      title: 'Review requested',
      body: 'a/b#7: PR 7'
    })
    expect(reviewNoticeText(row(7, 'needs', null, 'team')).title).toBe(
      'Review requested (your team)'
    )
    expect(reviewNoticeText(row(7, 'ret', null)).title).toBe('Changes requested on your PR')
  })
})
