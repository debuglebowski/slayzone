// @vitest-environment jsdom
/**
 * Right-click on a switcher segment: that space's menu (Edit space, Move right, Move
 * left, Add / Remove separator, Hide). The builder preview's switcher has none.
 */
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useTabStore } from '@slayzone/tabs-state'
import { SpaceSwitcher } from './SpaceSwitcher'

const store = useTabStore
const ids = () => store.getState().spaces.map((s) => s.id)
beforeEach(() => store.setState({ ...store.getInitialState(), spacesEnabled: true }))
afterEach(cleanup)

function segment(id: string): HTMLElement {
  const el = document.querySelector<HTMLElement>(`[data-space-id="${id}"]`)
  if (!el) throw new Error(`no segment ${id}`)
  return el
}

function openMenu(id: string, props: Partial<Parameters<typeof SpaceSwitcher>[0]> = {}) {
  render(<SpaceSwitcher activeId={store.getState().activeSpaceId} position="top" {...props} />)
  fireEvent.contextMenu(segment(id), { clientX: 100, clientY: 100 })
}

const item = (name: string | RegExp) => screen.getByRole('menuitem', { name })

describe('SpaceSwitcher context menu', () => {
  it('exactly: Edit space, Move right, Move left, Add separator, Hide — no label, no separators', () => {
    openMenu('agents', { onManageSpaces: () => {} })
    const menu = screen.getByTestId('space-switcher-menu')
    expect(screen.getAllByRole('menuitem').map((el) => el.textContent)).toEqual([
      'Edit space',
      'Move right',
      'Move left',
      'Add separator',
      'Hide'
    ])
    expect(menu.querySelector('[role="separator"]')).toBeNull()
    expect(menu.textContent).toBe('Edit spaceMove rightMove leftAdd separatorHide')
  })

  it('Edit space: shows it, then opens the builder', () => {
    const onManageSpaces = vi.fn()
    openMenu('projects', { onManageSpaces })
    fireEvent.click(item('Edit space'))
    expect(store.getState().activeSpaceId).toBe('projects')
    expect(onManageSpaces).toHaveBeenCalledOnce()
  })

  it('Edit space: absent without a builder to open', () => {
    openMenu('projects')
    expect(screen.queryByRole('menuitem', { name: 'Edit space' })).toBeNull()
  })

  it('Move left / right: swaps with the visible neighbour; disabled at the ends', () => {
    openMenu('projects')
    fireEvent.click(item('Move right'))
    expect(ids().slice(0, 3)).toEqual(['today', 'views', 'projects'])
    cleanup()
    openMenu('projects')
    fireEvent.click(item('Move left'))
    expect(ids().slice(0, 3)).toEqual(['today', 'projects', 'views'])
    cleanup()
    openMenu('today')
    expect(item('Move left').getAttribute('aria-disabled')).toBe('true')
  })

  it('Move skips hidden spaces', () => {
    store.getState().setSpaceHidden('views', true)
    openMenu('projects')
    fireEvent.click(item('Move right'))
    expect(ids().indexOf('projects')).toBeGreaterThan(ids().indexOf('agents'))
  })

  it('Hide: hides it from the switcher', () => {
    openMenu('planning')
    fireEvent.click(item('Hide'))
    expect(store.getState().spaces.find((s) => s.id === 'planning')?.hidden).toBe(true)
  })

  it('Add separator: draws one before the next visible space; Remove takes it away', () => {
    openMenu('projects')
    fireEvent.click(item('Add separator'))
    expect(store.getState().spaces.find((s) => s.id === 'projects')?.separatorAfter).toBe(true)
    const sep = screen.getByTestId('space-switcher-separator')
    expect(sep.nextElementSibling?.getAttribute('data-space-id')).toBe('views')
    cleanup()
    openMenu('projects')
    fireEvent.click(item('Remove separator'))
    expect(screen.queryByTestId('space-switcher-separator')).toBeNull()
  })

  it('Add separator: disabled on the last visible space', () => {
    openMenu('planning')
    expect(item('Add separator').getAttribute('aria-disabled')).toBe('true')
  })

  it('no menu in the builder preview', () => {
    openMenu('agents', { preview: true })
    expect(screen.queryByTestId('space-switcher-menu')).toBeNull()
  })
})
