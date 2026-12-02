import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger
} from './dropdown-menu'
import { Popover, PopoverContent, PopoverTrigger } from './popover'
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuTrigger
} from './context-menu'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from './select'

afterEach(cleanup)

// A drag from another app (a file from Finder) entering the window. It has no
// dragstart in this document, so it is outside by construction.
function externalDragEnter(target: Element) {
  fireEvent.dragEnter(target)
}

function Panel() {
  return <div data-testid="agent-panel">agent</div>
}

describe('transient layers close when an outside drag enters the window', () => {
  it('closes an open dropdown menu', () => {
    render(
      <>
        <Panel />
        <DropdownMenu defaultOpen>
          <DropdownMenuTrigger>More</DropdownMenuTrigger>
          <DropdownMenuContent>
            <DropdownMenuItem>Detach</DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </>
    )
    expect(screen.getByRole('menu')).toBeTruthy()
    externalDragEnter(screen.getByTestId('agent-panel'))
    expect(screen.queryByRole('menu')).toBeNull()
  })

  it('tells a controlled menu to close', () => {
    const onOpenChange = vi.fn()
    render(
      <>
        <Panel />
        <DropdownMenu open onOpenChange={onOpenChange}>
          <DropdownMenuTrigger>More</DropdownMenuTrigger>
          <DropdownMenuContent>
            <DropdownMenuItem>Detach</DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </>
    )
    externalDragEnter(document.documentElement)
    expect(onOpenChange).toHaveBeenCalledWith(false)
  })

  it('keeps the menu open while the drag is over the menu itself', () => {
    render(
      <DropdownMenu defaultOpen>
        <DropdownMenuTrigger>More</DropdownMenuTrigger>
        <DropdownMenuContent>
          <DropdownMenuItem>Detach</DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    )
    externalDragEnter(screen.getByRole('menuitem', { name: 'Detach' }))
    expect(screen.getByRole('menu')).toBeTruthy()
  })

  it('ignores a drag that started in this window', () => {
    render(
      <>
        <div data-testid="source" draggable>
          row
        </div>
        <Panel />
        <DropdownMenu defaultOpen modal={false}>
          <DropdownMenuTrigger>More</DropdownMenuTrigger>
          <DropdownMenuContent>
            <DropdownMenuItem>Detach</DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </>
    )
    fireEvent.dragStart(screen.getByTestId('source'))
    fireEvent.dragEnter(screen.getByTestId('agent-panel'))
    expect(screen.getByRole('menu')).toBeTruthy()
    // Once that drag ends, an outside drag closes the menu again.
    fireEvent.dragEnd(screen.getByTestId('source'))
    externalDragEnter(screen.getByTestId('agent-panel'))
    expect(screen.queryByRole('menu')).toBeNull()
  })

  it('closes an open popover', () => {
    render(
      <>
        <Panel />
        <Popover defaultOpen>
          <PopoverTrigger>Open</PopoverTrigger>
          <PopoverContent>popover body</PopoverContent>
        </Popover>
      </>
    )
    expect(screen.getByText('popover body')).toBeTruthy()
    externalDragEnter(screen.getByTestId('agent-panel'))
    expect(screen.queryByText('popover body')).toBeNull()
  })

  it('closes an open context menu', () => {
    render(
      <>
        <Panel />
        <ContextMenu>
          <ContextMenuTrigger>Task</ContextMenuTrigger>
          <ContextMenuContent>
            <ContextMenuItem>Duplicate</ContextMenuItem>
          </ContextMenuContent>
        </ContextMenu>
      </>
    )
    fireEvent.contextMenu(screen.getByText('Task'), { clientX: 200, clientY: 200 })
    expect(screen.getByRole('menu')).toBeTruthy()
    externalDragEnter(screen.getByTestId('agent-panel'))
    expect(screen.queryByRole('menu')).toBeNull()
  })

  it('closes an open select', () => {
    Element.prototype.scrollIntoView ??= () => {}
    const onOpenChange = vi.fn()
    render(
      <>
        <Panel />
        <Select defaultOpen defaultValue="a" onOpenChange={onOpenChange}>
          <SelectTrigger>
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="a">Alpha</SelectItem>
            <SelectItem value="b">Beta</SelectItem>
          </SelectContent>
        </Select>
      </>
    )
    expect(screen.getByRole('listbox')).toBeTruthy()
    externalDragEnter(screen.getByTestId('agent-panel'))
    expect(onOpenChange).toHaveBeenCalledWith(false)
    expect(screen.queryByRole('listbox')).toBeNull()
  })
})
