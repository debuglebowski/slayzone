import { test, expect, seed, resetApp, TEST_PROJECT_PATH } from '../fixtures/electron'
import { openTaskTerminal } from '../fixtures/terminal'

/**
 * The agent header's buttons are pinned ⋯ items: by default the header shows what it
 * always showed (Shut down among them); the ⋯ menu's pin toggles take an item off
 * the header or put one on, and a pinned button's right-click unpins it.
 */
test.describe('Agent header: pinnable ⋯ items', () => {
  test.beforeAll(async ({ mainWindow }) => {
    await resetApp(mainWindow)
    const s = seed(mainWindow)
    const p = await s.createProject({
      name: 'Header Pins',
      color: '#0ea5e9',
      path: TEST_PROJECT_PATH
    })
    await s.createTask({ projectId: p.id, title: 'Pins task', status: 'todo' })
    await s.refreshData()
    await openTaskTerminal(mainWindow, {
      projectAbbrev: p.name.slice(0, 2).toUpperCase(),
      taskTitle: 'Pins task'
    })
  })

  test('pin and unpin from the ⋯ menu and the pinned button', async ({ mainWindow: page }) => {
    const power = page.locator('[data-testid="agent-power-off"]:visible')
    const doctor = page.locator('button[aria-label="Doctor"]:visible')
    const menuTrigger = page.locator('[data-testid="terminal-menu-trigger"]:visible').first()

    // Default: the header's buttons of before, Doctor only in the menu.
    await expect(power).toHaveCount(1)
    await expect(doctor).toHaveCount(0)

    // Unpin Shut down; pin Doctor. The menu stays open across pin toggles.
    await menuTrigger.click()
    const menu = page.getByRole('menu', { name: 'Panel menu' })
    await expect(menu.getByRole('menuitem', { name: /Shut down agent/ })).toBeVisible()
    await menu.getByRole('button', { name: 'Unpin Shut down agent from header' }).click()
    await menu.getByRole('button', { name: 'Pin Doctor to header' }).click()
    await page.keyboard.press('Escape')
    await expect(menu).toBeHidden()
    await expect(power).toHaveCount(0)
    await expect(doctor).toHaveCount(1)

    // Shut down is still one click away in the menu.
    await menuTrigger.click()
    await expect(menu.getByRole('menuitem', { name: /Shut down agent/ })).toBeVisible()
    await menu.getByRole('button', { name: 'Pin Shut down agent to header' }).click()
    await page.keyboard.press('Escape')
    await expect(menu).toBeHidden()
    await expect(power).toHaveCount(1)

    // Right-click the pinned Doctor: Unpin from header.
    await doctor.click({ button: 'right' })
    await page.getByRole('menuitem', { name: 'Unpin from header' }).click()
    await expect(doctor).toHaveCount(0)
  })
})
