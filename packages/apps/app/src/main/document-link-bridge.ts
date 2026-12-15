import type { WebContents, WebFrameMain } from 'electron'
import {
  MENU_SHORTCUT_DEFAULTS,
  matchesElectronInput,
  resolveShortcutKeys,
  shortcutDefinitions,
  yieldsToText
} from '@slayzone/shortcuts'
import {
  PDF_VIEWER_EXTENSION_ORIGIN,
  buildPdfViewerLinkBridgeScript
} from '@slayzone/platform/pdf-viewer-links'
import {
  buildHtmlPreviewLinkBridgeScript,
  isHtmlPreviewFrameUrl
} from '@slayzone/platform/html-preview-links'
import { buildHtmlPreviewSizeReporterScript } from '@slayzone/platform/html-preview-size'
import { buildHtmlPreviewWheelZoomBridgeScript } from '@slayzone/platform/wheel-zoom'

const PDF_BRIDGE_SCRIPT = buildPdfViewerLinkBridgeScript()
// An HTML preview frame gets the link bridge, the size reporter and the wheel-zoom
// relay (all idempotent).
const HTML_BRIDGE_SCRIPT = [
  buildHtmlPreviewLinkBridgeScript(),
  buildHtmlPreviewSizeReporterScript(),
  buildHtmlPreviewWheelZoomBridgeScript()
].join(';\n')

let getDocumentShortcutKeys: () => (string | null)[] = () => []

/** The host supplies live keys so open previews follow shortcut customization. */
export function setDocumentShortcutKeysResolver(resolve: () => (string | null)[]): void {
  getDocumentShortcutKeys = resolve
}

/**
 * Shortcuts main's own window `before-input-event` handler acts on (index.ts).
 * They already fire whichever frame has focus, so relaying them would run them twice.
 */
export const MAIN_PROCESS_SHORTCUT_IDS: ReadonlySet<string> = new Set([
  'go-home',
  'project-settings',
  'global-settings',
  'terminal-screenshot',
  'reload-browser',
  'reload-app',
  'global-agent-panel',
  'agent-status-panel'
])

/** The binding holds Cmd or Ctrl (`mod`, `ctrl`): no typing nor a bare Escape. */
function hasCommandKey(keys: string): boolean {
  return keys
    .toLowerCase()
    .split('+')
    .some((token) => token === 'mod' || token === 'ctrl')
}

/**
 * The app shortcuts to relay out of a focused document preview: every task and
 * global shortcut the renderer handles. Not the native menu's (relaying would
 * cancel the accelerator) nor main's, and not component-scoped ones (terminal,
 * editor, browser find): those belong to a component the preview is not. Only
 * Cmd/Ctrl bindings, so the page keeps its typing and Escape, save a shortcut that
 * takes its key from pages (`takesFromPages`: Unfocus, ⇧Esc).
 */
export function documentPreviewShortcutKeys(overrides: Record<string, string | null>): string[] {
  const keys: string[] = []
  for (const def of shortcutDefinitions) {
    if (def.scope !== 'global' && def.scope !== 'task') continue
    if (def.id in MENU_SHORTCUT_DEFAULTS || MAIN_PROCESS_SHORTCUT_IDS.has(def.id)) continue
    const resolved = resolveShortcutKeys(overrides, def.id)
    // The preview may have a text field focused, and nothing here can tell: a
    // caret-moving binding stays with the page (⌘← back is only a browser's outside text).
    if (!resolved || yieldsToText(def.id, resolved)) continue
    if (hasCommandKey(resolved) || def.takesFromPages === true) keys.push(resolved)
  }
  return keys
}

/**
 * Forward the app's configured document shortcuts from iframe and device
 * previews back to their owning renderer.
 */
export function attachDocumentPreviewShortcuts(wc: WebContents, renderer = wc): void {
  // Frame key events never bubble into the app DOM. Relay only opted-in app
  // shortcuts from document previews, directly to this window's renderer; no
  // broadcast to other task windows and no untrusted postMessage command channel.
  wc.on('before-input-event', (event, input) => {
    if (wc.isDestroyed() || renderer.isDestroyed()) return
    const frame = wc.focusedFrame
    if (!frame || (renderer === wc && frame === wc.mainFrame)) return
    if (frame.origin !== PDF_VIEWER_EXTENSION_ORIGIN && !isHtmlPreviewFrameUrl(frame.url)) return
    // Which keys come out (Cmd/Ctrl ones, ⇧Esc): `documentPreviewShortcutKeys`.
    if (!getDocumentShortcutKeys().some((keys) => matchesElectronInput(input, keys))) return
    event.preventDefault()
    const init = {
      key: input.key,
      code: input.code,
      metaKey: input.meta,
      ctrlKey: input.control,
      shiftKey: input.shift,
      altKey: input.alt,
      bubbles: true,
      cancelable: true
    }
    renderer.mainFrame
      .executeJavaScript(
        `document.dispatchEvent(new KeyboardEvent('keydown', ${JSON.stringify(init)}))`
      )
      .catch(() => {
        // Navigation or a window close can destroy the frame after the keypress.
      })
  })
}

/**
 * Make links in PDF and HTML artifact iframes clickable, and have HTML ones
 * report their content size (`html-preview-size`). App windows only:
 * a browser-panel view must never learn what the user clicked in a document.
 */
export function attachDocumentLinkBridges(wc: WebContents): void {
  attachDocumentPreviewShortcuts(wc)
  const inject = (frame: WebFrameMain): void => {
    if (wc.isDestroyed() || frame.isDestroyed()) return
    let script: string | null = null
    if (frame.origin === PDF_VIEWER_EXTENSION_ORIGIN) script = PDF_BRIDGE_SCRIPT
    else if (frame !== wc.mainFrame && isHtmlPreviewFrameUrl(frame.url)) script = HTML_BRIDGE_SCRIPT
    if (!script) return
    frame.executeJavaScript(script).catch(() => {
      // The artifact can be switched (frame torn down) between the scan and the
      // inject; the replacement frame's own load re-runs this.
    })
  }
  // dom-ready: links work before a slow page (CDN scripts, fonts) finishes
  // loading. did-frame-finish-load: the catch-all rescan (PDF viewer frames,
  // frames whose dom-ready raced the listener). The scripts are idempotent.
  wc.on('frame-created', (_event, { frame }) => {
    frame?.on('dom-ready', () => inject(frame))
  })
  wc.on('did-frame-finish-load', () => {
    if (wc.isDestroyed()) return
    for (const frame of wc.mainFrame.framesInSubtree) inject(frame)
  })
}
