/**
 * Slay Mode's history: the History panel (E) lists what you did, and Z / ⇧Z (⌘Z / ⇧⌘Z)
 * undo and redo your actions — the task's fields put back, the task shown again. A
 * cancelled snooze leaves nothing; a session ended shows below the next one's. Three
 * tasks In progress whose shell agents stopped and wait on you (the Needs you rules);
 * "Move on after you reply": At once.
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
import { getMainSessionId, waitForPtySession } from '../fixtures/terminal'

const slayMode = (page: Page) => page.getByTestId('slay-mode')
const shownTaskId = (page: Page) => page.getByTestId('slay-mode-task').getAttribute('data-task-id')
const waiting = (page: Page) => page.getByTestId('slay-mode-waiting-value')
const getTask = (page: Page, id: string) =>
  page.evaluate((taskId) => window.getTrpcVanillaClient().task.get.query({ id: taskId }), id)
const current = (page: Page) => page.getByTestId('slay-mode-history-current')
const entries = (page: Page, kind: string) =>
  current(page).locator(`[data-testid="slay-mode-history-entry"][data-kind="${kind}"]`)

/** A key on Slay Mode's own control. */
const count = (page: Page, what: 'slain' | 'done') => page.getByTestId(`slay-mode-${what}-value`)

async function press(page: Page, key: string): Promise<void> {
  if ((await slayMode(page).getAttribute('data-mode')) === 'task') {
    await page.keyboard.press('Shift+Escape')
    await expect(slayMode(page)).toHaveAttribute('data-mode', 'control')
  }
  await page.getByTestId('slay-mode-exit').focus()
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

/** Slay Mode asks before Back to Todo and Done (294-slay-mode-confirm): ⏎ runs it. */
async function confirmAction(page: Page): Promise<void> {
  await expect(page.getByTestId('slay-mode-confirm-ok')).toBeFocused()
  await page.keyboard.press('Enter')
  await expect(page.getByTestId('slay-mode-confirm')).toHaveCount(0)
}

test.describe('Slay Mode history', () => {
  const ids: string[] = []
  let projectId = ''

  test.beforeAll(async ({ mainWindow }) => {
    await enableSlayModeLab(mainWindow)
    await resetApp(mainWindow)
    const s = seed(mainWindow)
    const project = await s.createProject({
      name: 'Slay History',
      color: '#22c55e',
      path: TEST_PROJECT_PATH
    })
    projectId = project.id
    for (const title of ['Stopped A', 'Stopped B', 'Stopped C']) {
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

  test('E shows the History panel', async ({ mainWindow }) => {
    await expect(mainWindow.getByTestId('slay-mode-history')).toHaveCount(0)
    await press(mainWindow, 'e')
    await expect(current(mainWindow)).toBeVisible()
    await expect(mainWindow.getByTestId('slay-mode-toggle-history')).toHaveAttribute(
      'aria-pressed',
      'true'
    )
    await expect(mainWindow.getByTestId('slay-mode-undo')).toBeDisabled()
  })

  test('Z undoes Back to Todo and shows the task again; ⇧Z redoes it', async ({ mainWindow }) => {
    const shown = (await shownTaskId(mainWindow))!
    await press(mainWindow, 'a')
    await confirmAction(mainWindow)
    await expect.poll(async () => (await getTask(mainWindow, shown))?.status).toBe('todo')
    await expect(entries(mainWindow, 'back-to-todo')).toHaveCount(1)
    await expect(waiting(mainWindow)).toHaveText('2')
    await expect.poll(() => shownTaskId(mainWindow)).not.toBe(shown)

    await expect(count(mainWindow, 'slain')).toHaveText('1')
    await press(mainWindow, 'z')
    await expect.poll(async () => (await getTask(mainWindow, shown))?.status).toBe('in_progress')
    // Waiting on you again: no longer slain.
    await expect(count(mainWindow, 'slain')).toHaveText('0')
    await expect(entries(mainWindow, 'slain')).toHaveAttribute('data-undo', 'final')
    await expect(entries(mainWindow, 'back-to-todo')).toHaveAttribute('data-undo', 'undone')
    await expect.poll(() => shownTaskId(mainWindow)).toBe(shown)
    await expect(waiting(mainWindow)).toHaveText('3')

    await press(mainWindow, 'Shift+Z')
    await expect.poll(async () => (await getTask(mainWindow, shown))?.status).toBe('todo')
    await expect(entries(mainWindow, 'back-to-todo')).not.toHaveAttribute('data-undo', /.+/)
    await expect(waiting(mainWindow)).toHaveText('2')
    await expect(count(mainWindow, 'slain')).toHaveText('1')
    // The redo moves on, as Back to Todo did.
    await expect.poll(() => shownTaskId(mainWindow)).not.toBe(shown)
    // In progress again (elsewhere): it waits on you for the tests below.
    await seed(mainWindow).updateTask({ id: shown, status: 'in_progress' })
    await expect(waiting(mainWindow)).toHaveText('3')
  })

  test('⌘Z undoes Done', async ({ mainWindow }) => {
    const shown = (await shownTaskId(mainWindow))!
    await press(mainWindow, 'd')
    await confirmAction(mainWindow)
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

  test('Z undoes Snooze', async ({ mainWindow }) => {
    const shown = (await shownTaskId(mainWindow))!
    await press(mainWindow, 'h')
    const input = mainWindow.getByTestId('snooze-input')
    await input.fill('in 2 days')
    await input.press('Enter')
    await expect.poll(async () => (await getTask(mainWindow, shown))?.snoozed_until).toBeTruthy()
    await expect(entries(mainWindow, 'snooze')).toHaveCount(1)
    await press(mainWindow, 'z')
    await expect.poll(async () => (await getTask(mainWindow, shown))?.snoozed_until).toBeNull()
    await expect(entries(mainWindow, 'snooze')).toHaveAttribute('data-undo', 'undone')
    await expect.poll(() => shownTaskId(mainWindow)).toBe(shown)
    await expect(waiting(mainWindow)).toHaveText('3')
  })

  test('Z undoes Blocked', async ({ mainWindow }) => {
    const shown = (await shownTaskId(mainWindow))!
    await press(mainWindow, 'b')
    await mainWindow.getByTestId('blocked-mode-reason').click()
    await mainWindow.getByTestId('blocked-comment').fill('needs sign-off')
    await mainWindow.getByTestId('blocked-submit').click()
    await expect(mainWindow.getByTestId('blocked-dialog')).toBeHidden()
    await expect
      .poll(async () => await getTask(mainWindow, shown))
      .toMatchObject({ is_blocked: true, blocked_comment: 'needs sign-off' })
    await expect(entries(mainWindow, 'block')).toHaveCount(1)
    await press(mainWindow, 'z')
    await expect
      .poll(async () => await getTask(mainWindow, shown))
      .toMatchObject({ is_blocked: false, blocked_comment: null, blocked_until: null })
    await expect(entries(mainWindow, 'block')).toHaveAttribute('data-undo', 'undone')
    await expect.poll(() => shownTaskId(mainWindow)).toBe(shown)
    await expect(waiting(mainWindow)).toHaveText('3')
  })

  test('undoing Done puts back the subtasks it completed, and the counts', async ({
    mainWindow
  }) => {
    const shown = (await shownTaskId(mainWindow))!
    const s = seed(mainWindow)
    await s.setSetting('complete_task_subtasks', 'ask')
    const sub = (await s.createTask({ projectId, parentId: shown, title: 'Sub', status: 'todo' }))
      .id
    await s.refreshData()
    await press(mainWindow, 'd')
    // The Complete dialog asks (open subtasks): it confirms by itself, so Slay Mode doesn't.
    const dialog = mainWindow.getByTestId('complete-task-dialog')
    await expect(dialog).toBeVisible()
    await expect(mainWindow.getByTestId('slay-mode-confirm')).toHaveCount(0)
    await dialog.getByTestId('complete-task-main').click()
    await expect(dialog).toBeHidden()
    await expect
      .poll(async () => [
        (await getTask(mainWindow, shown))?.status,
        (await getTask(mainWindow, sub))?.status
      ])
      .toEqual(['done', 'done'])
    await expect(count(mainWindow, 'done')).toHaveText('2')
    await press(mainWindow, 'z')
    await expect
      .poll(async () => [
        (await getTask(mainWindow, shown))?.status,
        (await getTask(mainWindow, sub))?.status
      ])
      .toEqual(['in_progress', 'todo'])
    await expect(count(mainWindow, 'done')).toHaveText('0')
    await s.deleteTask(sub)
  })

  test('a task changed since is left as it is: its entry says so', async ({ mainWindow }) => {
    const shown = (await shownTaskId(mainWindow))!
    await press(mainWindow, 'd')
    await confirmAction(mainWindow)
    await expect.poll(async () => (await getTask(mainWindow, shown))?.status).toBe('done')
    const done = entries(mainWindow, 'done').first()
    await expect(done).not.toHaveAttribute('data-undo', /.+/)
    // Reopened somewhere else: undo would overwrite that.
    await seed(mainWindow).updateTask({ id: shown, status: 'todo' })
    await expect.poll(async () => (await getTask(mainWindow, shown))?.status).toBe('todo')
    await press(mainWindow, 'z')
    await expect(done).toHaveAttribute('data-undo', 'stale')
    await expect(done).toContainText('Changed since')
    expect((await getTask(mainWindow, shown))?.status).toBe('todo')
    await seed(mainWindow).updateTask({ id: shown, status: 'in_progress' })
  })

  test('a session ended shows below the next, its entries kept', async ({ mainWindow }) => {
    await press(mainWindow, 'Escape')
    await expect(slayMode(mainWindow)).toHaveCount(0)
    await mainWindow.keyboard.press('ControlOrMeta+Shift+S')
    await expect(slayMode(mainWindow)).toBeVisible()
    await expect(entries(mainWindow, 'back-to-todo')).toHaveCount(0)
    const past = mainWindow.getByTestId('slay-mode-history-session').first()
    await expect(past).toBeVisible()
    await expect(past.getByTestId('slay-mode-history-entry')).toHaveCount(0)
    await past.getByTestId('slay-mode-history-session-header').click()
    await expect(
      past.locator('[data-testid="slay-mode-history-entry"][data-kind="back-to-todo"]')
    ).toHaveCount(1)
    // Undone, then a later action cleared redo: final.
    for (const [kind, undo] of [
      ['done', 'final'],
      ['done', 'stale'],
      ['snooze', 'final'],
      ['block', 'final']
    ])
      await expect(
        past
          .locator(
            `[data-testid="slay-mode-history-entry"][data-kind="${kind}"][data-undo="${undo}"]`
          )
          .first()
      ).toBeVisible()
    // Undo reaches only the session running now.
    await expect(mainWindow.getByTestId('slay-mode-undo')).toBeDisabled()
  })

  test('each action says what it did, in one toast; its Undo takes it back', async ({
    mainWindow
  }) => {
    const toast = mainWindow.getByTestId('slay-mode-toast')
    const shown = (await shownTaskId(mainWindow))!
    const title = (await getTask(mainWindow, shown))!.title
    await press(mainWindow, 'a')
    await confirmAction(mainWindow)
    await expect(toast).toHaveCount(1)
    await expect(toast).toContainText(`Moved "${title}" back to Todo`)
    await toast.getByRole('button', { name: 'Undo', exact: true }).click()
    await expect.poll(async () => (await getTask(mainWindow, shown))?.status).toBe('in_progress')
    await expect(toast).toContainText(`Undid: Back to Todo · ${title}`)
    await expect(toast.getByRole('button', { name: 'Redo', exact: true })).toBeVisible()
    await expect.poll(() => shownTaskId(mainWindow)).toBe(shown)
    // Slaying fast: each toast replaces the last, none piles up.
    await press(mainWindow, 'j')
    await expect(toast).toHaveCount(1)
    await expect(toast).toContainText(`Skipped "${title}"`)
    await expect(toast.getByRole('button', { name: 'Undo', exact: true })).toHaveCount(0)
  })
})
