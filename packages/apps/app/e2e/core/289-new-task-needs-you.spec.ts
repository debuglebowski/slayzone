/**
 * A new task and Needs you (`agentGroup`, `@slayzone/task-contracts`): created untouched
 * (no real turn of its agent yet), it needs you as the Needs you rules say — In progress,
 * whether its agent started or not; in Todo, not. Untouched: no unread mark (nothing to
 * read), its agent settling at its prompt changes nothing. Back to Todo takes it out of
 * Needs you and makes it touched. Read through the ⚡ Slay Mode count (the tasks in Needs
 * you) and the task header's Back to Todo button.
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

const slayModeCount = (page: Page) =>
  page.locator('[data-sidebar="footer"]').getByTestId('footer-slay-mode')
const backToTodo = (page: Page, taskId: string) =>
  page.locator(`[data-task-pane-id="${taskId}"]:not([inert])`).getByTestId('back-to-todo')

interface Flags {
  status: string
  needs_attention: number
  untouched: number
}

async function flags(electronApp: ElectronApplication, taskId: string): Promise<Flags> {
  return electronApp.evaluate(async ({}, id: string) => {
    const db = (globalThis as Record<string, unknown>).__db as {
      get: (sql: string, params?: unknown[]) => Promise<Flags>
    }
    return db.get('SELECT status, needs_attention, untouched FROM tasks WHERE id = ?', [id])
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

test.describe('A new task and Needs you', () => {
  test.beforeAll(async ({ mainWindow }) => {
    // The ⚡ count is Slay Mode's, a labs feature; the flag is this device's.
    await enableSlayModeLab(mainWindow)
    await resetApp(mainWindow)
    await mainWindow.evaluate(
      (p) =>
        (
          window as unknown as { __slayzone_tabStore: { setState: (s: unknown) => void } }
        ).__slayzone_tabStore.setState({ sidebarFooterPins: p }),
      ['new', 'slay-mode', 'search']
    )
  })

  test('In progress: in Needs you, not unread, with or without its agent; Back to Todo takes it out', async ({
    mainWindow,
    electronApp
  }) => {
    const s = seed(mainWindow)
    const project = await s.createProject({
      name: 'New Tasks',
      color: '#10b981',
      path: TEST_PROJECT_PATH
    })
    // Two new tasks In progress: one never opened (no agent), one whose agent starts and
    // settles. A third in Todo, outside the Needs you rules.
    const never = await s.createNewTask({
      projectId: project.id,
      title: 'Never opened',
      status: 'in_progress',
      agentId: 'terminal'
    })
    const opened = await s.createNewTask({
      projectId: project.id,
      title: 'Opened',
      status: 'in_progress',
      agentId: 'terminal'
    })
    const later = await s.createNewTask({
      projectId: project.id,
      title: 'For later',
      status: 'todo',
      agentId: 'terminal'
    })
    await s.refreshData()

    const fresh = { status: 'in_progress', needs_attention: 0, untouched: 1 }
    expect(await flags(electronApp, never.id)).toEqual(fresh)
    expect(await flags(electronApp, opened.id)).toEqual(fresh)
    expect(await flags(electronApp, later.id)).toEqual({ ...fresh, status: 'todo' })
    await expect(slayModeCount(mainWindow)).toHaveText('2')

    // Its agent starts and settles at its prompt (a plain shell): still Needs you,
    // still nothing to read.
    const sid = getMainSessionId(opened.id)
    await openTaskById(mainWindow, opened.id)
    await waitForPtySession(mainWindow, sid)
    await expect.poll(() => mainState(mainWindow, sid)).toBe('idle')
    await expect(slayModeCount(mainWindow)).toHaveText('2')
    expect(await flags(electronApp, opened.id)).toEqual(fresh)

    // Back to Todo: to Todo, out of Needs you, no longer untouched.
    await expect(backToTodo(mainWindow, opened.id)).toHaveText('Back to Todo')
    await backToTodo(mainWindow, opened.id).click()
    await expect
      .poll(() => flags(electronApp, opened.id))
      .toEqual({ status: 'todo', needs_attention: 0, untouched: 0 })
    await expect(backToTodo(mainWindow, opened.id)).toBeHidden()
    await expect(slayModeCount(mainWindow)).toHaveText('1')

    // The one never opened: no agent, still Needs you until moved out.
    await openTaskById(mainWindow, never.id)
    await expect(backToTodo(mainWindow, never.id)).toBeVisible()
    await backToTodo(mainWindow, never.id).click()
    await expect.poll(async () => (await flags(electronApp, never.id)).status).toBe('todo')
    await expect(slayModeCount(mainWindow)).toHaveText('')

    // The one in Todo: nothing to take out of Needs you, so no Back to Todo.
    await openTaskById(mainWindow, later.id)
    await expect(mainWindow.locator(`[data-task-pane-id="${later.id}"]:not([inert])`)).toBeVisible()
    await expect(backToTodo(mainWindow, later.id)).toHaveCount(0)
  })
})
