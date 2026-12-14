/**
 * Slay Mode's glow stays cheap on the GPU. Its two drifting gradients are composited
 * layers; on a 4K window at 1x they once took ~400 MB of tile memory (each drawn 24%
 * larger than the panels, one blended with `screen`), which ran Chromium out of its
 * tile budget: the window flickered and went black in places
 * ("tile memory limits exceeded, some content may not draw").
 *
 * Measured, not assumed: one memory-infra dump with the glow hidden since Slay Mode
 * opened, one once it shows. Their difference is what the glow costs, held to the size of
 * the panels' area at 4 bytes a pixel, times two (the old glow cost ~12 times that).
 */
import type { CDPSession, Page } from '@playwright/test'
import {
  test,
  expect,
  seed,
  resetApp,
  enableSlayModeLab,
  openTaskById,
  TEST_PROJECT_PATH
} from '../fixtures/electron'

const HIDE_GLOW_ID = 'e2e-hide-slay-mode-glow'

/** The renderer's tile memory (cc/tile_memory), in bytes, from one memory-infra dump. */
async function tileMemory(cdp: CDPSession, pid: number): Promise<number> {
  const events: Array<{
    pid?: number
    args?: { dumps?: { allocators?: Record<string, { attrs?: { size?: { value?: string } } }> } }
  }> = []
  const collect = (e: { value: typeof events }) => events.push(...e.value)
  cdp.on('Tracing.dataCollected', collect)
  const complete = new Promise<void>((r) => cdp.once('Tracing.tracingComplete', () => r()))
  await cdp.send('Tracing.start', {
    traceConfig: {
      includedCategories: ['disabled-by-default-memory-infra'],
      memoryDumpConfig: { triggers: [] }
    } as never,
    transferMode: 'ReportEvents'
  })
  const dump = await cdp.send('Tracing.requestMemoryDump', {
    deterministic: true,
    levelOfDetail: 'detailed'
  } as never)
  expect((dump as { success: boolean }).success).toBe(true)
  await cdp.send('Tracing.end')
  await complete
  cdp.off('Tracing.dataCollected', collect)
  let bytes = 0
  for (const e of events) {
    if (e.pid !== pid) continue
    const size = e.args?.dumps?.allocators?.['cc/tile_memory']?.attrs?.size?.value
    if (size) bytes += parseInt(size, 16)
  }
  return bytes
}

async function setGlowHidden(page: Page, hidden: boolean): Promise<void> {
  await page.evaluate(
    ({ id, hidden }) => {
      document.getElementById(id)?.remove()
      if (!hidden) return
      const s = document.createElement('style')
      s.id = id
      s.textContent =
        '[data-slay-mode-body]::before,[data-slay-mode-body]::after{display:none!important}'
      document.head.appendChild(s)
    },
    { id: HIDE_GLOW_ID, hidden }
  )
  // Let the compositor raster the new frame (and drop tiles no longer drawn).
  await page.evaluate(
    () => new Promise<void>((r) => requestAnimationFrame(() => requestAnimationFrame(() => r())))
  )
  await page.waitForTimeout(1500)
}

test.describe('Slay Mode glow tile memory', () => {
  test.beforeAll(async ({ mainWindow }) => {
    await enableSlayModeLab(mainWindow)
    await resetApp(mainWindow)
    const s = seed(mainWindow)
    const project = await s.createProject({
      name: 'Slay Glow',
      color: '#22c55e',
      path: TEST_PROJECT_PATH
    })
    const t = await s.createTask({ projectId: project.id, title: 'Glowing', status: 'in_progress' })
    await s.updateTask({ id: t.id, acknowledged: false })
    await s.refreshData()
    await openTaskById(mainWindow, t.id)
    // Hidden before Slay Mode first draws: Chromium keeps freed tiles pooled a while, so
    // only memory taken on showing it measures the glow.
    await setGlowHidden(mainWindow, true)
    await mainWindow.keyboard.press('ControlOrMeta+Shift+S')
    await expect(mainWindow.getByTestId('slay-mode')).toBeVisible()
  })

  test('the glow costs at most twice the panels area in tile memory', async ({
    mainWindow,
    electronApp
  }) => {
    const body = mainWindow.locator('[data-slay-mode-body]').first()
    await expect(body).toBeVisible()
    const url = mainWindow.url()
    const pid = await electronApp.evaluate(
      ({ webContents }, u) =>
        webContents
          .getAllWebContents()
          .find((w) => w.getURL() === u)
          ?.getOSProcessId() ?? -1,
      url
    )
    expect(pid).toBeGreaterThan(0)

    const cdp = await mainWindow.context().newCDPSession(mainWindow)
    try {
      const without = await tileMemory(cdp, pid)
      await setGlowHidden(mainWindow, false)
      const withGlow = await tileMemory(cdp, pid)

      const box = (await body.boundingBox())!
      const dpr = await mainWindow.evaluate(() => devicePixelRatio)
      const panelsBytes = box.width * box.height * dpr * dpr * 4
      const cost = withGlow - without
      test.info().annotations.push({
        type: 'glow tile memory',
        description: `${(cost / 2 ** 20).toFixed(1)} MB (${(cost / panelsBytes).toFixed(2)}x panels area; without ${(without / 2 ** 20).toFixed(1)} MB)`
      })
      expect(without).toBeGreaterThan(0)
      expect(cost).toBeLessThanOrEqual(panelsBytes * 2)
    } finally {
      await setGlowHidden(mainWindow, false)
      await cdp.detach()
    }
  })
})
