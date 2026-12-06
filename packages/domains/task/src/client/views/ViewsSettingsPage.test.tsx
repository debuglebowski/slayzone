// @vitest-environment jsdom
/**
 * Settings › Views: every view, in the sidebar's order, with what it shows and its
 * signals; a click opens its settings in place (the Configure view form); ＋ adds one.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { useTabStore } from '@slayzone/tabs-state'
import { ViewBoardContext, type ViewBoard } from './ViewContext'
import { ViewsSettingsPage } from './ViewsSettingsPage'

const board = {
  projects: [
    { id: 'p1', name: 'Alpha', color: '#f00', sort_order: 0 },
    { id: 'p2', name: 'Beta', color: '#0f0', sort_order: 1 }
  ]
} as unknown as ViewBoard

const store = useTabStore
beforeEach(() => {
  store.setState(store.getInitialState())
  store.setState({ views: [], viewsEnabled: true })
  const one = store.getState().createView('Daily')
  store.getState().updateView(one, { projectIds: ['p1', 'p2'], taskFilters: ['bugs'] })
  store.getState().createView('Ops')
})
afterEach(cleanup)

const show = () =>
  render(
    <ViewBoardContext value={board}>
      <ViewsSettingsPage />
    </ViewBoardContext>
  )
const rows = () => screen.getAllByTestId('settings-view-row')

describe('ViewsSettingsPage', () => {
  it('lists every view in order, with its projects and task filters', () => {
    show()
    expect(rows().map((r) => within(r).getByTestId('settings-view-name').textContent)).toEqual([
      'Daily',
      'Ops'
    ])
    expect(rows()[0].textContent).toContain('Alpha, Beta')
    expect(rows()[0].textContent).toContain('Bugs')
    expect(rows()[1].textContent).toContain('All projects')
    expect(screen.queryByTestId('view-config-name')).toBeNull()
  })

  it('a click opens its settings in place; a change applies at once; Done closes it', () => {
    show()
    fireEvent.click(within(rows()[1]).getByTestId('settings-view-open'))
    const name = screen.getByTestId('view-config-name') as HTMLInputElement
    expect(name.value).toBe('Ops')
    fireEvent.change(name, { target: { value: 'Ops center' } })
    expect(store.getState().views[1].name).toBe('Ops center')
    fireEvent.click(screen.getByTestId('view-config-done'))
    expect(screen.queryByTestId('view-config-name')).toBeNull()
    expect(within(rows()[1]).getByTestId('settings-view-name').textContent).toBe('Ops center')
  })

  const newView = (item: 'blank' | 'reviews'): void => {
    fireEvent.pointerDown(screen.getByTestId('settings-new-view'), { button: 0, ctrlKey: false })
    fireEvent.click(screen.getByTestId(`settings-new-view-${item}`))
  }

  it('＋ New view adds one at the end, its settings open', () => {
    show()
    newView('blank')
    expect(store.getState().views).toHaveLength(3)
    expect(rows()).toHaveLength(3)
    expect((screen.getByTestId('view-config-name') as HTMLInputElement).value).toBe(
      store.getState().views[2].name
    )
  })

  it('＋ New view › Reviews adds the Reviews template: one Pull requests panel, counting PRs', () => {
    show()
    newView('reviews')
    const made = store.getState().views[2]
    expect(made).toMatchObject({ name: 'Reviews', icon: 'pr', badge: 'prs', preset: 'reviews' })
    expect((screen.getByTestId('view-config-name') as HTMLInputElement).value).toBe('Reviews')
  })

  it('Use views: off, only the switch (the views kept); on again, the list', () => {
    store.getState().setViewsEnabled(false)
    show()
    const toggle = screen.getByRole('switch', { name: 'Use views' })
    expect(toggle.getAttribute('aria-checked')).toBe('false')
    expect(screen.queryAllByTestId('settings-view-row')).toHaveLength(0)
    expect(screen.queryByTestId('settings-new-view')).toBeNull()
    fireEvent.click(toggle)
    expect(store.getState().viewsEnabled).toBe(true)
    expect(rows()).toHaveLength(2)
  })
})
