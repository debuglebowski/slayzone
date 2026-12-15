/**
 * `slay tasks artifacts screenshot`: a PNG of an HTML artifact as the app's preview
 * shows it on one device. Rendered on the machine `slay` runs on, by the same local
 * headless browser (and page guards) as `download --type pdf|png` (render.ts).
 *
 * The page is the artifact as written, prepared as the preview's screen is served
 * (slz-file-handler.ts `htmlDoctor`): `<slay-artifact-controls>` hidden, and with
 * `--theme` the scheme forced. The viewport is a preview device
 * (`@slayzone/platform/preview-devices`), `laptop` by default, with its size, pixel
 * ratio, mobile flag, user agent and (foldables) display feature.
 *
 * Unlike the preview, the page sits in `about:blank`: a relative URL in it (an image
 * next to the artifact) does not resolve. Absolute URLs and data: URLs load.
 */
import { injectArtifactControlsRuntime } from '@slayzone/platform/artifact-controls'
import { type ForcedHtmlTheme, injectForcedHtmlTheme } from '@slayzone/platform/forced-html-theme'
import {
  type DeviceViewport,
  MAX_DEVICE_VIEWPORT_SIZE,
  PREVIEW_DEVICES,
  deviceViewport,
  rotateDeviceViewport
} from '@slayzone/platform/preview-devices'
import { defaultBrowserEnv, findBrowser } from './browser'
import { installHeadlessShell } from './browser-install'
import { type ExportDeps, ExportError, resolveBrowser } from './export-artifact'
import { type ScreenshotRenderOptions, renderScreenshot } from './render'

export type { ScreenshotRenderOptions } from './render'

export const DEFAULT_SCREENSHOT_DEVICE = 'laptop'
/** Highest `--scale`: a 4096 px viewport at 4× is already a 16k-pixel-wide PNG. */
const MAX_SCALE = 4

export interface ScreenshotViewportOptions {
  /** `--device <id>`: a preview device id, any case. */
  device?: string
  /** `--screen <index|name>`: which of a foldable's screens. */
  screen?: string
  /** `--landscape` */
  landscape?: boolean
  /** `--width` / `--height` (CSS px) and `--scale` (pixel ratio) override the device's. */
  width?: number
  height?: number
  scale?: number
}

export interface ScreenshotInput extends ScreenshotViewportOptions {
  content: string
  /** Effective render mode (`getEffectiveRenderMode`). */
  mode: string
  title: string
  /** `--full-page` */
  fullPage?: boolean
  /** `--theme light|dark` */
  theme?: ForcedHtmlTheme | null
  /** `--wait <ms>` */
  waitMs?: number
  /** `--browser <path>` */
  browser?: string
  /** `--install-browser` */
  installBrowser?: boolean
}

export type ScreenshotViewport = ScreenshotRenderOptions['viewport']

export interface ScreenshotDeps
  extends Pick<ExportDeps, 'findBrowser' | 'isExecutable' | 'installBrowser' | 'log'> {
  renderScreenshot: (
    browser: string,
    html: string,
    opts: ScreenshotRenderOptions
  ) => Promise<Buffer>
}

export function defaultScreenshotDeps(): ScreenshotDeps {
  const ctx = defaultBrowserEnv()
  const log = (line: string) => console.error(line)
  return {
    findBrowser: () => findBrowser(ctx),
    isExecutable: ctx.isExecutable,
    installBrowser: () => installHeadlessShell({ ctx, log }),
    renderScreenshot,
    log
  }
}

export const NO_BROWSER_FOR_SCREENSHOT =
  'No browser found to take the screenshot.\n' +
  'Run again with --install-browser (downloads Chromium, ~100 MB, once).'

function screenIndex(device: (typeof PREVIEW_DEVICES)[number], screen: string | undefined): number {
  if (screen === undefined) return 0
  const names = device.screens.map((s, i) => `${i}${s.name ? ` (${s.name})` : ''}`).join(', ')
  const wanted = screen.trim()
  const byName = device.screens.findIndex((s) => s.name?.toLowerCase() === wanted.toLowerCase())
  if (byName !== -1) return byName
  if (/^\d+$/.test(wanted) && Number(wanted) < device.screens.length) return Number(wanted)
  throw new ExportError(`Device ${device.id} has no screen "${screen}". Screens: ${names}`)
}

function checkSize(flag: string, value: number | undefined): void {
  if (value === undefined) return
  if (!Number.isInteger(value) || value < 1 || value > MAX_DEVICE_VIEWPORT_SIZE) {
    throw new ExportError(`${flag} must be a whole number from 1 to ${MAX_DEVICE_VIEWPORT_SIZE}.`)
  }
}

/** The viewport the options describe. Throws `ExportError` on an unknown device or bad size. */
export function resolveScreenshotViewport(opts: ScreenshotViewportOptions): ScreenshotViewport {
  checkSize('--width', opts.width)
  checkSize('--height', opts.height)
  if (
    opts.scale !== undefined &&
    !(Number.isFinite(opts.scale) && opts.scale > 0 && opts.scale <= MAX_SCALE)
  ) {
    throw new ExportError(`--scale must be above 0 and at most ${MAX_SCALE}.`)
  }
  const id = (opts.device ?? DEFAULT_SCREENSHOT_DEVICE).toLowerCase()
  const device = PREVIEW_DEVICES.find((d) => d.id.toLowerCase() === id)
  if (!device) {
    throw new ExportError(
      `Unknown device "${opts.device}". Devices: ${PREVIEW_DEVICES.map((d) => d.id).join(', ')}`
    )
  }
  let v: DeviceViewport = deviceViewport(device, screenIndex(device, opts.screen))
  if (opts.landscape) v = rotateDeviceViewport(v)
  const viewport: ScreenshotViewport = {
    width: opts.width ?? v.width,
    height: opts.height ?? v.height,
    deviceScaleFactor: opts.scale ?? v.deviceScaleFactor,
    mobile: v.mobile
  }
  if (v.userAgent) viewport.userAgent = v.userAgent
  // A display feature belongs to the device's own screen size; an override drops it.
  if (v.displayFeature && opts.width === undefined && opts.height === undefined) {
    viewport.displayFeature = v.displayFeature
  }
  return viewport
}

/** The page as the preview serves its screen: controls hidden, the theme forced. */
export function buildScreenshotHtml(content: string, theme: ForcedHtmlTheme | null): string {
  const themed = theme ? injectForcedHtmlTheme(content, theme) : content
  return injectArtifactControlsRuntime(themed, { kind: 'screen' })
}

/** The PNG's bytes. Throws `ExportError` (and install/launch errors) with a user-facing message. */
export async function screenshotArtifact(
  input: ScreenshotInput,
  deps: ScreenshotDeps = defaultScreenshotDeps()
): Promise<Buffer> {
  if (input.mode !== 'html-preview') {
    throw new ExportError(
      `Only HTML artifacts can be screenshotted; "${input.title}" is ${input.mode}.\n` +
        'Use `slay tasks artifacts download --type pdf` (or --type png for svg and mermaid).'
    )
  }
  const viewport = resolveScreenshotViewport(input)
  const theme = input.theme ?? null
  const html = buildScreenshotHtml(input.content, theme)
  const browser = await resolveBrowser(input, deps, NO_BROWSER_FOR_SCREENSHOT)
  return deps.renderScreenshot(browser, html, {
    viewport,
    fullPage: input.fullPage === true,
    theme,
    waitMs: input.waitMs,
    waitReady: false,
    warn: deps.log
  })
}
