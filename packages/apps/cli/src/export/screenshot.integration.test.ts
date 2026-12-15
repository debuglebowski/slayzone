/**
 * Real screenshots through a locally installed Chrome-family browser, over the path
 * `slay tasks artifacts screenshot` takes. Skipped when this machine has no browser to
 * find; never downloads one. What the page did is read back from the PNG's size: each
 * page sizes itself by the condition under test, captured full-page at scale 1.
 */
import { describe, expect, test } from 'vitest'
import { defaultBrowserEnv, findBrowser } from './browser'
import {
  type ScreenshotDeps,
  defaultScreenshotDeps,
  screenshotArtifact
} from './screenshot-artifact'

const BROWSER = findBrowser(defaultBrowserEnv())
if (!BROWSER) console.error('SKIP screenshot.integration: no Chrome/Chromium/Edge/Brave found')

const deps: ScreenshotDeps = {
  ...defaultScreenshotDeps(),
  installBrowser: async () => {
    throw new Error('the integration test never downloads a browser')
  }
}

function pngSize(buf: Buffer): { w: number; h: number } {
  expect(buf.subarray(0, 8).toString('hex')).toBe('89504e470d0a1a0a')
  return { w: buf.readUInt32BE(16), h: buf.readUInt32BE(20) }
}

const page = (body: string, head = '') =>
  `<!DOCTYPE html><html><head><style>body{margin:0}</style>${head}</head><body>${body}</body></html>`

async function shot(content: string, over: Partial<Parameters<typeof screenshotArtifact>[0]> = {}) {
  const png = await screenshotArtifact(
    { content, mode: 'html-preview', title: 'p.html', ...over },
    deps
  )
  return pngSize(png)
}

describe.skipIf(!BROWSER)('screenshot in a local browser', { timeout: 60_000 }, () => {
  test('a device preset: its viewport at its pixel ratio', async () => {
    expect(await shot(page('<p>hi</p>'), { device: 'iphone-se' })).toEqual({ w: 750, h: 1334 })
  })

  test('a phone shows a page without a viewport meta zoomed out to fit, as a real one does', async () => {
    const html = page('<div style="width:980px;height:3000px"></div>')
    expect(await shot(html, { device: 'iphone-se' })).toEqual({ w: 750, h: 1334 })
    // 3000 css px of a 980 px layout, shown 375 px wide, at 2× (Chrome rounds the scaled clip).
    const full = await shot(html, { device: 'iphone-se', fullPage: true })
    expect(full.w).toBe(750)
    expect(Math.abs(full.h - ((3000 * 375) / 980) * 2)).toBeLessThanOrEqual(2)
  })

  test('without --full-page only the viewport is captured', async () => {
    const tall = page('<div style="height:5000px"></div>')
    expect(await shot(tall, { width: 400, height: 300, scale: 1 })).toEqual({ w: 400, h: 300 })
  })

  test('--full-page: the whole page, the viewport not stretched (100vh stays 300)', async () => {
    const html = page('<div style="height:100vh"></div><div style="height:500px"></div>')
    expect(await shot(html, { width: 400, height: 300, scale: 1, fullPage: true })).toEqual({
      w: 400,
      h: 800
    })
  })

  test('<slay-artifact-controls> is hidden, as on the preview screen', async () => {
    const html = page(
      '<slay-artifact-controls><div style="height:2000px"></div></slay-artifact-controls><div style="height:500px"></div>'
    )
    expect(await shot(html, { width: 400, height: 100, scale: 1, fullPage: true })).toEqual({
      w: 400,
      h: 500
    })
  })

  test('--theme forces prefers-color-scheme', async () => {
    const html = page(
      '<div id="b"></div>',
      '<style>#b{height:700px} @media (prefers-color-scheme: dark){#b{height:1700px}}</style>'
    )
    const opts = { width: 400, height: 100, scale: 1, fullPage: true } as const
    expect((await shot(html, { ...opts, theme: 'dark' })).h).toBe(1700)
    expect((await shot(html, { ...opts, theme: 'light' })).h).toBe(700)
  })

  test("a phone preset's user agent and touch reach the page", async () => {
    const html = page(
      '<div id="b"></div><script>document.getElementById("b").style.height = (/iPhone/.test(navigator.userAgent) && matchMedia("(pointer: coarse)").matches ? 900 : 1900) + "px"</script>',
      '<meta name="viewport" content="width=device-width">'
    )
    expect((await shot(html, { device: 'iphone-se', scale: 1, fullPage: true })).h).toBe(900)
    expect((await shot(html, { scale: 1, fullPage: true })).h).toBe(1900)
  })

  test('--wait lets late rendering land', async () => {
    const html = page(
      '<div id="b" style="height:100px"></div><script>setTimeout(() => { document.getElementById("b").style.height = "1200px" }, 600)</script>'
    )
    const opts = { width: 400, height: 100, scale: 1, fullPage: true } as const
    expect((await shot(html, { ...opts, waitMs: 1500 })).h).toBe(1200)
  })
})
