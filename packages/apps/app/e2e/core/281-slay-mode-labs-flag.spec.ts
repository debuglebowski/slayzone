/**
 * Slay Mode is a labs feature: with its flag off there is no ⚡ button, ⇧⌘S does
 * nothing and Settings has no Slay Mode page. Turning it on in Settings › Labs shows
 * them at once; turning it off while Slay Mode is open closes it.
 */
import {
  test,
  expect,
  resetApp,
  clickSettings,
  closeSettingsView,
  settingsView,
  enableSlayModeLab
} from '../fixtures/electron'
import type { Page } from '@playwright/test'

const slayMode = (page: Page) => page.getByTestId('slay-mode')
const button = (page: Page) =>
  page.locator('[data-sidebar="footer"]').getByTestId('footer-slay-mode')

test.describe('Slay Mode labs flag', () => {
  test.beforeAll(async ({ mainWindow }) => {
    // The flag lives in the client store (not the DB): set it before the reset's reload.
    await enableSlayModeLab(mainWindow, false)
    await resetApp(mainWindow)
  })

  test.afterAll(async ({ mainWindow }) => {
    await enableSlayModeLab(mainWindow)
  })

  test('off: no ⚡, no key, no Settings page; on in Labs: all of them, at once', async ({
    mainWindow
  }) => {
    await expect(mainWindow.locator('[data-sidebar="footer"]')).toBeVisible()
    await expect(button(mainWindow)).toHaveCount(0)
    await mainWindow.keyboard.press('ControlOrMeta+Shift+S')
    await expect(slayMode(mainWindow)).toHaveCount(0)

    await clickSettings(mainWindow)
    const dialog = settingsView(mainWindow)
    await expect(dialog).toBeVisible({ timeout: 5_000 })
    await expect(dialog.getByTestId('settings-nav-slay-mode')).toHaveCount(0)

    await dialog.getByTestId('settings-nav-labs').click()
    const toggle = dialog.locator('#labs_slay_mode')
    await expect(toggle).toHaveAttribute('data-state', 'unchecked')
    await toggle.click()
    await expect(toggle).toHaveAttribute('data-state', 'checked')
    await expect(dialog.getByTestId('settings-nav-slay-mode')).toBeVisible()
    await closeSettingsView(mainWindow)

    await expect(button(mainWindow)).toBeVisible()
    await mainWindow.keyboard.press('ControlOrMeta+Shift+S')
    await expect(slayMode(mainWindow)).toBeVisible()
  })

  test('turning the flag off while Slay Mode is open closes it', async ({ mainWindow }) => {
    await enableSlayModeLab(mainWindow)
    if (!(await slayMode(mainWindow).isVisible())) await button(mainWindow).click()
    await expect(slayMode(mainWindow)).toBeVisible()

    await enableSlayModeLab(mainWindow, false)
    await expect(slayMode(mainWindow)).toHaveCount(0)
    await expect(button(mainWindow)).toHaveCount(0)
    await expect
      .poll(() =>
        mainWindow.evaluate(
          () =>
            (
              window as unknown as {
                __slayzone_slayModeStore: { get: () => { open: boolean } }
              }
            ).__slayzone_slayModeStore.get().open
        )
      )
      .toBe(false)
  })
})
