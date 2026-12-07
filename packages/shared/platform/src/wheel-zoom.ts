/**
 * Zoom with the mouse wheel: the chord (Cmd+wheel on macOS, Ctrl+wheel elsewhere)
 * zooms whatever is under the pointer, one step per wheel notch.
 *
 * Who zooms:
 * - The app window (renderer `useAppWheelZoom`) zooms the whole app UI, except over
 *   an element marked `WHEEL_ZOOM_OWNER_ATTR`: that element zooms its own content
 *   (artifacts, pan-zoom canvases, the skill graph) and the app leaves the event alone.
 * - A browser-panel page (browser-chrome preload) zooms that page.
 * - An HTML artifact preview runs in a sandboxed cross-origin iframe the wheel never
 *   leaves, so main injects `buildHtmlPreviewWheelZoomBridgeScript()` into it and
 *   the wheel is relayed to the app renderer, which routes it as if it had bubbled.
 *
 * Why Cmd on macOS: a trackpad pinch reaches the page as Ctrl+wheel with small
 * fractional deltas, indistinguishable from a real Ctrl+wheel (measured over CDP:
 * same `ctrlKey`, `deltaMode`, `wheelDeltaY`). Ctrl would make every pinch zoom the
 * whole UI. Content surfaces (`isContentWheelZoom`) take the pinch on purpose: there
 * a pinch zooming the content is what the user wants.
 */

/** Marks an element that zooms its own content on the chord or a pinch. */
export const WHEEL_ZOOM_OWNER_ATTR = 'data-wheel-zoom-owner'

/** JSX props marking a wheel-zoom owner: `<div {...WHEEL_ZOOM_OWNER_PROPS}>`. */
export const WHEEL_ZOOM_OWNER_PROPS = { [WHEEL_ZOOM_OWNER_ATTR]: '' } as const

/**
 * Wheel distance per zoom step, CSS px. One mouse-wheel notch is one event of
 * 40–120 px at 100 % zoom, so a notch is one step; trackpad and pinch deltas are a
 * few px each and add up to a step.
 */
export const WHEEL_ZOOM_STEP_PX = 24

/** A partial step is dropped after this long without wheel input, ms. */
const IDLE_RESET_MS = 300

type Modifiers = Pick<WheelEvent, 'ctrlKey' | 'metaKey' | 'altKey' | 'shiftKey'>

/** The app-wide zoom chord: Cmd+wheel on macOS, Ctrl+wheel elsewhere, nothing else held. */
export function isWheelZoomChord(e: Modifiers, isMac: boolean): boolean {
  if (e.altKey || e.shiftKey) return false
  return isMac ? e.metaKey && !e.ctrlKey : e.ctrlKey && !e.metaKey
}

/** A content surface's zoom: the chord, or a trackpad pinch (Ctrl+wheel), on any platform. */
export function isContentWheelZoom(e: Modifiers): boolean {
  if (e.altKey || e.shiftKey) return false
  return e.ctrlKey !== e.metaKey
}

/** The wheel's vertical delta in CSS px (`deltaMode` 1 = lines, 2 = pages). */
export function wheelDeltaYPx(
  e: Pick<WheelEvent, 'deltaY' | 'deltaMode'>,
  pageHeight: number
): number {
  if (e.deltaMode === 1) return e.deltaY * 16
  if (e.deltaMode === 2) return e.deltaY * pageHeight
  return e.deltaY
}

export type WheelZoomDirection = 'in' | 'out'

/**
 * Turns a stream of wheel events into zoom steps: at most one step per event (a
 * fast flick is one step, not ten), small deltas accumulate, a pause or a direction
 * change starts over. Wheel up (negative delta) zooms in.
 */
