/**
 * Slay Mode's task edits and Not now: P opens the Priority dialog, a number key sets it,
 * Z undoes it; the ⋯ menu shows the value and opens the same dialog; # toggles tags; N
 * sets the task shown aside (dimmed in the queue, behind its group), R puts it back.
 * Three tasks whose shell agents stopped and wait on you.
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
const getTask = (page: Page, id: string) =>
  page.evaluate((taskId) => window.getTrpcVanillaClient().task.get.query({ id: taskId }), id)
const tagNames = (page: Page, id: string) =>
  page.evaluate(
    async (taskId) =>
      (await window.getTrpcVanillaClient().tags.getForTask.query({ taskId })).map((t) => t.name),
    id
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

/** A key on Slay Mode's own control. */
async function press(page: Page, key: string): Promise<void> {
  if ((await slayMode(page).getAttribute('data-mode')) === 'task') {
    await page.keyboard.press('Shift+Escape')
    await expect(slayMode(page)).toHaveAttribute('data-mode', 'control')
  }
  await page.getByTestId('slay-mode-exit').focus()
  await page.keyboard.press(key)
}

test.describe('Slay Mode: edit the task, not now', () => {
  const ids: string[] = []

  test.beforeAll(async ({ mainWindow }) => {
    await enableSlayModeLab(mainWindow)
    await resetApp(mainWindow)
    const s = seed(mainWindow)
    const project = await s.createProject({
      name: 'Slay Edits',
      color: '#22c55e',
      path: TEST_PROJECT_PATH
    })
    await s.createTag({ name: 'backend', projectId: project.id })
    for (const title of ['Edit A', 'Edit B', 'Edit C']) {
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
    await expect(slayMode(mainWindow)).toBeVisible()
  })

  test.afterAll(async ({ mainWindow }) => {
    await seed(mainWindow).setSetting('slay-mode', '{}')
  })

  test('P: a number key sets the priority; Z undoes it', async ({ mainWindow }) => {
    const shown = (await shownTaskId(mainWindow)) ?? ''
    expect((await getTask(mainWindow, shown))?.priority).toBe(3)
    await press(mainWindow, 'p')
    await expect(mainWindow.getByTestId('slay-mode-field-priority')).toBeVisible()
    await mainWindow.keyboard.press('1')
    await expect(mainWindow.getByTestId('slay-mode-field-priority')).toHaveCount(0)
    await expect.poll(async () => (await getTask(mainWindow, shown))?.priority).toBe(1)
    await expect(mainWindow.getByTestId('slay-mode-toast')).toContainText('Set priority')
    await press(mainWindow, 'z')
    await expect.poll(async () => (await getTask(mainWindow, shown))?.priority).toBe(3)
  })

  test('the ⋯ menu shows the value and opens the same dialog', async ({ mainWindow }) => {
    await mainWindow.getByTestId('slay-mode-menu').click()
    const timeWaiting = mainWindow.getByTestId('slay-mode-order-menu')
    await timeWaiting.click()
    await expect(timeWaiting).toBeVisible()
    await mainWindow.getByRole('menuitemradio', { name: 'Longest waiting first' }).click()
    await expect(mainWindow.locator('[role="menu"]')).toHaveCount(0)

    await mainWindow.getByTestId('slay-mode-menu').click()
    const item = mainWindow.getByTestId('slay-mode-edit-priority')
    await expect(item).toContainText('Medium')
    await item.click()
    await expect(mainWindow.getByTestId('slay-mode-field-priority')).toBeVisible()
    // The menu's closing animation done: until then its keys are the menu's.
    // (aria-hidden under the dialog, so not by role)
    await expect(mainWindow.locator('[role="menu"]')).toHaveCount(0)
    await mainWindow.keyboard.press('Escape')
    await expect(mainWindow.getByTestId('slay-mode-field-priority')).toHaveCount(0)
  })

  test('# toggles and creates tags, with undo protecting newer changes', async ({ mainWindow }) => {
    const shown = (await shownTaskId(mainWindow)) ?? ''
    await press(mainWindow, '#')
    const input = mainWindow.getByTestId('slay-mode-field-tags-input')
    await expect(input).toBeFocused()
    await input.fill('back')
    await mainWindow.keyboard.press('Enter')
    await mainWindow.keyboard.press('Escape')
    await expect(mainWindow.getByTestId('slay-mode-field-tags')).toHaveCount(0)
    await expect.poll(() => tagNames(mainWindow, shown)).toEqual(['backend'])
    await press(mainWindow, 'z')
    await expect.poll(() => tagNames(mainWindow, shown)).toEqual([])
    await press(mainWindow, 'Shift+Z')
    await expect.poll(() => tagNames(mainWindow, shown)).toEqual(['backend'])

    await press(mainWindow, '#')
    await input.fill('desktop')
    await input.press('Enter')
    await mainWindow.keyboard.press('Escape')
    await expect
      .poll(async () => (await tagNames(mainWindow, shown)).sort())
      .toEqual(['backend', 'desktop'])

    const s = seed(mainWindow)
    const desktop = (await s.getTags()).find((tag) => tag.name === 'desktop')!
    await s.setTagsForTask(shown, [desktop.id])
    await press(mainWindow, 'z')
    await expect(mainWindow.getByTestId('slay-mode-toast')).toContainText('it changed since')
    expect(await tagNames(mainWindow, shown)).toEqual(['desktop'])
  })

  test('X sets and clears an estimate; U sets a due date on the shown task', async ({
    mainWindow
  }) => {
    const shown = (await shownTaskId(mainWindow)) ?? ''
    await press(mainWindow, 'x')
    await mainWindow.getByRole('option', { name: /XL/ }).click()
    await expect.poll(async () => (await getTask(mainWindow, shown))?.task_size_estimate).toBe(8)
    await press(mainWindow, 'x')
    await mainWindow.keyboard.press('0')
    await expect.poll(async () => (await getTask(mainWindow, shown))?.task_size_estimate).toBeNull()

    await press(mainWindow, 'u')
    const input = mainWindow.getByTestId('slay-mode-field-due-input')
    await input.fill('in 5 days')
    await input.press('Enter')
    await expect
      .poll(async () => (await getTask(mainWindow, shown))?.due_date)
      .toMatch(/^\d{4}-\d{2}-\d{2}$/)
    await expect.poll(() => shownTaskId(mainWindow)).toBe(shown)
  })

  test('N and R change the queue and can both be undone and redone', async ({ mainWindow }) => {
    const shown = (await shownTaskId(mainWindow)) ?? ''
    await press(mainWindow, 'n')
    await expect.poll(() => shownTaskId(mainWindow)).not.toBe(shown)
    const row = mainWindow.getByTestId(`slay-mode-queue-row-${shown}`)
    await expect(row).toHaveAttribute('data-not-now', '')
    await press(mainWindow, 'z')
    await expect.poll(() => shownTaskId(mainWindow)).toBe(shown)
    await expect(row).not.toHaveAttribute('data-not-now', '')
    await press(mainWindow, 'Shift+Z')
    await expect(row).toHaveAttribute('data-not-now', '')
    await expect.poll(() => shownTaskId(mainWindow)).not.toBe(shown)
    await press(mainWindow, 'r')
    await expect(row).not.toHaveAttribute('data-not-now', '')
    await press(mainWindow, 'z')
    await expect(row).toHaveAttribute('data-not-now', '')
    await press(mainWindow, 'Shift+Z')
    await expect(row).not.toHaveAttribute('data-not-now', '')
  })

  test('C uses the Done confirmation before completing a task', async ({ mainWindow }) => {
    const shown = (await shownTaskId(mainWindow)) ?? ''
    const pickDone = async () => {
      await press(mainWindow, 'c')
      await mainWindow.getByTestId('slay-mode-field-status-option-done').click()
      await expect(mainWindow.getByTestId('slay-mode-confirm-ok')).toBeFocused()
    }
    await pickDone()
    await mainWindow.keyboard.press('Escape')
    await expect(mainWindow.getByTestId('slay-mode-confirm')).toHaveCount(0)
    expect((await getTask(mainWindow, shown))?.status).toBe('in_progress')

    await pickDone()
    await mainWindow.keyboard.press('Enter')
    await expect.poll(async () => (await getTask(mainWindow, shown))?.status).toBe('done')
  })
})
