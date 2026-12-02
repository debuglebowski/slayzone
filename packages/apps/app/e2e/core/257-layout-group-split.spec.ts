import type { Page } from '@playwright/test'
import { test, expect, seed, resetApp, TEST_PROJECT_PATH } from '../fixtures/electron'
import {
  box,
  dragTo,
  layoutOf,
  openTaskWithLayout,
  panel,
  settled,
  storedLayout,
  strip,
  stripTabs,
  tab
} from '../fixtures/task-layout'

// A group splits like the agent's terminals: drag a tab onto the middle of another
// pill to show it beside that one, in one pill (a split); drag it beside a pill to
// give it its own pill again. There is no split button.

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

  test('a tab dragged onto another pill splits with it; dragged beside it, it separates', async ({
    mainWindow: page
  }) => {
    const taskId = await openTaskWithLayout(page, projectId, 'Split 1', LAYOUT, ['diff'])
    await expect(strip(page).getByTestId('group-split-menu')).toHaveCount(0)
    await dragTo(page, tab(page, 'settings'), tab(page, 'diff'), 0.5, 0.5, async () => {
      await expect(page.getByTestId('layout-drop-indicator')).toHaveAttribute('data-drop', 'join')
    })
    await expect
      .poll(() => groupTabs(page, taskId))
      .toEqual([
        { instanceId: 'diff' },
        { instanceId: 'settings', joined: true },
        { instanceId: 'processes' }
      ])
    await settled(page)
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

    // Dragged onto the left edge of Processes' pill: its own pill again, shown alone
    // (a moved tab shows).
    await dragTo(page, tab(page, 'settings'), tab(page, 'processes'), 0.08, 0.5)
    await expect
      .poll(() => groupTabs(page, taskId))
      .toEqual([{ instanceId: 'diff' }, { instanceId: 'settings' }, { instanceId: 'processes' }])
    await settled(page)
    await expect(strip(page).locator('[data-panel-split]')).toHaveCount(0)
    await expect(panel(page, 'settings')).toBeVisible()
    await expect(panel(page, 'diff')).toBeHidden()
  })
})
