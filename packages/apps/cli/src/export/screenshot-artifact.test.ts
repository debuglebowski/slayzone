/**
 * `slay tasks artifacts screenshot` once the content is in hand: which viewport the
 * options resolve to (device presets, screens, rotation, overrides), which document
 * is rendered (the artifact as the app's preview serves it: controls hidden, theme
 * forced), and where the browser comes from. Every engine is injected; no browser runs.
 */
import { describe, expect, test, vi } from 'vitest'
import { PREVIEW_DEVICES } from '@slayzone/platform/preview-devices'
import { ExportError } from './export-artifact'
import {
  DEFAULT_SCREENSHOT_DEVICE,
  type ScreenshotDeps,
  type ScreenshotRenderOptions,
  buildScreenshotHtml,
  resolveScreenshotViewport,
  screenshotArtifact
} from './screenshot-artifact'

function deps(over: Partial<ScreenshotDeps> = {}): ScreenshotDeps & {
  calls: Array<{ browser: string; html: string; opts: ScreenshotRenderOptions }>
} {
  const calls: Array<{ browser: string; html: string; opts: ScreenshotRenderOptions }> = []
  return {
    calls,
    findBrowser: vi.fn(() => '/found/chrome'),
    isExecutable: vi.fn(() => true),
    installBrowser: vi.fn(async () => '/cache/headless-shell'),
    renderScreenshot: vi.fn(
      async (browser: string, html: string, opts: ScreenshotRenderOptions) => {
        calls.push({ browser, html, opts })
        return Buffer.from([0x89, 0x50, 0x4e, 0x47])
      }
    ),
    log: vi.fn(),
    ...over
  }
}

const page = {
  content: '<!DOCTYPE html><html><head><title>p</title></head><body><h1>Hi</h1></body></html>',
  mode: 'html-preview',
  title: 'page.html'
}

describe('resolveScreenshotViewport', () => {
  test('default: the laptop preset', () => {
    const laptop = PREVIEW_DEVICES.find((d) => d.id === DEFAULT_SCREENSHOT_DEVICE)
    expect(laptop).toBeDefined()
    expect(resolveScreenshotViewport({})).toEqual({
      width: 1440,
      height: 900,
      deviceScaleFactor: 1,
      mobile: false
    })
  })

  test('a phone preset carries its pixel ratio, mobile flag and user agent', () => {
    const v = resolveScreenshotViewport({ device: 'iphone-15-pro' })
    expect(v).toMatchObject({ width: 393, height: 852, deviceScaleFactor: 3, mobile: true })
    expect(v.userAgent).toContain('iPhone')
  })

  test('device id is case-insensitive', () => {
    expect(resolveScreenshotViewport({ device: 'IPhone-SE' })).toMatchObject({ width: 375 })
  })

  test('--landscape rotates', () => {
    expect(resolveScreenshotViewport({ device: 'iphone-se', landscape: true })).toMatchObject({
      width: 667,
      height: 375
    })
  })

  test('--screen picks a foldable screen by index or name', () => {
    expect(resolveScreenshotViewport({ device: 'surface-duo', screen: '1' })).toMatchObject({
      width: 1114,
      displayFeature: { orientation: 'vertical', offset: 540, maskLength: 34 }
    })
    expect(
      resolveScreenshotViewport({ device: 'galaxy-z-fold-5', screen: 'unfolded' })
    ).toMatchObject({ width: 690, height: 829 })
  })

  test('--width / --height / --scale override the preset', () => {
    expect(
      resolveScreenshotViewport({ device: 'iphone-se', width: 500, height: 400, scale: 1 })
    ).toMatchObject({ width: 500, height: 400, deviceScaleFactor: 1, mobile: true })
  })

  test('unknown device lists the known ids', () => {
    expect(() => resolveScreenshotViewport({ device: 'nokia' })).toThrow(ExportError)
    expect(() => resolveScreenshotViewport({ device: 'nokia' })).toThrow(/iphone-15-pro/)
  })

  test('unknown screen lists the device screens', () => {
    expect(() => resolveScreenshotViewport({ device: 'surface-duo', screen: 'x' })).toThrow(
      /Single screen.*Dual screen/
    )
    expect(() => resolveScreenshotViewport({ device: 'surface-duo', screen: '5' })).toThrow(
      ExportError
    )
  })

  test('sizes are bounded', () => {
    expect(() => resolveScreenshotViewport({ width: 0 })).toThrow(ExportError)
    expect(() => resolveScreenshotViewport({ height: 5000 })).toThrow(ExportError)
    expect(() => resolveScreenshotViewport({ width: 1.5 })).toThrow(ExportError)
    expect(() => resolveScreenshotViewport({ scale: 0 })).toThrow(ExportError)
    expect(() => resolveScreenshotViewport({ scale: 5 })).toThrow(ExportError)
  })
})

