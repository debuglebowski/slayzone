/**
 * SuperSlay's Smart sort rule: added from Settings › SuperSlay › Order, it orders the
 * queue by a weighted blend (Importance, Quick, Unblocks, Waited). Its presets and
 * sliders reorder the preview at once, and each queued row says why it is there, with
 * its size and the Next run its agent stated.
 */
import {
  test,
  expect,
  seed,
  resetApp,
  enableSuperSlayLab,
  settingsView,
  TEST_PROJECT_PATH,
  openTaskById
} from '../fixtures/electron'
import { getMainSessionId, waitForPtySession } from '../fixtures/terminal'
import type { Page } from '@playwright/test'

const mainState = (page: Page, taskId: string) =>
  page.evaluate(
    (id) =>
      (
        window as unknown as {
          __slayzone_terminalStateStore: { getState: () => { byId: Record<string, string> } }
        }
      ).__slayzone_terminalStateStore.getState().byId[id],
    getMainSessionId(taskId)
  )

test.describe('SuperSlay Smart order', () => {
  let small = ''
  let big = ''

  test.beforeAll(async ({ mainWindow }) => {
    await enableSuperSlayLab(mainWindow)
    await resetApp(mainWindow)
    const s = seed(mainWindow)
    const project = await s.createProject({
      name: 'Smart Test',
      color: '#3b82f6',
      path: TEST_PROJECT_PATH
    })
    const task = (title: string) =>
      s.createTask({ projectId: project.id, title, status: 'todo', agentId: 'terminal' })
    const a = await task('Small review')
    const b = await task('Big review')
    const idle = await task('Elsewhere')
    for (const t of [a, b]) {
      await openTaskById(mainWindow, t.id)
      await waitForPtySession(mainWindow, getMainSessionId(t.id))
      await expect.poll(() => mainState(mainWindow, t.id)).toBe('idle')
    }
    await openTaskById(mainWindow, idle.id)
    // Both finished their turn: a review each. XS takes ~2 min; XL ~60 min, and its
    // agent said it works alone 90 min once you answer.
    await s.updateTask({ id: a.id, needsAttention: true, acknowledged: false, taskSizeEstimate: 1 })
    await s.updateTask({
      id: b.id,
      needsAttention: true,
      acknowledged: false,
      taskSizeEstimate: 8,
      taskSizeEstimateBy: 'agent',
      nextTurnTimeEstimateMinutes: 90
    })
    // No sort rules: the Smart rule is added below.
    await s.setSetting('superslay', JSON.stringify({ sorts: [] }))
    await s.refreshData()
    small = a.id
    big = b.id
    await mainWindow.evaluate(
      (p) =>
        (
          window as unknown as { __slayzone_tabStore: { setState: (s: unknown) => void } }
        ).__slayzone_tabStore.setState({ sidebarFooterPins: p }),
      ['new', 'superslay', 'search', 'usage-analytics', 'leaderboard']
    )
  })

  test.afterAll(async ({ mainWindow }) => {
    await seed(mainWindow).setSetting('superslay', '{}')
  })

  test('a Smart rule orders the queue, its presets reorder it, rows say why', async ({
    mainWindow
  }) => {
    await mainWindow.locator('[data-sidebar="footer"]').getByTestId('footer-superslay').click()
    await expect(mainWindow.getByTestId('superslay')).toBeVisible()
    await mainWindow.getByTestId('superslay-menu').click()
    await mainWindow.getByTestId('superslay-settings').click()
    await expect(settingsView(mainWindow)).toBeVisible()
    const page = mainWindow.getByTestId('superslay-settings-page')
    const rows = page.getByTestId('superslay-preview-queue').getByTestId('superslay-preview-row')
    await expect(rows).toHaveCount(2)
    // No Smart rule yet: no chips.
    await expect(page.getByTestId('superslay-chip-why')).toHaveCount(0)

    await page.getByRole('button', { name: 'Add sort' }).click()
    await mainWindow.getByTestId('add-sort-menu').getByRole('option', { name: 'Smart' }).click()
    const rule = page.locator('[data-testid="sort-rule"][data-field="smart"]')
    await expect(rule.getByTestId('sort-rule-smart')).toHaveText('Balanced')

    // Balanced: the big review first — answering it unblocks a 90 min run.
    await expect(rows.nth(0)).toHaveAttribute('data-task-id', big)
    await expect(rows.nth(0).getByTestId('superslay-chip-why')).toHaveText('unblocks ~90 min')
    await expect(rows.nth(0).getByTestId('superslay-chip-size')).toHaveAttribute('data-size', 'XL')
    await expect(rows.nth(0).getByTestId('superslay-chip-next-turn')).toHaveText(
      'next turn ~1h 30m'
    )
    await expect(rows.nth(1)).toHaveAttribute('data-task-id', small)
    await expect(rows.nth(1).getByTestId('superslay-chip-size')).toHaveAttribute('data-size', 'XS')

    // Clear the queue: quick ones first.
    await rule.getByTestId('sort-rule-smart').click()
    await mainWindow.getByTestId('superslay-smart-preset-clear').click()
    await expect(rule.getByTestId('sort-rule-smart')).toHaveText('Clear the queue')
    await expect(rows.nth(0)).toHaveAttribute('data-task-id', small)
    await expect(rows.nth(0).getByTestId('superslay-chip-why')).toHaveText('quick · ~2 min')

    // A slider moved off every preset: Custom.
    const unblocks = mainWindow.getByTestId('superslay-smart-weight-unblocks').getByRole('slider')
    await unblocks.focus()
    await mainWindow.keyboard.press('ArrowRight')
    await expect(rule.getByTestId('sort-rule-smart')).toHaveText('Custom')
    await mainWindow.keyboard.press('Escape')

    // Kept: the settings carry the rule and its weights.
    await expect
      .poll(async () => {
        const raw = await seed(mainWindow).getSetting('superslay')
        return JSON.parse(raw ?? '{}').sorts
      })
      .toEqual([
        {
          field: 'smart',
          dir: 'asc',
          order: [],
          weights: { importance: 1, quick: 5, unblocks: 2, waited: 2 }
        }
      ])
  })
})
