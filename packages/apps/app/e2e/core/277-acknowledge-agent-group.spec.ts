/**
 * Agent groups (`agentGroup`, `@slayzone/task-contracts`): a stopped main agent the user
 * has not acknowledged needs you; Acknowledge moves the task to Idle; the main agent's
 * next user turn clears the acknowledgement, so its next stop needs you again. Read
 * through the ⚡ SuperSlay count (the tasks in Needs you) and the task header's
 * Acknowledge button.
 */
import type { ElectronApplication, Page } from '@playwright/test'
import { test, expect, seed, resetApp, openTaskById, TEST_PROJECT_PATH } from '../fixtures/electron'
import { getMainSessionId, waitForPtySession } from '../fixtures/terminal'

const PINS = ['new', 'superslay', 'search']

const superslayCount = (page: Page) =>
  page.locator('[data-sidebar="footer"]').getByTestId('footer-superslay')
const acknowledge = (page: Page, taskId: string) =>
  page.locator(`[data-task-pane-id="${taskId}"]:not([inert])`).getByTestId('acknowledge')

async function dbRow(
  electronApp: ElectronApplication,
  taskId: string
): Promise<{ acknowledged: number; needs_attention: number }> {
  return electronApp.evaluate(async ({}, id: string) => {
    const db = (globalThis as Record<string, unknown>).__db as {
      get: (
        sql: string,
        params?: unknown[]
      ) => Promise<{ acknowledged: number; needs_attention: number }>
    }
    return db.get('SELECT acknowledged, needs_attention FROM tasks WHERE id = ?', [id])
  }, taskId)
}

/** The hub sees the main agent go `prev → next` (the state listeners: unread, acknowledged). */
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

test.describe('Acknowledge and the agent groups', () => {
  let taskId = ''

  test.beforeAll(async ({ mainWindow }) => {
    await resetApp(mainWindow)
    const s = seed(mainWindow)
    const project = await s.createProject({
      name: 'Ack Groups',
      color: '#10b981',
      path: TEST_PROJECT_PATH
    })
    // A plain shell: its main session settles at `idle` (a stopped agent) on first output.
    const task = await s.createTask({
      projectId: project.id,
      title: 'Finished turn',
      status: 'in_progress',
      agentId: 'terminal'
    })
    taskId = task.id
    // Its agent finished a turn the user has not acknowledged yet.
    await s.updateTask({ id: taskId, acknowledged: false })
    await s.refreshData()
    await mainWindow.evaluate(
      (p) =>
        (
          window as unknown as { __slayzone_tabStore: { setState: (s: unknown) => void } }
        ).__slayzone_tabStore.setState({ sidebarFooterPins: p }),
      PINS
    )
  })

  test('acknowledge → Idle; the next user turn → Needs you again', async ({
    mainWindow,
    electronApp
  }) => {
    const sid = getMainSessionId(taskId)
    await openTaskById(mainWindow, taskId)
    await waitForPtySession(mainWindow, sid)
    await expect
      .poll(() =>
        mainWindow.evaluate(
          (id) =>
            (
              window as unknown as {
                __slayzone_terminalStateStore: {
                  getState: () => { byId: Record<string, string> }
                }
              }
            ).__slayzone_terminalStateStore.getState().byId[id],
          sid
        )
      )
      .toBe('idle')

    // Stopped, not acknowledged: Needs you.
    await expect(superslayCount(mainWindow)).toHaveText('1')
    await expect(acknowledge(mainWindow, taskId)).toBeVisible()

    // Acknowledge: Idle. The button goes; nothing waits on you.
    await acknowledge(mainWindow, taskId).click()
    await expect.poll(async () => (await dbRow(electronApp, taskId)).acknowledged).toBe(1)
    await expect(acknowledge(mainWindow, taskId)).toBeHidden()
    await expect(superslayCount(mainWindow)).toHaveText('')

    // The main agent starts a user turn (→ running) and stops (→ idle): the turn
    // cleared the acknowledgement, so the stop needs you again — and it is unread.
    await electronApp.evaluate(
      ({}, s: string) =>
        (
          (globalThis as Record<string, unknown>).__markSessionUserInput as (
            s: string
          ) => Promise<void>
        )(s),
      sid
    )
    await hubTransition(electronApp, sid, 'running', 'idle')
    await expect.poll(async () => (await dbRow(electronApp, taskId)).acknowledged).toBe(0)
    await hubTransition(electronApp, sid, 'idle', 'running')
    await expect.poll(async () => (await dbRow(electronApp, taskId)).needs_attention).toBe(1)
    await expect(superslayCount(mainWindow)).toHaveText('1')
    await expect(acknowledge(mainWindow, taskId)).toBeVisible()

    // Acknowledging clears the unread mark too.
    await acknowledge(mainWindow, taskId).click()
    await expect
      .poll(() => dbRow(electronApp, taskId))
      .toEqual({ acknowledged: 1, needs_attention: 0 })
    await expect(superslayCount(mainWindow)).toHaveText('')
  })
})
