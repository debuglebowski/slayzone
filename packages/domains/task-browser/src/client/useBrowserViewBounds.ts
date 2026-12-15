import { useCallback, useRef, useEffect, useInsertionEffect, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { getClientHost, useClientHostEvent } from '@slayzone/transport/client'
import { callBrowserHost } from './browser-host'
import { useStableCallback } from '@slayzone/ui'

interface UseBrowserViewBoundsOpts {
  scope?: 'view' | 'launch'
  visible: boolean
  hidden?: boolean
  isResizing?: boolean
  /** When true, keep the view painting (so video keeps playing) but park its
   *  bounds off-screen so it doesn't overlap whatever the user is now looking
   *  at. Used when the parent task tab is hidden. */
  offScreen?: boolean
}

const OFF_SCREEN_X = -20000
const OFF_SCREEN_Y = -20000
const FALLBACK_PARK_WIDTH = 800
const FALLBACK_PARK_HEIGHT = 600

export function useBrowserViewBounds(
  viewId: string | null,
  opts: UseBrowserViewBoundsOpts
): { placeholderRef: (el: HTMLDivElement | null) => void; hiddenByOverlay: boolean } {
  const { visible, hidden, isResizing, offScreen, scope = 'view' } = opts
  const shouldPaint = visible && !hidden && !isResizing
  const effectivelyVisible = shouldPaint && !offScreen
  const [appZoomFactor, setAppZoomFactor] = useState(1)

  const elementRef = useRef<HTMLDivElement | null>(null)
  const rafRef = useRef<number>(0)
  const lastBoundsRef = useRef<{ x: number; y: number; width: number; height: number } | null>(null)
  const viewIdRef = useRef(viewId)
  const effectivelyVisibleRef = useRef(effectivelyVisible)
  const appZoomFactorRef = useRef(appZoomFactor)

  // Latest-value refs for the rAF loop + callback ref. Insertion effects run in
  // the mutation phase, before callback refs attach, so placeholderRef sees this
  // commit's values.
  useInsertionEffect(() => {
    viewIdRef.current = viewId
    effectivelyVisibleRef.current = effectivelyVisible
    appZoomFactorRef.current = appZoomFactor
  })

  // Initial app zoom factor — this device's own (client host), never a hub's.
  const zoomQuery = useQuery({
    queryKey: ['client-host', 'zoom.get'],
    queryFn: () => getClientHost().call('zoom.get')
  })
  // Adopt each new query result. Adjusted during render — same trigger as a
  // `[zoomQuery.data]` effect; `undefined` start = an already-cached value at
  // mount is adopted too, exactly like that effect's first run.
  const [adoptedZoomData, setAdoptedZoomData] = useState<typeof zoomQuery.data>(undefined)
  if (!Object.is(adoptedZoomData, zoomQuery.data)) {
    setAdoptedZoomData(zoomQuery.data)
    if (typeof zoomQuery.data === 'number') setAppZoomFactor(zoomQuery.data)
  }

  // Live zoom changes — the client host's `zoom-factor-changed`.
  const handleZoomFactorChanged = useStableCallback((factor: number) => {
    setAppZoomFactor((current) => {
      if (Math.abs(current - factor) < 0.0001) return current
      lastBoundsRef.current = null
      return factor
    })
  })
  useClientHostEvent('zoom-factor-changed', handleZoomFactorChanged)

  // Park bounds off-screen when shouldPaint && offScreen. The rAF loop is gated on
  // effectivelyVisible (= !offScreen), so it won't fight this placement. Size = the
  // placeholder's own layout box (a hidden task tab is `visibility:hidden`, so it
  // still has real geometry), so the parked page lays out exactly as it would on
  // screen — also for a view that was never on screen. Then the last on-screen w/h,
  // then a fixed fallback. While parked, the size follows the placeholder (layout
  // or window changes in the background): agents drive parked pages, and a size
  // measured once at park time went stale (a 198px page in a 2072px panel).
  useEffect(() => {
    if (!viewId || !shouldPaint || !offScreen) return
    const el = elementRef.current
    const zoom = appZoomFactor
    const last = lastBoundsRef.current
    lastBoundsRef.current = null
    let sent: { width: number; height: number } | null = null
    const park = (): void => {
      const rect = el?.getBoundingClientRect()
      const width =
        rect && rect.width > 0
          ? Math.round(rect.width * zoom)
          : (sent?.width ?? (last?.width && last.width > 0 ? last.width : FALLBACK_PARK_WIDTH))
      const height =
        rect && rect.height > 0
          ? Math.round(rect.height * zoom)
          : (sent?.height ?? (last?.height && last.height > 0 ? last.height : FALLBACK_PARK_HEIGHT))
      if (sent && sent.width === width && sent.height === height) return
      sent = { width, height }
      callBrowserHost(`${scope}.setBounds`, viewId, {
        x: OFF_SCREEN_X,
        y: OFF_SCREEN_Y,
        width,
        height
      })
    }
    park()
    if (!el || typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver(park)
    observer.observe(el)
    return () => observer.disconnect()
  }, [viewId, shouldPaint, offScreen, appZoomFactor, scope])

  // Whether a dialog overlay or popover covers the placeholder — measured by the
  // rAF loop, so only while the view is on screen. A parked view is never covered
  // (nothing overlays a spot off the window): leaving the screen clears it.
  const [overlayCovers, setOverlayCovers] = useState(false)
  if (!effectivelyVisible && overlayCovers) setOverlayCovers(false)
  const overlayCoversRef = useRef(false)
  useInsertionEffect(() => {
    overlayCoversRef.current = overlayCovers
  })
  const hiddenByOverlay = effectivelyVisible && overlayCovers

  // The view's native visibility — ONE value, ONE writer. Painting unless the panel
  // hides it (inactive tab, loading cover, error, resize) or an overlay covers it on
  // screen. A view parked off-screen (task tab in the background) keeps painting:
  // video plays, and agents drive a live page. Every input is in `nativeVisible`, so
  // no path can hide the view and forget to show it again.
  const nativeVisible = shouldPaint && !hiddenByOverlay
  useEffect(() => {
    if (!viewId) return
    callBrowserHost(`${scope}.setVisible`, viewId, nativeVisible)
  }, [viewId, nativeVisible, scope])

  // rAF bounds tracking loop
  const startLoop = useCallback(() => {
    const tick = () => {
      const el = elementRef.current
      const vid = viewIdRef.current
      if (!el || !vid || !effectivelyVisibleRef.current) {
        rafRef.current = 0
        return
      }

      // Check if a dialog overlay or popover overlaps this view
      const overlayEls = document.querySelectorAll(
        '[data-slot="dialog-overlay"], [data-slot="alert-dialog-overlay"], [data-radix-popper-content-wrapper], [data-slot="sidebar-reveal-overlay"]'
      )
      const viewRect = el.getBoundingClientRect()
      let overlaps = false
      for (const oel of overlayEls) {
        const or = oel.getBoundingClientRect()
        // Two rects overlap when neither is fully left/right/above/below the other
        if (
          or.left < viewRect.right &&
          or.right > viewRect.left &&
          or.top < viewRect.bottom &&
          or.bottom > viewRect.top
        ) {
          overlaps = true
          break
        }
      }
      // Report only; the visibility effect above applies it.
      if (overlaps !== overlayCoversRef.current) {
        overlayCoversRef.current = overlaps
        setOverlayCovers(overlaps)
      }

      // Only sync bounds when not covered by an overlay
      if (!overlaps) {
        const zoomFactor = appZoomFactorRef.current
        // DOM rects are reported in the renderer's CSS-space, while the native
        // WebContentsView expects window-space coordinates. App zoom changes the
        // mapping between those spaces, so we apply the current zoom factor here.
        const x = Math.round(viewRect.left * zoomFactor)
        const y = Math.round(viewRect.top * zoomFactor)
        const width = Math.round(viewRect.width * zoomFactor)
        const height = Math.round(viewRect.height * zoomFactor)

        const last = lastBoundsRef.current
        if (
          !last ||
          last.x !== x ||
          last.y !== y ||
          last.width !== width ||
          last.height !== height
        ) {
          lastBoundsRef.current = { x, y, width, height }
          if (width > 0 && height > 0) {
            callBrowserHost(`${scope}.setBounds`, vid, { x, y, width, height })
          }
        }
      }

      rafRef.current = requestAnimationFrame(tick)
    }

    if (!rafRef.current) {
      rafRef.current = requestAnimationFrame(tick)
    }
  }, [scope])

  const stopLoop = useCallback(() => {
    if (rafRef.current) {
      cancelAnimationFrame(rafRef.current)
      rafRef.current = 0
    }
  }, [])

  // Start/stop loop when visibility or viewId changes
  useEffect(() => {
    if (viewId && effectivelyVisible && elementRef.current) {
      startLoop()
    } else {
      stopLoop()
    }
    return stopLoop
  }, [viewId, effectivelyVisible, startLoop, stopLoop, appZoomFactor])

  // Focus bridge: mousedown on placeholder focuses the view
  const handleMouseDown = useCallback(() => {
    const vid = viewIdRef.current
    if (vid) {
      callBrowserHost(`${scope}.focus`, vid)
    }
  }, [scope])

  // Callback ref — handles conditional mounting
  const placeholderRef = useCallback(
    (el: HTMLDivElement | null) => {
      const prev = elementRef.current
      elementRef.current = el

      if (el && !prev) {
        // Attached — start loop if conditions met
        el.addEventListener('mousedown', handleMouseDown)
        if (viewIdRef.current && effectivelyVisibleRef.current) {
          lastBoundsRef.current = null // force initial sync
          startLoop()
        }
      } else if (!el && prev) {
        // Detached — stop loop
        prev.removeEventListener('mousedown', handleMouseDown)
        stopLoop()
        lastBoundsRef.current = null
      }
    },
    [handleMouseDown, startLoop, stopLoop]
  )

  return { placeholderRef, hiddenByOverlay }
}
