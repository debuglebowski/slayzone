/**
 * The content size of an HTML artifact preview.
 *
 * An HTML artifact renders in a sandboxed iframe on its own origin, so the page
 * embedding it cannot measure the document. Main injects
 * `buildHtmlPreviewSizeReporterScript()` into preview frames of an app window
 * (beside the link bridge, `html-preview-links.ts`): it posts the document's
 * content size to the embedding page (`window.parent`) now, on every resize, and
 * once loaded. The chat's artifact card uses it to show a page that fits the chat
 * at its real size, and a thumbnail of anything bigger.
 *
 * The page runs untrusted script and can post the same message itself. That only
 * changes how its own preview is laid out, which the page controls anyway; the
 * receiver still checks the message came from its own iframe.
 */

export const HTML_PREVIEW_SIZE_MESSAGE_TYPE = 'slayzone:html-preview-size'

export interface HtmlPreviewSizeMessage {
  type: typeof HTML_PREVIEW_SIZE_MESSAGE_TYPE
  /** The document's width, px: wider than `viewportWidth` = it scrolls sideways. */
  width: number
  /** The content's height, px — the scroll height when it overflows the viewport. */
  height: number
  /** The frame's width, px. */
  viewportWidth: number
  /** The page finished loading (images, fonts): this size is settled. */
  complete: boolean
}

const isSize = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v) && v >= 0

/** Validates a `message` event payload. */
export function parseHtmlPreviewSizeMessage(data: unknown): HtmlPreviewSizeMessage | null {
  if (typeof data !== 'object' || data === null) return null
  const { type, width, height, viewportWidth, complete } = data as Record<string, unknown>
  if (type !== HTML_PREVIEW_SIZE_MESSAGE_TYPE) return null
  if (!isSize(width) || !isSize(height) || !isSize(viewportWidth)) return null
  if (typeof complete !== 'boolean') return null
  return { type, width, height, viewportWidth, complete }
}

// The content height is the root element's own height: the viewport's
// (`clientHeight`) would make every page at least as tall as its frame. A page
// that overflows the viewport reports its scroll height instead.
const HTML_PREVIEW_SIZE_REPORTER_SCRIPT_TEMPLATE = `
(() => {
  const installedKey = '__slzHtmlPreviewSizeReporter';
  if (window[installedKey]) return 'already-installed';
  window[installedKey] = true;
  let last = '';
  const report = () => {
    const root = document.documentElement;
    if (!root) return;
    const overflows = root.scrollHeight > root.clientHeight + 1;
    const height = overflows ? root.scrollHeight : Math.ceil(root.getBoundingClientRect().height);
    const width = root.scrollWidth;
    const complete = document.readyState === 'complete';
    const key = width + 'x' + height + ':' + root.clientWidth + (complete ? '!' : '');
    if (key === last) return;
    last = key;
    window.parent.postMessage({
      type: __SLZ_TYPE__,
      width: width,
      height: height,
      viewportWidth: root.clientWidth,
      complete: complete
    }, '*');
  };
  const observer = new ResizeObserver(report);
  observer.observe(document.documentElement);
  if (document.body) observer.observe(document.body);
  window.addEventListener('load', report);
  report();
  return 'installed';
})()
`

/** Script for `WebFrameMain.executeJavaScript` on an HTML preview frame. Idempotent. */
export function buildHtmlPreviewSizeReporterScript(): string {
  return HTML_PREVIEW_SIZE_REPORTER_SCRIPT_TEMPLATE.replace(
    '__SLZ_TYPE__',
    JSON.stringify(HTML_PREVIEW_SIZE_MESSAGE_TYPE)
  )
}
