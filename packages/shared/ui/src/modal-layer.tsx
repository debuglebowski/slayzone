import * as React from 'react'

import { useStableCallback } from './use-stable-callback'

/** An open modal (Dialog, AlertDialog, Sheet), and the one its React tree is in. */
type Layer = { parent: Layer | null }

const LayerContext = React.createContext<Layer | null>(null)

/** The open modals, oldest first. */
const openLayers: Layer[] = []

/** Around a modal's content: what is in it is not under it. */
export function ModalLayer({ children }: { children: React.ReactNode }): React.JSX.Element {
  const parent = React.useContext(LayerContext)
  const layer = React.useMemo<Layer>(() => ({ parent }), [parent])
  // A layout effect: on record before anything pending (a tip's timer) can run.
  React.useLayoutEffect(() => {
    openLayers.push(layer)
    return () => {
      openLayers.splice(openLayers.indexOf(layer), 1)
    }
  }, [layer])
  return <LayerContext value={layer}>{children}</LayerContext>
}

/**
 * Whether an open modal covers the caller's place in the app, asked when needed. By the
 * React tree, not the DOM: a popover of a dialog is in the dialog, wherever its portal is.
 */
export function useIsUnderModal(): () => boolean {
  const own = React.useContext(LayerContext)
  return React.useCallback(() => isUnderModal(own), [own])
}

function isUnderModal(own: Layer | null): boolean {
  const mine = new Set<Layer>()
  for (let l = own; l; l = l.parent) mine.add(l)
  const from = own ? openLayers.indexOf(own) + 1 : 0
  return openLayers.slice(from).some((l) => !mine.has(l))
}

type HoverSurface = { covered: boolean; cover: () => void }

const HoverSurfaceContext = React.createContext<HoverSurface | null>(null)

/**
 * The open state of a surface that opens by itself a while after a hover (a tip, a hover
 * card): it stays closed when a modal has covered its trigger since. Above the modal it
 * would show for something you can't reach, and take the modal's Escape (Radix gives the
 * key to the top layer only). `surface` goes to a `HoverSurfaceProvider` around it.
 */
export function useHoverOpen({
  open,
  defaultOpen = false,
  onOpenChange
}: {
  open?: boolean
  defaultOpen?: boolean
  onOpenChange?: (open: boolean) => void
}): { open: boolean; onOpenChange: (open: boolean) => void; surface: HoverSurface } {
  const [own, setOwn] = React.useState(defaultOpen)
  const [covered, setCovered] = React.useState(false)
  const underModal = useIsUnderModal()
  const change = (next: boolean): void => {
    if (next && underModal()) return
    setCovered(false)
    setOwn(next)
    onOpenChange?.(next)
  }
  const cover = useStableCallback(() => {
    change(false)
    setCovered(true)
  })
  const surface = React.useMemo(() => ({ covered, cover }), [covered, cover])
  return { open: open ?? own, onOpenChange: change, surface }
}

export function HoverSurfaceProvider({
  surface,
  children
}: {
  surface: HoverSurface
  children: React.ReactNode
}): React.JSX.Element {
  return <HoverSurfaceContext value={surface}>{children}</HoverSurfaceContext>
}

/** Whether a modal came up with the surface: its content is not rendered then. */
export function useIsSurfaceCovered(): boolean {
  return React.useContext(HoverSurfaceContext)?.covered ?? false
}

/**
 * In a hover surface's content. Its time can come just before a modal opens, and both
 * then show in one render, the surface as the later layer: it goes at once (no closing
 * animation, during which it would keep the Escape).
 */
export function GoesUnderModal(): null {
  const surface = React.useContext(HoverSurfaceContext)
  const underModal = useIsUnderModal()
  const cover = surface?.cover
  // Not a layout effect: the modal's own (`ModalLayer`) may run after this one's.
  React.useEffect(() => {
    if (underModal()) cover?.()
  }, [underModal, cover])
  return null
}
