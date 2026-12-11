/**
 * A new task starts in Needs you (`agentGroup`, `@slayzone/task-contracts`): created
 * unacknowledged and untouched, whether its agent started or not. Untouched: no unread
 * mark (nothing to read), its agent settling at its prompt changes nothing. It leaves
 * Needs you only by Acknowledge (or a real turn of its agent). Read through the ⚡
 * SuperSlay count (the tasks in Needs you) and the task header's Acknowledge button.
 */
import type { ElectronApplication, Page } from '@playwright/test'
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

const superslayCount = (page: Page) =>
  page.locator('[data-sidebar="footer"]').getByTestId('footer-superslay')
const acknowledge = (page: Page, taskId: string) =>
  page.locator(`[data-task-pane-id="${taskId}"]:not([inert])`).getByTestId('acknowledge')

interface Flags {
  acknowledged: number
  needs_attention: number
  untouched: number
}

async function flags(electronApp: ElectronApplication, taskId: string): Promise<Flags> {
  return electronApp.evaluate(async ({}, id: string) => {
    const db = (globalThis as Record<string, unknown>).__db as {
      get: (sql: string, params?: unknown[]) => Promise<Flags>
    }
    return db.get('SELECT acknowledged, needs_attention, untouched FROM tasks WHERE id = ?', [id])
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

test.describe('A new task starts in Needs you', () => {
  test.beforeAll(async ({ mainWindow }) => {
    // The ⚡ count is SuperSlay's, a labs feature; the flag is this device's.
    await enableSuperSlayLab(mainWindow)
    await resetApp(mainWindow)
    await mainWindow.evaluate(
      (p) =>
        (
          window as unknown as { __slayzone_tabStore: { setState: (s: unknown) => void } }
        ).__slayzone_tabStore.setState({ sidebarFooterPins: p }),
      ['new', 'superslay', 'search']
    )
  })

  test('in Needs you, not unread, with or without its agent; Acknowledge takes it out', async ({
    mainWindow,
    electronApp
  }) => {
    const s = seed(mainWindow)
    const project = await s.createProject({
      name: 'New Tasks',
      color: '#10b981',
      path: TEST_PROJECT_PATH
    })
    // Two new tasks: one never opened (no agent), one whose agent starts and settles.
    const never = await s.createNewTask({
      projectId: project.id,
      title: 'Never opened',
      status: 'todo',
      agentId: 'terminal'
    })
    const opened = await s.createNewTask({
      projectId: project.id,
      title: 'Opened',
      status: 'todo',
      agentId: 'terminal'
    })
    await s.refreshData()

    const fresh = { acknowledged: 0, needs_attention: 0, untouched: 1 }
    expect(await flags(electronApp, never.id)).toEqual(fresh)
    expect(await flags(electronApp, opened.id)).toEqual(fresh)
    await expect(superslayCount(mainWindow)).toHaveText('2')

    // Its agent starts and settles at its prompt (a plain shell): still Needs you,
    // still nothing to read.
    const sid = getMainSessionId(opened.id)
    await openTaskById(mainWindow, opened.id)
    await waitForPtySession(mainWindow, sid)
    await expect.poll(() => mainState(mainWindow, sid)).toBe('idle')
    await expect(superslayCount(mainWindow)).toHaveText('2')
    expect(await flags(electronApp, opened.id)).toEqual(fresh)

    // Acknowledge: out of Needs you, no longer untouched.
    await expect(acknowledge(mainWindow, opened.id)).toBeVisible()
    await acknowledge(mainWindow, opened.id).click()
    await expect
      .poll(() => flags(electronApp, opened.id))
      .toEqual({ acknowledged: 1, needs_attention: 0, untouched: 0 })
    await expect(acknowledge(mainWindow, opened.id)).toBeHidden()
    await expect(superslayCount(mainWindow)).toHaveText('1')

    // The one never opened: no agent, still Needs you until acknowledged.
    await openTaskById(mainWindow, never.id)
    await expect(acknowledge(mainWindow, never.id)).toBeVisible()
    await acknowledge(mainWindow, never.id).click()
    await expect.poll(async () => (await flags(electronApp, never.id)).acknowledged).toBe(1)
    await expect(superslayCount(mainWindow)).toHaveText('')
  })
})
