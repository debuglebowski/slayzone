// @vitest-environment jsdom
/**
 * A Views block's ＋ New view and Edit (its settings in Settings › Spaces, the block
 * picked there): in its title row only.
 */
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { newBlock, useTabStore, type ViewsBlock as ViewsBlockDef } from '@slayzone/tabs-state'
import type { SidebarViewContext } from '../types'

vi.mock('@slayzone/task/client', async () => {
  const { LayoutGrid } = await import('lucide-react')
  return {
    configureView: vi.fn(),
    VIEW_ICON: new Proxy({}, { get: () => LayoutGrid }),
    VIEW_TASK_FILTER_LABEL: {}
  }
})

import { ViewsBlock } from './ViewsBlock'

const store = useTabStore
const onManageSpaces = vi.fn()
beforeEach(() => {
  store.setState(store.getInitialState())
  store.setState({ views: [] })
  store.getState().createView('One')
  store.getState().createView('Two')
  onManageSpaces.mockReset()
})
afterEach(cleanup)

const live = { spaceId: 'today', preview: false }
const ctx = {
  projects: [],
  tasks: [],
  columnsByProjectId: new Map(),
  tags: [],
  taskTags: new Map(),
  taskOpenAsks: new Set(),
  onManageSpaces
} as unknown as SidebarViewContext
const untitled = (style: 'list' | 'chips' = 'list'): ViewsBlockDef =>
  newBlock('views', { id: 'b1', showTitle: false, config: { counts: false, style } })
const show = (block: ViewsBlockDef, host = live) =>
  render(<ViewsBlock block={block} host={host} ctx={ctx} />)

describe('ViewsBlock', () => {
  for (const style of ['list', 'chips'] as const)
    it(`no title row (${style}): just the views, no ＋ or Edit`, () => {
      show(untitled(style))
      expect(screen.getAllByText(/^(One|Two)$/)).toHaveLength(2)
      expect(screen.queryByTestId('sidebar-new-view')).toBeNull()
      expect(screen.queryByTestId('sidebar-edit-views')).toBeNull()
    })

  it('with its title row: ＋ and ✎ sit there; ✎ opens its settings', () => {
    show(newBlock('views', { id: 'b2', config: { counts: false } }))
    const title = screen.getByTestId('space-block-title').parentElement!
    expect(title.contains(screen.getByTestId('sidebar-new-view'))).toBe(true)
    fireEvent.click(screen.getByTestId('sidebar-edit-views'))
    expect(onManageSpaces).toHaveBeenCalledOnce()
    expect(store.getState().studioFocus).toEqual({ spaceId: 'today', blockId: 'b2' })
  })

  it('a badge is always there while it counts, 0 too; none when the view or block counts nothing', () => {
    const [one, two] = store.getState().views.map((v) => v.id)
    store.getState().updateView(one, { badge: 'asks' })
    store.getState().updateView(two, { badge: 'off' })
    show(newBlock('views', { id: 'b3', showTitle: false, config: { counts: true } }))
    const badges = screen.getAllByTestId('sidebar-view-badge')
    expect(badges.map((b) => b.textContent)).toEqual(['0'])
    cleanup()
    show(untitled())
    expect(screen.queryByTestId('sidebar-view-badge')).toBeNull()
  })
})
