// @vitest-environment jsdom
/**
 * A block's frame decides whether the block shows at all: empty and "hide when empty"
 * leaves it out of the sidebar (never out of the builder's preview), and a folded block
 * shows only its title row.
 */
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import {
  DEFAULT_TREE_DISPLAY,
  legacyTasksFilter,
  newBlock,
  useTabStore,
  type SpaceBlock
} from '@slayzone/tabs-state'
import { BlockFrame } from './BlockFrame'

const store = useTabStore
beforeEach(() => store.setState(store.getInitialState()))
afterEach(cleanup)

const live = { spaceId: 'agents', preview: false }
const preview = { spaceId: 'agents', preview: true }
const running = () => store.getState().spaces[3].blocks[1]

function frame(block: SpaceBlock, host = live, empty = false, emptyText?: string) {
  return render(
    <BlockFrame block={block} host={host} empty={empty} emptyText={emptyText} count={2}>
      <div data-testid="body">rows</div>
    </BlockFrame>
  )
}

describe('BlockFrame', () => {
  it('empty and hiding when empty: not in the sidebar at all', () => {
    const { container } = frame(newBlock('tasks'), live, true)
    expect(container.innerHTML).toBe('')
  })

  it('empty in the builder preview: still there, saying so, so it can be picked', () => {
    frame(newBlock('tasks'), preview, true)
    expect(screen.getByTestId('space-block-empty').textContent).toBe('Tasks: nothing to show')
    expect(screen.queryByTestId('body')).toBeNull()
  })

  it('empty but kept: says so, in its own words when it has them', () => {
    frame(newBlock('views'), live, true, 'No views yet')
    expect(screen.getByTestId('space-block-empty').textContent).toBe('No views yet')
  })

  it('not empty: its title with the count, and its rows', () => {
    frame(
      newBlock('tasks', {
        config: legacyTasksFilter({ show: 'needs', display: DEFAULT_TREE_DISPLAY })
      })
    )
    expect(screen.getByTestId('space-block-title').textContent).toBe('Needs you · 2')
    expect(screen.getByTestId('body')).toBeTruthy()
  })

  it('a click on the title folds and unfolds it, saved on the block', () => {
    expect(running().id).toBe('agents:running')
    const { rerender } = frame(running())
    fireEvent.click(screen.getByTestId('space-block-title'))
    expect(running().collapsed).toBe(true)
    rerender(
      <BlockFrame block={running()} host={live} empty={false}>
        <div data-testid="body">rows</div>
      </BlockFrame>
    )
    expect(screen.queryByTestId('body')).toBeNull()
    expect(screen.getByTestId('space-block').dataset.collapsed).toBe('true')
    fireEvent.click(screen.getByTestId('space-block-title'))
    expect(running().collapsed).toBe(false)
  })

  it('the preview never folds the real block', () => {
    frame(running(), preview)
    fireEvent.click(screen.getByTestId('space-block-title'))
    expect(running().collapsed).toBe(false)
  })

  it('a block folded without a way to unfold it (no title row, or not collapsible) shows its rows', () => {
    for (const block of [
      newBlock('tasks', { collapsed: true, showTitle: false }),
      newBlock('tasks', { collapsed: true, collapsible: false })
    ]) {
      const { unmount } = frame(block)
      expect(screen.getByTestId('body')).toBeTruthy()
      unmount()
    }
  })

  it('as a card: its title as a header with the count apart; folded, the header alone', () => {
    const block = newBlock('views', { collapsed: true })
    const { rerender } = render(
      <BlockFrame block={block} host={live} empty={false} variant="card" count={2}>
        <div data-testid="body">rows</div>
      </BlockFrame>
    )
    expect(screen.getByTestId('space-block').dataset.variant).toBe('card')
    expect(screen.getByTestId('space-block-title').textContent).toBe('Views2')
    expect(screen.getByTestId('space-block-count').textContent).toBe('2')
    expect(screen.getByTestId('space-block-title').getAttribute('aria-expanded')).toBe('false')
    expect(screen.queryByTestId('body')).toBeNull()
    rerender(
      <BlockFrame block={{ ...block, collapsed: false }} host={live} empty={false} variant="card">
        <div data-testid="body">rows</div>
      </BlockFrame>
    )
    expect(screen.getByTestId('space-block-card-body').contains(screen.getByTestId('body'))).toBe(
      true
    )
  })

  it('as a card without a title row: still framed, its rows inside', () => {
    render(
      <BlockFrame
        block={newBlock('views', { showTitle: false })}
        host={live}
        empty={false}
        variant="card"
      >
        <div data-testid="body">rows</div>
      </BlockFrame>
    )
    expect(screen.queryByTestId('space-block-title')).toBeNull()
    expect(screen.getByTestId('space-block-card-body').contains(screen.getByTestId('body'))).toBe(
      true
    )
  })
})
