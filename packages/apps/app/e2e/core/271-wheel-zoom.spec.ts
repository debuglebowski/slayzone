import type { Page } from '@playwright/test'
import { test, expect, seed, resetApp, TEST_PROJECT_PATH } from '../fixtures/electron'
import {
  ensureBrowserPanelVisible,
  getActiveViewId,
  openTaskViaSearch,
  testInvoke
} from '../fixtures/browser-view'
import { getBrowserZoom, getRendererZoom, navigateToExample } from '../fixtures/browser-zoom'

// Cmd+wheel (macOS) / Ctrl+wheel (elsewhere) zooms what is under the pointer: the app,
// an artifact (its own zoom), or a browser-panel page. GitHub #193.
const CHORD = process.platform === 'darwin' ? 'Meta' : 'Control'

const artifactsPanel = (page: Page) => page.locator('[data-panel-id="artifacts"]:visible')
const zoomValue = (page: Page) =>
  page
    .getByRole('dialog', { name: 'Zoom', exact: true })
    .locator('[data-testid="artifact-zoom-value"]')

async function wheelAt(page: Page, x: number, y: number, deltaY: number, modifier: string) {
  await page.mouse.move(x, y)
  await page.keyboard.down(modifier)
  await page.mouse.wheel(0, deltaY)
  await page.keyboard.up(modifier)
}

async function centerOf(page: Page, selector: string): Promise<{ x: number; y: number }> {
  const box = await page.locator(selector).first().boundingBox()
  if (!box) throw new Error(`no box for ${selector}`)
  return { x: box.x + box.width / 2, y: box.y + box.height / 2 }
}

async function openArtifactZoomReadout(page: Page) {
  await artifactsPanel(page).getByRole('button', { name: 'More artifact actions' }).click()
  await page
    .getByRole('dialog', { name: 'Artifact actions' })
    .getByRole('button', { name: 'Zoom', exact: true })
    .click()
  return zoomValue(page)
}

/** Escape out of the Zoom submenu and the actions menu under it, so the next wheel hits the content. */
async function closeArtifactZoomReadout(page: Page) {
  const actions = page.getByRole('dialog', { name: 'Artifact actions' })
  await expect
    .poll(async () => {
      if (!(await actions.isVisible())) return true
      await page.keyboard.press('Escape')
      return false
    })
    .toBe(true)
  await expect(page.getByRole('dialog', { name: 'Zoom', exact: true })).toBeHidden()
}

async function selectArtifact(page: Page, title: string) {
  await artifactsPanel(page)
    .locator('[data-testid="artifacts-sidebar"] [data-testid^="artifact-row-"] button')
    .filter({ hasText: title })
    .first()
    .click()
}