describe('buildScreenshotHtml', () => {
  test('the artifact as written: no export css, no policy', () => {
    const html = buildScreenshotHtml(page.content, null)
    expect(html).toContain('<h1>Hi</h1>')
    expect(html).not.toContain('Content-Security-Policy')
    expect(html).not.toContain('padding: 2rem')
  })

  test('a page without controls is untouched', () => {
    expect(buildScreenshotHtml(page.content, null)).toBe(page.content)
  })

  test('controls are hidden, as on the preview screen', () => {
    const withControls = page.content.replace(
      '<h1>',
      '<slay-artifact-controls><button data-action="next">Next</button></slay-artifact-controls><h1>'
    )
    const html = buildScreenshotHtml(withControls, null)
    expect(html).toContain('slay-artifact-controls{display:none!important}')
  })

  test('a forced theme stamps the page', () => {
    const html = buildScreenshotHtml(page.content, 'dark')
    expect(html).toContain('data-theme="dark"')
    expect(html).toContain('color-scheme:dark')
  })
})

describe('screenshotArtifact', () => {
  test('renders the html document at the resolved viewport', async () => {
    const d = deps()
    const out = await screenshotArtifact({ ...page, device: 'iphone-se', fullPage: true }, d)
    expect(out[0]).toBe(0x89)
    expect(d.calls).toHaveLength(1)
    const { browser, html, opts } = d.calls[0]
    expect(browser).toBe('/found/chrome')
    expect(html).toContain('<h1>Hi</h1>')
    expect(opts.viewport).toMatchObject({ width: 375, height: 667, deviceScaleFactor: 2 })
    expect(opts.fullPage).toBe(true)
    expect(opts.theme).toBeNull()
  })

  test('passes theme and wait through', async () => {
    const d = deps()
    await screenshotArtifact({ ...page, theme: 'light', waitMs: 300 }, d)
    expect(d.calls[0].opts).toMatchObject({ theme: 'light', waitMs: 300, fullPage: false })
  })

  test('only html artifacts: others are refused with the export alternative', async () => {
    const d = deps()
    await expect(
      screenshotArtifact({ content: '# x', mode: 'markdown', title: 'n.md' }, d)
    ).rejects.toThrow(/download --type/)
    expect(d.findBrowser).not.toHaveBeenCalled()
  })

  test('bad options fail before a browser is looked for', async () => {
    const d = deps()
    await expect(screenshotArtifact({ ...page, device: 'nokia' }, d)).rejects.toThrow(ExportError)
    expect(d.findBrowser).not.toHaveBeenCalled()
  })

  test('no browser: refused with how to proceed', async () => {
    const d = deps({ findBrowser: vi.fn(() => null) })
    await expect(screenshotArtifact(page, d)).rejects.toThrow(/--install-browser/)
    expect(d.installBrowser).not.toHaveBeenCalled()
  })

  test('--install-browser downloads one when none is found', async () => {
    const d = deps({ findBrowser: vi.fn(() => null) })
    await screenshotArtifact({ ...page, installBrowser: true }, d)
    expect(d.calls[0].browser).toBe('/cache/headless-shell')
  })

  test('--browser must be executable', async () => {
    const d = deps({ isExecutable: vi.fn(() => false) })
    await expect(screenshotArtifact({ ...page, browser: '/nope' }, d)).rejects.toThrow(
      /not found or not executable/
    )
  })
})
