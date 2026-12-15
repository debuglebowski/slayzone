import type { WebContents, WebFrameMain } from 'electron'
import { runInNewContext } from 'node:vm'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { detectPlatform, type ElectronInput } from '@slayzone/shortcuts'
import { PDF_VIEWER_EXTENSION_ORIGIN } from '@slayzone/platform/pdf-viewer-links'
import {
  attachDocumentLinkBridges,
  documentPreviewShortcutKeys,
  setDocumentShortcutKeysResolver
} from './document-link-bridge'

afterEach(() => setDocumentShortcutKeysResolver(() => []))

function fixture() {
  const listeners = new Map<string, (...args: unknown[]) => void>()
  const executeJavaScript = vi.fn(async (_script: string) => undefined)
  const mainFrame = { executeJavaScript }
  const wc = {
    mainFrame,
    focusedFrame: { url: 'slz-file://app/tmp/report.html', origin: 'null' },
    isDestroyed: () => false,
    on: (event: string, listener: (...args: unknown[]) => void) => listeners.set(event, listener)
  }
  attachDocumentLinkBridges(wc as unknown as WebContents)
  const input: ElectronInput = {
    type: 'keyDown',
    key: 'Y',
    code: 'KeyY',
    meta: detectPlatform() === 'mac',
    control: detectPlatform() !== 'mac',
    shift: true,
    alt: false
  }
  const press = (overrides: Partial<ElectronInput> = {}) => {
    const event = { preventDefault: vi.fn() }
    listeners.get('before-input-event')?.(event, { ...input, ...overrides })
    return event
  }
  const didFrameFinishLoad = () => listeners.get('did-frame-finish-load')?.()
  return { wc, mainFrame, press, executeJavaScript, didFrameFinishLoad }
}

describe('document preview shortcut forwarding', () => {
  it('forwards a configured shortcut from HTML to the owning app renderer', () => {
    setDocumentShortcutKeysResolver(() => ['mod+shift+y'])
    const f = fixture()
    expect(f.press().preventDefault).toHaveBeenCalledOnce()
    const dispatchEvent = vi.fn()
    const KeyboardEvent = vi.fn(function (type: string, init: KeyboardEventInit) {
      return { type, ...init }
    })
    runInNewContext(f.executeJavaScript.mock.calls[0][0], {
      document: { dispatchEvent },
      KeyboardEvent
    })
    expect(dispatchEvent).toHaveBeenCalledWith(
      expect.objectContaining({
        type: 'keydown',
        key: 'Y',
        code: 'KeyY',
        shiftKey: true,
        bubbles: true
      })
    )
  })

  it('reads live bindings and leaves cleared or unrelated keys alone', () => {
    let keys: string | null = 'mod+shift+y'
    setDocumentShortcutKeysResolver(() => [keys])
    const f = fixture()
    expect(f.press({ key: 'c', shift: false }).preventDefault).not.toHaveBeenCalled()
    keys = 'mod+shift+m'
    expect(f.press().preventDefault).not.toHaveBeenCalled()
    expect(f.press({ key: 'M', code: 'KeyM' }).preventDefault).toHaveBeenCalledOnce()
    keys = null
    expect(f.press({ key: 'M', code: 'KeyM' }).preventDefault).not.toHaveBeenCalled()
    expect(f.executeJavaScript).toHaveBeenCalledOnce()
  })

  it('also forwards from the embedded PDF viewer', () => {
    setDocumentShortcutKeysResolver(() => ['mod+shift+y'])
    const f = fixture()
    f.wc.focusedFrame = {
      url: `${PDF_VIEWER_EXTENSION_ORIGIN}/index.html`,
      origin: PDF_VIEWER_EXTENSION_ORIGIN
    }
    expect(f.press().preventDefault).toHaveBeenCalledOnce()
    expect(f.executeJavaScript).toHaveBeenCalledOnce()
  })

  it('leaves ordinary renderer focus, remote frames and key-up events alone', () => {
    setDocumentShortcutKeysResolver(() => ['mod+shift+y'])
    const f = fixture()
    expect(f.press({ type: 'keyUp' }).preventDefault).not.toHaveBeenCalled()
    f.wc.focusedFrame = f.mainFrame as unknown as WebFrameMain
    expect(f.press().preventDefault).not.toHaveBeenCalled()
    f.wc.focusedFrame = { url: 'https://example.com/', origin: 'https://example.com' }
    expect(f.press().preventDefault).not.toHaveBeenCalled()
    expect(f.executeJavaScript).not.toHaveBeenCalled()
  })
})

