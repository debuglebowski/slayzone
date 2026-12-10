/**
 * SuperSlay moving on (`superSlayStep`, `@slayzone/tabs-state`), in the app: three tasks
 * whose shell agents stopped and wait on you (Needs you: stopped, not acknowledged).
 * Acknowledge and Snooze deal with the task shown; "Move on after you reply" then shows
 * the next after the countdown (Stay holds it), at once, or not at all; the last one
 * dealt with leaves none. The session's time running out asks or ends; the task alone
 * fills the body.
 */
import type { Page } from '@playwright/test'
import {
  test,
  expect,
  seed,
  resetApp,
  enableSuperSlayLab,
  openTaskById,
  closeSettingsView,
  settingsView,
  TEST_PROJECT_PATH,
  cliRoot,
  cliEnv
} from '../fixtures/electron'
import { shortcutKey } from '../fixtures/shortcuts'
import { getMainSessionId, waitForPtySession } from '../fixtures/terminal'

const superslay = (page: Page) => page.getByTestId('superslay')
const shownTaskId = (page: Page) => page.getByTestId('superslay-task').getAttribute('data-task-id')
const toast = (page: Page) => page.getByTestId('superslay-next-toast')
const value = (page: Page, stat: 'slain' | 'waiting' | 'done') =>
  page.getByTestId(`superslay-${stat}-value`)

/**
 * A key on SuperSlay's own control. A press in the task (its Snooze, the toast's Stay)
 * handed the task the keys: ⌃Esc takes them back first.
 */
async function press(page: Page, key: string): Promise<void> {
  if ((await superslay(page).getAttribute('data-mode')) === 'task') {
    await page.keyboard.press('Control+Escape')
    await expect(superslay(page)).toHaveAttribute('data-mode', 'control')
  }
  await page.getByTestId('superslay-exit').focus()
  await page.keyboard.press(key)
}

async function setAdvance(page: Page, advance: 'instant' | 'countdown' | 'manual') {
  await page.getByTestId('superslay-menu').click()
  await page.getByTestId(`superslay-advance-${advance}`).click()
  await expect(page.getByRole('menu')).toBeHidden()
}

/** Move the session's start back: its time is up. */
async function timeUp(page: Page): Promise<void> {
  await page.evaluate(() => {
    const store = (
      window as unknown as {
        __slayzone_superSlayStore: {
          set: (p: (s: { session: { startedAt: number } | null }) => unknown) => void
        }
      }
    ).__slayzone_superSlayStore
    store.set((s) => ({
      session: s.session && { ...s.session, startedAt: s.session.startedAt - 3 * 60 * 60_000 }
    }))
  })
}

