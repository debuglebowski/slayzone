import type { Page } from '@playwright/test'
import { test, expect, seed, resetApp, TEST_PROJECT_PATH } from '../fixtures/electron'
import {
  box,
  layoutOf,
  openTaskWithLayout,
  panel,
  storedLayout,
  strip,
  stripTabs
} from '../fixtures/task-layout'

// A group splits like the agent's terminals: its split button shows another of its
// tabs beside the shown one, both in one pill (a split); × on a tab of the split
// gives it its own pill again.

const LAYOUT = layoutOf([
  { id: 'terminal', slots: [{ id: 'terminal', tabs: ['terminal'] }] },
  { id: 'mid', slots: [{ id: 's-group', tabs: ['diff', 'processes', 'settings'], active: 'diff' }] }
])

type StoredTab = { instanceId: string; joined?: boolean }
const groupTabs = async (page: Page, taskId: string) => {
  const l = (await storedLayout(page, taskId)) as {
    columns: { slots: { id: string; tabs: StoredTab[] }[] }[]
  } | null
  return l?.columns.flatMap((c) => c.slots).find((s) => s.id === 's-group')?.tabs ?? []
}

test.describe('Layout: split a group like the agent terminals', () => {
  let projectId = ''

  test.beforeAll(async ({ mainWindow }) => {
    await resetApp(mainWindow)
    const p = await seed(mainWindow).createProject({
      name: 'Group split',
      color: '#0ea5e9',
      path: TEST_PROJECT_PATH
    })
    projectId = p.id
  })

  test('the split button shows a tab beside the shown one; × unsplits it', async ({
    mainWindow: page
  }) => {
    const taskId = await openTaskWithLayout(page, projectId, 'Split 1', LAYOUT, ['diff'])
    await strip(page).getByTestId('group-split-menu').click()
    await page.getByTestId('group-split-settings').click()
    await expect
      .poll(() => groupTabs(page, taskId))
      .toEqual([
        { instanceId: 'diff' },
        { instanceId: 'settings', joined: true },
        { instanceId: 'processes' }
      ])
    // Side by side, in one pill.
    await expect(panel(page, 'diff')).toBeVisible()
    await expect(panel(page, 'settings')).toBeVisible()
    const git = await box(panel(page, 'diff'))
    const settings = await box(panel(page, 'settings'))
    expect(Math.abs(git.y - settings.y)).toBeLessThan(2)
    expect(settings.x).toBeGreaterThan(git.x + git.width - 2)
    const pill = strip(page).locator('[data-panel-split]')
    await expect(pill.locator('[data-panel-tab]')).toHaveCount(2)
    expect(await stripTabs(page, 's-group')).toEqual(['diff', 'settings', 'processes'])

    // × on Settings: its own pill again, right after the split; Git shows alone.
    await pill.locator('[data-panel-tab="settings"]').hover()
    await page.getByRole('button', { name: 'Unsplit Settings' }).click()
    await expect
      .poll(() => groupTabs(page, taskId))
      .toEqual([{ instanceId: 'diff' }, { instanceId: 'settings' }, { instanceId: 'processes' }])
    await expect(strip(page).locator('[data-panel-split]')).toHaveCount(0)
    await expect(panel(page, 'diff')).toBeVisible()
    await expect(panel(page, 'settings')).toBeHidden()
  })
})