export function createWheelZoomStepper(): (
  e: Pick<WheelEvent, 'deltaY' | 'deltaMode' | 'timeStamp'>,
  pageHeight: number
) => WheelZoomDirection | null {
  let acc = 0
  let lastAt = Number.NEGATIVE_INFINITY
  return (e, pageHeight) => {
    const dy = wheelDeltaYPx(e, pageHeight)
    if (e.timeStamp - lastAt > IDLE_RESET_MS) acc = 0
    lastAt = e.timeStamp
    if (dy === 0) return null
    if (Math.sign(dy) !== Math.sign(acc)) acc = 0
    acc += dy
    if (Math.abs(acc) < WHEEL_ZOOM_STEP_PX) return null
    acc = 0
    return dy < 0 ? 'in' : 'out'
  }
}

// --- Browser panel ---

/** IPC channel: a browser-panel page's preload asks main to zoom that page ('in' | 'out'). */
export const BROWSER_WHEEL_ZOOM_CHANNEL = 'browser:wheel-zoom'

export function isWheelZoomDirection(v: unknown): v is WheelZoomDirection {
  return v === 'in' || v === 'out'
}

// --- HTML artifact preview relay ---

export const HTML_PREVIEW_WHEEL_ZOOM_MESSAGE_TYPE = 'slayzone:html-preview-wheel-zoom'

export interface HtmlPreviewWheelZoomMessage {
  type: typeof HTML_PREVIEW_WHEEL_ZOOM_MESSAGE_TYPE
  /** The wheel's vertical delta, CSS px of the preview document. */
  deltaY: number
  ctrlKey: boolean
  metaKey: boolean
}

/** Validates a `message` event payload. */
export function parseHtmlPreviewWheelZoomMessage(
  data: unknown
): HtmlPreviewWheelZoomMessage | null {
  if (typeof data !== 'object' || data === null) return null
  const { type, deltaY, ctrlKey, metaKey } = data as Record<string, unknown>
  if (type !== HTML_PREVIEW_WHEEL_ZOOM_MESSAGE_TYPE) return null
  if (typeof deltaY !== 'number' || !Number.isFinite(deltaY)) return null
  if (typeof ctrlKey !== 'boolean' || typeof metaKey !== 'boolean') return null
  return { type, deltaY, ctrlKey, metaKey }
}

const HTML_PREVIEW_WHEEL_ZOOM_BRIDGE_SCRIPT_TEMPLATE = `
(() => {
  const installedKey = '__slzHtmlPreviewWheelZoomBridge';
  if (window[installedKey]) return 'already-installed';
  // Bubble phase on window: runs after the page's own element/document listeners,
  // so a page that zooms on Ctrl+wheel itself (a map) keeps its gesture.
  window.addEventListener('wheel', (e) => {
    if (e.defaultPrevented || e.altKey || e.shiftKey || e.ctrlKey === e.metaKey) return;
    e.preventDefault();
    const deltaY = e.deltaMode === 1 ? e.deltaY * 16 : e.deltaMode === 2 ? e.deltaY * innerHeight : e.deltaY;
    window.top.postMessage({ type: __SLZ_TYPE__, deltaY: deltaY, ctrlKey: e.ctrlKey, metaKey: e.metaKey }, '*');
  }, { passive: false });
  window[installedKey] = true;
  return 'installed';
})()
`

/**
 * Script main injects into HTML preview frames (beside the link bridge): relays a
 * zoom wheel (`isContentWheelZoom`) the page didn't handle to the app renderer. A
 * frame inside a wheel-zoom owner (the artifact panel) zooms the artifact; any other
 * (a chat artifact card) zooms the app on the chord, like the DOM around it.
 * The page can post the same message itself; that only zooms what a wheel could.
 */
export function buildHtmlPreviewWheelZoomBridgeScript(): string {
  return HTML_PREVIEW_WHEEL_ZOOM_BRIDGE_SCRIPT_TEMPLATE.replace(
    '__SLZ_TYPE__',
    JSON.stringify(HTML_PREVIEW_WHEEL_ZOOM_MESSAGE_TYPE)
  )
}
