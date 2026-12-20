import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { Dialog, DialogContent, DialogDescription, DialogTitle } from './dialog'

/**
 * jsdom runs no CSS animations, so Radix `Presence` would unmount a closing layer at
 * once. Report the animation name the real classes resolve to, keyed off the live
 * `data-state`, so a close suspends the unmount until the test dispatches that
 * layer's `animationend` — the same sequence a browser drives, one layer at a time.
 */
function fakeCssAnimations(): void {
  const real = window.getComputedStyle.bind(window)
  vi.spyOn(window, 'getComputedStyle').mockImplementation((el, pseudo) => {
    const style = real(el, pseudo)
    return new Proxy(style, {
      get(target, prop) {
        if (prop === 'animationName') {
          // As the classes resolve: an `animate-in` / `animate-out` layer animates.
          const state = el.getAttribute('data-state')
          const cls = el.getAttribute('class') ?? ''
          if (state === 'open' && cls.includes('data-[state=open]:animate-in')) return 'enter'
          if (state === 'closed' && cls.includes('data-[state=closed]:animate-out')) return 'exit'
          return 'none'
        }
        const value: unknown = Reflect.get(target, prop)
        return typeof value === 'function' ? value.bind(target) : value
      }
    })
  })
  // Presence matches `animationend` through CSS.escape, which jsdom lacks.
  vi.stubGlobal('CSS', { escape: (s: string) => s })
}

function finishExitAnimation(el: Element): void {
  act(() => {
    el.dispatchEvent(Object.assign(new Event('animationend'), { animationName: 'exit' }))
  })
}

function Edit({
  open,
  modal,
  instant,
  onOpenChange
}: {
  open: boolean
  modal?: boolean
  instant?: boolean
  onOpenChange?: (open: boolean) => void
}) {
  return (
    <Dialog open={open} modal={modal} onOpenChange={onOpenChange}>
      <DialogContent instant={instant}>
        <DialogTitle>Edit hub</DialogTitle>
        <DialogDescription>Rename this hub.</DialogDescription>
        <button type="button">Save</button>
      </DialogContent>
    </Dialog>
  )
}

const overlay = (): Element =>
  document.querySelector('[data-slot="dialog-overlay"][data-state="open"]')!
const content = (): Element =>
  document.querySelector('[data-slot="dialog-content"][data-state="open"]')!

/** Overlay and content share `z-50`, so tree order alone decides which one is hit. */
function contentIsAboveOverlay(): boolean {
  const o = overlay()
  const c = content()
  return o.contains(c) || !!(o.compareDocumentPosition(c) & Node.DOCUMENT_POSITION_FOLLOWING)
}

/** DismissableLayer arms its outside-pointerdown listener one macrotask after mount. */
const armOutsideListener = (): Promise<void> =>
  act(() => new Promise<void>((resolve) => setTimeout(resolve, 0)))

/**
 * A primary-button press as a browser sends it: pointerdown, then click. For button 0
 * DismissableLayer defers the outside dismiss from pointerdown to the click, so a lone
 * pointerdown no longer closes the layer. Settle one macrotask for its click handling.
 */
async function press(el: Element): Promise<void> {
  fireEvent.pointerDown(el)
  fireEvent.click(el)
  await armOutsideListener()
}

describe('DialogContent', () => {
  beforeEach(fakeCssAnimations)
  afterEach(() => {
    cleanup()
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
  })

  it('stacks the content above its overlay on first open', () => {
    render(<Edit open />)
    expect(contentIsAboveOverlay()).toBe(true)
  })

  // The overlay's exit (150ms) ends before the content's (`duration-200`). A reopen
  // inside that gap used to re-mount ONLY the overlay — appended after the still-mounted
  // content — so the overlay covered the dialog and swallowed every click on it.
  it('keeps the content above its overlay when reopened mid exit animation', () => {
    const { rerender } = render(<Edit open />)
    const closingOverlay = overlay()
    rerender(<Edit open={false} />)
    finishExitAnimation(closingOverlay)

    rerender(<Edit open />)

    expect(contentIsAboveOverlay()).toBe(true)
  })

  it('dismisses on a press on the overlay, not on one inside the content', async () => {
    const onOpenChange = vi.fn()
    render(<Edit open onOpenChange={onOpenChange} />)
    await armOutsideListener()

    await press(screen.getByRole('button', { name: 'Save' }))
    expect(onOpenChange).not.toHaveBeenCalled()

    await press(overlay())
    expect(onOpenChange).toHaveBeenCalledWith(false)
  })

  // Radix renders no overlay for a non-modal dialog (`Overlay` returns null), so the
  // content must not depend on the overlay to be mounted.
  it('still renders the content of a non-modal dialog', () => {
    render(<Edit open modal={false} />)
    expect(document.querySelector('[data-slot="dialog-overlay"]')).toBeNull()
    expect(screen.getByRole('dialog', { name: 'Edit hub' })).toBeTruthy()
  })

  // Keyboard-driven dialogs (Slay Mode's) show and go in the frame of the key.
  it('instant: no enter or exit animation, so a close unmounts at once', () => {
    const { rerender } = render(<Edit open instant />)
    for (const el of [overlay(), content()]) {
      expect(el.className).not.toMatch(/animate-(in|out)/)
    }
    rerender(<Edit open={false} instant />)
    expect(document.querySelector('[data-slot="dialog-content"]')).toBeNull()
    expect(document.querySelector('[data-slot="dialog-overlay"]')).toBeNull()
  })

  it('animates by default: a close waits for the exit animation', () => {
    const { rerender } = render(<Edit open />)
    rerender(<Edit open={false} />)
    expect(document.querySelector('[data-slot="dialog-content"]')).not.toBeNull()
  })

  // Radix sets `body { pointer-events: none }` while a modal layer is open; inherited,
  // the flip restyles the whole app (~11ms each way). The app root holds `auto` itself
  // while a dialog's overlay covers it, so the flip stops at body's own children.
  it('holds the app root at pointer-events auto while a modal dialog is open', async () => {
    const root = document.body.appendChild(document.createElement('div'))
    root.id = 'root'
    try {
      const { rerender } = render(<Edit open instant />, { container: root })
      expect(root.style.pointerEvents).toBe('auto')
      await armOutsideListener()
      expect(document.body.style.pointerEvents).toBe('none')

      rerender(<Edit open={false} instant />)
      await armOutsideListener()
      expect(document.body.style.pointerEvents).toBe('')
      expect(root.style.pointerEvents).toBe('')
    } finally {
      cleanup()
      root.remove()
    }
  })

  it('leaves the app root alone for a non-modal dialog', () => {
    const root = document.body.appendChild(document.createElement('div'))
    root.id = 'root'
    try {
      render(<Edit open modal={false} />, { container: root })
      expect(root.style.pointerEvents).toBe('')
    } finally {
      cleanup()
      root.remove()
    }
  })
})
