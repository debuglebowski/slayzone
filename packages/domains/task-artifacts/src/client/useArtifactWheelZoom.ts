import { useEffect, useRef, useState } from 'react'
import { isWindowWithin } from '@slayzone/editor'
import { stepZoom } from '@slayzone/task-contracts'
import { useStableCallback } from '@slayzone/ui'
import {
  WHEEL_ZOOM_OWNER_ATTR,
  createWheelZoomStepper,
  isContentWheelZoom,
  parseHtmlPreviewWheelZoomMessage
} from '@slayzone/platform/wheel-zoom'

/** A requested zoom the saved artifact hasn't caught up with yet stays the base this long, ms. */
const PENDING_TTL_MS = 2000

/**
 * Cmd/Ctrl+wheel or a trackpad pinch over the artifact content steps the artifact's
 * own zoom (the header's `[− % +]`), not the app's. HTML previews live in sandboxed
 * iframes the wheel never leaves, so their wheel arrives relayed by the bridge main
 * injects (`@slayzone/platform/wheel-zoom`). Returns a callback ref for the content area.
 */
export function useArtifactWheelZoom({
  enabled,
  zoomPct,
  onZoom
}: {
  /** The artifact on screen has a zoomable surface (`hasZoomableSurface`). */
  enabled: boolean
  zoomPct: number
  onZoom: (nextPct: number) => void
}): (el: HTMLElement | null) => void {
  const [container, setContainer] = useState<HTMLElement | null>(null)
  const [step] = useState(createWheelZoomStepper)
  // Each step is a save; quick notches must build on the last requested zoom,
  // not on the saved one still in flight.
  const pending = useRef<{ pct: number; at: number } | null>(null)

  const apply = useStableCallback((direction: 'in' | 'out' | null, now: number) => {
    if (!direction) return
    const p = pending.current
    const base = p && p.pct !== zoomPct && now - p.at < PENDING_TTL_MS ? p.pct : zoomPct
    const next = stepZoom(base, direction === 'in' ? 1 : -1)
    if (next === base) return
    pending.current = { pct: next, at: now }
    onZoom(next)
  })

  useEffect(() => {
    if (!container || !enabled) return
    const onWheel = (e: WheelEvent): void => {
      // An inner pan-zoom canvas (SVG / mermaid preview in split view) zoomed itself.
      if (e.defaultPrevented || !isContentWheelZoom(e)) return
      e.preventDefault()
      apply(step(e, container.clientHeight), e.timeStamp)
    }
    const onMessage = (e: MessageEvent): void => {
      const msg = parseHtmlPreviewWheelZoomMessage(e.data)
      if (!msg) return
      const fromHere = Array.from(container.querySelectorAll('iframe')).some((frame) =>
        isWindowWithin(e.source, frame.contentWindow)
      )
      if (!fromHere) return
      apply(step({ deltaY: msg.deltaY, deltaMode: 0, timeStamp: e.timeStamp }, 0), e.timeStamp)
    }
    container.setAttribute(WHEEL_ZOOM_OWNER_ATTR, '')
    container.addEventListener('wheel', onWheel, { passive: false })
    window.addEventListener('message', onMessage)
    return () => {
      container.removeAttribute(WHEEL_ZOOM_OWNER_ATTR)
      container.removeEventListener('wheel', onWheel)
      window.removeEventListener('message', onMessage)
    }
  }, [container, enabled, apply, step])

  return setContainer
}
