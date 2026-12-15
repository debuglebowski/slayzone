import { test, expect, seed, clickSettings, resetApp, settingsView } from '../fixtures/electron'

test.describe('Settings', () => {
  test.beforeAll(async ({ mainWindow }) => {
    await resetApp(mainWindow)
  })

  const settingsDialog = (mainWindow: import('@playwright/test').Page) => settingsView(mainWindow)

  const openSettingsDialog = async (mainWindow: import('@playwright/test').Page) => {
    const dialog = settingsDialog(mainWindow)
    if (!(await dialog.isVisible().catch(() => false))) {
      await clickSettings(mainWindow)
      await expect(dialog).toBeVisible({ timeout: 5_000 })
    }
    // Default tab is Appearance — wait for it to render rather than nav-switching.
    await expect(dialog.getByText('Color theme')).toBeVisible({ timeout: 5_000 })
    return dialog
  }

  const openTerminalSettings = async (mainWindow: import('@playwright/test').Page) => {
    const dialog = settingsDialog(mainWindow)
    if (await dialog.isVisible().catch(() => false)) {
      await mainWindow.keyboard.press('Escape')
      await expect(dialog).not.toBeVisible({ timeout: 5_000 })
    }
    await openSettingsDialog(mainWindow)
    // The default agent is a hub setting. The only hub is local, so the nav lists
    // its pages as plain Workspace pages.
    await dialog.getByTestId('settings-nav-workspace-agents').click()
    await expect(dialog.getByTestId('default-agent-select-picker')).toBeVisible({ timeout: 5_000 })
  }

  test('open settings dialog', async ({ mainWindow }) => {
    await openSettingsDialog(mainWindow)
  })

  test('Cmd+, opens settings dialog', async ({ mainWindow }) => {
    await mainWindow.keyboard.press('Meta+,')
    await expect(settingsDialog(mainWindow)).toBeVisible({ timeout: 5_000 })
    await expect(settingsDialog(mainWindow).getByText('Color theme')).toBeVisible({
      timeout: 5_000
    })
  })

  test('switch theme to dark', async ({ mainWindow }) => {
    const dialog = await openSettingsDialog(mainWindow)
    await dialog.locator('aside button').filter({ hasText: 'Appearance' }).first().click()
    const modeTrigger = dialog.locator('[data-slot="select-trigger"]').first()
    await modeTrigger.click()
    await mainWindow.getByRole('option', { name: 'Dark', exact: true }).click()
    await expect(mainWindow.locator('html')).toHaveClass(/dark/)
  })

  test('switch theme to light', async ({ mainWindow }) => {
    const dialog = await openSettingsDialog(mainWindow)
    await dialog.locator('aside button').filter({ hasText: 'Appearance' }).first().click()
    const modeTrigger = dialog.locator('[data-slot="select-trigger"]').first()
    await modeTrigger.click()
    await mainWindow.getByRole('option', { name: /Light/ }).click()
    await expect(mainWindow.locator('html')).not.toHaveClass(/dark/)
  })

  test('Panels section lists General and every panel page', async ({ mainWindow }) => {
    const view = await openSettingsDialog(mainWindow)
    await expect(view.getByTestId('settings-nav-panels')).toHaveText('General')
    await expect(view.getByTestId('settings-nav-panels-terminal')).toBeVisible()
    await view.getByTestId('settings-nav-panels').click()
    await expect(view.getByTestId('settings-nav-panels')).toHaveAttribute('aria-current', 'page')
    // About holds diagnostics; CLI has its own page.
    await view.getByTestId('settings-nav-about').click()
    await expect(view.getByText('Diagnostics enabled')).toBeVisible()
    await view.getByTestId('settings-nav-cli').click()
    await expect(view.getByRole('button', { name: /Install|Reinstall/ })).toBeVisible()
  })

  test('default agent setting saves from UI', async ({ mainWindow }) => {
    const s = seed(mainWindow)
    await mainWindow.keyboard.press('Escape')
    await expect(settingsDialog(mainWindow)).not.toBeVisible({ timeout: 3_000 })

    await openTerminalSettings(mainWindow)

    const modeTrigger = settingsDialog(mainWindow).getByTestId('default-agent-select')
    await modeTrigger.click()
    await mainWindow.getByRole('option', { name: 'Codex', exact: true }).click()
    await expect(modeTrigger).toHaveText(/Codex/)
    await expect.poll(async () => s.getSetting('default_agent_id')).toBe('codex')

    // Restore default to claude-code so subsequent tests get the real default
    await s.setSetting('default_agent_id', 'claude-code')
  })

  test('default agent Random: pick it, choose the pool, new tasks get one of it', async ({
    mainWindow
  }) => {
    const s = seed(mainWindow)
    await s.setSetting('default_agent_id', 'codex')
    await openTerminalSettings(mainWindow)
    const dialog = settingsDialog(mainWindow).getByTestId('default-agent-select-picker')

    await dialog.getByTestId('default-agent-random').click()
    await expect(dialog.getByTestId('default-agent-pool')).toBeVisible()
    await expect(dialog.getByTestId('default-agent-select')).toHaveCount(0)
    // Starts from the agent it was; that one is locked (a pool is never empty).
    await expect.poll(async () => s.getSetting('default_agent_id')).toBe('random:codex')
    await expect(dialog.getByTestId('default-agent-pool-codex')).toBeDisabled()

    await dialog.getByTestId('default-agent-pool-claude-chat').click()
    await expect.poll(async () => s.getSetting('default_agent_id')).toBe('random:claude-chat,codex')
    await expect(dialog.getByTestId('default-agent-pool-codex')).toBeEnabled()

    const project = await s.createProject({ name: 'Random agent', color: '#3b82f6' })
    for (let i = 0; i < 6; i++) {
      const task = await s.createTask({ projectId: project.id, title: `Random agent ${i}` })
      expect(['claude-chat', 'codex']).toContain(task?.agent_id)
    }

    // The Providers page (split from Agents) marks the pool.
    await settingsDialog(mainWindow).getByTestId('settings-nav-workspace-providers').click()
    const list = settingsDialog(mainWindow).getByTestId('provider-list')
    await expect(list.getByTestId('provider-pool-claude-chat')).toBeVisible({ timeout: 5_000 })
    await expect(list.getByTestId('provider-pool-codex')).toBeVisible()
    await expect(list.getByTestId('provider-pool-claude-code')).toHaveCount(0)
    await expect(settingsDialog(mainWindow).getByTestId('default-agent-select-picker')).toHaveCount(
      0
    )

    await s.setSetting('default_agent_id', 'claude-code')
  })

  test('close settings dialog', async ({ mainWindow }) => {
    await mainWindow.keyboard.press('Escape')
    await expect(settingsDialog(mainWindow)).not.toBeVisible({ timeout: 3_000 })
  })
})
