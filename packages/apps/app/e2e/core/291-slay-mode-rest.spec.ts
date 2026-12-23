/**
 * Slay Mode's rest (`@slayzone/rest`), in the app: with a Pomodoro, the meter shows the
 * time to the next break; once it is due a pill offers it; Start shows the break screen,
 * ⏎ goes back to slaying, the break is in the hub's rest log and nothing is due any more.
 * The meter's popover leads to Settings › Rest. A calendar (events planted in the hub's
 * cache, as a Google fetch leaves them): the next meeting in the header, lit and said
 * once it is near; a rule makes it Ignore and it goes; the Timeline's Calendar lane.
 */
import type { Page } from '@playwright/test'
import {
  test,
  expect,
  seed,
  resetApp,
  enableSlayModeLab,
  closeSettingsView,
  settingsView
} from '../fixtures/electron'
import { chatDb } from '../fixtures/chat-task-core'

const slayMode = (page: Page) => page.getByTestId('slay-mode')
const meter = (page: Page) => page.getByTestId('slay-mode-rest-meter')
const pill = (page: Page) => page.getByTestId('slay-mode-break-pill')
const screen = (page: Page) => page.getByTestId('slay-mode-break-screen')

test.describe('Slay Mode rest', () => {
  test.beforeAll(async ({ electronApp, mainWindow }) => {
    // Someone is at the computer: on an unattended one this machine's real idle time is
    // logged as time away, which is rest, and no break is due.
    await electronApp.evaluate(({ powerMonitor }) => {
      powerMonitor.getSystemIdleTime = () => 0
    })
    // Slay Mode is a labs feature; the flag is this device's, so set it before the reset.
    await enableSlayModeLab(mainWindow)
    await resetApp(mainWindow)
    const s = seed(mainWindow)
    await s.setSetting('slay-mode', JSON.stringify({ rest: { rhythm: 'pomodoro' } }))
    // The app reads the setting again (written behind its back).
    await s.refreshData()
    await mainWindow.keyboard.press('ControlOrMeta+Shift+S')
    await expect(slayMode(mainWindow)).toBeVisible()
    await expect(meter(mainWindow)).toContainText('break in')
  })

  test.afterAll(async ({ electronApp, mainWindow }) => {
    await electronApp.evaluate(({ powerMonitor }) => {
      // The own property goes; the prototype's real one shows again.
      delete (powerMonitor as { getSystemIdleTime?: unknown }).getSystemIdleTime
    })
    await seed(mainWindow).setSetting('slay-mode', '{}')
  })

  test('a due break: the pill, Start, the break screen, ⏎ back to slaying', async ({
    mainWindow
  }) => {
    // Just opened: a whole Pomodoro to go.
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

    await mainWindow.getByTestId('slay-mode-break-start').click()
    await expect(screen(mainWindow)).toBeVisible()
    await expect(pill(mainWindow)).toHaveCount(0)
    await expect(mainWindow.getByTestId('slay-mode-break-time')).toHaveText(/^\d+:\d\d$/)

    await mainWindow.keyboard.press('Enter')
    await expect(screen(mainWindow)).toBeHidden()
    await expect(slayMode(mainWindow)).toBeVisible()
    // The break started the clock again: nothing due.
    await expect(meter(mainWindow)).toContainText('break in')
    await expect(pill(mainWindow)).toHaveCount(0)

    // Enter closes the screen immediately. The hub persists the end asynchronously.
    await expect
      .poll(async () => {
        const log = await mainWindow.evaluate(
          (s) => window.getTrpcVanillaClient().rest.log.list.query({ since: s }),
          since
        )
        return log.filter((e) => e.kind === 'break')
      })
      .toMatchObject([{ reason: 'clock', breakId: offered || null, end: expect.any(Number) }])
  })

  test('the meter leads to Settings › Rest', async ({ mainWindow }) => {
    await meter(mainWindow).click()
    await expect(mainWindow.getByTestId('slay-mode-rest-popover')).toBeVisible()
    await mainWindow.getByTestId('slay-mode-rest-popover').getByText('Rest settings').click()
    await expect(settingsView(mainWindow)).toBeVisible()
    await expect(mainWindow.getByTestId('rest-settings-page')).toBeVisible()
    await expect(mainWindow.getByTestId('rest-rhythm-pomodoro')).toHaveAttribute(
      'aria-checked',
      'true'
    )
    // Google Calendar: offered when the build carries a Google client, else "Not set up".
    const calendar = mainWindow.getByTestId('slay-mode-section-rest-calendar')
    await expect(calendar).toContainText(/Not set up|Not connected/)
    // No Google app in the build: an admin pastes the company's own (then removes it).
    if ((await calendar.textContent())?.includes('Not set up')) {
      await calendar.getByRole('button', { name: 'Calendar', exact: true }).click()
      const save = mainWindow.getByTestId('rest-google-app-save')
      await mainWindow.getByTestId('rest-google-app-id').fill('not-a-client-id')
      await mainWindow.getByTestId('rest-google-app-secret').fill('e2e-secret')
      await expect(save).toBeDisabled()
      await mainWindow.getByTestId('rest-google-app-id').fill('42-e2e.apps.googleusercontent.com')
      await save.click()
      await expect(mainWindow.getByTestId('rest-google-app-current')).toHaveText(
        '42-e2e.apps.googleusercontent.com'
      )
      await expect(mainWindow.getByTestId('rest-calendar-connect')).toBeVisible()
      await mainWindow.getByTestId('rest-google-app-remove').click()
      await expect(mainWindow.getByTestId('rest-google-app-id')).toBeVisible()
      await expect(mainWindow.getByTestId('rest-calendar-connect')).toHaveCount(0)
    }
    await closeSettingsView(mainWindow)
    await expect(slayMode(mainWindow)).toBeVisible()
  })

  test('the calendar: next meeting in the header, a rule, the Timeline lane', async ({
    mainWindow,
    electronApp
  }) => {
    const db = chatDb(electronApp)
    const now = Date.now()
    const MIN = 60_000
    // Opening Slay Mode starts the log even when this test runs on its own.
    await expect
      .poll(() =>
        mainWindow.evaluate(() => window.getTrpcVanillaClient().rest.log.list.query({ since: 0 }))
      )
      .not.toHaveLength(0)
    const [{ user_id: userId }] = await db.all<{ user_id: string | null }>(
      'SELECT user_id FROM rest_log ORDER BY start_at DESC LIMIT 1'
    )
    await db.run(
      `INSERT INTO calendar_accounts (id, user_id, provider, email, calendar_ids, status, synced_at, connected_at)
       VALUES ('e2e-cal', ?, 'google', 'me@example.com', '["me@example.com"]', 'ok', ?, ?)`,
      [userId, now, now]
    )
    const event = (id: string, title: string, start: number, end: number) =>
      db.run(
        `INSERT INTO calendar_events (account_id, calendar_id, id, title, start_at, end_at, type, color, attendees, response, free, all_day)
         VALUES ('e2e-cal', 'me@example.com', ?, ?, ?, ?, 'default', NULL, 3, 'accepted', 0, 0)`,
        [id, title, start, end]
      )
    await event('review', 'Design review', now + 8 * MIN, now + 38 * MIN)
    await event('lunch', 'Lunch', now - 40 * MIN, now - 20 * MIN)
    // Today's afternoon (Settings' preview): 15:00, or 17:00 when that is near now.
    const at = (h: number) => new Date(now).setHours(h, 0, 0, 0)
    const planning = Math.abs(at(15) - now) < 60 * MIN ? at(17) : at(15)
    await event('planning', 'Team planning', planning, planning + 30 * MIN)
    try {
      // A write to the log: the hub pushes the state again (with the calendar).
      await mainWindow.evaluate(
        (at) =>
          window.getTrpcVanillaClient().rest.log.open.mutate({
            id: `e2e-away-${at}`,
            kind: 'away',
            start: at - 2 * 24 * 3_600_000,
            end: at - 2 * 24 * 3_600_000 + 60_000
          }),
        now
      )
      const chip = mainWindow.getByTestId('slay-mode-next-event')
      await expect(chip).toContainText('Design review')
      await expect(chip).toContainText(/in [78] min/)
      await expect(chip).toHaveAttribute('data-kind', 'meeting')
      // Within the 10 warning minutes: lit, and said once.
      await expect(chip).toHaveAttribute('data-warn', 'true')
      await expect(mainWindow.getByText(/Design review in [78] min/)).toBeVisible()

      // The Timeline: the calendar's lane, Lunch a rest (the default rules).
      await mainWindow.getByTestId('slay-mode-toggle-timeline').click()
      // The completed event can fall on the previous day when the suite runs after midnight.
      await mainWindow.getByTestId('timeline-range').click()
      await mainWindow.getByTestId('timeline-range-24h').click()
      const lunch = mainWindow.getByTestId('timeline-calendar').getByTitle(/^Lunch ·/)
      await expect(lunch).toHaveAttribute('data-kind', 'rest')
      await mainWindow.getByTestId('slay-mode-toggle-timeline').click()

      // A rule: titles with "design" are Ignore — the header no longer names it.
      await chip.click()
      await expect(mainWindow.getByTestId('rest-settings-page')).toBeVisible()
      // The preview runs today's afternoon, with its events.
      await expect(mainWindow.getByTestId('rest-preview-title')).toHaveText('This afternoon')
      await expect(
        mainWindow.getByTestId('rest-preview-event').filter({ hasText: 'Team planning' })
      ).toHaveAttribute('data-kind', 'meeting')
      const rules = mainWindow.getByTestId('slay-mode-section-rest-calendar-rules')
      await rules.getByRole('button', { name: 'Calendar rules' }).click()
      await mainWindow.getByTestId('rest-rule-add').click()
      const form = mainWindow.getByTestId('rest-rule-form')
      await expect(mainWindow.getByTestId('rest-rule-save')).toBeDisabled()
      await form.getByTestId('rest-rule-value').fill('design')
      await mainWindow.getByTestId('rest-rule-save').click()
      const added = mainWindow.getByTestId('rest-rule-row').last()
      await expect(added).toContainText('title contains “design”')
      await expect(added.getByTestId('rest-rule-kind')).toHaveText('Ignore')
      await closeSettingsView(mainWindow)
      await expect(slayMode(mainWindow)).toBeVisible()
      // Design review is ignored now (the header may name a later event).
      await expect(chip.filter({ hasText: 'Design review' })).toHaveCount(0)
    } finally {
      await db.run("DELETE FROM calendar_events WHERE account_id = 'e2e-cal'")
      await db.run("DELETE FROM calendar_accounts WHERE id = 'e2e-cal'")
    }
  })
})
