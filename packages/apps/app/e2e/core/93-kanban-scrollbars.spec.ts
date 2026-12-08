import type { ElectronApplication, Page } from '@playwright/test'
import {
  clickProject,
  expect,
  goHome,
  resetApp,
  seed,
  TEST_PROJECT_PATH,
  test
} from '../fixtures/electron'

/**
 * The kanban board must keep real (thin) scrollbars wherever it overflows: the
 * board scrolls sideways when the columns don't fit, and a column scrolls down
 * when its cards don't. A `scrollbar-hide` style would leave mouse-only users
 * with no visible cue and no handle to drag.
 */

type Bounds = { x: number; y: number; width: number; height: number }

/** What the probe reads off one scroller, along the axis that should scroll. */
interface ScrollerReport {
  thin: boolean
  hidden: boolean
  overflowStyle: string
  contentSize: number
  boxSize: number
  moved: boolean
}

type ScrollerKind = 'board' | 'inbox-column'

/**
 * The app window's bounds (not a blank helper or data: window), after applying
 * `next` when given.
 */
function appWindowBounds(app: ElectronApplication, next?: Bounds): Promise<Bounds | null> {
  return app.evaluate(({ BrowserWindow }, target) => {
    const win = BrowserWindow.getAllWindows().find((w) => {
      if (w.isDestroyed()) return false
      const url = w.webContents.getURL()
      return url !== 'about:blank' && !url.startsWith('data:')
    })
    if (!win) return null
    if (target) win.setBounds(target)
    return win.getBounds()
  }, next)
}

/**
 * Inspect the scroller of the visible board's Inbox column (boards of other tabs
 * stay mounted with `display: none`, so only a rendered column counts). Nudges
 * the scroll position to prove it really moves, then puts it back.
 */
function probeScroller(page: Page, kind: ScrollerKind): Promise<ScrollerReport | null> {
  return page.evaluate((which) => {
    const inbox = Array.from(
      document.querySelectorAll<HTMLElement>('[data-testid="kanban-column"]')
    ).find(
      (column) =>
        column.offsetParent !== null &&
        /^Inbox\b/.test(column.querySelector('h3')?.textContent?.trim() ?? '')
    )
    if (!inbox) return null

    const scroller =
      which === 'board'
        ? inbox.closest<HTMLElement>('.overflow-x-auto.scrollbar-thin')
        : inbox.querySelector<HTMLElement>('.overflow-y-auto.scrollbar-thin')
    if (!scroller) return null

    const sideways = which === 'board'
    const style = getComputedStyle(scroller)
    const read = () => (sideways ? scroller.scrollLeft : scroller.scrollTop)
    const write = (value: number) => {
      if (sideways) scroller.scrollLeft = value
      else scroller.scrollTop = value
    }
    const start = read()
    write(start + 150)
    const moved = read() !== start
    write(start)

    return {
      thin: scroller.classList.contains('scrollbar-thin'),
      hidden: scroller.classList.contains('scrollbar-hide'),
      overflowStyle: sideways ? style.overflowX : style.overflowY,
      contentSize: sideways ? scroller.scrollWidth : scroller.scrollHeight,
      boxSize: sideways ? scroller.clientWidth : scroller.clientHeight,
      moved
    }
  }, kind)
}

/** Wait (layout settles after a resize) until the scroller overflows and scrolls. */
async function expectScrollableWithThinBar(page: Page, kind: ScrollerKind): Promise<void> {
  await expect
    .poll(
      async () => {
        const report = await probeScroller(page, kind)
        return report !== null && report.contentSize > report.boxSize && report.moved
      },
      { timeout: 10_000, message: `${kind} should overflow and scroll` }
    )
    .toBe(true)

  const report = await probeScroller(page, kind)
  expect(report).not.toBeNull()
  expect(report?.thin).toBe(true)
  expect(report?.hidden).toBe(false)
  expect(['auto', 'scroll']).toContain(report?.overflowStyle)
  expect(report?.contentSize ?? 0).toBeGreaterThan(report?.boxSize ?? 0)
  expect(report?.moved).toBe(true)
}

/**
 * Inbox is a triage column, which a board leaves out by default (the Triage view
 * works it). Turn it on through the board's Display menu.
 */
async function showTriageOnBoard(page: Page): Promise<void> {
  await page.getByRole('button', { name: 'Display' }).filter({ visible: true }).first().click()
  const toggle = page.locator('#display-triage')
  await expect(toggle).toBeVisible({ timeout: 5_000 })
  if ((await toggle.getAttribute('aria-checked')) !== 'true') await toggle.click()
  await expect(toggle).toHaveAttribute('aria-checked', 'true')
  await page.keyboard.press('Escape')
  await expect(toggle).toBeHidden()
}

test.describe('Kanban scrollbars', () => {
  let originalBounds: Bounds | null = null

  test.beforeAll(async ({ electronApp, mainWindow }) => {
    originalBounds = await appWindowBounds(electronApp)
    await resetApp(mainWindow)

    const s = seed(mainWindow)
    const project = await s.createProject({
      name: 'Scrollbar Board',
      color: '#0ea5e9',
      path: TEST_PROJECT_PATH
    })
    // Enough cards that the Inbox column can't show them all in a short window.
    for (let n = 1; n <= 24; n++) {
      await s.createTask({ projectId: project.id, title: `Overflow card ${n}`, status: 'inbox' })
    }
    await s.refreshData()

    await goHome(mainWindow)
    await clickProject(mainWindow, project.name.slice(0, 2).toUpperCase())
    await showTriageOnBoard(mainWindow)
    await expect(
      mainWindow.getByText('Overflow card 1', { exact: true }).filter({ visible: true }).first()
    ).toBeVisible({ timeout: 10_000 })
  })

  test.afterAll(async ({ electronApp }) => {
    if (originalBounds) await appWindowBounds(electronApp, originalBounds)
  })

  test('board scrolls sideways with a thin scrollbar in a narrow window', async ({
    electronApp,
    mainWindow
  }) => {
    const base = originalBounds ?? { x: 0, y: 0, width: 1280, height: 800 }
    await appWindowBounds(electronApp, { ...base, width: 820, height: 760 })
    await expectScrollableWithThinBar(mainWindow, 'board')
  })

  test('Inbox column scrolls down with a thin scrollbar in a short window', async ({
    electronApp,
    mainWindow
  }) => {
    const base = originalBounds ?? { x: 0, y: 0, width: 1280, height: 800 }
    await appWindowBounds(electronApp, { ...base, width: 1280, height: 480 })
    await expectScrollableWithThinBar(mainWindow, 'inbox-column')
  })
})
