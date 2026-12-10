/**
 * Unfocus (`unfocus`, ⇧Esc): outside SuperSlay, the key takes focus out of every panel
 * and single keys steer — A acknowledges, J / K go to the next / previous task waiting
 * on you, ⏎ (or the key again) puts focus back where it was. SuperSlay's labs flag off:
 * unfocus needs no SuperSlay.
 */
import type { ElectronApplication, Page } from '@playwright/test'
import { test, expect, seed, resetApp, openTaskById, TEST_PROJECT_PATH } from '../fixtures/electron'
import { getMainSessionId, waitForPtySession } from '../fixtures/terminal'

const pane = (page: Page, taskId: string) =>
  page.locator(`[data-task-pane-id="${taskId}"]:not([inert])`)
const bar = (page: Page) => page.getByTestId('unfocus-bar')

async function acknowledged(electronApp: ElectronApplication, taskId: string): Promise<number> {
  return electronApp.evaluate(async ({}, id: string) => {
    const db = (globalThis as Record<string, unknown>).__db as {
      get: (sql: string, params?: unknown[]) => Promise<{ acknowledged: number }>
    }
    return (await db.get('SELECT acknowledged FROM tasks WHERE id = ?', [id])).acknowledged
  }, taskId)
}

async function mainState(page: Page, taskId: string): Promise<string | undefined> {
  return page.evaluate(
    (id) =>
      (
        window as unknown as {
          __slayzone_terminalStateStore: { getState: () => { byId: Record<string, string> } }
        }
      ).__slayzone_terminalStateStore.getState().byId[id],
    getMainSessionId(taskId)
  )
}

/** The task of the active tab. */
async function activeTaskId(page: Page): Promise<string | null> {
  return page.evaluate(() => {
    const s = (
      window as unknown as {
        __slayzone_tabStore: {
          getState: () => { tabs: { type: string; taskId?: string }[]; activeTabIndex: number }
        }
      }
    ).__slayzone_tabStore.getState()
    return s.tabs[s.activeTabIndex]?.taskId ?? null
  })
}

/** Opens the task and waits for its plain shell to settle at `idle` (a stopped agent). */
async function openStopped(page: Page, taskId: string): Promise<void> {
  await openTaskById(page, taskId)
  await waitForPtySession(page, getMainSessionId(taskId))
  await expect.poll(() => mainState(page, taskId)).toBe('idle')
}

test.describe('Unfocus keys', () => {
  let first = ''
  let second = ''

  test.beforeAll(async ({ mainWindow }) => {
    await resetApp(mainWindow)
    const s = seed(mainWindow)
    const project = await s.createProject({
      name: 'Unfocus',
      color: '#6366f1',
      path: TEST_PROJECT_PATH
    })
    for (const title of ['First waiting', 'Second waiting']) {
      const task = await s.createTask({
        projectId: project.id,
        title,
        status: 'in_progress',
        agentId: 'terminal'
      })
      // Its agent finished a turn the user has not acknowledged: it waits on you.
      await s.updateTask({ id: task.id, acknowledged: false })
      if (!first) first = task.id
      else second = task.id
    }
    await s.refreshData()
    await openStopped(mainWindow, second)
    await openStopped(mainWindow, first)
  })

  test('⇧Esc takes focus out of the panels; ⏎ puts it back', async ({ mainWindow }) => {
    const terminal = pane(mainWindow, first).locator('.xterm-helper-textarea').first()
    await terminal.focus()
    await expect(terminal).toBeFocused()

    await mainWindow.keyboard.press('Shift+Escape')
    await expect(bar(mainWindow)).toBeVisible()
    await expect(terminal).not.toBeFocused()
    // The bar holds the task's actions, each with its key; the task can be acknowledged.
    await expect(bar(mainWindow).getByTestId('unfocus-action-acknowledge')).toBeEnabled()
    await expect(bar(mainWindow).getByTestId('unfocus-action-acknowledge')).toContainText('A')

    await mainWindow.keyboard.press('Enter')
    await expect(bar(mainWindow)).toBeHidden()
    await expect(terminal).toBeFocused()

    // The key again does the same as ⏎.
    await mainWindow.keyboard.press('Shift+Escape')
    await expect(bar(mainWindow)).toBeVisible()
    await mainWindow.keyboard.press('Shift+Escape')
    await expect(bar(mainWindow)).toBeHidden()
    await expect(terminal).toBeFocused()
  })

  test('J / K go through the tasks waiting on you, staying unfocused', async ({ mainWindow }) => {
    await mainWindow.keyboard.press('Shift+Escape')
    await expect(bar(mainWindow)).toBeVisible()

    await mainWindow.keyboard.press('j')
    await expect.poll(() => activeTaskId(mainWindow)).toBe(second)
    await expect(bar(mainWindow)).toBeVisible()
    await mainWindow.keyboard.press('k')
    await expect.poll(() => activeTaskId(mainWindow)).toBe(first)
    await expect(bar(mainWindow)).toBeVisible()
  })

  test('A acknowledges the task shown', async ({ mainWindow, electronApp }) => {
    await expect(bar(mainWindow)).toBeVisible()
    await expect.poll(() => activeTaskId(mainWindow)).toBe(first)
    await mainWindow.keyboard.press('a')
    await expect.poll(() => acknowledged(electronApp, first)).toBe(1)
    await expect(pane(mainWindow, first).getByTestId('acknowledge')).toBeHidden()

    // A click anywhere ends it.
    await pane(mainWindow, first).click({ position: { x: 5, y: 5 } })
    await expect(bar(mainWindow)).toBeHidden()
  })
})
