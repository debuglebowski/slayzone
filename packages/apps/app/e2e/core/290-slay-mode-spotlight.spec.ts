/**
 * Slay Mode's spotlight (S): the task alone — centered at a reading width while its
 * page shows its agent alone, else full width — the other
 * panels hidden in place; S again, the header's toggle or the menu's
 * item brings the layout back as it was. A panel's key ends the spotlight, that panel
 * shown. The spotlight is kept: Slay Mode opens with it again.
 */
import type { Page } from '@playwright/test'
import {
  test,
  expect,
  seed,
  resetApp,
  enableSlayModeLab,
  openTaskById,
  TEST_PROJECT_PATH
} from '../fixtures/electron'
import { getMainSessionId, waitForPtySession } from '../fixtures/terminal'

const slayMode = (page: Page) => page.getByTestId('slay-mode')
const panel = (page: Page, p: string) => page.locator(`[data-panel-id="slay-mode:${p}"]`)
const toggle = (page: Page, p: string) => page.getByTestId(`slay-mode-toggle-${p}`)
const taskPage = (page: Page) => page.getByTestId('slay-mode-task')
const spotlightButton = (page: Page) => page.getByTestId('slay-mode-spotlight')
const layoutRoot = (page: Page) =>
  page.getByTestId('slay-mode-panels').locator('[data-layout-root][data-spotlight]')

/** A key on Slay Mode's own control. */
async function press(page: Page, key: string): Promise<void> {
  if ((await slayMode(page).getAttribute('data-mode')) === 'task') {
    await page.keyboard.press('Shift+Escape')
    await expect(slayMode(page)).toHaveAttribute('data-mode', 'control')
  }
  await page.getByTestId('slay-mode-exit').focus()
  await page.keyboard.press(key)
}

const box = async (page: Page, p: string) => (await panel(page, p).boundingBox())!

async function expectLit(page: Page): Promise<void> {
  await expect(slayMode(page)).toHaveAttribute('data-spotlight', '')
  await expect(spotlightButton(page)).toHaveAttribute('aria-pressed', 'true')
  await expect(panel(page, 'task')).toBeVisible()
  // Hidden in place (the layout engine parks what stays mounted).
  await expect(panel(page, 'queue')).toBeHidden()
  await expect(panel(page, 'agent')).toBeHidden()
  await expect(toggle(page, 'queue')).toHaveAttribute('aria-pressed', 'false')
  await expect(toggle(page, 'agent')).toHaveAttribute('aria-pressed', 'false')
  await expect(toggle(page, 'task')).toHaveAttribute('aria-pressed', 'true')
}

async function expectLayout(page: Page): Promise<void> {
  await expect(slayMode(page)).not.toHaveAttribute('data-spotlight', '')
  await expect(spotlightButton(page)).toHaveAttribute('aria-pressed', 'false')
  for (const p of ['queue', 'task', 'agent']) {
    await expect(panel(page, p)).toBeVisible()
    await expect(toggle(page, p)).toHaveAttribute('aria-pressed', 'true')
  }
}

const mainState = (page: Page, taskId: string) =>
  page.evaluate(
    (id) =>
      (
        window as unknown as {
          __slayzone_terminalStateStore: { getState: () => { byId: Record<string, string> } }
        }
      ).__slayzone_terminalStateStore.getState().byId[id],
    getMainSessionId(taskId)
  )

