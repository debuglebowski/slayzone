import { useEffect } from 'react'
import { isWindowWithin } from '@slayzone/editor'
import { getClientHost } from '@slayzone/transport/client'
import {
  WHEEL_ZOOM_OWNER_ATTR,
  createWheelZoomStepper,
  isWheelZoomChord,
  parseHtmlPreviewWheelZoomMessage
} from '@slayzone/platform/wheel-zoom'

const IS_MAC = navigator.platform.startsWith('Mac')
const OWNER_SELECTOR = `[${WHEEL_ZOOM_OWNER_ATTR}]`

/**
 * Cmd+wheel (macOS) / Ctrl+wheel (elsewhere) zooms the whole app, like View → Zoom
 * In/Out. Capture phase on window, so a terminal or scroller under the pointer never
 * also scrolls; an element marked `WHEEL_ZOOM_OWNER_ATTR` zooms its own content and
 * gets the event untouched. An HTML preview frame outside any owner (a chat artifact
 * card) relays its wheel here. See `@slayzone/platform/wheel-zoom`.
 */
export function useAppWheelZoom(): void {
  useEffect(() => {
    const step = createWheelZoomStepper()
    const zoom = (direction: 'in' | 'out' | null): void => {
      if (direction) void getClientHost().call('zoom.adjust', direction)
    }
    const onWheel = (e: WheelEvent): void => {
      if (!isWheelZoomChord(e, IS_MAC)) return
      if (e.target instanceof Element && e.target.closest(OWNER_SELECTOR)) return
      e.preventDefault()
      e.stopPropagation()
      zoom(step(e, window.innerHeight))
    }
    const onMessage = (e: MessageEvent): void => {
      const msg = parseHtmlPreviewWheelZoomMessage(e.data)
      if (!msg || !isWheelZoomChord({ ...msg, altKey: false, shiftKey: false }, IS_MAC)) return
      const frame = Array.from(document.querySelectorAll('iframe')).find((f) =>
        isWindowWithin(e.source, f.contentWindow)
      )
      if (!frame || frame.closest(OWNER_SELECTOR)) return
      zoom(step({ deltaY: msg.deltaY, deltaMode: 0, timeStamp: e.timeStamp }, 0))
    }
    window.addEventListener('wheel', onWheel, { capture: true, passive: false })
    window.addEventListener('message', onMessage)
    return () => {
      window.removeEventListener('wheel', onWheel, { capture: true })
      window.removeEventListener('message', onMessage)
    }
  }, [])
}
