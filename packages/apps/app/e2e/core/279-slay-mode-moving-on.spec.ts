/**
 * Slay Mode moving on (`slayModeStep`, `@slayzone/tabs-state`), in the app: three tasks
 * whose shell agents stopped and wait on you (Needs you: stopped, not acknowledged).
 * Acknowledge and Snooze deal with the task shown; "Move on after you reply" then shows
 * the next after the countdown (Stay holds it), at once, or not at all; the last one
 * dealt with leaves none (all slain, celebrated); the task alone fills the body. (Breaks: 291-slay-mode-rest.)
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
import { shortcutKey } from '../fixtures/shortcuts'
import { getMainSessionId, waitForPtySession } from '../fixtures/terminal'

const slayMode = (page: Page) => page.getByTestId('slay-mode')
const shownTaskId = (page: Page) => page.getByTestId('slay-mode-task').getAttribute('data-task-id')
const toast = (page: Page) => page.getByTestId('slay-mode-next-toast')
const value = (page: Page, stat: 'slain' | 'waiting' | 'done') =>
  page.getByTestId(`slay-mode-${stat}-value`)

/**
 * A key on Slay Mode's own control. A press in the task (its Snooze, the toast's Stay)
 * handed the task the keys: ⇧Esc takes them back first.
 */
async function press(page: Page, key: string): Promise<void> {
  if ((await slayMode(page).getAttribute('data-mode')) === 'task') {
    await page.keyboard.press('Shift+Escape')
    await expect(slayMode(page)).toHaveAttribute('data-mode', 'control')
  }
  await page.getByTestId('slay-mode-exit').focus()
  await page.keyboard.press(key)
}

/** A: Slay Mode asks before Acknowledge (294-slay-mode-confirm); ⏎ runs it. */
async function acknowledge(page: Page): Promise<void> {
  await press(page, 'a')
  await expect(page.getByTestId('slay-mode-confirm-ok')).toBeFocused()
  await page.keyboard.press('Enter')
  await expect(page.getByTestId('slay-mode-confirm')).toHaveCount(0)
}

async function setAdvance(page: Page, advance: 'instant' | 'countdown' | 'manual') {
  await page.getByTestId('slay-mode-menu').click()
  await page.getByTestId('slay-mode-advance-menu').click()
  await page.getByTestId(`slay-mode-advance-${advance}`).click()
  await expect(page.locator('[role="menu"]')).toHaveCount(0)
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

test.describe('Slay Mode moving on', () => {
  const ids: string[] = []

  test.beforeAll(async ({ mainWindow }) => {
    // Slay Mode is a labs feature; the flag is this device's, so set it before the reset.
    await enableSlayModeLab(mainWindow)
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
    await seed(mainWindow).setSetting('slay-mode', '{}')
  })

  test('Acknowledge slays the task; the next shows after the countdown', async ({ mainWindow }) => {
    await mainWindow.keyboard.press('ControlOrMeta+Shift+S')
    await expect(slayMode(mainWindow)).toBeVisible()
    await expect(value(mainWindow, 'waiting')).toHaveText('3')
    const first = await shownTaskId(mainWindow)
    expect(ids).toContain(first)

    await acknowledge(mainWindow)
    await expect(value(mainWindow, 'slain')).toHaveText('1')
    await expect(value(mainWindow, 'waiting')).toHaveText('2')
    await expect(toast(mainWindow)).toBeVisible()
    // Untouched, the countdown runs out and shows the next.
    await expect.poll(() => shownTaskId(mainWindow), { timeout: 10_000 }).not.toBe(first)
    await expect(toast(mainWindow)).toBeHidden()
  })

  test('Snooze, then Stay: the task stays shown until you move on', async ({ mainWindow }) => {
    const shown = await shownTaskId(mainWindow)
    await mainWindow.getByTestId('slay-mode-action-snooze').click()
    const input = mainWindow.getByTestId('snooze-input')
    await input.fill('in 2 days')
    await input.press('Enter')
    await expect(value(mainWindow, 'waiting')).toHaveText('1')
    // Put away for later: not slain.
    await expect(value(mainWindow, 'slain')).toHaveText('1')

    await expect(toast(mainWindow)).toBeVisible()
    await mainWindow.getByTestId('slay-mode-stay').click()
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
    await acknowledge(mainWindow)
    await expect(value(mainWindow, 'slain')).toHaveText('2')
    await expect.poll(() => shownTaskId(mainWindow)).not.toBe(shown)
    await expect(toast(mainWindow)).toBeHidden()
    await expect(value(mainWindow, 'waiting')).toHaveText('1')
  })

  test('Manually: the task dealt with stays shown', async ({ mainWindow }) => {
    await setAdvance(mainWindow, 'manual')
    const shown = await shownTaskId(mainWindow)
    await acknowledge(mainWindow)
    await expect(value(mainWindow, 'waiting')).toHaveText('0')
    await mainWindow.waitForTimeout(500)
    expect(await shownTaskId(mainWindow)).toBe(shown)
    await expect(toast(mainWindow)).toBeHidden()
    await expect(mainWindow.getByTestId('slay-mode-all-slain')).toBeHidden()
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

    await acknowledge(mainWindow)
    const allSlain = mainWindow.getByTestId('slay-mode-all-slain')
    await expect(allSlain).toBeVisible()
    await expect(toast(mainWindow)).toBeHidden()
    await expect(value(mainWindow, 'waiting')).toHaveText('0')
    // The moment itself: its celebration plays (one of the three, taking turns); no
    // agent runs, so the card says so.
    await expect(allSlain).toHaveAttribute('data-play', '')
    await expect(allSlain).toHaveAttribute('data-look', /^(burst|trophy|dawn)$/)
    await expect(mainWindow.getByTestId('slay-mode-victory-card')).toContainText(
      'No agents running'
    )
  })

  test('the task alone fills the body', async ({ mainWindow }) => {
    const s = seed(mainWindow)
    await s.updateTask({ id: ids[1], acknowledged: false })
    await s.refreshData()
    // Still open from the test before: the task waiting again shows.
    await expect(slayMode(mainWindow)).toBeVisible()
    await expect.poll(() => shownTaskId(mainWindow)).toBe(ids[1])

    for (const key of ['q', 'g', 'l']) {
      const pressed = await mainWindow
        .getByTestId(`slay-mode-toggle-${{ q: 'queue', g: 'agent', l: 'timeline' }[key]}`)
        .getAttribute('aria-pressed')
      if (pressed === 'true') await press(mainWindow, key)
    }
    const panel = mainWindow.locator('[data-panel-id^="slay-mode:"]')
    await expect(panel).toHaveCount(1)
    const body = await mainWindow.getByTestId('slay-mode-panels').boundingBox()
    const task = mainWindow.locator('[data-panel-id="slay-mode:task"]')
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

  test('O and ⌘⇧O open the task in its tab and leave Slay Mode', async ({ mainWindow }) => {
    const pane = (id: string) => mainWindow.locator(`[data-task-pane-id="${id}"]:not([inert])`)
    const shown = await shownTaskId(mainWindow)
    await press(mainWindow, 'o')
    await expect(slayMode(mainWindow)).toBeHidden()
    await expect(pane(shown!)).toBeVisible()

    await mainWindow.keyboard.press('ControlOrMeta+Shift+S')
    await expect(slayMode(mainWindow)).toBeVisible()
    await expect.poll(() => shownTaskId(mainWindow)).toBe(shown)
    await mainWindow.keyboard.press(shortcutKey('slay-mode-open-task'))
    await expect(slayMode(mainWindow)).toBeHidden()
    await expect(pane(shown!)).toBeVisible()
  })
})
