// @vitest-environment jsdom
/** Slay Mode's space menu: the space shown, and how many tasks wait on you in each. */
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { useTabStore, type Space } from '@slayzone/tabs-state'
import { SlayModeSpaceMenu } from './SpaceMenu'

const store = useTabStore
beforeEach(() =>
  store.setState({ ...store.getInitialState(), spacesEnabled: true, activeSpaceId: 'today' })
)
afterEach(cleanup)

const row = (id: string) => {
  const el = document.querySelector<HTMLElement>(
    `[data-testid=space-menu-item][data-space-id=${id}]`
  )
  if (!el) throw new Error(`no row ${id}`)
  return el
}

it('names the space; its rows count what waits there, a click shows another', () => {
  const waitingIn = vi.fn((s: Space) => (s.id === 'projects' ? 3 : 0))
  const onManageSpaces = vi.fn()
  render(<SlayModeSpaceMenu waitingIn={waitingIn} onManageSpaces={onManageSpaces} />)
  const trigger = screen.getByTestId('slay-mode-space')
  expect(trigger.textContent).toBe('Today')
  // Counted only while the menu is open.
  expect(waitingIn).not.toHaveBeenCalled()

  fireEvent.keyDown(trigger, { key: 'Enter' })
  expect(row('projects').querySelector('[data-testid=space-menu-waiting]')?.textContent).toBe('3')
  expect(row('today').querySelector('[data-testid=space-menu-waiting]')).toBeNull()
  expect(screen.queryByRole('button', { name: /^Edit / })).toBeNull()
  fireEvent.click(row('projects'))
  expect(store.getState().activeSpaceId).toBe('projects')

  fireEvent.keyDown(trigger, { key: 'Enter' })
  fireEvent.click(screen.getByRole('menuitem', { name: 'Manage spaces…' }))
  expect(onManageSpaces).toHaveBeenCalledOnce()
})
