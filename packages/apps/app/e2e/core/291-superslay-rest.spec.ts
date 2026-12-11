/**
 * SuperSlay's rest (`@slayzone/rest`), in the app: with a Pomodoro, the meter shows the
 * time to the next break; once it is due a pill offers it; Start shows the break screen,
 * ⏎ goes back to slaying, the break is in the hub's rest log and nothing is due any more.
 * The meter's popover leads to Settings › Rest.
 */
import type { Page } from '@playwright/test'
import {
  test,
  expect,
  seed,
  resetApp,
  enableSuperSlayLab,
  closeSettingsView,
  settingsView
} from '../fixtures/electron'

const superslay = (page: Page) => page.getByTestId('superslay')
const meter = (page: Page) => page.getByTestId('superslay-rest-meter')
const pill = (page: Page) => page.getByTestId('superslay-break-pill')
const screen = (page: Page) => page.getByTestId('superslay-break-screen')

test.describe('SuperSlay rest', () => {
  test.beforeAll(async ({ mainWindow }) => {
    // SuperSlay is a labs feature; the flag is this device's, so set it before the reset.
    await enableSuperSlayLab(mainWindow)
    await resetApp(mainWindow)
    const s = seed(mainWindow)
    await s.setSetting('superslay', JSON.stringify({ rest: { rhythm: 'pomodoro' } }))
    // The app reads the setting again (written behind its back).
    await s.refreshData()
  })

  test.afterAll(async ({ mainWindow }) => {
    await seed(mainWindow).setSetting('superslay', '{}')
  })

  test('a due break: the pill, Start, the break screen, ⏎ back to slaying', async ({
    mainWindow
  }) => {
    await mainWindow.keyboard.press('ControlOrMeta+Shift+S')
    await expect(superslay(mainWindow)).toBeVisible()
    // Just opened: a whole Pomodoro to go.
    await expect(meter(mainWindow)).toContainText('break in')
    await expect(pill(mainWindow)).toHaveCount(0)

    // Half an hour of slaying in the log: the 25 min are up.
    const since = Date.now() - 31 * 60_000
    await mainWindow.evaluate(
      (start) =>
        window.getTrpcVanillaClient().rest.log.open.mutate({
          id: `e2e-slaying-${start}`,
          kind: 'slaying',
          start,
          seenAt: Date.now()
        }),
      since + 60_000
    )
    await expect(pill(mainWindow)).toBeVisible()
    await expect(meter(mainWindow)).toContainText('break now')
    const offered = await pill(mainWindow).getAttribute('data-break')

    await mainWindow.getByTestId('superslay-break-start').click()
    await expect(screen(mainWindow)).toBeVisible()
    await expect(pill(mainWindow)).toHaveCount(0)
    await expect(mainWindow.getByTestId('superslay-break-time')).toHaveText(/^\d+:\d\d$/)

    await mainWindow.keyboard.press('Enter')
    await expect(screen(mainWindow)).toBeHidden()
    await expect(superslay(mainWindow)).toBeVisible()
    // The break started the clock again: nothing due.
    await expect(meter(mainWindow)).toContainText('break in')
    await expect(pill(mainWindow)).toHaveCount(0)

    const log = await mainWindow.evaluate(
      (s) => window.getTrpcVanillaClient().rest.log.list.query({ since: s }),
      since
    )
    const taken = log.filter((e) => e.kind === 'break')
    expect(taken).toHaveLength(1)
    expect(taken[0]).toMatchObject({ reason: 'clock', breakId: offered || null })
    expect(taken[0].end).not.toBeNull()
  })

  test('the meter leads to Settings › Rest', async ({ mainWindow }) => {
    await meter(mainWindow).click()
    await expect(mainWindow.getByTestId('superslay-rest-popover')).toBeVisible()
    await mainWindow.getByTestId('superslay-rest-popover').getByText('Rest settings').click()
    await expect(settingsView(mainWindow)).toBeVisible()
    await expect(mainWindow.getByTestId('rest-settings-page')).toBeVisible()
    await expect(mainWindow.getByTestId('rest-rhythm-pomodoro')).toHaveAttribute(
      'aria-checked',
      'true'
    )
    // Google Calendar: offered when the build carries a Google client, else "Not set up".
    await expect(mainWindow.getByTestId('superslay-section-rest-calendar')).toContainText(
      /Not set up|Not connected/
    )
    await closeSettingsView(mainWindow)
    await expect(superslay(mainWindow)).toBeVisible()
  })
})
