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

    const card = settingsDialog(mainWindow).getByTestId('default-agent-select-picker')
    await card.getByTestId('default-agent-option-codex').click()
    await expect(card.getByTestId('default-agent-option-codex')).toHaveAttribute(
      'aria-checked',
      'true'
    )
    await expect(card.getByTestId('default-agent-summary')).toHaveText(/Codex/)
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

    // How it picks: with both limit rules off, the usage of this machine's own sign-ins
    // plays no part and the odds are equal.
    await expect(dialog.getByTestId('random-skip-percent')).toHaveValue('95')
    await dialog.getByTestId('random-skip-percent').fill('80')
    await dialog.getByTestId('random-skip-percent').press('Enter')
    await expect
      .poll(async () => s.getSetting('default_agent_id'))
      .toBe('random:claude-chat,codex;skip=80')
    await dialog.getByTestId('random-skip').click()
    await dialog.getByTestId('random-odds-limits').click()
    await expect
      .poll(async () => s.getSetting('default_agent_id'))
      .toBe('random:claude-chat,codex;odds=equal;skip=off')
    await expect(dialog.getByTestId('default-agent-odds-codex')).toHaveText('50%')

    const project = await s.createProject({ name: 'Random agent', color: '#3b82f6' })
    for (let i = 0; i < 6; i++) {
      const task = await s.createTask({ projectId: project.id, title: `Random agent ${i}` })
      expect(['claude-chat', 'codex']).toContain(task?.agent_id)
    }

    // The Agent providers page (split from Agents) marks the pool.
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

  test('agent startup and idle close save from the Agents page', async ({ mainWindow }) => {
    const s = seed(mainWindow)
    await openTerminalSettings(mainWindow)
    const view = settingsDialog(mainWindow)

    await view.getByTestId('agent-startup-mode-instant').click()
    await expect(view.getByTestId('agent-startup-mode-instant')).toHaveAttribute(
      'aria-checked',
      'true'
    )
    await expect.poll(async () => s.getSetting('terminal_agent_startup')).toBe('instant')

    const idle = view.getByTestId('agent-auto-close-idle')
    const wasOn = (await idle.getAttribute('aria-checked')) === 'true'
    await idle.click()
    await expect.poll(async () => s.getSetting('terminal_auto_close_idle')).toBe(wasOn ? '0' : '1')
    await expect(view.getByLabel('Idle timeout', { exact: true })).toHaveCount(wasOn ? 0 : 1)

    await s.setSetting('terminal_agent_startup', 'manual')
    await s.setSetting('terminal_auto_close_idle', wasOn ? '1' : '0')
  })

  test('composer suggestions: drag to reorder, open one to edit', async ({ mainWindow }) => {
    const s = seed(mainWindow)
    const stored = async () =>
      JSON.parse((await s.getSetting('chat_composer_suggestions')) ?? '[]') as Array<{
        id: string
        showIn: string
      }>
    await s.setSetting(
      'chat_composer_suggestions',
      JSON.stringify([
        { id: 'one', label: '', prompt: 'First prompt', showIn: 'always' },
        { id: 'two', label: '', prompt: 'Second prompt', showIn: 'always' }
      ])
    )
    await openTerminalSettings(mainWindow)
    const editor = settingsDialog(mainWindow).getByTestId('composer-suggestions-editor')
    await editor.scrollIntoViewIfNeeded()
    const handles = editor.getByTestId('composer-suggestion-drag')
    await expect(handles).toHaveCount(2)
    const from = await handles.nth(0).boundingBox()
    const to = await editor.getByTestId('composer-suggestion-row').nth(1).boundingBox()
    if (!from || !to) throw new Error('no box')
    await mainWindow.mouse.move(from.x + from.width / 2, from.y + from.height / 2)
    await mainWindow.mouse.down()
    await mainWindow.mouse.move(from.x + from.width / 2, to.y + to.height - 4, { steps: 12 })
    await mainWindow.mouse.up()
    await expect.poll(async () => (await stored()).map((x) => x.id)).toEqual(['two', 'one'])
    // dnd-kit swallows clicks until a 50 ms timer set at the drop: a later timer runs after it.
    await mainWindow.evaluate(() => new Promise((resolve) => setTimeout(resolve, 60)))

    await editor.getByTestId('composer-suggestion-toggle').nth(0).click()
    await expect(editor.getByTestId('composer-suggestion-label')).toHaveAttribute(
      'placeholder',
      'Second prompt'
    )
    await editor.getByTestId('composer-suggestion-show-in').click()
    await mainWindow.getByRole('option', { name: 'With messages' }).click()
    await expect.poll(async () => (await stored())[0]?.showIn).toBe('has-messages')
    await s.setSetting('chat_composer_suggestions', '[]')
  })

  test('close settings dialog', async ({ mainWindow }) => {
    await mainWindow.keyboard.press('Escape')
    await expect(settingsDialog(mainWindow)).not.toBeVisible({ timeout: 3_000 })
  })
})
