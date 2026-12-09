/**
 * App icon badge — the "App icon badge" settings card drives the macOS dock badge:
 * enabling "Tasks that need you" shows the Needs-you count live (no dialog close
 * needed), the dot style swaps the number for a dot, and turning it off clears the
 * badge. Unread alone does not count: the group (`agentGroup`) decides.
 */
import { test, expect, seed, resetApp, clickSettings, cliRoot, cliEnv } from '../fixtures/electron'
import type { ElectronApplication } from '@playwright/test'

const dockBadge = (electronApp: ElectronApplication): Promise<string> =>
  electronApp.evaluate(({ app }) => app.dock?.getBadge() ?? '')

test.describe('App icon badge', () => {
  test.skip(process.platform !== 'darwin', 'dock badge is macOS-only')

  test.beforeAll(async ({ mainWindow, electronApp }) => {
    await resetApp(mainWindow)
    const s = seed(mainWindow)
    const project = await s.createProject({ name: 'Badge Test', color: '#3b82f6' })
    const a = await s.createTask({ projectId: project.id, title: 'Asks A', status: 'todo' })
    const b = await s.createTask({ projectId: project.id, title: 'Asks B', status: 'todo' })
    const c = await s.createTask({ projectId: project.id, title: 'Unread C', status: 'todo' })
    // A and B ask you something (an open ask: Needs you whatever their agent does).
    const hub = cliEnv(await cliRoot(electronApp)).SLAYZONE_HUB_ADDRESS!
    for (const t of [a, b]) {
      const res = await fetch(`http://${hub}/api/tasks/${t.id}/reports`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-slayzone-caller': 'agent' },
        body: JSON.stringify({
          type: 'ask',
          text: `${t.title}?`,
          author: { type: 'agent', id: 'claude-code' }
        })
      })
      expect(res.status).toBe(200)
    }
    // C is only unread (no agent): not in Needs you, not counted.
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
