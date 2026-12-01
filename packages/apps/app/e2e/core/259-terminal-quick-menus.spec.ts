import type { Page } from '@playwright/test'
import { test, expect, seed, resetApp, TEST_PROJECT_PATH } from '../fixtures/electron'
import { layoutOf, openTaskWithLayout, panel } from '../fixtures/task-layout'

// The agent panel's split and + each open a quick menu: a new terminal or a new
// agent (the task's own provider) — split beside the shown session, or as a new
// session tab.

type Tab = { id: string; groupId: string; mode: string; isMain: boolean }
const tabsOf = (page: Page, taskId: string) =>
  page.evaluate(
    (id) =>
      (
        window as unknown as {
          getTrpcVanillaClient: () => {
            taskTerminals: { list: { query: (i: { taskId: string }) => Promise<Tab[]> } }
          }
        }
      )
        .getTrpcVanillaClient()
        .taskTerminals.list.query({ taskId: id }),
    taskId
  )

const LAYOUT = layoutOf([{ id: 'terminal', slots: [{ id: 'terminal', tabs: ['terminal'] }] }])

test.describe('Agent panel: split and + pick a terminal or an agent', () => {
  let projectId = ''

  test.beforeAll(async ({ mainWindow }) => {
    await resetApp(mainWindow)
    const p = await seed(mainWindow).createProject({
      name: 'Quick menus',
      color: '#14b8a6',
      path: TEST_PROJECT_PATH
    })
    projectId = p.id
  })

  test('split → Agent splits beside the session; + → Terminal opens a new session', async ({
    mainWindow: page
  }) => {
    const taskId = await openTaskWithLayout(page, projectId, 'Quick 1', LAYOUT, ['terminal'])
    const bar = panel(page, 'terminal').getByTestId('terminal-tabbar')
    await expect.poll(async () => (await tabsOf(page, taskId)).length).toBe(1)
    const [main] = await tabsOf(page, taskId)

    await bar.getByTestId('terminal-tab-split').click()
    await expect(page.getByTestId('terminal-split-terminal')).toBeVisible()
    await page.getByTestId('terminal-split-agent').click()
    await expect
      .poll(async () => (await tabsOf(page, taskId)).filter((t) => !t.isMain))
      .toEqual([expect.objectContaining({ groupId: main.groupId, mode: main.mode })])

    await bar.getByTestId('terminal-tab-add').click()
    await expect(page.getByTestId('terminal-new-agent')).toBeVisible()
    await page.getByTestId('terminal-new-terminal').click()
    await expect
      .poll(async () =>
        (await tabsOf(page, taskId)).filter((t) => t.groupId !== main.groupId).map((t) => t.mode)
      )
      .toEqual(['terminal'])
  })
})
