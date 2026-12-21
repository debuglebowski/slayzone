/**
 * Slay Mode's Smart sort rule: added from Settings › Slay Mode › Order, it orders the
 * queue by a weighted blend (Importance, Quick, Unblocks, Waited). Its presets and
 * sliders reorder the preview at once, and each queued row says why it is there, with
 * its size and the Next run its agent stated.
 */
import {
  test,
  expect,
  seed,
  resetApp,
  enableSlayModeLab,
  settingsView,
  TEST_PROJECT_PATH,
  openTaskById
} from '../fixtures/electron'
import { getMainSessionId, waitForPtySession } from '../fixtures/terminal'
import type { ElectronApplication, Page } from '@playwright/test'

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

/** Its agent runs a real turn (the user's) and stops: a finished turn, no longer a new task. */
async function finishTurn(electronApp: ElectronApplication, taskId: string): Promise<void> {
  await electronApp.evaluate(async ({}, sid: string) => {
    const g = globalThis as Record<string, unknown>
    await (g.__markSessionUserInput as (s: string) => Promise<void>)(sid)
    const notify = g.__notifyPtyState as (s: string, next: string, prev: string) => Promise<void>
    await notify(sid, 'running', 'idle')
    await notify(sid, 'idle', 'running')
  }, getMainSessionId(taskId))
}

test.describe('Slay Mode Smart order', () => {
  let small = ''
  let big = ''

  test.beforeAll(async ({ mainWindow, electronApp }) => {
    await enableSlayModeLab(mainWindow)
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
    // Both finished their turn (In progress, unread): a review each. XS takes ~2 min; XL
    // ~60 min, and its agent said it works alone 90 min once you answer.
    for (const t of [a, b]) await finishTurn(electronApp, t.id)
    await s.updateTask({
      id: a.id,
      needsAttention: true,
      status: 'in_progress',
      taskSizeEstimate: 1
    })
    await s.updateTask({
      id: b.id,
      needsAttention: true,
      status: 'in_progress',
      taskSizeEstimate: 8,
      taskSizeEstimateBy: 'agent',
      nextTurnTimeEstimateMinutes: 90
    })
    // No sort rules: the Smart rule is added below.
    await s.setSetting('slay-mode', JSON.stringify({ sorts: [] }))
    await s.refreshData()
    small = a.id
    big = b.id
    await mainWindow.evaluate(
      (p) =>
        (
          window as unknown as { __slayzone_tabStore: { setState: (s: unknown) => void } }
        ).__slayzone_tabStore.setState({ sidebarFooterPins: p }),
      ['new', 'slay-mode', 'search', 'usage-analytics', 'leaderboard']
    )
  })

  test.afterAll(async ({ mainWindow }) => {
    await seed(mainWindow).setSetting('slay-mode', '{}')
  })

  test('a Smart rule orders the queue, its presets reorder it, rows say why', async ({
    mainWindow
  }) => {
    await mainWindow.locator('[data-sidebar="footer"]').getByTestId('footer-slay-mode').click()
    await expect(mainWindow.getByTestId('slay-mode')).toBeVisible()
    await mainWindow.getByTestId('slay-mode-menu').click()
    await mainWindow.getByTestId('slay-mode-settings').click()
    await expect(settingsView(mainWindow)).toBeVisible()
    const page = mainWindow.getByTestId('slay-mode-settings-page')
    const rows = page.getByTestId('slay-mode-preview-queue').getByTestId('slay-mode-preview-row')
    await expect(rows).toHaveCount(2)
    // No Smart rule yet: no chips.
    await expect(page.getByTestId('slay-mode-chip-why')).toHaveCount(0)

    await page.getByRole('button', { name: 'Add sort' }).click()
    await mainWindow.getByTestId('add-sort-menu').getByRole('option', { name: 'Smart' }).click()
    const rule = page.locator('[data-testid="sort-rule"][data-field="smart"]')
    await expect(rule.getByTestId('sort-rule-smart')).toHaveText('Balanced')

    // Balanced: the big review first — answering it unblocks a 90 min run.
    await expect(rows.nth(0)).toHaveAttribute('data-task-id', big)
    await expect(rows.nth(0).getByTestId('slay-mode-chip-why')).toHaveText('unblocks ~90 min')
    await expect(rows.nth(0).getByTestId('slay-mode-chip-size')).toHaveAttribute('data-size', 'XL')
    await expect(rows.nth(0).getByTestId('slay-mode-chip-next-turn')).toHaveText(
      'next turn ~1h 30m'
    )
    await expect(rows.nth(1)).toHaveAttribute('data-task-id', small)
    await expect(rows.nth(1).getByTestId('slay-mode-chip-size')).toHaveAttribute('data-size', 'XS')

    // Clear the queue: quick ones first.
    await rule.getByTestId('sort-rule-smart').click()
    await mainWindow.getByTestId('slay-mode-smart-preset-clear').click()
    await expect(rule.getByTestId('sort-rule-smart')).toHaveText('Clear the queue')
    await expect(rows.nth(0)).toHaveAttribute('data-task-id', small)
    await expect(rows.nth(0).getByTestId('slay-mode-chip-why')).toHaveText('quick · ~2 min')

    // A slider moved off every preset: Custom.
    const unblocks = mainWindow.getByTestId('slay-mode-smart-weight-unblocks').getByRole('slider')
    await unblocks.focus()
    await mainWindow.keyboard.press('ArrowRight')
    await expect(rule.getByTestId('sort-rule-smart')).toHaveText('Custom')
    await mainWindow.keyboard.press('Escape')

    // Kept: the settings carry the rule and its weights.
    await expect
      .poll(async () => {
        const raw = await seed(mainWindow).getSetting('slay-mode')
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