test.describe('Slay Mode spotlight', () => {
  test.beforeAll(async ({ mainWindow }) => {
    await enableSlayModeLab(mainWindow)
    await resetApp(mainWindow)
    const s = seed(mainWindow)
    const project = await s.createProject({
      name: 'Slay Spotlight',
      color: '#f59e0b',
      path: TEST_PROJECT_PATH
    })
    const t = await s.createTask({
      projectId: project.id,
      title: 'Spotlit',
      status: 'in_progress',
      agentId: 'terminal'
    })
    await s.updateTask({ id: t.id, acknowledged: false })
    await s.refreshData()
    await openTaskById(mainWindow, t.id)
    await waitForPtySession(mainWindow, getMainSessionId(t.id))
    await expect.poll(() => mainState(mainWindow, t.id)).toBe('idle')
    await mainWindow.keyboard.press('ControlOrMeta+Shift+S')
    await expect(slayMode(mainWindow)).toBeVisible()
    await expect(mainWindow.getByTestId('slay-mode-task')).toBeVisible()
  })

  test('S: the task alone — its agent alone centered at a reading width, else full width; S again: the layout as it was', async ({
    mainWindow
  }) => {
    await expectLayout(mainWindow)
    const queueBefore = await box(mainWindow, 'queue')
    const agentBefore = await box(mainWindow, 'agent')
    const body = async () => (await mainWindow.getByTestId('slay-mode-panels').boundingBox())!

    await press(mainWindow, 's')
    await expectLit(mainWindow)
    // The default page: its agent and its settings — full width.
    await expect(layoutRoot(mainWindow)).toHaveCSS('max-width', 'none')
    const full = await body()
    await expect
      .poll(async () => (await box(mainWindow, 'task')).width)
      .toBeGreaterThan(full.width - 40)

    // Its settings off: the agent alone, at a reading width (1320), with the page's
    // padding (32) and the task frame's border (6), centered.
    const settingsToggle = taskPage(mainWindow).locator('[data-panel-toggle="settings"]')
    // Focus off Exit (where `press` left it): its tooltip would cover the page's toggles.
    await slayMode(mainWindow).focus()
    await expect(mainWindow.getByRole('tooltip')).toHaveCount(0)
    await settingsToggle.click()
    await expect(settingsToggle).toHaveAttribute('aria-pressed', 'false')
    await expect(layoutRoot(mainWindow)).toHaveCSS('max-width', '1358px')
    await expect.poll(async () => (await box(mainWindow, 'task')).width).toBeLessThanOrEqual(1358)
    const task = await box(mainWindow, 'task')
    const b = await body()
    const left = task.x - b.x
    const right = b.x + b.width - (task.x + task.width)
    expect(Math.abs(left - right)).toBeLessThanOrEqual(2)

    // Back on: full width again.
    await slayMode(mainWindow).focus()
    await settingsToggle.click()
    await expect(settingsToggle).toHaveAttribute('aria-pressed', 'true')
    await expect(layoutRoot(mainWindow)).toHaveCSS('max-width', 'none')

    await press(mainWindow, 's')
    await expectLayout(mainWindow)
    // As they were, once they have grown back in.
    await expect.poll(() => box(mainWindow, 'queue')).toEqual(queueBefore)
    await expect.poll(() => box(mainWindow, 'agent')).toEqual(agentBefore)
  })

  test('the header toggle and the menu item switch it too', async ({ mainWindow }) => {
    await spotlightButton(mainWindow).click()
    await expectLit(mainWindow)
    await spotlightButton(mainWindow).click()
    await expectLayout(mainWindow)

    await mainWindow.getByTestId('slay-mode-menu').click()
    await mainWindow.getByTestId('slay-mode-spotlight-toggle').click()
    await expect(mainWindow.getByRole('menu')).toBeHidden()
    await expectLit(mainWindow)
    await press(mainWindow, 's')
    await expectLayout(mainWindow)
  })

  test("a panel's key ends the spotlight, that panel shown", async ({ mainWindow }) => {
    await press(mainWindow, 's')
    await expectLit(mainWindow)
    // Q: the queue was on screen under the spotlight; it shows, not switched off.
    await press(mainWindow, 'q')
    await expectLayout(mainWindow)

    // L: the Timeline, off before, shows beside the rest.
    await press(mainWindow, 's')
    await expectLit(mainWindow)
    await press(mainWindow, 'l')
    await expectLayout(mainWindow)
    await expect(panel(mainWindow, 'timeline')).toBeVisible()
    await press(mainWindow, 'l')
    await expect(panel(mainWindow, 'timeline')).toBeHidden()
  })

  test('kept: Slay Mode opens in the spotlight again', async ({ mainWindow }) => {
    await press(mainWindow, 's')
    await expectLit(mainWindow)
    await press(mainWindow, 'Escape')
    await expect(slayMode(mainWindow)).toBeHidden()
    await mainWindow.keyboard.press('ControlOrMeta+Shift+S')
    await expect(slayMode(mainWindow)).toBeVisible()
    await expectLit(mainWindow)
    await press(mainWindow, 's')
    await expectLayout(mainWindow)
  })
})
