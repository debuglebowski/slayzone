import { test, expect, resetApp } from '../fixtures/electron'

test.describe('App launch', () => {
  test.beforeEach(async ({ mainWindow }) => {
    await resetApp(mainWindow)
  })

  test('shows main window with empty state', async ({ mainWindow }) => {
    // The empty-state copy lives in HomeDetail, which only renders inside the
    // ACTIVE home tab. resetApp reloads the renderer; if the home tab isn't the
    // active view afterwards the copy is mounted in a display:none container →
    // the element exists but reports `hidden` for the whole timeout. Activate the
    // home tab first (wait for its icon to render after the reload), then assert.
    const homeIcon = mainWindow.locator('.lucide-house, .lucide-home').first()
    await expect(homeIcon).toBeVisible({ timeout: 10_000 })
    await homeIcon.click({ timeout: 3_000 }).catch(() => {})
    // HomeDetail's no-projects page (ProjectsEmptyState).
    await expect(mainWindow.getByTestId('projects-empty-state')).toBeVisible({
      timeout: 10_000
    })
  })

  test('empty state opens Create Project on the start option clicked', async ({ mainWindow }) => {
    const homeIcon = mainWindow.locator('.lucide-house, .lucide-home').first()
    await expect(homeIcon).toBeVisible({ timeout: 10_000 })
    await homeIcon.click({ timeout: 3_000 }).catch(() => {})
    const emptyState = mainWindow.getByTestId('projects-empty-state')
    await expect(emptyState).toBeVisible({ timeout: 10_000 })

    await emptyState.getByRole('button', { name: 'Linear' }).click()
    const dialog = mainWindow.getByRole('dialog', { name: 'Create Project' })
    await expect(dialog).toBeVisible({ timeout: 5_000 })
    await expect(dialog.getByRole('button', { name: 'Create and continue' })).toBeVisible()
    await mainWindow.keyboard.press('Escape')
    await expect(dialog).toBeHidden()
  })

  test('main process has correct app name', async ({ electronApp }) => {
    const appName = await electronApp.evaluate(async ({ app }) => app.name)
    expect(appName).toBe('slayzone')
  })

  test('test windows keep running when other shard windows cover them', async ({ electronApp }) => {
    const switches = await electronApp.evaluate(({ app }) =>
      [
        'disable-background-timer-throttling',
        'disable-backgrounding-occluded-windows',
        'disable-renderer-backgrounding'
      ].map((name) => [name, app.commandLine.hasSwitch(name)])
    )
    expect(switches).toEqual([
      ['disable-background-timer-throttling', true],
      ['disable-backgrounding-occluded-windows', true],
      ['disable-renderer-backgrounding', true]
    ])
  })

  test('does not create splash window in Playwright mode', async ({ electronApp }) => {
    const dataWindows = electronApp.windows().filter((w) => w.url().startsWith('data:'))
    expect(dataWindows).toHaveLength(0)
  })
})
