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
  store.setState({ views: [], viewsEnabled: true })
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

  it('a Questions badge counts the questions, not the tasks asking them', () => {
    const [one, two] = store.getState().views.map((v) => v.id)
    store.getState().updateView(one, { badge: 'asks' })
    store.getState().updateView(two, { badge: 'off' })
    // Ten open asks on three tasks: the Inbox lists ten, so the badge says ten.
    const asks = [5, 3, 2].flatMap((n, i) =>
      Array.from({ length: n }, () => ({ taskId: `t${i}`, projectId: 'p' }))
    )
    const tasks = ['t0', 't1', 't2'].map((id) => ({
      id,
      project_id: 'p',
      status: 'in_progress',
      archived_at: null
    }))
    render(
      <ViewsBlock
        block={newBlock('views', { id: 'b5', showTitle: false, config: { counts: true } })}
        host={live}
        ctx={
          {
            ...ctx,
            tasks,
            taskOpenAsks: new Set(['t0', 't1', 't2']),
            openAsks: asks
          } as unknown as SidebarViewContext
        }
      />
    )
    expect(screen.getAllByTestId('sidebar-view-badge').map((b) => b.textContent)).toEqual(['10'])
  })

  it('tabs: one segmented row of the views, icon over name, the active one marked', () => {
    const [one] = store.getState().views.map((v) => v.id)
    store.getState().updateView(one, { badge: 'asks' })
    show(newBlock('views', { id: 'b4', showTitle: false, config: { style: 'tabs', counts: true } }))
    expect(screen.getByTestId('sidebar-views').dataset.style).toBe('tabs')
    const tabs = screen.getAllByTestId('sidebar-view-row')
    expect(tabs.map((t) => t.dataset.style)).toEqual(['tabs', 'tabs'])
    expect(tabs.map((t) => t.textContent)).toEqual(['0One', '0Two'])
    fireEvent.click(tabs[1])
    expect(store.getState().activeViewId).toBe(store.getState().views[1].id)
  })

  it('views off: nothing in the sidebar; the builder preview says they are off', () => {
    store.getState().setViewsEnabled(false)
    show(untitled())
    expect(screen.queryByTestId('sidebar-views')).toBeNull()
    expect(screen.queryByTestId('space-block')).toBeNull()
    cleanup()
    show(untitled(), { spaceId: 'today', preview: true })
    expect(screen.getByTestId('space-block-empty').textContent).toMatch(/Views are off/)
  })
})
