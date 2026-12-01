import type { Page } from '@playwright/test'
import { test, expect, seed, resetApp, TEST_PROJECT_PATH } from '../fixtures/electron'
import {
  box,
  layoutOf,
  openTaskWithLayout,
  panel,
  strip,
  stripTabs,
  tab
} from '../fixtures/task-layout'

// A group's tabs are pills, like the agent's session tabs, and sit in the shown
// panel: on a row of their own at the top of its frame when its header uses its
// left side (Git: its tabs), or on its header's left when that holds just its name
// (Processes, Settings).

const LAYOUT = layoutOf([
  { id: 'terminal', slots: [{ id: 'terminal', tabs: ['terminal'] }] },
  { id: 'mid', slots: [{ id: 's-group', tabs: ['diff', 'processes', 'settings'], active: 'diff' }] }
])

const groupStrip = (page: Page) => strip(page).locator('[data-tabstrip="s-group"]')

test.describe('Layout: group tabs as pills, placed per panel', () => {
  let projectId = ''

  test.beforeAll(async ({ mainWindow }) => {
    await resetApp(mainWindow)
    const p = await seed(mainWindow).createProject({
      name: 'Group pills',
      color: '#22c55e',
      path: TEST_PROJECT_PATH
    })
    projectId = p.id
  })

  test('the pills sit in the shown panel: own row for Git, the header for Processes and Settings', async ({
    mainWindow: page
  }) => {
    await openTaskWithLayout(page, projectId, 'Pills 1', LAYOUT, ['diff'])
    // One strip per group, in the shown panel's frame, in tab order.
    await expect(groupStrip(page)).toHaveCount(1)
    await expect(panel(page, 'diff').locator('[data-tabstrip="s-group"]')).toBeVisible()
    expect(await stripTabs(page, 's-group')).toEqual(['diff', 'processes', 'settings'])
    // Git's header holds its own tabs: the pills get a row of their own above it.
    await expect(panel(page, 'diff').locator('[data-panel-header] [data-tabstrip]')).toHaveCount(0)
    const frame = await box(panel(page, 'diff'))
    const row = await box(groupStrip(page))
    expect(row.y).toBeGreaterThanOrEqual(frame.y)
    expect(row.y + row.height).toBeLessThanOrEqual(frame.y + 48)

    // Processes' header holds just its name: the pills take its place.
    await tab(page, 'processes').click()
    await expect(
      panel(page, 'processes').locator('[data-panel-header] [data-tabstrip="s-group"]')
    ).toBeVisible()
    await expect(groupStrip(page)).toHaveCount(1)

    await tab(page, 'settings').click()
    await expect(
      panel(page, 'settings').locator('[data-panel-header] [data-tabstrip="s-group"]')
    ).toBeVisible()
    await expect(groupStrip(page)).toHaveCount(1)
  })

  test('a tab chosen from the keyboard keeps the focus in the strip of the panel it shows', async ({
    mainWindow: page
  }) => {
    await openTaskWithLayout(page, projectId, 'Pills 2', LAYOUT, ['diff'])
    await tab(page, 'processes').focus()
    await page.keyboard.press('Enter')
    await expect(
      panel(page, 'processes').locator('[data-panel-header] [data-tabstrip="s-group"]')
    ).toBeVisible()
    await expect(tab(page, 'processes')).toBeFocused()
  })
})
