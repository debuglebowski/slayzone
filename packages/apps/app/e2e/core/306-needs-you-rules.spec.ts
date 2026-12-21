/**
 * The Needs you rules (`needs-you-rules.ts`, `agentGroup`, @slayzone/task-contracts), the
 * defaults: a task in a started column (In progress, Review) whose main agent stopped
 * needs you; the same task in Todo does not. Back to Todo (the task header's button, Slay
 * Mode's A) moves it to Todo, out of Needs you; its toast's Undo (the header) or Slay
 * Mode's Z undoes it. A real turn of its agent moves a Todo task In progress (the
 * project's "When Agent starts working", on for a new project), so its stop needs you
 * again. Read through the ⚡ Slay Mode count (the tasks in Needs you).
 */
import type { ElectronApplication, Page } from '@playwright/test'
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
const slayModeCount = (page: Page) =>
  page.locator('[data-sidebar="footer"]').getByTestId('footer-slay-mode')
const backToTodo = (page: Page, taskId: string) =>
  page.locator(`[data-task-pane-id="${taskId}"]:not([inert])`).getByTestId('back-to-todo')

async function statusOf(electronApp: ElectronApplication, taskId: string): Promise<string> {
  return electronApp.evaluate(async ({}, id: string) => {
    const db = (globalThis as Record<string, unknown>).__db as {
      get: (sql: string, params?: unknown[]) => Promise<{ status: string }>
    }
    return (await db.get('SELECT status FROM tasks WHERE id = ?', [id])).status
  }, taskId)
}

async function mainState(page: Page, sid: string): Promise<string | undefined> {
  return page.evaluate(
    (id) =>
      (
        window as unknown as {
          __slayzone_terminalStateStore: { getState: () => { byId: Record<string, string> } }
        }
      ).__slayzone_terminalStateStore.getState().byId[id],
    sid
  )
}

/** The hub sees the main agent go `prev → next` (its state listeners: auto-move, unread). */
async function hubTransition(
  electronApp: ElectronApplication,
  sid: string,
  next: string,
  prev: string
): Promise<void> {
  await electronApp.evaluate(
    ({}, a: { sid: string; next: string; prev: string }) =>
      (
        (globalThis as Record<string, unknown>).__notifyPtyState as (
          sid: string,
          next: string,
          prev: string
        ) => Promise<void>
      )(a.sid, a.next, a.prev),
    { sid, next, prev }
  )
}

/** The session has had user input (`mark`) or not: a turn of it is real, or a settle. */
async function userInput(electronApp: ElectronApplication, sid: string, mark: boolean) {
  await electronApp.evaluate(
    ({}, a: { sid: string; mark: boolean }) =>
      (
        (globalThis as Record<string, unknown>)[
          a.mark ? '__markSessionUserInput' : '__clearSessionUserInputMark'
        ] as (s: string) => Promise<void>
      )(a.sid),
    { sid, mark }
  )
}

/** A key on Slay Mode's own control. */
async function press(page: Page, key: string): Promise<void> {
  if ((await slayMode(page).getAttribute('data-mode')) === 'task') {
    await page.keyboard.press('Shift+Escape')
    await expect(slayMode(page)).toHaveAttribute('data-mode', 'control')
  }
  await page.getByTestId('slay-mode-exit').focus()
  await page.keyboard.press(key)
}