/** Start the session `ms` ago. */
async function startedAgo(page: Page, ms: number): Promise<void> {
  await page.evaluate((ago) => {
    const store = (
      window as unknown as {
        __slayzone_superSlayStore: {
          set: (p: (s: { session: { startedAt: number } | null }) => unknown) => void
        }
      }
    ).__slayzone_superSlayStore
    store.set((s) => ({
      session: s.session && { ...s.session, startedAt: Date.now() - ago, extendedMs: 0 }
    }))
  }, ms)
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

test.describe('SuperSlay moving on', () => {
  const ids: string[] = []

  test.beforeAll(async ({ mainWindow }) => {
    // SuperSlay is a labs feature; the flag is this device's, so set it before the reset.
    await enableSuperSlayLab(mainWindow)
    await resetApp(mainWindow)
    const s = seed(mainWindow)
    const project = await s.createProject({
      name: 'Slay Moves',
      color: '#f97316',
      path: TEST_PROJECT_PATH
    })
    for (const title of ['Stopped A', 'Stopped B', 'Stopped C']) {
      // A plain shell: its main session settles at `idle` (a stopped agent).
      const t = await s.createTask({
        projectId: project.id,
        title,
        status: 'in_progress',
        agentId: 'terminal'
      })
      await s.updateTask({ id: t.id, acknowledged: false })
      ids.push(t.id)
    }
    await s.refreshData()
    for (const id of ids) {
      await openTaskById(mainWindow, id)
      await waitForPtySession(mainWindow, getMainSessionId(id))
      await expect.poll(() => mainState(mainWindow, id)).toBe('idle')
    }
  })

  test.afterAll(async ({ mainWindow }) => {
    await seed(mainWindow).setSetting('superslay', '{}')
  })

  test('Acknowledge slays the task; the next shows after the countdown', async ({ mainWindow }) => {
    await mainWindow.keyboard.press('ControlOrMeta+Shift+S')
    await expect(superslay(mainWindow)).toBeVisible()
    await expect(value(mainWindow, 'waiting')).toHaveText('3')
    const first = await shownTaskId(mainWindow)
    expect(ids).toContain(first)

    await press(mainWindow, 'a')
    await expect(value(mainWindow, 'slain')).toHaveText('1')
    await expect(value(mainWindow, 'waiting')).toHaveText('2')
    await expect(toast(mainWindow)).toBeVisible()
    // Untouched, the countdown runs out and shows the next.
    await expect.poll(() => shownTaskId(mainWindow), { timeout: 10_000 }).not.toBe(first)
    await expect(toast(mainWindow)).toBeHidden()
  })

  test('Snooze, then Stay: the task stays shown until you move on', async ({ mainWindow }) => {
    const shown = await shownTaskId(mainWindow)
    await mainWindow.getByTestId('superslay-task').getByTestId('snooze').click()
    const input = mainWindow.getByTestId('snooze-input')
    await input.fill('in 2 days')
    await input.press('Enter')
    await expect(value(mainWindow, 'waiting')).toHaveText('1')
    // Put away for later: not slain.
    await expect(value(mainWindow, 'slain')).toHaveText('1')

    await expect(toast(mainWindow)).toBeVisible()
    await mainWindow.getByTestId('superslay-stay').click()
    await expect(toast(mainWindow)).toBeHidden()
    // Past the countdown's 3 s: still here.
    await mainWindow.waitForTimeout(3_500)
    expect(await shownTaskId(mainWindow)).toBe(shown)

    await press(mainWindow, 'j')
    await expect.poll(() => shownTaskId(mainWindow)).not.toBe(shown)
    await seed(mainWindow).updateTask({ id: shown!, snoozedUntil: null })
    await seed(mainWindow).refreshData()
    await expect(value(mainWindow, 'waiting')).toHaveText('2')
  })

  test('At once: the next shows as soon as the task is dealt with', async ({ mainWindow }) => {
    await setAdvance(mainWindow, 'instant')
    const shown = await shownTaskId(mainWindow)
    await press(mainWindow, 'a')
    await expect(value(mainWindow, 'slain')).toHaveText('2')
    await expect.poll(() => shownTaskId(mainWindow)).not.toBe(shown)
    await expect(toast(mainWindow)).toBeHidden()
    await expect(value(mainWindow, 'waiting')).toHaveText('1')
  })

  test('Manually: the task dealt with stays shown', async ({ mainWindow }) => {
    await setAdvance(mainWindow, 'manual')
    const shown = await shownTaskId(mainWindow)
    await press(mainWindow, 'a')
    await expect(value(mainWindow, 'waiting')).toHaveText('0')
    await mainWindow.waitForTimeout(500)
    expect(await shownTaskId(mainWindow)).toBe(shown)
    await expect(toast(mainWindow)).toBeHidden()
    await expect(mainWindow.getByTestId('superslay-all-slain')).toBeHidden()
  })

  test('the last one dealt with leaves none: all slain', async ({ mainWindow }) => {
    await setAdvance(mainWindow, 'countdown')
    // One waits again.
    const back = ids[0]
    await seed(mainWindow).updateTask({ id: back, acknowledged: false })
    await seed(mainWindow).refreshData()
    await expect(value(mainWindow, 'waiting')).toHaveText('1')
    await press(mainWindow, 'j')
    await expect.poll(() => shownTaskId(mainWindow)).toBe(back)

    await press(mainWindow, 'a')
    await expect(mainWindow.getByTestId('superslay-all-slain')).toBeVisible()
    await expect(toast(mainWindow)).toBeHidden()
    await expect(value(mainWindow, 'waiting')).toHaveText('0')
  })

  test('time up: Session over asks, Keep going goes on; End the session closes', async ({
    mainWindow
  }) => {
    await timeUp(mainWindow)
    const card = mainWindow.getByTestId('superslay-session-over')
    await expect(card).toBeVisible()
    await expect(mainWindow.getByTestId('superslay-time-left')).toContainText('time’s up')
    await mainWindow.getByTestId('superslay-keep-going').click()
    // A second session length added, from the start moved 3 h back: up again at once.
    await expect(card).toBeVisible()
    await mainWindow.getByTestId('superslay-end-session').click()
    await expect(superslay(mainWindow)).toBeHidden()

    // A new session: its own clock.
    await mainWindow.keyboard.press('ControlOrMeta+Shift+S')
    await expect(superslay(mainWindow)).toBeVisible()
    await expect(card).toBeHidden()
    // Just the time, no "left".
    await expect(mainWindow.getByTestId('superslay-time-left')).toHaveText(/^\d+:\d\d$/)

    // Keep going, from just past the end: time left again.
    await mainWindow.evaluate(() => {
      const store = (
        window as unknown as {
          __slayzone_superSlayStore: {
            set: (p: (s: { session: { startedAt: number } | null }) => unknown) => void
          }
        }
      ).__slayzone_superSlayStore
      store.set((s) => ({
        session: s.session && { ...s.session, startedAt: Date.now() - 25 * 60_000 - 1_000 }
      }))
    })
    await expect(card).toBeVisible()
    await mainWindow.getByTestId('superslay-keep-going').click()
    await expect(card).toBeHidden()
    await expect(mainWindow.getByTestId('superslay-time-left')).toHaveText(/^\d+:\d\d$/)

    // When time is up: End the session — SuperSlay closes itself.
    await mainWindow.getByTestId('superslay-menu').click()
    await mainWindow.getByTestId('superslay-settings').click()
    await expect(settingsView(mainWindow)).toBeVisible()
    // The Session section starts folded.
    const session = mainWindow.getByTestId('superslay-section-session')
    if ((await session.getAttribute('data-open')) !== 'true')
      await session.locator('button[aria-expanded]').first().click()
    await mainWindow.getByTestId('superslay-settings-when-up').click()
    await mainWindow.getByRole('option', { name: 'End the session' }).click()
    await expect(mainWindow.getByTestId('superslay-settings-when-up')).toContainText(
      'End the session'
    )
    await closeSettingsView(mainWindow)
    await expect(superslay(mainWindow)).toBeVisible()
    await timeUp(mainWindow)
    await expect(superslay(mainWindow)).toBeHidden()
  })

  test('the task alone fills the body', async ({ mainWindow }) => {
    const s = seed(mainWindow)
    await s.updateTask({ id: ids[1], acknowledged: false })
    await s.refreshData()
    await mainWindow.keyboard.press('ControlOrMeta+Shift+S')
    await expect(superslay(mainWindow)).toBeVisible()
    await expect.poll(() => shownTaskId(mainWindow)).toBe(ids[1])

    for (const key of ['q', 'g', 'l']) {
      const pressed = await mainWindow
        .getByTestId(`superslay-toggle-${{ q: 'queue', g: 'agent', l: 'timeline' }[key]}`)
        .getAttribute('aria-pressed')
      if (pressed === 'true') await press(mainWindow, key)
    }
    const panel = mainWindow.locator('[data-panel-id^="superslay:"]')
    await expect(panel).toHaveCount(1)
    const body = await mainWindow.getByTestId('superslay-panels').boundingBox()
    const task = mainWindow.locator('[data-panel-id="superslay:task"]')
    // The body's 16 px padding either side; nothing else (once the panels' move settled).
    await expect
      .poll(async () => Math.round((await task.boundingBox())!.width))
      .toBe(Math.round(body!.width - 32))
  })

  test('a snooze running out brings the task back by itself', async ({ mainWindow }) => {
    await expect(value(mainWindow, 'waiting')).toHaveText('1')
    const s = seed(mainWindow)
    await s.updateTask({ id: ids[1], snoozedUntil: new Date(Date.now() + 3_000).toISOString() })
    await s.refreshData()
    await expect(value(mainWindow, 'waiting')).toHaveText('0')
    await expect(value(mainWindow, 'waiting')).toHaveText('1', { timeout: 15_000 })
  })

  test('O and ⌘O open the task in its tab and leave SuperSlay', async ({ mainWindow }) => {
    const pane = (id: string) => mainWindow.locator(`[data-task-pane-id="${id}"]:not([inert])`)
    const shown = await shownTaskId(mainWindow)
    await press(mainWindow, 'o')
    await expect(superslay(mainWindow)).toBeHidden()
    await expect(pane(shown!)).toBeVisible()

    await mainWindow.keyboard.press('ControlOrMeta+Shift+S')
    await expect(superslay(mainWindow)).toBeVisible()
    await expect.poll(() => shownTaskId(mainWindow)).toBe(shown)
    await mainWindow.keyboard.press(shortcutKey('superslay-open-task'))
    await expect(superslay(mainWindow)).toBeHidden()
    await expect(pane(shown!)).toBeVisible()
  })

  test("the Timeline's Answer shows the asking task", async ({ mainWindow, electronApp }) => {
    // An open ask (`slay report ask`): the task waits on you for it.
    const asking = ids[2]
    const hub = cliEnv(await cliRoot(electronApp)).SLAYZONE_HUB_ADDRESS!
    const res = await fetch(`http://${hub}/api/tasks/${asking}/reports`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-slayzone-caller': 'agent' },
      body: JSON.stringify({
        type: 'ask',
        text: 'Go on?',
        author: { type: 'agent', id: 'claude-code' }
      })
    })
    expect(res.status).toBe(200)

    await mainWindow.keyboard.press('ControlOrMeta+Shift+S')
    await expect(superslay(mainWindow)).toBeVisible()
    await expect(value(mainWindow, 'waiting')).toHaveText('2')
    if (
      (await mainWindow.getByTestId('superslay-toggle-timeline').getAttribute('aria-pressed')) !==
      'true'
    )
      await press(mainWindow, 'l')
    await expect(mainWindow.locator('[data-panel-id="superslay:timeline"]')).toBeVisible()
    await press(mainWindow, 'j')
    await expect.poll(() => shownTaskId(mainWindow)).not.toBe(asking)

    await mainWindow
      .locator(`[data-testid="timeline-lane"][data-task-id="${asking}"]`)
      .getByTestId('timeline-answer')
      .click()
    await expect.poll(() => shownTaskId(mainWindow)).toBe(asking)
    await expect(superslay(mainWindow)).toBeVisible()
  })

  test('the clock sets the session length, counted from the start', async ({ mainWindow }) => {
    await expect(superslay(mainWindow)).toBeVisible()
    await startedAgo(mainWindow, 20 * 60_000)
    const clock = mainWindow.getByTestId('superslay-session-length')
    const left = mainWindow.getByTestId('superslay-time-left-value')
    const pick = async (minutes: number) => {
      await clock.click()
      await mainWindow.getByTestId(`superslay-length-${minutes}`).click()
      await expect(mainWindow.getByRole('menu')).toBeHidden()
    }

    // 25 min, 20 gone: 5 left. 15 min would be over already.
    await expect(left).toHaveText(/^(4:\d\d|5:00)$/)
    await clock.click()
    await expect(mainWindow.getByTestId('superslay-length-25')).toHaveAttribute(
      'aria-checked',
      'true'
    )
    await expect(mainWindow.getByTestId('superslay-length-15')).toContainText('up now')
    await expect(mainWindow.getByTestId('superslay-length-50')).not.toContainText('up now')
    await mainWindow.keyboard.press('Escape')
    await expect(mainWindow.getByRole('menu')).toBeHidden()
    await expect(superslay(mainWindow)).toBeVisible()

    // No limit: no countdown, the clock says so.
    await pick(0)
    await expect(mainWindow.getByTestId('superslay-time-left')).toBeHidden()
    await expect(clock).toContainText('No limit')

    // 50 min, still from the session's start: 30 left.
    await pick(50)
    await expect(left).toHaveText(/^(29:\d\d|30:00)$/)

    // The setting itself: Settings › SuperSlay shows it.
    await mainWindow.getByTestId('superslay-menu').click()
    await mainWindow.getByTestId('superslay-settings').click()
    await expect(settingsView(mainWindow)).toBeVisible()
    const section = mainWindow.getByTestId('superslay-section-session')
    if ((await section.getAttribute('data-open')) !== 'true')
      await section.locator('button[aria-expanded]').first().click()
    await expect(mainWindow.getByTestId('superslay-settings-length')).toContainText('50 min')
    await closeSettingsView(mainWindow)
    await expect(superslay(mainWindow)).toBeVisible()

    // A length already over ends the time at once (When time is up: End, set above).
    await pick(15)
    await expect(superslay(mainWindow)).toBeHidden()
  })
})
