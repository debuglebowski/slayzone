/**
 * SuperSlay's history: the History panel (E) lists what you did, and Z / ⇧Z (⌘Z / ⇧⌘Z)
 * undo and redo your actions — the task's fields put back, the task shown again. A
 * cancelled snooze leaves nothing; a session ended shows below the next one's. Three
 * tasks whose shell agents stopped and wait on you; "Move on after you reply": At once.
 */
import type { Page } from '@playwright/test'
import {
  test,
  expect,
  seed,
  resetApp,
  enableSuperSlayLab,
  openTaskById,
  TEST_PROJECT_PATH
} from '../fixtures/electron'
import { getMainSessionId, waitForPtySession } from '../fixtures/terminal'

const superslay = (page: Page) => page.getByTestId('superslay')
const shownTaskId = (page: Page) => page.getByTestId('superslay-task').getAttribute('data-task-id')
const waiting = (page: Page) => page.getByTestId('superslay-waiting-value')
const getTask = (page: Page, id: string) =>
  page.evaluate((taskId) => window.getTrpcVanillaClient().task.get.query({ id: taskId }), id)
const current = (page: Page) => page.getByTestId('superslay-history-current')
const entries = (page: Page, kind: string) =>
  current(page).locator(`[data-testid="superslay-history-entry"][data-kind="${kind}"]`)

/** A key on SuperSlay's own control. */
const count = (page: Page, what: 'slain' | 'done') => page.getByTestId(`superslay-${what}-value`)

async function press(page: Page, key: string): Promise<void> {
  if ((await superslay(page).getAttribute('data-mode')) === 'task') {
    await page.keyboard.press('Shift+Escape')
    await expect(superslay(page)).toHaveAttribute('data-mode', 'control')
  }
  await page.getByTestId('superslay-exit').focus()
  await page.keyboard.press(key)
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

test.describe('SuperSlay history', () => {
  const ids: string[] = []

  test.beforeAll(async ({ mainWindow }) => {
    await enableSuperSlayLab(mainWindow)
    await resetApp(mainWindow)
    const s = seed(mainWindow)
    const project = await s.createProject({
      name: 'Slay History',
      color: '#22c55e',
      path: TEST_PROJECT_PATH
    })
    for (const title of ['Stopped A', 'Stopped B', 'Stopped C']) {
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
    await mainWindow.keyboard.press('ControlOrMeta+Shift+S')
    await expect(superslay(mainWindow)).toBeVisible()
    await mainWindow.getByTestId('superslay-menu').click()
    await mainWindow.getByTestId('superslay-advance-instant').click()
    await expect(mainWindow.getByRole('menu')).toBeHidden()
  })

  test.afterAll(async ({ mainWindow }) => {
    await seed(mainWindow).setSetting('superslay', '{}')
  })

  test('E shows the History panel', async ({ mainWindow }) => {
    await expect(mainWindow.getByTestId('superslay-history')).toHaveCount(0)
    await press(mainWindow, 'e')
    await expect(current(mainWindow)).toBeVisible()
    await expect(mainWindow.getByTestId('superslay-toggle-history')).toHaveAttribute(
      'aria-pressed',
      'true'
    )
    await expect(mainWindow.getByTestId('superslay-undo')).toBeDisabled()
  })

  test('Z undoes Acknowledge and shows the task again; ⇧Z redoes it', async ({ mainWindow }) => {
    const shown = (await shownTaskId(mainWindow))!
    await press(mainWindow, 'a')
    await expect(entries(mainWindow, 'acknowledge')).toHaveCount(1)
    await expect(waiting(mainWindow)).toHaveText('2')
    await expect.poll(() => shownTaskId(mainWindow)).not.toBe(shown)

    await expect(count(mainWindow, 'slain')).toHaveText('1')
    await press(mainWindow, 'z')
    await expect.poll(async () => (await getTask(mainWindow, shown))?.acknowledged).toBe(false)
    // Waiting on you again: no longer slain.
    await expect(count(mainWindow, 'slain')).toHaveText('0')
    await expect(entries(mainWindow, 'slain')).toHaveAttribute('data-undo', 'final')
    await expect(entries(mainWindow, 'acknowledge')).toHaveAttribute('data-undo', 'undone')
    await expect.poll(() => shownTaskId(mainWindow)).toBe(shown)
    await expect(waiting(mainWindow)).toHaveText('3')

    await press(mainWindow, 'Shift+Z')
    await expect.poll(async () => (await getTask(mainWindow, shown))?.acknowledged).toBe(true)
    await expect(entries(mainWindow, 'acknowledge')).not.toHaveAttribute('data-undo', /.+/)
    await expect(waiting(mainWindow)).toHaveText('2')
    await expect(count(mainWindow, 'slain')).toHaveText('1')
  })

  test('⌘Z undoes Done', async ({ mainWindow }) => {
    const shown = (await shownTaskId(mainWindow))!
    await press(mainWindow, 'd')
    await expect.poll(async () => (await getTask(mainWindow, shown))?.status).toBe('done')
    await expect(entries(mainWindow, 'done')).toHaveCount(1)
    await expect(count(mainWindow, 'done')).toHaveText('1')
    await press(mainWindow, 'ControlOrMeta+z')
    await expect.poll(async () => (await getTask(mainWindow, shown))?.status).toBe('in_progress')
    await expect(entries(mainWindow, 'done')).toHaveAttribute('data-undo', 'undone')
    await expect(count(mainWindow, 'done')).toHaveText('0')
    await expect.poll(() => shownTaskId(mainWindow)).toBe(shown)
  })

  test('a cancelled snooze leaves nothing in the history', async ({ mainWindow }) => {
    await press(mainWindow, 'h')
    await expect(mainWindow.getByTestId('snooze-input')).toBeVisible()
    await mainWindow.keyboard.press('Escape')
    await expect(mainWindow.getByTestId('snooze-input')).toHaveCount(0)
    await expect(entries(mainWindow, 'snooze')).toHaveCount(0)
  })

  test('a session ended shows below the next, its entries kept', async ({ mainWindow }) => {
    await press(mainWindow, 'Escape')
    await expect(superslay(mainWindow)).toHaveCount(0)
    await mainWindow.keyboard.press('ControlOrMeta+Shift+S')
    await expect(superslay(mainWindow)).toBeVisible()
    await expect(entries(mainWindow, 'acknowledge')).toHaveCount(0)
    const past = mainWindow.getByTestId('superslay-history-session').first()
    await expect(past).toBeVisible()
    await expect(past.getByTestId('superslay-history-entry')).toHaveCount(0)
    await past.getByTestId('superslay-history-session-header').click()
    await expect(
      past.locator('[data-testid="superslay-history-entry"][data-kind="acknowledge"]')
    ).toHaveCount(1)
    await expect(
      past.locator('[data-testid="superslay-history-entry"][data-kind="done"]')
    ).toHaveAttribute('data-undo', 'undone')
    // Undo reaches only the session running now.
    await expect(mainWindow.getByTestId('superslay-undo')).toBeDisabled()
  })
})