describe('documentPreviewShortcutKeys', () => {
  it('relays the task and global shortcuts the renderer handles', () => {
    const keys = documentPreviewShortcutKeys({})
    expect(keys).toContain('mod+shift+a') // panel-artifacts
    expect(keys).toContain('mod+shift+x') // artifacts-toggle-sidebar
    expect(keys).toContain('mod+k') // search
  })

  it('leaves caret keys with the page: back/forward on ⌘←/→ is not relayed', () => {
    const keys = documentPreviewShortcutKeys({
      'nav-back': 'mod+arrowleft',
      'nav-forward': 'mod+bracketright'
    })
    expect(keys).not.toContain('mod+arrowleft')
    expect(keys).toContain('mod+bracketright')
  })

  it('follows overrides and drops cleared bindings', () => {
    const keys = documentPreviewShortcutKeys({ 'panel-artifacts': 'mod+alt+a', search: null })
    expect(keys).toContain('mod+alt+a')
    expect(keys).not.toContain('mod+shift+a')
    expect(keys).not.toContain('mod+k')
  })

  it('leaves out keys main or the native menu own, and component-scoped keys', () => {
    const keys = documentPreviewShortcutKeys({})
    expect(keys).not.toContain('mod+w') // close-tab: menu accelerator
    expect(keys).not.toContain('mod+,') // global-settings: menu accelerator
    expect(keys).not.toContain('mod+shift+y') // terminal-screenshot: main
    expect(keys).not.toContain('mod+f') // terminal/browser find
  })
})

describe('document preview shortcut modifiers', () => {
  it('relays Cmd/Ctrl shortcuts and ⇧Esc; the page keeps typing and bare Escape', () => {
    setDocumentShortcutKeysResolver(() => documentPreviewShortcutKeys({}))
    const f = fixture()
    const bare = { meta: false, control: false }
    expect(
      f.press({ key: 'Escape', code: 'Escape', shift: false, ...bare }).preventDefault
    ).not.toHaveBeenCalled()
    expect(f.press({ key: 'J', code: 'KeyJ', ...bare }).preventDefault).not.toHaveBeenCalled()
    expect(
      f.press({ key: 'Escape', code: 'Escape', shift: true, ...bare }).preventDefault
    ).toHaveBeenCalledOnce()
    expect(f.press({ key: 'x', code: 'KeyX' }).preventDefault).toHaveBeenCalledOnce()
    expect(f.executeJavaScript).toHaveBeenCalledTimes(2)
  })

  it('relays a key without Cmd/Ctrl only for a shortcut that takes it from pages', () => {
    const keys = documentPreviewShortcutKeys({})
    expect(keys).toContain('shift+escape') // unfocus
    expect(keys).not.toContain('escape') // exit-zen-explode: the page's Escape
    // Rebound to bare keys: Unfocus still comes out, Search stays with the page.
    const rebound = documentPreviewShortcutKeys({ unfocus: 'shift+u', search: 'shift+j' })
    expect(rebound).toContain('shift+u')
    expect(rebound).not.toContain('shift+j')
  })
})

describe('document preview scripts', () => {
  it('gives an HTML preview frame the link bridge and the size reporter', () => {
    const f = fixture()
    const frameScript = vi.fn(async (_script: string) => undefined)
    const frame: Partial<WebFrameMain> = {
      url: 'slz-file://app/tmp/report.html',
      origin: 'null',
      isDestroyed: () => false,
      executeJavaScript: frameScript
    }
    Object.assign(f.mainFrame, { isDestroyed: () => false, framesInSubtree: [f.mainFrame, frame] })
    // did-frame-finish-load rescans every frame below the window's own.
    f.didFrameFinishLoad()
    expect(frameScript).toHaveBeenCalledOnce()
    const script = frameScript.mock.calls[0][0]
    expect(script).toContain('__slzHtmlPreviewLinkBridge')
    expect(script).toContain('__slzHtmlPreviewSizeReporter')
    expect(f.executeJavaScript).not.toHaveBeenCalled()
  })
})
