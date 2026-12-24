import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger
} from './dropdown-menu'

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

/** A menu whose one item runs `onSelect`, opened by keyboard on its trigger. */
function openMenu(onSelect: () => void) {
  render(
    <>
      <DropdownMenu>
        <DropdownMenuTrigger>Menu</DropdownMenuTrigger>
        <DropdownMenuContent>
          <DropdownMenuItem onSelect={onSelect}>Open settings</DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      <input aria-label="Elsewhere" />
    </>
  )
  const trigger = screen.getByRole('button', { name: 'Menu' })
  trigger.focus()
  fireEvent.keyDown(trigger, { key: 'Enter' })
  return { trigger, item: screen.getByRole('menuitem', { name: 'Open settings' }) }
}

describe('DropdownMenu closing', () => {
  it('gives focus back to its trigger', async () => {
    const { trigger, item } = openMenu(() => {})
    fireEvent.keyDown(item, { key: 'Enter' })
    await waitFor(() => expect(screen.queryByRole('menu')).toBeNull())
    await waitFor(() => expect(document.activeElement).toBe(trigger))
  })

  it('leaves focus where an item moved it (a view opened over the trigger)', async () => {
    const elsewhere = () => screen.getByRole('textbox', { name: 'Elsewhere' })
    const { item } = openMenu(() => queueMicrotask(() => elsewhere().focus()))
    fireEvent.keyDown(item, { key: 'Enter' })
    await waitFor(() => expect(screen.queryByRole('menu')).toBeNull())
    await new Promise((r) => setTimeout(r, 20))
    expect(document.activeElement).toBe(elsewhere())
  })

  // Fading out, the menu shrinks away from the pointer: the browser reports a leave (or
  // a move onto another item), which took the keys back from what the item had opened,
  // and the menu's end then gave them to the trigger.
  it.each(['pointerOut', 'pointerMove'] as const)(
    'a %s on the menu while it fades out leaves focus where the item moved it',
    (event) => {
      const real = window.getComputedStyle.bind(window)
      vi.spyOn(window, 'getComputedStyle').mockImplementation((el, pseudo) => {
        const style = real(el, pseudo)
        return new Proxy(style, {
          get: (target, key) => {
            if (key === 'animationName') return `menu-${el.getAttribute('data-state')}`
            const value = Reflect.get(target, key, target)
            return typeof value === 'function' ? value.bind(target) : value
          }
        })
      })
      const { item } = openMenu(() => {})
      fireEvent.keyDown(item, { key: 'Enter' })
      expect(screen.getByRole('menu').getAttribute('data-state')).toBe('closed')
      const elsewhere = screen.getByLabelText('Elsewhere')
      elsewhere.focus()
      expect(document.activeElement).toBe(elsewhere)
      fireEvent[event](item, { pointerType: 'mouse' })
      expect(document.activeElement).toBe(elsewhere)
    }
  )
})
