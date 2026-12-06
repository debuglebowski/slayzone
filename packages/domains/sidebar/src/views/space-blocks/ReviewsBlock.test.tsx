// @vitest-environment jsdom
/**
 * A Reviews block: its list (yellow count, rows with a status word, at most `limit`,
 * then "N more") and its one row; clicks open the Pull requests view.
 */
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { newBlock, useTabStore, type ReviewsBlockConfig } from '@slayzone/tabs-state'
import { MOCK_REVIEW_ROWS } from '../../spaces/mock-data'
import type { SidebarViewContext } from '../types'

const openReviewsView = vi.fn()
const live = { rows: [] as typeof MOCK_REVIEW_ROWS, viewer: 'me' as string | null }
vi.mock('@slayzone/worktrees/client/reviews', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@slayzone/worktrees/client/reviews')>()
  return {
    ...actual,
    openReviewsView: (url?: string) => openReviewsView(url),
    useReviewPrs: () => ({
      rows: live.rows,
      viewer: live.viewer,
      loading: false,
      error: null,
      unsupported: false
    })
  }
})

import { ReviewsBlock } from './ReviewsBlock'

beforeEach(() => {
  useTabStore.setState(useTabStore.getInitialState())
  openReviewsView.mockReset()
  live.rows = MOCK_REVIEW_ROWS
})
afterEach(cleanup)

const host = { spaceId: 'today', preview: false }
const ctx = { projects: [], tasks: [] } as unknown as SidebarViewContext
const block = (config: Partial<ReviewsBlockConfig> = {}) => newBlock('reviews', { config })
const rows = () => screen.queryAllByTestId('sidebar-review-row')

describe('ReviewsBlock', () => {
  it('list, needs me: review requests and returned PRs, each with its word', () => {
    render(<ReviewsBlock block={block()} host={host} ctx={ctx} />)
    expect(screen.getByTestId('space-block-title').textContent).toBe('Reviews · 3')
    expect(rows().map((r) => r.textContent)).toEqual([
      'Checkout: one-page flowreview',
      'Push permission promptteam',
      'Fix login redirectchanges'
    ])
    expect(screen.queryByTestId('sidebar-reviews-more')).toBeNull()
    fireEvent.click(rows()[1])
    expect(openReviewsView).toHaveBeenCalledWith('https://github.com/acme/web/pull/87')
  })

  it('list, all: at most `limit` rows, then "N more" opens the view', () => {
    render(<ReviewsBlock block={block({ show: 'all', limit: 3 })} host={host} ctx={ctx} />)
    expect(rows()).toHaveLength(3)
    const more = screen.getByTestId('sidebar-reviews-more')
    expect(more.textContent).toBe('4 more')
    fireEvent.click(more)
    expect(openReviewsView).toHaveBeenCalledWith(undefined)
  })

  it('projects: only PRs of the picked projects', () => {
    render(
      <ReviewsBlock block={block({ show: 'all', projectIds: ['mock-p2'] })} host={host} ctx={ctx} />
    )
    expect(rows().map((r) => r.dataset.prUrl?.split('/').pop())).toEqual(['87', '91'])
  })

  it('one row: the title and the count; a click opens the view', () => {
    render(<ReviewsBlock block={block({ style: 'row' })} host={host} ctx={ctx} />)
    expect(screen.queryByTestId('space-block-title')).toBeNull()
    expect(screen.getByTestId('sidebar-reviews-count').textContent).toBe('3')
    fireEvent.click(screen.getByTestId('sidebar-reviews-row'))
    expect(openReviewsView).toHaveBeenCalledWith(undefined)
  })

  it('empty: hidden when the block hides when empty, else it says so', () => {
    live.rows = []
    const { container, rerender } = render(<ReviewsBlock block={block()} host={host} ctx={ctx} />)
    expect(container.textContent).toBe('')
    rerender(<ReviewsBlock block={{ ...block(), hideWhenEmpty: false }} host={host} ctx={ctx} />)
    expect(screen.getByTestId('space-block-empty').textContent).toBe('No pull requests')
  })

  it('preview: the mock rows, and clicks do nothing', () => {
    live.rows = []
    render(
      <ReviewsBlock
        block={block()}
        host={{ spaceId: 'today', preview: true }}
        ctx={{ ...ctx, reviewsPreview: { rows: MOCK_REVIEW_ROWS, viewer: 'me' } }}
      />
    )
    expect(rows()).toHaveLength(3)
    fireEvent.click(rows()[0])
    expect(openReviewsView).not.toHaveBeenCalled()
  })
})
