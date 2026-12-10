/**
 * How SuperSlay works: the ? button (and ⋯ › How SuperSlay works) opens the guide. Its
 * intro plays the loop; ⏎ or Next walks its four steps, each showing SuperSlay's screen
 * shrunk (the queue piles up on step 1). On step 3 you can try it: ⏎ writes, ⏎ sends,
 * ⌃Esc comes back, A acknowledges. The last page's Start slaying, and Esc, close the
 * guide and leave SuperSlay open.
 */
import { test, expect, resetApp, enableSuperSlayLab } from '../fixtures/electron'
import type { Page } from '@playwright/test'

const superslay = (page: Page) => page.getByTestId('superslay')
const guide = (page: Page) => page.getByTestId('superslay-guide')
const title = (page: Page) => guide(page).getByTestId('superslay-guide-title')
const preview = (page: Page) => guide(page).getByTestId('superslay-guide-preview')
const button = (page: Page) =>
  page.locator('[data-sidebar="footer"]').getByTestId('footer-superslay')

test.describe('SuperSlay guide', () => {
  test.beforeAll(async ({ mainWindow }) => {
    await enableSuperSlayLab(mainWindow)
    await resetApp(mainWindow)
    await button(mainWindow).click()
    await expect(superslay(mainWindow)).toBeVisible()
  })

  test('walks the loop; step 3 can be tried; Start slaying closes it', async ({ mainWindow }) => {
    await mainWindow.getByTestId('superslay-guide-button').click()
    await expect(guide(mainWindow)).toBeVisible()
    await expect(guide(mainWindow).getByTestId('superslay-guide-loop')).toHaveAttribute(
      'data-mode',
      'intro'
    )

    // ① the queue piles up
    await mainWindow.keyboard.press('Enter')
    await expect(title(mainWindow)).toHaveText('Tasks that need you line up')
    const rows = preview(mainWindow).locator('[data-testid^="superslay-queue-row-"]')
    // One waits at first; Running's two are there from the start.
    await expect.poll(() => rows.count(), { timeout: 10_000 }).toBeGreaterThanOrEqual(8)

    await mainWindow.keyboard.press('ArrowRight')
    await expect(title(mainWindow)).toHaveText('The whole task, inside SuperSlay')

    // ③ try it: ⏎ writes, ⏎ sends
    await mainWindow.keyboard.press('ArrowRight')
    await expect(title(mainWindow)).toHaveText('Write your answer')
    await expect(guide(mainWindow).getByTestId('superslay-guide-try')).toBeVisible()
    await mainWindow.keyboard.press('Enter')
    const input = preview(mainWindow).getByRole('textbox', { name: 'Write to the agent' })
    await expect(input).toBeFocused()
    await mainWindow.keyboard.type('Drop both columns')
    await mainWindow.keyboard.press('Enter')
    await expect(preview(mainWindow)).toContainText('Drop both columns')
    await expect(guide(mainWindow).getByTestId('superslay-guide-tried')).toBeVisible()

    // ⌃Esc comes back from writing without closing the guide
    await mainWindow.keyboard.press('Enter')
    await expect(input).toBeFocused()
    await mainWindow.keyboard.press('Control+Escape')
    await expect(input).not.toBeFocused()
    await expect(guide(mainWindow)).toBeVisible()

    await mainWindow.keyboard.press('a')
    await expect(preview(mainWindow)).toContainText('Acknowledged — off your list')

    // the rail goes to a step's page
    await guide(mainWindow).getByTestId('superslay-guide-step-3').click()
    await expect(title(mainWindow)).toHaveText('Slain — on to the next')

    await mainWindow.keyboard.press('ArrowRight')
    await expect(title(mainWindow)).toHaveText('Round and round')
    await guide(mainWindow).getByTestId('superslay-guide-next').click()
    await expect(guide(mainWindow)).toHaveCount(0)
    await expect(superslay(mainWindow)).toBeVisible()
  })

  test('⋯ › How SuperSlay works opens it; Esc closes it, not SuperSlay', async ({
    mainWindow
  }) => {
    await mainWindow.getByTestId('superslay-menu').click()
    await mainWindow.getByTestId('superslay-guide-menu').click()
    await expect(guide(mainWindow)).toBeVisible()
    await mainWindow.keyboard.press('Escape')
    await expect(guide(mainWindow)).toHaveCount(0)
    await expect(superslay(mainWindow)).toBeVisible()
  })
})
