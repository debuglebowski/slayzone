// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { NewSinceReviewBadge, SinceReviewChip, showSinceReview } from './SinceReview'
import type { SinceReviewRange } from './pr-view-model'

afterEach(cleanup)

const range = (over: Partial<SinceReviewRange> = {}): SinceReviewRange => ({
  base: 'bbbbbbb2',
  head: 'ddddddd4',
  oids: ['ccccccc3', 'ddddddd4'],
  newCommits: 2,
  rewritten: false,
  reviewState: 'APPROVED',
  ...over
})

describe('showSinceReview', () => {
  it('on by default when the viewer reviewed before and commits landed since', () => {
    expect(showSinceReview(null, range())).toBe(true)
    expect(showSinceReview(null, null)).toBe(false)
  })
  it("the viewer's own pick wins; never without a range", () => {
    expect(showSinceReview(false, range())).toBe(false)
    expect(showSinceReview(true, range())).toBe(true)
    expect(showSinceReview(true, null)).toBe(false)
  })
})

describe('SinceReviewChip', () => {
  it('one click shows the range; it reads how many commits landed', () => {
    const onPick = vi.fn()
    render(<SinceReviewChip since={range()} active={false} onPick={onPick} />)
    const chip = screen.getByTestId('pr-diff-since-review')
    expect(chip.textContent).toContain('Since my last review')
    expect(chip.textContent).toContain('2')
    expect(chip.getAttribute('aria-pressed')).toBe('false')
    fireEvent.click(chip)
    expect(onPick).toHaveBeenCalledWith(true)
  })

  it('clicking it while shown goes back to the whole PR', () => {
    const onPick = vi.fn()
    render(<SinceReviewChip since={range()} active onPick={onPick} />)
    fireEvent.click(screen.getByTestId('pr-diff-since-review'))
    expect(onPick).toHaveBeenCalledWith(false)
  })

  it('nothing without a range', () => {
    const { container } = render(<SinceReviewChip since={null} active={false} onPick={vi.fn()} />)
    expect(container.textContent).toBe('')
  })
})

describe('NewSinceReviewBadge', () => {
  it('counts the commits since the review', () => {
    render(<NewSinceReviewBadge since={range({ oids: ['c'], newCommits: 1 })} />)
    expect(screen.getByTestId('pr-new-since-review').textContent).toBe('1 new commit')
  })
  it('a rewritten history reads as new changes', () => {
    render(<NewSinceReviewBadge since={range({ rewritten: true, newCommits: null, oids: [] })} />)
    expect(screen.getByTestId('pr-new-since-review').textContent).toBe('New changes')
  })
  it('nothing without a range', () => {
    const { container } = render(<NewSinceReviewBadge since={null} />)
    expect(container.textContent).toBe('')
  })
})
