import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useState } from 'react'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { AlertDialog, AlertDialogContent, AlertDialogTitle } from './alert-dialog'
import { Dialog, DialogContent, DialogDescription, DialogTitle } from './dialog'
import { HoverCard, HoverCardContent, HoverCardTrigger } from './hover-card'
import { Popover, PopoverContent, PopoverTrigger } from './popover'
import { Sheet, SheetContent, SheetTitle } from './sheet'
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from './tooltip'

/**
 * A tip opens a while after the pointer comes to rest on its control. A modal dialog
 * opened by a key in between covers the control: the tip must not open above it, where
 * it took the dialog's Escape (the top layer's).
 */
const DELAY = 500

function Tip({ name }: { name: string }) {
  return (
    <Tooltip delayDuration={DELAY}>
      <TooltipTrigger>{name}</TooltipTrigger>
      <TooltipContent data-testid={`tip-${name}`}>about {name}</TooltipContent>
    </Tooltip>
  )
}

const rest = (name: string) =>
  fireEvent.pointerMove(screen.getByText(name), { pointerType: 'mouse' })
const wait = () => act(() => vi.advanceTimersByTime(DELAY + 100))

beforeEach(() => {
  vi.useFakeTimers()
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    }
  )
})
afterEach(() => {
  cleanup()
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

function App({ open, onOpenChange }: { open: boolean; onOpenChange?: (o: boolean) => void }) {
  return (
    <TooltipProvider>
      <Tip name="under" />
      <HoverCard openDelay={DELAY}>
        <HoverCardTrigger>card</HoverCardTrigger>
        <HoverCardContent data-testid="card-under">more</HoverCardContent>
      </HoverCard>
      <Dialog open={open} onOpenChange={onOpenChange}>
        <DialogContent data-testid="dialog">
          <DialogTitle>Keys</DialogTitle>
          <DialogDescription>All of them</DialogDescription>
          <Tip name="inside" />
          <Popover>
            <PopoverTrigger>pop</PopoverTrigger>
            <PopoverContent>
              <Tip name="in-popover" />
            </PopoverContent>
          </Popover>
        </DialogContent>
      </Dialog>
    </TooltipProvider>
  )
}

describe('a tip under a modal dialog', () => {
  it('opens when no dialog is', () => {
    render(<App open={false} />)
    rest('under')
    wait()
    expect(screen.getByTestId('tip-under')).toBeTruthy()
  })

  it('does not open once a dialog covers its control, which keeps its Escape', () => {
    const onOpenChange = vi.fn()
    const view = render(<App open={false} onOpenChange={onOpenChange} />)
    rest('under')
    fireEvent.pointerEnter(screen.getByText('card'), { pointerType: 'mouse' })
    view.rerender(<App open onOpenChange={onOpenChange} />)
    wait()
    expect(screen.queryByTestId('tip-under')).toBeNull()
    expect(screen.queryByTestId('card-under')).toBeNull()
    fireEvent.keyDown(document.activeElement!, { key: 'Escape' })
    expect(onOpenChange).toHaveBeenCalledWith(false)
  })

  it.each(['tip', 'card'] as const)(
    'a %s whose time came just before the dialog, rendered with it, does not end up above it',
    (kind) => {
      let openDialog = (): void => {}
      const onEscape = vi.fn()
      function Page() {
        const [open, setOpen] = useState(false)
        openDialog = () => setOpen(true)
        return (
          <TooltipProvider>
            {/* Ahead of the tip's control, so the tip's layer came on top of it. */}
            <Dialog open={open} onOpenChange={onEscape}>
              <DialogContent>
                <DialogTitle>Keys</DialogTitle>
              </DialogContent>
            </Dialog>
            {kind === 'tip' ? (
              <Tip name="under" />
            ) : (
              <HoverCard openDelay={DELAY}>
                <HoverCardTrigger>under</HoverCardTrigger>
                <HoverCardContent data-testid="tip-under">more</HoverCardContent>
              </HoverCard>
            )}
          </TooltipProvider>
        )
      }
      render(<Page />)
      if (kind === 'tip') rest('under')
      else fireEvent.pointerEnter(screen.getByText('under'), { pointerType: 'mouse' })
      act(() => {
        vi.advanceTimersByTime(DELAY + 1)
        openDialog()
      })
      expect(screen.queryByTestId('tip-under')).toBeNull()
      fireEvent.keyDown(document.activeElement!, { key: 'Escape' })
      expect(onEscape).toHaveBeenCalledWith(false)
    }
  )

  it('opens for a control in the dialog, and in a popover of it', () => {
    render(<App open />)
    rest('inside')
    wait()
    expect(screen.getByTestId('tip-inside')).toBeTruthy()
    fireEvent.click(screen.getByText('pop'))
    rest('in-popover')
    wait()
    expect(screen.getByTestId('tip-in-popover')).toBeTruthy()
  })

  it('opens again once the dialog is gone', () => {
    const view = render(<App open />)
    view.rerender(<App open={false} />)
    wait()
    rest('under')
    wait()
    expect(screen.getByTestId('tip-under')).toBeTruthy()
  })

  it('counts alert dialogs and sheets, not a non-modal dialog', () => {
    const page = (above: React.ReactNode) => (
      <TooltipProvider>
        <Tip name="under" />
        {above}
      </TooltipProvider>
    )
    const view = render(
      page(
        <AlertDialog open>
          <AlertDialogContent>
            <AlertDialogTitle>Sure?</AlertDialogTitle>
          </AlertDialogContent>
        </AlertDialog>
      )
    )
    rest('under')
    wait()
    expect(screen.queryByTestId('tip-under')).toBeNull()

    view.unmount()
    const sheet = render(
      page(
        <Sheet open>
          <SheetContent>
            <SheetTitle>Side</SheetTitle>
          </SheetContent>
        </Sheet>
      )
    )
    rest('under')
    wait()
    expect(screen.queryByTestId('tip-under')).toBeNull()

    sheet.unmount()
    render(
      page(
        <Dialog open modal={false}>
          <DialogContent>
            <DialogTitle>Beside</DialogTitle>
          </DialogContent>
        </Dialog>
      )
    )
    rest('under')
    wait()
    expect(screen.getByTestId('tip-under')).toBeTruthy()
  })
})
