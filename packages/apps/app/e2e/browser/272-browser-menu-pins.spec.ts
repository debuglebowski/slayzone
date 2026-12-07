import type { Page } from '@playwright/test'
import { test, expect, seed, resetApp, TEST_PROJECT_PATH } from '../fixtures/electron'
import {
  ensureBrowserPanelVisible,
  getActiveViewId,
  openBrowserMenu,
  openTaskViaSearch,
  testInvoke,
  urlInput
} from '../fixtures/browser-view'
import { getBrowserZoom, navigateToExample } from '../fixtures/browser-zoom'

// The browser panel's ⋯ menu lists every browser item; a pinned item also shows on the
// toolbar, in pin order (drag to reorder). Pins are one list for every browser panel.

const pinned = (page: Page) =>
  page
    .locator('[data-browser-panel]:visible')
    .first()
    .locator('[data-browser-toolbar-pin]')
    .evaluateAll((els) => els.map((el) => el.getAttribute('data-browser-toolbar-pin')))

async function togglePin(page: Page, id: string) {
  const menu = await openBrowserMenu(page)
  // force: a row unavailable right now is aria-disabled, which Playwright extends to the
  // pin toggle inside it; the toggle still takes the (real, coordinate) click.
  await menu
    .getByTestId(`browser-menu-${id}`)
    .locator('button[aria-label*=" toolbar"]')
    .click({ force: true })
  await page.keyboard.press('Escape')
  await expect(menu).toBeHidden()
}

test.describe('Browser menu pins', () => {
  let taskId: string

  test.beforeAll(async ({ mainWindow }) => {
    await resetApp(mainWindow)
    const s = seed(mainWindow)
    const p = await s.createProject({
      name: 'Menu Pins',
      color: '#22c55e',
      path: TEST_PROJECT_PATH
    })
    const t = await s.createTask({ projectId: p.id, title: 'Menu pins task', status: 'todo' })
    taskId = t.id
    await s.refreshData()
    await openTaskViaSearch(mainWindow, 'Menu pins task')
    await ensureBrowserPanelVisible(mainWindow)
  })

  test('defaults: back, forward, reload, address bar, pick element', async ({ mainWindow }) => {
    await expect
      .poll(() => pinned(mainWindow))
      .toEqual(['back', 'forward', 'reload', 'url', 'pick-element'])
  })

  test('pin and unpin from the menu; right-click unpins from the toolbar', async ({
    mainWindow
  }) => {
    await togglePin(mainWindow, 'devtools')
    await expect.poll(() => pinned(mainWindow)).toContain('devtools')
    await expect(mainWindow.getByTestId('browser-devtools').first()).toBeVisible()

    await mainWindow
      .locator('[data-browser-toolbar-pin="devtools"]:visible')
      .first()
      .click({ button: 'right' })
    await mainWindow.getByRole('menuitem', { name: 'Unpin from toolbar' }).click()
    await expect.poll(() => pinned(mainWindow)).not.toContain('devtools')
  })

  test('the address bar can be unpinned; Cmd+L pins it back and focuses it', async ({
    mainWindow
  }) => {
    await togglePin(mainWindow, 'url')
    await expect(urlInput(mainWindow)).toBeHidden()

    await mainWindow
      .locator('[data-browser-panel]:visible')
      .first()
      .click({ position: { x: 5, y: 5 } })
    await mainWindow.keyboard.press('Meta+l')
    await expect(urlInput(mainWindow)).toBeFocused()
    await expect.poll(() => pinned(mainWindow)).toContain('url')
  })

  test('dragging a pinned button reorders the toolbar', async ({ mainWindow }) => {
    const before = await pinned(mainWindow)
    expect(before.slice(0, 2)).toEqual(['back', 'forward'])
    const from = await mainWindow
      .locator('[data-browser-toolbar-pin="forward"]:visible')
      .first()
      .boundingBox()
    const to = await mainWindow
      .locator('[data-browser-toolbar-pin="back"]:visible')
      .first()
      .boundingBox()
    if (!from || !to) throw new Error('no boxes')
    await mainWindow.mouse.move(from.x + from.width / 2, from.y + from.height / 2)
    await mainWindow.mouse.down()
    await mainWindow.mouse.move(to.x + 2, to.y + to.height / 2, { steps: 10 })
    await mainWindow.mouse.up()
    await expect
      .poll(async () => (await pinned(mainWindow)).slice(0, 2))
      .toEqual(['forward', 'back'])
  })

  test('the Zoom row zooms the page and the site remembers it', async ({ mainWindow }) => {
    const viewId = await getActiveViewId(mainWindow, taskId)
    await navigateToExample(mainWindow, viewId)
    const base = await getBrowserZoom(mainWindow, viewId)

    const menu = await openBrowserMenu(mainWindow)
    const row = menu.getByTestId('browser-menu-zoom')
    await row.getByRole('button', { name: /zoom in/i }).click()
    await expect.poll(() => getBrowserZoom(mainWindow, viewId)).toBeGreaterThan(base)
    const zoomed = await getBrowserZoom(mainWindow, viewId)
    await mainWindow.keyboard.press('Escape')
    await expect(menu).toBeHidden()

    // Away and back: the site's zoom comes back.
    await testInvoke(mainWindow, 'browser:navigate', viewId, 'about:blank')
    await navigateToExample(mainWindow, viewId)
    await expect.poll(() => getBrowserZoom(mainWindow, viewId)).toBeCloseTo(zoomed, 5)

    // Reset: back to the default, and the menu shows it.
    const again = await openBrowserMenu(mainWindow)
    await again.getByTestId('browser-menu-zoom').getByRole('button', { name: /reset/i }).click()
    await expect.poll(() => getBrowserZoom(mainWindow, viewId)).toBeCloseTo(base, 5)
    await mainWindow.keyboard.press('Escape')
    await expect(again).toBeHidden()
  })

  test('sections, and the page theme is a submenu of choices', async ({ mainWindow }) => {
    const menu = await openBrowserMenu(mainWindow)
    // Navigate | View | Tools, then the panel's own items.
    await expect(menu.getByRole('separator')).toHaveCount(5)
    const theme = menu.getByTestId('browser-menu-theme')
    await expect(theme).toContainText('System')
    await theme.hover()
    await mainWindow.getByTestId('browser-menu-theme-dark').click()
    await expect(theme).toContainText('Dark')
    await mainWindow.keyboard.press('Escape')
    await mainWindow.keyboard.press('Escape')
    await expect(menu).toBeHidden()
  })
})
