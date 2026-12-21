/**
 * App icon badge — the "App icon badge" settings card drives the macOS dock badge:
 * enabling "Tasks that need you" shows the Needs-you count live (no dialog close
 * needed), the dot style swaps the number for a dot, and turning it off clears the
 * badge. Unread alone does not count: the group (`agentGroup`) decides.
 */
import {
  test,
  expect,
  seed,
  resetApp,
  clickSettings,
  openTaskById,
  TEST_PROJECT_PATH
} from '../fixtures/electron'
import { getMainSessionId, waitForPtySession } from '../fixtures/terminal'
import type { ElectronApplication, Page } from '@playwright/test'

const dockBadge = (electronApp: ElectronApplication): Promise<string> =>
  electronApp.evaluate(({ app }) => app.dock?.getBadge() ?? '')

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

test.describe('App icon badge', () => {
  test.skip(process.platform !== 'darwin', 'dock badge is macOS-only')

  test.beforeAll(async ({ mainWindow }) => {
    await resetApp(mainWindow)
    const s = seed(mainWindow)
    const project = await s.createProject({
      name: 'Badge Test',
      color: '#3b82f6',
      path: TEST_PROJECT_PATH
    })
    // Plain shell agents: each main session settles at `idle` (a stopped agent).
    const agentTask = (title: string) =>
      s.createTask({ projectId: project.id, title, status: 'todo', agentId: 'terminal' })
    const a = await agentTask('Stopped A')
    const b = await agentTask('Stopped B')
    const c = await s.createTask({ projectId: project.id, title: 'Unread C', status: 'todo' })
    // A's and B's agents stopped, moved In progress: Needs you (the Needs you rules).
    for (const t of [a, b]) {
      await openTaskById(mainWindow, t.id)
      await waitForPtySession(mainWindow, getMainSessionId(t.id))
      await expect.poll(() => mainState(mainWindow, t.id)).toBe('idle')
      await s.updateTask({ id: t.id, status: 'in_progress' })
    }
    // C is only unread (no agent, in Todo): not in Needs you, not counted.
    await s.updateTask({ id: c.id, needsAttention: true })
    await s.refreshData()
  })

  test.afterAll(async ({ mainWindow }) => {
    await seed(mainWindow).setSetting('app_badge_sources', '[]')
    await seed(mainWindow).setSetting('app_badge_style', 'count')
  })

  test('settings card drives the dock badge', async ({ electronApp, mainWindow }) => {
    await expect.poll(() => dockBadge(electronApp)).toBe('')

    await clickSettings(mainWindow)
    const card = mainWindow.getByTestId('app-badge-settings')
    await expect(card).toBeVisible({ timeout: 5_000 })

    await card.getByTestId('app-badge-source-needs-you').click()
    await expect.poll(() => dockBadge(electronApp)).toBe('2')

    await card.getByRole('combobox', { name: 'Show as' }).click()
    await mainWindow.getByRole('option', { name: 'Dot only' }).click()
    await expect.poll(() => dockBadge(electronApp)).toBe('•')

    await card.getByTestId('app-badge-source-needs-you').click()
    await expect.poll(() => dockBadge(electronApp)).toBe('')
  })
})
