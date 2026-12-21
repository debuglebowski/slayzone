/**
 * ⌘⇧N (New Temporary Task) in Slay Mode: a temporary task in the project of the task
 * Slay Mode shows — not the selected project — shown in Slay Mode at once. Its tab opens
 * behind Slay Mode (a temporary task's tab is its agent), the tab under it stays active.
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
import { pressShortcut } from '../fixtures/shortcuts'

const slayMode = (page: Page) => page.getByTestId('slay-mode')
const shownTaskId = (page: Page) => page.getByTestId('slay-mode-task').getAttribute('data-task-id')

interface TabStoreWindow {
  __slayzone_tabStore: {
    getState: () => {
      tabs: { type: string; taskId?: string }[]
      activeTabIndex: number
      setSlayModeOpen: (open: boolean) => void
    }
    setState: (s: unknown) => void
  }
}
const tabState = (page: Page) =>
  page.evaluate(() => {
    const s = (window as unknown as TabStoreWindow).__slayzone_tabStore.getState()
    return {
      taskIds: s.tabs.filter((t) => t.type === 'task').map((t) => t.taskId),
      activeTaskId: s.tabs[s.activeTabIndex]?.taskId ?? null
    }
  })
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

test.describe('Slay Mode: ⌘⇧N', () => {
  let selectedProjectId = ''
  let shownProjectId = ''
  let waitingId = ''
  let underId = ''

  test.beforeAll(async ({ mainWindow }) => {
    await enableSlayModeLab(mainWindow)
    await resetApp(mainWindow)
    const s = seed(mainWindow)
    const selected = await s.createProject({
      name: 'Selected',
      color: '#22c55e',
      path: TEST_PROJECT_PATH
    })
    const shown = await s.createProject({
      name: 'Shown',
      color: '#3b82f6',
      path: TEST_PROJECT_PATH
    })
    const waiting = await s.createTask({
      projectId: shown.id,
      title: 'Waiting',
      status: 'todo',
      agentId: 'terminal'
    })
    const under = await s.createTask({
      projectId: selected.id,
      title: 'Under',
      status: 'todo',
      agentId: 'terminal'
    })
    await openTaskById(mainWindow, waiting.id)
    await waitForPtySession(mainWindow, getMainSessionId(waiting.id))
    await expect.poll(() => mainState(mainWindow, waiting.id)).toBe('idle')
    // The tab under Slay Mode: another task, in the selected project.
    await openTaskById(mainWindow, under.id)
    await s.updateTask({ id: waiting.id, needsAttention: true, status: 'in_progress' })
    await s.refreshData()
    await mainWindow.evaluate(
      (p) =>
        (window as unknown as TabStoreWindow).__slayzone_tabStore.setState({
          selectedProjectId: p
        }),
      selected.id
    )
    selectedProjectId = selected.id
    shownProjectId = shown.id
    waitingId = waiting.id
    underId = under.id
  })

  test.afterAll(async ({ mainWindow }) => {
    await mainWindow.evaluate(() =>
      (window as unknown as TabStoreWindow).__slayzone_tabStore.getState().setSlayModeOpen(false)
    )
    await seed(mainWindow).setSetting('slay-mode', '{}')
  })

  test("makes a temporary task in the shown task's project and shows it", async ({
    mainWindow
  }) => {
    await mainWindow.evaluate(() =>
      (window as unknown as TabStoreWindow).__slayzone_tabStore.getState().setSlayModeOpen(true)
    )
    await expect(slayMode(mainWindow)).toBeVisible()
    await expect.poll(() => shownTaskId(mainWindow)).toBe(waitingId)

    await pressShortcut(mainWindow, 'new-temp-task')

    await expect.poll(() => shownTaskId(mainWindow)).not.toBe(waitingId)
    const newId = (await shownTaskId(mainWindow)) ?? ''
    const task = await mainWindow.evaluate(
      (id) => window.getTrpcVanillaClient().task.get.query({ id }),
      newId
    )
    expect(task?.is_temporary).toBe(true)
    expect(task?.project_id).toBe(shownProjectId)
    expect(task?.project_id).not.toBe(selectedProjectId)
    // Still in Slay Mode; its tab open behind it, the tab under it still the active one.
    await expect(slayMode(mainWindow)).toBeVisible()
    await expect.poll(async () => (await tabState(mainWindow)).taskIds).toContain(newId)
    expect((await tabState(mainWindow)).activeTaskId).toBe(underId)
    // It stays shown (not taken for gone, not moved on from).
    await mainWindow.waitForTimeout(1_000)
    expect(await shownTaskId(mainWindow)).toBe(newId)
  })
})
