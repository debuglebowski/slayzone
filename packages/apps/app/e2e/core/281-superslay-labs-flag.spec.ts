/**
 * SuperSlay is a labs feature: with its flag off there is no ⚡ button, ⇧⌘S does
 * nothing and Settings has no SuperSlay page. Turning it on in Settings › Labs shows
 * them at once; turning it off while SuperSlay is open closes it.
 */
import {
  test,
  expect,
  resetApp,
  clickSettings,
  closeSettingsView,
  settingsView,
  enableSuperSlayLab
} from '../fixtures/electron'
import type { Page } from '@playwright/test'

const superslay = (page: Page) => page.getByTestId('superslay')
const button = (page: Page) =>
  page.locator('[data-sidebar="footer"]').getByTestId('footer-superslay')

test.describe('SuperSlay labs flag', () => {
  test.beforeAll(async ({ mainWindow }) => {
    // The flag lives in the client store (not the DB): set it before the reset's reload.
    await enableSuperSlayLab(mainWindow, false)
    await resetApp(mainWindow)
  })

  test.afterAll(async ({ mainWindow }) => {
    await enableSuperSlayLab(mainWindow)
  })

  test('off: no ⚡, no key, no Settings page; on in Labs: all of them, at once', async ({
    mainWindow
  }) => {
    await expect(mainWindow.locator('[data-sidebar="footer"]')).toBeVisible()
    await expect(button(mainWindow)).toHaveCount(0)
    await mainWindow.keyboard.press('ControlOrMeta+Shift+S')
    await expect(superslay(mainWindow)).toHaveCount(0)

    await clickSettings(mainWindow)
    const dialog = settingsView(mainWindow)
    await expect(dialog).toBeVisible({ timeout: 5_000 })
    await expect(dialog.getByTestId('settings-nav-superslay')).toHaveCount(0)

    await dialog.getByTestId('settings-nav-labs').click()
    const toggle = dialog.locator('#labs_superslay')
    await expect(toggle).toHaveAttribute('data-state', 'unchecked')
    await toggle.click()
    await expect(toggle).toHaveAttribute('data-state', 'checked')
    await expect(dialog.getByTestId('settings-nav-superslay')).toBeVisible()
    await closeSettingsView(mainWindow)

    await expect(button(mainWindow)).toBeVisible()
    await mainWindow.keyboard.press('ControlOrMeta+Shift+S')
    await expect(superslay(mainWindow)).toBeVisible()
  })

  test('turning the flag off while SuperSlay is open closes it', async ({ mainWindow }) => {
    await enableSuperSlayLab(mainWindow)
    if (!(await superslay(mainWindow).isVisible())) await button(mainWindow).click()
    await expect(superslay(mainWindow)).toBeVisible()

    await enableSuperSlayLab(mainWindow, false)
    await expect(superslay(mainWindow)).toHaveCount(0)
    await expect(button(mainWindow)).toHaveCount(0)
    await expect
      .poll(() =>
        mainWindow.evaluate(
          () =>
            (
              window as unknown as {
                __slayzone_superSlayStore: { get: () => { open: boolean } }
              }
            ).__slayzone_superSlayStore.get().open
        )
      )
      .toBe(false)
  })
})
