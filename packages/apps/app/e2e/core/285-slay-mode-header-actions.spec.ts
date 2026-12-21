/**
 * Slay Mode's task actions, in its header: Back to Todo (A), Snooze (H), Blocked (B) and
 * Done (D) act on the task shown (the default header buttons; Not now's is hidden); the
 * task's page, held by Slay Mode, shows no Back to Todo or Snooze of its own. Four tasks
 * In progress whose shell agents stopped and wait on you (Needs you, by the Needs you
 * rules); "Move on after you reply" is At once.
 */
import type { Locator, Page } from '@playwright/test'
import {
  test,
  expect,
  seed,
  resetApp,
  enableSlayModeLab,
  openTaskById,
  TEST_PROJECT_PATH
} from '../fixtures/electron'
import { getMainSessionId, waitForPtySession } from '../fixtures/terminal'

/** Unfolds a Queue panel group (Snoozed, Blocked) unless it is open already. */
async function unfold(group: Locator): Promise<void> {
  const header = group.getByRole('button').first()
  if ((await header.getAttribute('aria-expanded')) === 'false') await header.click()
  await expect(header).toHaveAttribute('aria-expanded', 'true')
}

const slayMode = (page: Page) => page.getByTestId('slay-mode')
const shownTaskId = (page: Page) => page.getByTestId('slay-mode-task').getAttribute('data-task-id')
const value = (page: Page, stat: 'slain' | 'waiting' | 'done') =>
  page.getByTestId(`slay-mode-${stat}-value`)
const action = (page: Page, name: 'back-to-todo' | 'snooze' | 'blocked' | 'done' | 'not-now') =>
  page.getByTestId(`slay-mode-action-${name}`)
const getTask = (page: Page, id: string) =>
  page.evaluate((taskId) => window.getTrpcVanillaClient().task.get.query({ id: taskId }), id)

/** A key on Slay Mode's own control. */
async function press(page: Page, key: string): Promise<void> {
  if ((await slayMode(page).getAttribute('data-mode')) === 'task') {
    await page.keyboard.press('Shift+Escape')
    await expect(slayMode(page)).toHaveAttribute('data-mode', 'control')
  }
  await page.getByTestId('slay-mode-exit').focus()
  await page.keyboard.press(key)
}

/** The task has a tab in the tab bar. */
const hasTab = (page: Page, taskId: string) =>
  page.evaluate(
    (id) =>
      (
        window as unknown as {
          __slayzone_tabStore: {
            getState: () => { tabs: Array<{ type: string; taskId?: string }> }
          }
        }
      ).__slayzone_tabStore
        .getState()
        .tabs.some((t) => t.type === 'task' && t.taskId === id),
    taskId
  )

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

/** Slay Mode asks before Back to Todo and Done (294-slay-mode-confirm): ⏎ runs it. */
async function confirmAction(page: Page): Promise<void> {
  await expect(page.getByTestId('slay-mode-confirm-ok')).toBeFocused()
  await page.keyboard.press('Enter')
  await expect(page.getByTestId('slay-mode-confirm')).toHaveCount(0)
}

