import { useEffect, useState } from 'react'
import { useStableCallback } from './use-stable-callback'

/*
 * Transient layers (menus, popovers, selects) close when a drag from OUTSIDE the
 * window — a file from Finder — enters the window anywhere but over a layer.
 *
 * A modal Radix layer sets `body { pointer-events: none }` while open, and drag
 * events hit-test like pointer events: a file dragged onto the agent panel under an
 * open menu found no drop target. Closing the layer is what a click outside it does;
 * Radix then restores body pointer events, so the next dragover reaches the panel.
 *
 * A drag that started in this window is left alone: it began with a pointerdown,
 * which already closed any layer it began outside of.
 */

const LAYER_SELECTOR = [
  'popover-content',
  'dropdown-menu-content',
  'dropdown-menu-sub-content',
  'context-menu-content',
  'context-menu-sub-content',
  'select-content'
]
  .map((slot) => `[data-slot="${slot}"]`)
  .join(',')

const closers = new Set<() => void>()
let internalDrag = false
let installed = false

function install(): void {
  if (installed) return
  installed = true
  window.addEventListener('dragstart', () => (internalDrag = true), true)
  // dragend never reaches the window when its source left the DOM mid-drag; a drop
  // here or the next pointermove (none fire during a drag) also prove it is over.
  for (const type of ['dragend', 'drop', 'pointermove'] as const) {
    window.addEventListener(type, () => (internalDrag = false), true)
  }
  window.addEventListener(
    'dragenter',
    (event) => {
      if (internalDrag || closers.size === 0) return
      const target = event.target
      if (target instanceof Element && target.closest(LAYER_SELECTOR)) return
      for (const close of [...closers]) close()
    },
    true
  )
}

/** Calls `close` when an outside drag enters the window while `open`. */
export function useCloseOnOutsideDrag(open: boolean, close: () => void): void {
  const onClose = useStableCallback(close)
  useEffect(() => {
    if (!open) return
    install()
    closers.add(onClose)
    return () => {
      closers.delete(onClose)
    }
  }, [open, onClose])
}

type OpenProps = {
  open?: boolean
  defaultOpen?: boolean
  onOpenChange?: (open: boolean) => void
}

/**
 * A layer root's open state, controlled or not, that also closes on an outside
 * drag. Spread the result onto the Radix Root in place of the caller's props.
 */
export function useTransientOpen({ open: openProp, defaultOpen, onOpenChange }: OpenProps): {
  open: boolean
  onOpenChange: (open: boolean) => void
} {
  const [uncontrolledOpen, setUncontrolledOpen] = useState(defaultOpen ?? false)
  const open = openProp ?? uncontrolledOpen
  const handleOpenChange = useStableCallback((next: boolean) => {
    setUncontrolledOpen(next)
    onOpenChange?.(next)
  })
  useCloseOnOutsideDrag(open, () => handleOpenChange(false))
  return { open, onOpenChange: handleOpenChange }
}