test.describe('The Needs you rules', () => {
  let taskId = ''

  test.beforeAll(async ({ mainWindow }) => {
    // The ⚡ count is Slay Mode's, a labs feature; the flag is this device's.
    await enableSlayModeLab(mainWindow)
    await resetApp(mainWindow)
    const s = seed(mainWindow)
    const project = await s.createProject({
      name: 'Needs You Rules',
      color: '#10b981',
      path: TEST_PROJECT_PATH
    })
    // A plain shell: its main session settles at `idle` (a stopped agent) on first output.
    const task = await s.createTask({
      projectId: project.id,
      title: 'Rules task',
      status: 'in_progress',
      agentId: 'terminal'
    })
    taskId = task.id
    await s.refreshData()
    await mainWindow.evaluate(
      (p) =>
        (
          window as unknown as { __slayzone_tabStore: { setState: (s: unknown) => void } }
        ).__slayzone_tabStore.setState({ sidebarFooterPins: p }),
      ['new', 'slay-mode', 'search']
    )
    const sid = getMainSessionId(taskId)
    await openTaskById(mainWindow, taskId)
    await waitForPtySession(mainWindow, sid)
    await expect.poll(() => mainState(mainWindow, sid)).toBe('idle')
  })

  test('In progress with its agent stopped: Needs you; the same task in Todo: not', async ({
    mainWindow
  }) => {
    const s = seed(mainWindow)
    await expect(slayModeCount(mainWindow)).toHaveText('1')
    await expect(backToTodo(mainWindow, taskId)).toBeVisible()

    await s.updateTask({ id: taskId, status: 'todo' })
    await expect(slayModeCount(mainWindow)).toHaveText('')
    await expect(backToTodo(mainWindow, taskId)).toBeHidden()

    await s.updateTask({ id: taskId, status: 'in_progress' })
    await expect(slayModeCount(mainWindow)).toHaveText('1')
  })

  test("Back to Todo from the header: Todo, out of Needs you; its toast's Undo and Slay Mode's Z undo it", async ({
    mainWindow,
    electronApp
  }) => {
    await backToTodo(mainWindow, taskId).click()
    await expect.poll(() => statusOf(electronApp, taskId)).toBe('todo')
    await expect(slayModeCount(mainWindow)).toHaveText('')
    await expect(backToTodo(mainWindow, taskId)).toBeHidden()

    // The header's toast offers Undo: back In progress, in Needs you again.
    await mainWindow
      .locator('[data-sonner-toast]')
      .filter({ hasText: 'back to Todo' })
      .getByRole('button', { name: 'Undo', exact: true })
      .click()
    await expect.poll(() => statusOf(electronApp, taskId)).toBe('in_progress')
    await expect(slayModeCount(mainWindow)).toHaveText('1')
    await expect(backToTodo(mainWindow, taskId)).toBeVisible()

    // Slay Mode's Back to Todo (A), undone by Z.
    await mainWindow.keyboard.press('ControlOrMeta+Shift+S')
    await expect(slayMode(mainWindow)).toBeVisible()
    await expect(mainWindow.getByTestId('slay-mode-task')).toHaveAttribute('data-task-id', taskId)
    await press(mainWindow, 'a')
    await expect(mainWindow.getByTestId('slay-mode-confirm')).toHaveAttribute(
      'data-action',
      'backToTodo'
    )
    await mainWindow.keyboard.press('Enter')
    await expect.poll(() => statusOf(electronApp, taskId)).toBe('todo')
    await press(mainWindow, 'z')
    await expect.poll(() => statusOf(electronApp, taskId)).toBe('in_progress')
    await expect(mainWindow.getByTestId('slay-mode-task')).toHaveAttribute('data-task-id', taskId)
    await mainWindow.getByTestId('slay-mode-exit').click()
    await expect(slayMode(mainWindow)).toHaveCount(0)
    await expect(slayModeCount(mainWindow)).toHaveText('1')
  })

  test('a real turn of its agent moves a Todo task In progress: its stop needs you again', async ({
    mainWindow,
    electronApp
  }) => {
    const sid = getMainSessionId(taskId)
    await seed(mainWindow).updateTask({ id: taskId, status: 'todo' })
    await expect(slayModeCount(mainWindow)).toHaveText('')

    // A settle (no user input) is no turn: the task stays in Todo.
    await userInput(electronApp, sid, false)
    await hubTransition(electronApp, sid, 'running', 'idle')
    await hubTransition(electronApp, sid, 'idle', 'running')
    expect(await statusOf(electronApp, taskId)).toBe('todo')
    await expect(slayModeCount(mainWindow)).toHaveText('')

    // A user turn starts: In progress. It stops: Needs you.
    await userInput(electronApp, sid, true)
    await hubTransition(electronApp, sid, 'running', 'idle')
    await expect.poll(() => statusOf(electronApp, taskId)).toBe('in_progress')
    await hubTransition(electronApp, sid, 'idle', 'running')
    await expect(slayModeCount(mainWindow)).toHaveText('1')
    await expect(backToTodo(mainWindow, taskId)).toBeVisible()
  })
})
