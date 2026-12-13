/**
 * Slay Mode's Blocked (B) works like Snooze: a dialog says what the task is blocked on
 * — other tasks (each until a state) or a reason, and when at the latest — and the task
 * leaves Slay Mode until that clears, then comes back to Needs you on its own (the
 * hub's waker clears the link, `blocker-wake.ts`). Two tasks whose shell agents stopped
 * and wait on you, and a third (not waiting) to be blocked on.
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
const waiting = (page: Page) => page.getByTestId('slay-mode-waiting-value')
const client = (page: Page) => ({
  task: (id: string) =>
    page.evaluate((taskId) => window.getTrpcVanillaClient().task.get.query({ id: taskId }), id),
  waits: (id: string) =>
    page.evaluate(
      (taskId) => window.getTrpcVanillaClient().task.getBlockerWaits.query({ taskId }),
      id
    )
})

/** A key on Slay Mode's own control. */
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

test.describe('Slay Mode Blocked', () => {
  const ids: string[] = []
  let blockerId = ''

  test.beforeAll(async ({ mainWindow }) => {
    await enableSlayModeLab(mainWindow)
    await resetApp(mainWindow)
    const s = seed(mainWindow)
    const project = await s.createProject({
      name: 'Slay Blocked',
      color: '#ef4444',
      path: TEST_PROJECT_PATH
    })
    for (const title of ['Waiting One', 'Waiting Two']) {
      const t = await s.createTask({
        projectId: project.id,
        title,
        status: 'in_progress',
        agentId: 'terminal'
      })
      await s.updateTask({ id: t.id, acknowledged: false })
      ids.push(t.id)
    }
    const blocker = await s.createTask({
      projectId: project.id,
      title: 'Legal review',
      status: 'todo'
    })
    await s.updateTask({ id: blocker.id, acknowledged: true, needsAttention: false })
    blockerId = blocker.id
    // A title longer than the dialog is wide: it truncates, never widens the dialog.
    const long = await s.createTask({
      projectId: project.id,
      title: `Long ${'very '.repeat(40)}long title`,
      status: 'todo'
    })
    await s.updateTask({ id: long.id, acknowledged: true, needsAttention: false })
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
    await expect(waiting(mainWindow)).toHaveText('2')
  })

  test.afterAll(async ({ mainWindow }) => {
    await seed(mainWindow).setSetting('slay-mode', '{}')
  })

  test('a click on Blocked opens the dialog, all of it inside its frame; Esc closes it', async ({
    mainWindow
  }) => {
    await mainWindow.getByTestId('slay-mode-action-blocked').click()
    const dialog = mainWindow.getByTestId('blocked-dialog')
    await expect(mainWindow.getByTestId('blocked-search')).toBeFocused()
    await expect(dialog.getByText(/^Long very/)).toBeVisible()
    // Nothing reaches past the dialog's right edge (a long title once widened it).
    const overflow = await dialog.evaluate((d) => {
      const right = d.getBoundingClientRect().right
      return [...d.querySelectorAll('*')]
        .filter((el) => el.getBoundingClientRect().right > right + 0.5)
        .map((el) => el.getAttribute('data-testid') ?? el.tagName)
        .slice(0, 5)
    })
    expect(overflow).toEqual([])
    await mainWindow.keyboard.press('Escape')
    await expect(dialog).toBeHidden()
    await expect(slayMode(mainWindow)).toBeVisible()
  })

  test('blocked on a task: leaves Slay Mode, back in Needs you once that task is done', async ({
    mainWindow
  }) => {
    const shown = (await shownTaskId(mainWindow))!
    await press(mainWindow, 'b')
    const search = mainWindow.getByTestId('blocked-search')
    await expect(search).toBeFocused()
    await search.fill('legal')
    await search.press('Enter')
    await expect(mainWindow.getByTestId('blocked-watch')).toHaveCount(1)
    await mainWindow.getByTestId('blocked-until').fill('in 3 days')
    await mainWindow.keyboard.press('ControlOrMeta+Enter')
    await expect(mainWindow.getByTestId('blocked-dialog')).toBeHidden()

    // Blocked on the task (a link, not the flag), acknowledged, out of the queue.
    await expect
      .poll(async () => (await client(mainWindow).waits(shown)).map((w) => w.blockerTaskId))
      .toEqual([blockerId])
    const blocked = await client(mainWindow).task(shown)
    expect(blocked).toMatchObject({ is_blocked: false, acknowledged: true })
    expect(blocked?.blocked_until).toEqual(expect.any(String))
    await expect(waiting(mainWindow)).toHaveText('1')
    await expect.poll(() => shownTaskId(mainWindow)).not.toBe(shown)
    // The Queue panel's Blocked group holds it, naming what it waits on.
    const group = mainWindow.getByTestId('slay-mode-queue-blocked')
    await unfold(group)
    const row = group.getByTestId(`slay-mode-queue-row-${shown}`)
    await expect(row.getByTestId('slay-mode-queue-row-wait')).toHaveAttribute(
      'aria-label',
      /^Blocked until Legal review is done, or until .+ at the latest$/
    )

    // The task it waits on is done: the hub clears the link, the task needs you again.
    await seed(mainWindow).updateTask({ id: blockerId, status: 'done' })
    await expect(waiting(mainWindow)).toHaveText('2')
    await expect(mainWindow.getByTestId('slay-mode-queue-blocked')).toBeHidden()
    await expect
      .poll(async () => await client(mainWindow).task(shown))
      .toMatchObject({ acknowledged: false, needs_attention: true, blocked_until: null })
  })

  test('blocked for a reason, back at the latest in 3 days: leaves Slay Mode', async ({
    mainWindow
  }) => {
    const shown = (await shownTaskId(mainWindow))!
    await press(mainWindow, 'b')
    await mainWindow.getByTestId('blocked-mode-reason').click()
    await mainWindow.getByTestId('blocked-comment').fill('needs sign-off')
    await mainWindow.getByTestId('blocked-until').fill('in 3 days')
    await mainWindow.getByTestId('blocked-until').press('Enter')
    await expect(mainWindow.getByTestId('blocked-dialog')).toBeHidden()
    await expect
      .poll(async () => await client(mainWindow).task(shown))
      .toMatchObject({
        is_blocked: true,
        blocked_comment: 'needs sign-off',
        blocked_until: expect.any(String)
      })
    await expect(waiting(mainWindow)).toHaveText('1')
    const group = mainWindow.getByTestId('slay-mode-queue-blocked')
    await unfold(group)
    const row = group.getByTestId(`slay-mode-queue-row-${shown}`)
    await expect(row.getByTestId('slay-mode-queue-row-wait')).toHaveAttribute(
      'aria-label',
      /^Blocked until .+ — needs sign-off$/
    )

    // Right-click → Unblock: back in the queue at once.
    await row.click({ button: 'right' })
    await mainWindow.getByTestId('slay-mode-queue-row-unblock').click()
    await expect
      .poll(async () => await client(mainWindow).task(shown))
      .toMatchObject({ is_blocked: false, blocked_comment: null, blocked_until: null })
    await expect(waiting(mainWindow)).toHaveText('2')
    await expect(group).toBeHidden()
  })
})