test.describe('Slay Mode header actions', () => {
  const ids: string[] = []

  test.beforeAll(async ({ mainWindow }) => {
    await enableSlayModeLab(mainWindow)
    await resetApp(mainWindow)
    const s = seed(mainWindow)
    const project = await s.createProject({
      name: 'Slay Actions',
      color: '#22c55e',
      path: TEST_PROJECT_PATH
    })
    for (const title of ['Stopped A', 'Stopped B', 'Stopped C', 'Stopped D']) {
      const t = await s.createTask({
        projectId: project.id,
        title,
        status: 'in_progress',
        agentId: 'terminal'
      })
      ids.push(t.id)
    }
    await s.refreshData()
    for (const id of ids) {
      await openTaskById(mainWindow, id)
      await waitForPtySession(mainWindow, getMainSessionId(id))
      await expect.poll(() => mainState(mainWindow, id)).toBe('idle')
    }
    await mainWindow.keyboard.press('ControlOrMeta+Shift+S')
    await expect(slayMode(mainWindow)).toBeVisible()
    await mainWindow.getByTestId('slay-mode-menu').click()
    await mainWindow.getByTestId('slay-mode-advance-menu').click()
    await mainWindow.getByTestId('slay-mode-advance-instant').click()
    await expect(mainWindow.locator('[role="menu"]')).toHaveCount(0)
  })

  test.afterAll(async ({ mainWindow }) => {
    await seed(mainWindow).setSetting('slay-mode', '{}')
  })

  test('the header holds the actions; the task page shows none of its own', async ({
    mainWindow
  }) => {
    await expect(value(mainWindow, 'waiting')).toHaveText('4')
    for (const name of ['back-to-todo', 'snooze', 'blocked', 'done'] as const)
      await expect(action(mainWindow, name)).toBeEnabled()
    // Back to Todo names the column it moves the task to.
    await expect(action(mainWindow, 'back-to-todo')).toHaveAccessibleName('Back to Todo')
    // Not now has a key (N), no button by default.
    await expect(action(mainWindow, 'not-now')).toHaveCount(0)
    const task = mainWindow.getByTestId('slay-mode-task')
    await expect(task.getByTestId('back-to-todo')).toHaveCount(0)
    await expect(task.getByTestId('snooze')).toHaveCount(0)
  })

  test('Back to Todo in the header slays the task: it moves to Todo', async ({ mainWindow }) => {
    const shown = (await shownTaskId(mainWindow))!
    await action(mainWindow, 'back-to-todo').click()
    await confirmAction(mainWindow)
    await expect.poll(async () => (await getTask(mainWindow, shown))?.status).toBe('todo')
    await expect(value(mainWindow, 'slain')).toHaveText('1')
    await expect(value(mainWindow, 'waiting')).toHaveText('3')
    await expect.poll(() => shownTaskId(mainWindow)).not.toBe(shown)
  })

  test('B opens Blocked; a reason, Enter marks the task blocked and moves on', async ({
    mainWindow
  }) => {
    const shown = (await shownTaskId(mainWindow))!
    await expect(action(mainWindow, 'blocked')).toHaveAttribute('aria-pressed', 'false')
    await press(mainWindow, 'b')
    await expect(mainWindow.getByTestId('blocked-search')).toBeFocused()
    await mainWindow.keyboard.press('ControlOrMeta+2')
    await expect(mainWindow.getByTestId('blocked-mode-reason')).toHaveAttribute(
      'aria-checked',
      'true'
    )
    await expect(mainWindow.getByTestId('blocked-comment')).toBeFocused()
    await mainWindow.keyboard.press('Enter')
    await expect.poll(async () => (await getTask(mainWindow, shown))?.is_blocked).toBe(true)
    await expect(value(mainWindow, 'slain')).toHaveText('2')
    await expect(value(mainWindow, 'waiting')).toHaveText('2')
    await expect.poll(() => shownTaskId(mainWindow)).not.toBe(shown)
    // Out of the queue, into the Queue panel's Blocked group (folded at first).
    const blocked = mainWindow.getByTestId('slay-mode-queue-blocked')
    await expect(blocked.getByTestId(`slay-mode-queue-row-${shown}`)).toBeHidden()
    await unfold(blocked)
    await expect(blocked.getByTestId(`slay-mode-queue-row-${shown}`)).toBeVisible()
  })

  test('D marks the task done, closes its tab and moves on', async ({ mainWindow }) => {
    const shown = (await shownTaskId(mainWindow))!
    expect(await hasTab(mainWindow, shown)).toBe(true)
    await press(mainWindow, 'd')
    await confirmAction(mainWindow)
    await expect.poll(async () => (await getTask(mainWindow, shown))?.status).toBe('done')
    // As every "mark done" does (`completeTasksOp`): the tab closes.
    await expect.poll(() => hasTab(mainWindow, shown)).toBe(false)
    await expect(value(mainWindow, 'done')).toHaveText('1')
    await expect(value(mainWindow, 'waiting')).toHaveText('1')
    await expect.poll(() => shownTaskId(mainWindow)).not.toBe(shown)
  })

  test('Snooze in the header opens the snooze dialog', async ({ mainWindow }) => {
    const shown = (await shownTaskId(mainWindow))!
    await action(mainWindow, 'snooze').click()
    const input = mainWindow.getByTestId('snooze-input')
    await input.fill('in 150 minutes')
    await input.press('Enter')
    await expect(value(mainWindow, 'waiting')).toHaveText('0')
    // Out of the queue, into the Queue panel's Snoozed group, with when it wakes.
    const snoozed = mainWindow.getByTestId('slay-mode-queue-snoozed')
    await unfold(snoozed)
    const row = snoozed.getByTestId(`slay-mode-queue-row-${shown}`)
    await expect(row.getByTestId('slay-mode-queue-row-wait')).toHaveText('2h')
    await expect(row.getByTestId('slay-mode-queue-row-wait')).toHaveAttribute(
      'aria-label',
      /^Snoozed until /
    )
    await expect(mainWindow.getByTestId('slay-mode-all-slain')).toBeVisible()
    // Nothing shown: no actions.
    await expect(action(mainWindow, 'done')).toHaveCount(0)

    // Right-click → Unsnooze: back in the queue at once, out of Snoozed.
    await row.click({ button: 'right' })
    await mainWindow.getByTestId('slay-mode-queue-row-unsnooze').click()
    await expect.poll(async () => (await getTask(mainWindow, shown))?.snoozed_until).toBeNull()
    await expect(value(mainWindow, 'waiting')).toHaveText('1')
    await expect(snoozed).toBeHidden()
  })
})
