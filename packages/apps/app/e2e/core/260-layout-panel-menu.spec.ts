import type { Page } from '@playwright/test'
import { test, expect, seed, resetApp, TEST_PROJECT_PATH } from '../fixtures/electron'
import { box, layoutOf, openTaskWithLayout, panel, storedLayout } from '../fixtures/task-layout'

// Every panel's header ends with one ⋯ menu: its own items, then the panel's —
// Split beside ▸ and New tab ▸ (the Add panel picker), Rename panel, Hide panel,
// Close panel.

const IDS = ['diff', 'processes', 'settings', 'browser', 'editor']
const LAYOUT = layoutOf([
  { id: 'terminal', slots: [{ id: 'terminal', tabs: ['terminal'] }] },
  ...IDS.map((id) => ({ id, slots: [{ id: `s-${id}`, tabs: [id] }] }))
])

type Stored = {
  columns: {
    slots: { id: string; hidden?: boolean; tabs: { instanceId: string; joined?: boolean }[] }[]
  }[]
  instances: Record<string, { kind: string; name?: string }>
}
const stored = async (page: Page, taskId: string) =>
  (await storedLayout(page, taskId)) as unknown as Stored
const slotTabs = async (page: Page, taskId: string, slotId: string) =>
  (await stored(page, taskId)).columns.flatMap((c) => c.slots).find((s) => s.id === slotId)?.tabs ??
  []
/** A menu item by test id: the open menu's (a hidden tab keeps its closed menu mounted). */
const item = (page: Page, testId: string) => page.locator(`[data-testid="${testId}"]:visible`)
const menuOf = (page: Page, id: string) =>
  panel(page, id).locator('[data-panel-header] [data-testid="panel-menu"]:visible').first()

test.describe('Layout: one ⋯ panel menu on every panel', () => {
  test.describe.configure({ timeout: 90_000 })
  let projectId = ''
  let n = 0

  test.beforeAll(async ({ mainWindow }) => {
    await resetApp(mainWindow)
    const p = await seed(mainWindow).createProject({
      name: 'Panel menu',
      color: '#8b5cf6',
      path: TEST_PROJECT_PATH
    })
    projectId = p.id
  })

  const open = (page: Page) =>
    openTaskWithLayout(page, projectId, `Panel menu ${++n}`, LAYOUT, ['terminal', ...IDS])

  test('each header ends with ⋯; the agent keeps its own items above the panel items', async ({
    mainWindow: page
  }) => {
    await open(page)
    for (const id of IDS) {
      const menu = menuOf(page, id)
      await expect(menu, id).toBeVisible()
      // At the header's far right.
      const header = await box(menu.locator('xpath=ancestor::*[@data-panel-header][1]'))
      const b = await box(menu)
      expect(header.x + header.width - (b.x + b.width), id).toBeLessThan(14)
    }
    await page
      .locator('[data-testid="terminal-tabbar"]:visible')
      .first()
      .getByTestId('terminal-menu-trigger')
      .click()
    await expect(page.getByRole('menuitem', { name: 'Inject title' })).toBeVisible()
    await expect(item(page, 'panel-menu-split')).toBeVisible()
    await expect(item(page, 'panel-menu-close')).toBeVisible()
    await page.keyboard.press('Escape')
  })

  test('Split beside shows the pick beside the panel; New tab adds it to the group', async ({
    mainWindow: page
  }) => {
    const taskId = await open(page)
    await menuOf(page, 'diff').click()
    await item(page, 'panel-menu-split').click()
    await item(page, 'panel-split-processes').click()
    await expect
      .poll(async () =>
        (await slotTabs(page, taskId, 's-diff')).map((t) => [
          t.instanceId.split(':')[0],
          !!t.joined
        ])
      )
      .toEqual([
        ['diff', false],
        ['processes', true]
      ])

    await menuOf(page, 'editor').click()
    await item(page, 'panel-menu-new-tab').click()
    await item(page, 'panel-tab-browser').click()
    await expect
      .poll(async () =>
        (await slotTabs(page, taskId, 's-editor')).map((t) => [
          t.instanceId.split(':')[0],
          !!t.joined
        ])
      )
      .toEqual([
        ['editor', false],
        ['browser', false]
      ])
  })

  test('Rename panel names it; Hide panel hides it; Close panel closes it', async ({
    mainWindow: page
  }) => {
    const taskId = await open(page)
    await menuOf(page, 'diff').click()
    await item(page, 'panel-menu-rename').click()
    const dialog = page.getByTestId('rename-panel-dialog')
    await dialog.getByLabel('Panel name').fill('Review')
    await dialog.getByRole('button', { name: 'Save' }).click()
    await expect.poll(async () => (await stored(page, taskId)).instances.diff?.name).toBe('Review')

    await menuOf(page, 'settings').click()
    await item(page, 'panel-menu-hide').click()
    await expect(panel(page, 'settings')).toBeHidden()

    await menuOf(page, 'processes').click()
    await item(page, 'panel-menu-close').click()
    await expect(panel(page, 'processes')).toBeHidden()
  })
})
