/**
 * Slay Mode keeps the pages a move can go to (J, K, the first in line) mounted and
 * hidden, so a move only swaps which page shows: no task page mounts on the move.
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

/** Task pages committed (TaskDetailDataLoader's `sz:taskDetail:<id>:mount` mark) since `since`. */
const mountsSince = (page: Page, taskId: string, since: number) =>
  page.evaluate(
    ([id, t]) =>
      performance.getEntriesByName(`sz:taskDetail:${id}:mount`).filter((m) => m.startTime > t)
        .length,
    [taskId, since] as const
  )

test.describe('Slay Mode: the next pages are ready', () => {
  const ids: string[] = []

  test.beforeAll(async ({ mainWindow }) => {
    await enableSlayModeLab(mainWindow)
    await resetApp(mainWindow)
    const s = seed(mainWindow)
    const project = await s.createProject({
      name: 'Slay Ready',
      color: '#22c55e',
      path: TEST_PROJECT_PATH
    })
    for (const title of ['Ready A', 'Ready B', 'Ready C']) {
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
    }
  })

  test.afterAll(async ({ mainWindow }) => {
    await seed(mainWindow).setSetting('slay-mode', '{}')
  })

  test('J and K show a page already mounted: none mounts on the move', async ({ mainWindow }) => {
    await mainWindow.keyboard.press('ControlOrMeta+Shift+S')
    await expect(slayMode(mainWindow)).toBeVisible()
    await expect(mainWindow.getByTestId('slay-mode-waiting-value')).toHaveText('3')
    // The neighbours mount a beat after Slay Mode opens.
    await mainWindow.waitForTimeout(1_000)

    for (const key of ['j', 'j', 'k']) {
      const before = await shownTaskId(mainWindow)
      const since = await mainWindow.evaluate(() => performance.now())
      await mainWindow.getByTestId('slay-mode-exit').focus()
      await mainWindow.keyboard.press(key)
      await expect.poll(() => shownTaskId(mainWindow)).not.toBe(before)
      const shown = (await shownTaskId(mainWindow))!
      expect(ids).toContain(shown)
      expect(await mountsSince(mainWindow, shown, since)).toBe(0)
      // Only the page shown is in the task panel's reach (keys, tests).
      await expect(mainWindow.getByTestId('slay-mode-task')).toHaveCount(1)
      await mainWindow.waitForTimeout(500)
    }
  })
})
