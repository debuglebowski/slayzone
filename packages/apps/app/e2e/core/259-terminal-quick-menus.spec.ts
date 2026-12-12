import type { Page } from '@playwright/test'
import { test, expect, seed, resetApp, TEST_PROJECT_PATH } from '../fixtures/electron'
import { layoutOf, openTaskWithLayout, storedLayout } from '../fixtures/task-layout'

// The agent panel's ⊞ (its one session button) opens a menu with a row per kind:
// Terminal, and Agent (the task's own provider), each with Split (a pane beside the
// shown session) and Tab (a new session tab). The tab bar has no split button.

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

test.describe('Agent panel: ⊞ splits or adds a terminal or an agent', () => {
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

  test('⊞ → Agent: Split splits beside the session; ⊞ → Terminal: Tab opens a new session', async ({
    mainWindow: page
  }) => {
    const taskId = await openTaskWithLayout(page, projectId, 'Quick 1', LAYOUT, ['terminal'])
    const bar = page.locator('[data-testid="terminal-tabbar"]:visible').first()
    await expect.poll(async () => (await tabsOf(page, taskId)).length).toBe(1)
    const [main] = await tabsOf(page, taskId)

    // One session button, the ⊞; no split button beside it.
    await expect(bar.getByTestId('terminal-tab-split')).toHaveCount(0)
    const add = bar.getByTestId('terminal-tab-add')
    await expect(add.locator('svg.lucide-grid-2x2-plus')).toBeVisible()

    // A row per kind, Split then Tab on each.
    await add.click()
    const terminalRow = page.getByRole('group', { name: 'Terminal' })
    const agentRow = page.getByRole('group', { name: 'Agent' })
    await expect(terminalRow.getByRole('menuitem')).toHaveText(['Split', 'Tab'])
    await expect(agentRow.getByRole('menuitem')).toHaveText(['Split', 'Tab'])
    await expect(terminalRow.getByTestId('terminal-split-terminal')).toBeVisible()
    await expect(terminalRow.getByTestId('terminal-new-terminal')).toBeVisible()
    await expect(agentRow.getByTestId('terminal-new-agent')).toBeVisible()

    await agentRow.getByTestId('terminal-split-agent').click()
    await expect
      .poll(async () => (await tabsOf(page, taskId)).filter((t) => !t.isMain))
      .toEqual([expect.objectContaining({ mode: main.mode })])

    await expect(bar.locator('[data-panel-split] [data-panel-tab]')).toHaveCount(2)
    await expect
      .poll(async () => {
        const layout = await storedLayout(page, taskId)
        return layout?.columns[0]?.slots[0]?.tabs.map(
          (tab) => 'joined' in tab && tab.joined === true
        )
      })
      .toEqual([false, true])

    // The new pane's terminal takes focus once it mounts (that would close a menu
    // opened before it): let it land first.
    await expect
      .poll(() =>
        page.evaluate(
          () => document.activeElement?.classList.contains('xterm-helper-textarea') ?? false
        )
      )
      .toBe(true)
    await add.click()
    await page.getByTestId('terminal-new-terminal').click()
    await expect
      .poll(async () =>
        (await tabsOf(page, taskId))
          .filter((t) => !t.isMain)
          .map((t) => t.mode)
          .sort()
      )
      .toEqual([main.mode, 'terminal'].sort())
  })
})
