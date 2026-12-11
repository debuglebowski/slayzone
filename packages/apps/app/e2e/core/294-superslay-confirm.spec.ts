/**
 * SuperSlay asks before Acknowledge (A) and Done (D) run on the task shown: a dialog
 * names the task, so a key pressed just as SuperSlay moves on does not land on the next
 * task unseen. ⏎ confirms, Esc cancels, the action's key again does nothing. "Don't show
 * again" stops asking for that action; Settings › SuperSlay › Confirm asks again.
 * Four tasks whose shell agents stopped and wait on you; "Move on after you reply" is At once.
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
const value = (page: Page, stat: 'slain' | 'waiting' | 'done') =>
  page.getByTestId(`superslay-${stat}-value`)
const confirm = (page: Page) => page.getByTestId('superslay-confirm')
const getTask = (page: Page, id: string) =>
  page.evaluate((taskId) => window.getTrpcVanillaClient().task.get.query({ id: taskId }), id)
const storedConfirm = (page: Page) =>
  page.evaluate(async () => {
    const raw = await window.getTrpcVanillaClient().settings.get.query({ key: 'superslay' })
    return (raw ? JSON.parse(raw) : {}).confirm ?? null
  })

/** A key on SuperSlay's own control. */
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

test.describe('SuperSlay confirms Acknowledge and Done', () => {
  const ids: string[] = []
  const titles = ['Confirm A', 'Confirm B', 'Confirm C', 'Confirm D']
  const titleOf = (id: string) => titles[ids.indexOf(id)]

  test.beforeAll(async ({ mainWindow }) => {
    await enableSuperSlayLab(mainWindow)
    await resetApp(mainWindow)
    const s = seed(mainWindow)
    const project = await s.createProject({
      name: 'Slay Confirm',
      color: '#22c55e',
      path: TEST_PROJECT_PATH
    })
    for (const title of titles) {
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

  test('A asks, naming the task; Esc cancels and changes nothing', async ({ mainWindow }) => {
    const shown = (await shownTaskId(mainWindow))!
    await press(mainWindow, 'a')
    await expect(confirm(mainWindow)).toBeVisible()
    await expect(confirm(mainWindow)).toHaveAttribute('data-action', 'acknowledge')
    await expect(mainWindow.getByTestId('superslay-confirm-title')).toHaveText(
      `Acknowledge “${titleOf(shown)}”?`
    )
    await mainWindow.keyboard.press('Escape')
    await expect(confirm(mainWindow)).toHaveCount(0)
    // Still SuperSlay (Esc closed only the dialog), same task, nothing changed.
    await expect(superslay(mainWindow)).toBeVisible()
    expect(await shownTaskId(mainWindow)).toBe(shown)
    expect((await getTask(mainWindow, shown))?.acknowledged).toBe(false)
    await expect(value(mainWindow, 'slain')).toHaveText('0')
  })

  test('A again does nothing while it asks; ⏎ acknowledges and moves on', async ({
    mainWindow
  }) => {
    const shown = (await shownTaskId(mainWindow))!
    await press(mainWindow, 'a')
    await expect(mainWindow.getByTestId('superslay-confirm-ok')).toBeFocused()
    await mainWindow.keyboard.press('a')
    await expect(confirm(mainWindow)).toBeVisible()
    expect((await getTask(mainWindow, shown))?.acknowledged).toBe(false)
    await mainWindow.keyboard.press('Enter')
    await expect(confirm(mainWindow)).toHaveCount(0)
    await expect.poll(async () => (await getTask(mainWindow, shown))?.acknowledged).toBe(true)
    await expect(value(mainWindow, 'slain')).toHaveText('1')
    await expect.poll(() => shownTaskId(mainWindow)).not.toBe(shown)
  })

  test('D asks too; its button marks the task done', async ({ mainWindow }) => {
    const shown = (await shownTaskId(mainWindow))!
    await mainWindow.getByTestId('superslay-action-done').click()
    await expect(confirm(mainWindow)).toHaveAttribute('data-action', 'done')
    await expect(mainWindow.getByTestId('superslay-confirm-title')).toHaveText(
      `Mark “${titleOf(shown)}” done?`
    )
    await mainWindow.getByTestId('superslay-confirm-ok').click()
    await expect.poll(async () => (await getTask(mainWindow, shown))?.status).toBe('done')
    await expect(value(mainWindow, 'done')).toHaveText('1')
    await expect.poll(() => shownTaskId(mainWindow)).not.toBe(shown)
  })

  test('Z after Done: the task waits on you again (status and acknowledge back)', async ({
    mainWindow
  }) => {
    const shown = (await shownTaskId(mainWindow))!
    const before = (await getTask(mainWindow, shown))!
    expect(before.acknowledged).toBe(false)
    await press(mainWindow, 'd')
    await expect(mainWindow.getByTestId('superslay-confirm-ok')).toBeFocused()
    await mainWindow.keyboard.press('Enter')
    await expect
      .poll(async () => await getTask(mainWindow, shown))
      .toMatchObject({ status: 'done', acknowledged: true })
    await press(mainWindow, 'z')
    await expect
      .poll(async () => await getTask(mainWindow, shown))
      .toMatchObject({
        status: before.status,
        acknowledged: false,
        needs_attention: before.needs_attention
      })
    await expect.poll(() => shownTaskId(mainWindow)).toBe(shown)
  })

  test("Don't show again: Acknowledge then runs at once; Done still asks", async ({
    mainWindow
  }) => {
    const shown = (await shownTaskId(mainWindow))!
    await press(mainWindow, 'a')
    await mainWindow.getByTestId('superslay-confirm-dont-show').click()
    await mainWindow.getByTestId('superslay-confirm-ok').click()
    await expect.poll(async () => (await getTask(mainWindow, shown))?.acknowledged).toBe(true)
    await expect.poll(() => storedConfirm(mainWindow)).toEqual({ acknowledge: false, done: true })

    const next = (await shownTaskId(mainWindow))!
    expect(next).not.toBe(shown)
    await press(mainWindow, 'd')
    await expect(confirm(mainWindow)).toHaveAttribute('data-action', 'done')
    await mainWindow.keyboard.press('Escape')
    await press(mainWindow, 'a')
    await expect.poll(async () => (await getTask(mainWindow, next))?.acknowledged).toBe(true)
    await expect(confirm(mainWindow)).toHaveCount(0)
  })

  test('Settings › SuperSlay › Confirm asks again', async ({ mainWindow }) => {
    await mainWindow.getByTestId('superslay-menu').click()
    await mainWindow.getByTestId('superslay-settings').click()
    const section = mainWindow.getByTestId('superslay-section-confirm')
    await section.getByRole('button', { name: 'Confirm' }).click()
    const ack = mainWindow.getByTestId('superslay-settings-confirm-acknowledge')
    await expect(ack).toHaveAttribute('aria-checked', 'false')
    await expect(mainWindow.getByTestId('superslay-settings-confirm-done')).toHaveAttribute(
      'aria-checked',
      'true'
    )
    await ack.click()
    await expect.poll(() => storedConfirm(mainWindow)).toEqual({ acknowledge: true, done: true })
  })
})
