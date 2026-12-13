import { afterEach, describe, expect, it } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger
} from './dropdown-menu'

afterEach(cleanup)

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
})
