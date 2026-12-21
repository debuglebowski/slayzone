/**
 * How Slay Mode works: the ? button (and ⋯ › How Slay Mode works) opens the guide. Its
 * intro plays the loop; ⏎ or Next walks its four steps, each showing Slay Mode's screen
 * shrunk (the queue piles up on step 1). On step 3 you can try it: ⏎ writes, ⏎ sends,
 * ⇧Esc comes back, A moves the task back to Todo. The last page's Start slaying, and Esc, close the
 * guide and leave Slay Mode open.
 */
import { test, expect, resetApp, enableSlayModeLab } from '../fixtures/electron'
import type { Page } from '@playwright/test'

const slayMode = (page: Page) => page.getByTestId('slay-mode')
const guide = (page: Page) => page.getByTestId('slay-mode-guide')
const title = (page: Page) => guide(page).getByTestId('slay-mode-guide-title')
const preview = (page: Page) => guide(page).getByTestId('slay-mode-guide-preview')
const button = (page: Page) =>
  page.locator('[data-sidebar="footer"]').getByTestId('footer-slay-mode')

test.describe('Slay Mode guide', () => {
  test.beforeAll(async ({ mainWindow }) => {
    await enableSlayModeLab(mainWindow)
    await resetApp(mainWindow)
    await button(mainWindow).click()
    await expect(slayMode(mainWindow)).toBeVisible()
  })

  test('walks the loop; step 3 can be tried; Start slaying closes it', async ({ mainWindow }) => {
    await mainWindow.getByTestId('slay-mode-guide-button').click()
    await expect(guide(mainWindow)).toBeVisible()
    await expect(guide(mainWindow).getByTestId('slay-mode-guide-loop')).toHaveAttribute(
      'data-mode',
      'intro'
    )

    // ① the queue piles up
    await mainWindow.keyboard.press('Enter')
    await expect(title(mainWindow)).toHaveText('Tasks that need you line up')
    const rows = preview(mainWindow).locator('[data-testid^="slay-mode-queue-row-"]')
    // One waits at first; Running's two are there from the start.
    await expect.poll(() => rows.count(), { timeout: 10_000 }).toBeGreaterThanOrEqual(8)

    await mainWindow.keyboard.press('ArrowRight')
    await expect(title(mainWindow)).toHaveText('The whole task, inside Slay Mode')

    // ③ try it: ⏎ writes, ⏎ sends
    await mainWindow.keyboard.press('ArrowRight')
    await expect(title(mainWindow)).toHaveText('Write your answer')
    await expect(guide(mainWindow).getByTestId('slay-mode-guide-try')).toBeVisible()
    await mainWindow.keyboard.press('Enter')
    const input = preview(mainWindow).getByRole('textbox', { name: 'Write to the agent' })
    await expect(input).toBeFocused()
    await mainWindow.keyboard.type('Drop both columns')
    await mainWindow.keyboard.press('Enter')
    await expect(preview(mainWindow)).toContainText('Drop both columns')
    await expect(guide(mainWindow).getByTestId('slay-mode-guide-tried')).toBeVisible()

    // ⇧Esc comes back from writing without closing the guide
    await mainWindow.keyboard.press('Enter')
    await expect(input).toBeFocused()
    await mainWindow.keyboard.press('Shift+Escape')
    await expect(input).not.toBeFocused()
    await expect(guide(mainWindow)).toBeVisible()

    await mainWindow.keyboard.press('a')
    await expect(preview(mainWindow)).toContainText('Moved back to Todo — off your list')

    // the rail goes to a step's page
    await guide(mainWindow).getByTestId('slay-mode-guide-step-3').click()
    await expect(title(mainWindow)).toHaveText('Slain — on to the next')

    await mainWindow.keyboard.press('ArrowRight')
    await expect(title(mainWindow)).toHaveText('Round and round')
    await guide(mainWindow).getByTestId('slay-mode-guide-next').click()
    await expect(guide(mainWindow)).toHaveCount(0)
    await expect(slayMode(mainWindow)).toBeVisible()
  })

  test('⋯ › How Slay Mode works opens it; Esc closes it, not Slay Mode', async ({ mainWindow }) => {
    await mainWindow.getByTestId('slay-mode-menu').click()
    await mainWindow.getByTestId('slay-mode-guide-menu').click()
    await expect(guide(mainWindow)).toBeVisible()
    await mainWindow.keyboard.press('Escape')
    await expect(guide(mainWindow)).toHaveCount(0)
    await expect(slayMode(mainWindow)).toBeVisible()
  })
})