test.describe('Wheel zoom', () => {
  let taskId: string

  test.beforeAll(async ({ mainWindow }) => {
    await resetApp(mainWindow)
    const s = seed(mainWindow)
    const p = await s.createProject({
      name: 'Wheel Zoom',
      color: '#0ea5e9',
      path: TEST_PROJECT_PATH
    })
    const t = await s.createTask({ projectId: p.id, title: 'Wheel zoom task', status: 'todo' })
    taskId = t.id
    await s.createArtifact({ taskId, title: 'wheel-doc.md', content: '# Heading\n\nbody\n' })
    await s.createArtifact({ taskId, title: 'wheel-page.html', content: '<h1>hi</h1>' })
    await s.refreshData()
    await openTaskViaSearch(mainWindow, 'Wheel zoom task')
  })

  test.afterEach(async ({ mainWindow }) => {
    await mainWindow.keyboard.press('Meta+0')
  })

  test('the chord over the app zooms the app, one step per notch', async ({ mainWindow }) => {
    const before = await getRendererZoom(mainWindow)
    const { x, y } = await centerOf(mainWindow, '[data-testid="agent-trigger"]:visible')

    await wheelAt(mainWindow, x, y, -100, CHORD)
    await expect.poll(() => getRendererZoom(mainWindow)).toBeGreaterThan(before)
    const zoomedIn = await getRendererZoom(mainWindow)

    await wheelAt(mainWindow, x, y, 100, CHORD)
    await expect.poll(() => getRendererZoom(mainWindow)).toBeLessThan(zoomedIn)
  })

  test('on macOS a pinch (Ctrl+wheel) does not zoom the app', async ({ mainWindow }) => {
    test.skip(process.platform !== 'darwin', 'Ctrl is the chord off macOS')
    const before = await getRendererZoom(mainWindow)
    const { x, y } = await centerOf(mainWindow, '[data-testid="agent-trigger"]:visible')
    await wheelAt(mainWindow, x, y, -100, 'Control')
    // Give a wrong zoom the time to land before asserting it didn't.
    await mainWindow.waitForTimeout(500)
    expect(await getRendererZoom(mainWindow)).toBeCloseTo(before, 5)
  })

  test('over an artifact the chord and a pinch zoom the artifact, not the app', async ({
    mainWindow
  }) => {
    if (
      !(await artifactsPanel(mainWindow)
        .isVisible()
        .catch(() => false))
    ) {
      await mainWindow.keyboard.press('Meta+Shift+A')
    }
    await expect(artifactsPanel(mainWindow)).toBeVisible({ timeout: 5_000 })
    await selectArtifact(mainWindow, 'wheel-doc.md')
    const appBefore = await getRendererZoom(mainWindow)
    const pane = await centerOf(
      mainWindow,
      '[data-panel-id="artifacts"]:visible [data-testid="artifact-zoom-pane"]'
    )

    await wheelAt(mainWindow, pane.x, pane.y, -100, CHORD)
    await expect(await openArtifactZoomReadout(mainWindow)).toHaveText('110%', { timeout: 3_000 })
    await closeArtifactZoomReadout(mainWindow)

    // A trackpad pinch arrives as Ctrl+wheel: it zooms the artifact too.
    await wheelAt(mainWindow, pane.x, pane.y, 100, 'Control')
    await expect(await openArtifactZoomReadout(mainWindow)).toHaveText('100%', { timeout: 3_000 })
    await closeArtifactZoomReadout(mainWindow)

    expect(await getRendererZoom(mainWindow)).toBeCloseTo(appBefore, 5)
  })

  test('over an HTML preview the wheel is relayed out of the frame to the artifact', async ({
    mainWindow
  }) => {
    if (
      !(await artifactsPanel(mainWindow)
        .isVisible()
        .catch(() => false))
    ) {
      await mainWindow.keyboard.press('Meta+Shift+A')
    }
    await selectArtifact(mainWindow, 'wheel-page.html')
    const frameSelector = '[data-panel-id="artifacts"]:visible iframe[title="HTML preview"]'
    await expect(mainWindow.locator(frameSelector).first()).toBeVisible({ timeout: 5_000 })
    await expect(mainWindow.frameLocator(frameSelector).first().locator('h1')).toHaveText('hi', {
      timeout: 5_000
    })
    const appBefore = await getRendererZoom(mainWindow)
    const frame = await centerOf(mainWindow, frameSelector)

    await wheelAt(mainWindow, frame.x, frame.y, -100, CHORD)
    await expect(await openArtifactZoomReadout(mainWindow)).toHaveText('110%', { timeout: 3_000 })
    await closeArtifactZoomReadout(mainWindow)
    expect(await getRendererZoom(mainWindow)).toBeCloseTo(appBefore, 5)
  })

  test('in the browser panel the chord zooms the page, not the app', async ({ mainWindow }) => {
    await ensureBrowserPanelVisible(mainWindow)
    const viewId = await getActiveViewId(mainWindow, taskId)
    // executeJavaScript waits for a loaded document.
    await navigateToExample(mainWindow, viewId)
    const appBefore = await getRendererZoom(mainWindow)
    const pageBefore = await getBrowserZoom(mainWindow, viewId)
    const mod = CHORD === 'Meta' ? 'metaKey' : 'ctrlKey'

    // The page is its own web contents: wheel it from inside (the preload's listener
    // is on the page's window, so a dispatched event takes the real path).
    const wheel = (deltaY: number) =>
      testInvoke(
        mainWindow,
        'browser:execute-js',
        viewId,
        `window.dispatchEvent(new WheelEvent('wheel', { deltaY: ${deltaY}, ${mod}: true, cancelable: true }))`
      )

    await wheel(-100)
    await expect.poll(() => getBrowserZoom(mainWindow, viewId)).toBeGreaterThan(pageBefore)
    await wheel(100)
    await expect.poll(() => getBrowserZoom(mainWindow, viewId)).toBeCloseTo(pageBefore, 5)
    expect(await getRendererZoom(mainWindow)).toBeCloseTo(appBefore, 5)
  })
})
