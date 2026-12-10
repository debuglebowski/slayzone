/**
 * SuperSlay: the ⚡ footer button counts the tasks waiting on you and takes the window
 * over with them, one task page at a time. Next, Mark done (counted in the header) and
 * the countdown on to the next task; Exit, Esc and the toggle key leave; Settings ›
 * SuperSlay narrows which tasks it takes you through.
 */
import {
  test,
  expect,
  seed,
  resetApp,
  closeSettingsView,
  settingsView,
  TEST_PROJECT_PATH,
  cliRoot,
  cliEnv
} from '../fixtures/electron'
import type { Locator, Page } from '@playwright/test'
import { shortcutKey } from '../fixtures/shortcuts'

const DEFAULT_PINS = ['new', 'superslay', 'search', 'usage-analytics', 'leaderboard']

const superslay = (page: Page) => page.getByTestId('superslay')
// The rail's ⚡ (the sidebar e2e starts in); the tree toolbar's pin: 96-tree-view-filters.
const button = (page: Page) =>
  page.locator('[data-sidebar="footer"]').getByTestId('footer-superslay')
const shownTaskId = (page: Page) => page.getByTestId('superslay-task').getAttribute('data-task-id')

// A task page's Settings panel toggle (the panel shortcut ⌘J drives).
const settingsToggle = (scope: Locator) =>
  scope
    .locator('[data-testid="panel-toggles"]')
    .filter({ has: scope.page().locator('button:has-text("Agent")') })
    .locator('button:has-text("Settings")')
    .first()
const isOn = async (toggle: Locator) =>
  /(?:^|\s)bg-surface-3(?:\s|$)/.test((await toggle.getAttribute('class')) ?? '')

async function openMenuItem(page: Page, testId: string) {
  await page.getByTestId('superslay-menu').click()
  await page.getByTestId(testId).click()
}

test.describe('SuperSlay', () => {
  let first = ''
  let second = ''

  test.beforeAll(async ({ mainWindow, electronApp }) => {
    await resetApp(mainWindow)
    const s = seed(mainWindow)
    const project = await s.createProject({
      name: 'Slay Test',
      color: '#3b82f6',
      path: TEST_PROJECT_PATH
    })
    // Plain shell agents: a page shows a real agent without starting a provider.
    const task = (title: string) =>
      s.createTask({ projectId: project.id, title, status: 'todo', agentId: 'terminal' })
    const a = await task('Waiting A')
    const b = await task('Waiting B')
    await task('Not waiting')
    // Each asks you something (an open `slay report ask` — a blocker, so it waits on you
    // whatever its agent does). Flagged unread one after the other: A has waited longest.
    const hub = cliEnv(await cliRoot(electronApp)).SLAYZONE_HUB_ADDRESS!
    for (const t of [a, b]) {
      const res = await fetch(`http://${hub}/api/tasks/${t.id}/reports`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-slayzone-caller': 'agent' },
        body: JSON.stringify({
          type: 'ask',
          text: `${t.title}: go on?`,
          author: { type: 'agent', id: 'claude-code' }
        })
      })
      expect(res.status).toBe(200)
    }
    await s.updateTask({ id: a.id, needsAttention: true })
    await s.updateTask({ id: b.id, needsAttention: true })
    await s.refreshData()
    first = a.id
    second = b.id
    await mainWindow.evaluate(
      (p) =>
        (
          window as unknown as { __slayzone_tabStore: { setState: (s: unknown) => void } }
        ).__slayzone_tabStore.setState({ sidebarFooterPins: p }),
      DEFAULT_PINS
    )
  })

  test.afterAll(async ({ mainWindow }) => {
    await seed(mainWindow).setSetting('superslay', '{}')
  })

  test('the ⚡ button counts the waiting tasks and opens SuperSlay on the oldest', async ({
    mainWindow
  }) => {
    await expect(button(mainWindow)).toContainText('2')
    await button(mainWindow).click()

    await expect(superslay(mainWindow)).toBeVisible()
    await expect(mainWindow.getByTestId('superslay-waiting-value')).toHaveText('2')
    await expect(mainWindow.getByTestId('superslay-slain-value')).toHaveText('0')
    await expect(mainWindow.getByTestId('superslay-done-value')).toHaveText('0')
    // A 25 min session by default.
    await expect(mainWindow.getByTestId('superslay-time-left-value')).toHaveText(/^2[45]:\d\d$/)
    await expect.poll(() => shownTaskId(mainWindow)).toBe(first)
    await expect(mainWindow.getByTestId('superslay-timeline')).toBeVisible()

    await openMenuItem(mainWindow, 'superslay-next')
    await expect.poll(() => shownTaskId(mainWindow)).toBe(second)

    await mainWindow.getByTestId('superslay-exit').click()
    await expect(superslay(mainWindow)).toBeHidden()
  })

  test('the toggle key enters and Esc leaves', async ({ mainWindow }) => {
    await mainWindow.keyboard.press('ControlOrMeta+Shift+S')
    await expect(superslay(mainWindow)).toBeVisible()
    // Esc in a terminal or field is the agent's. The task page focuses its terminal
    // once that attaches (late under load), and takes focus back from a blur to
    // nowhere: press Esc with focus on a control of SuperSlay's, again if the
    // terminal took it meanwhile.
    await expect(async () => {
      await mainWindow.getByTestId('superslay-advance').focus()
      await mainWindow.keyboard.press('Escape')
      await expect(superslay(mainWindow)).toBeHidden({ timeout: 1_000 })
    }).toPass({ timeout: 10_000 })
  })

  test("a task key acts on SuperSlay's task page, not the tab under it", async ({ mainWindow }) => {
    // A's tab under SuperSlay (on B), its page mounted. (A tab opened on a task not
    // waiting would start its agent, and the task with it would wait.)
    await mainWindow.evaluate(
      (id) =>
        (
          window as unknown as {
            __slayzone_tabStore: { getState: () => { openTask: (id: string) => void } }
          }
        ).__slayzone_tabStore
          .getState()
          .openTask(id),
      first
    )
    const tabSettings = settingsToggle(mainWindow.locator(`[data-task-pane-id="${first}"]`))
    await expect(tabSettings).toBeVisible()
    const tabWasOn = await isOn(tabSettings)

    await button(mainWindow).click()
    await expect.poll(() => shownTaskId(mainWindow)).toBe(second)
    const slaySettings = settingsToggle(mainWindow.getByTestId('superslay-task'))
    await expect(slaySettings).toBeVisible()
    const slayWasOn = await isOn(slaySettings)

    // Wherever focus is (its terminal, as a rule), the page's panel key is the page's.
    await mainWindow.keyboard.press(shortcutKey('panel-settings'))
    await expect.poll(() => isOn(slaySettings)).toBe(!slayWasOn)

    await mainWindow.getByTestId('superslay-exit').click()
    await expect(superslay(mainWindow)).toBeHidden()
    await expect(tabSettings).toBeVisible()
    expect(await isOn(tabSettings)).toBe(tabWasOn)
  })

  test('Mark done counts the task and moves on after the countdown', async ({ mainWindow }) => {
    await button(mainWindow).click()
    // Back on the task shown last (B, from Next above), as it still waits.
    await expect.poll(() => shownTaskId(mainWindow)).toBe(second)

    await openMenuItem(mainWindow, 'superslay-mark-done')
    await expect(mainWindow.getByTestId('superslay-done-value')).toHaveText('1')
    await expect(mainWindow.getByTestId('superslay-slain-value')).toHaveText('1')
    await expect(mainWindow.getByTestId('superslay-waiting-value')).toHaveText('1')
    await expect(mainWindow.getByTestId('superslay-next-toast')).toContainText('Waiting A')
    await mainWindow.getByTestId('superslay-go').click()
    await expect.poll(() => shownTaskId(mainWindow)).toBe(first)
  })

  test('Settings › SuperSlay narrows and orders the tasks it takes you through', async ({
    mainWindow
  }) => {
    await expect(superslay(mainWindow)).toBeVisible()
    await openMenuItem(mainWindow, 'superslay-settings')
    await expect(settingsView(mainWindow)).toBeVisible()
    const page = mainWindow.getByTestId('superslay-settings-page')
    const count = page.getByTestId('superslay-settings-count')
    await expect(count).toHaveText('1 of 1 waiting tasks')
    // The queue preview: the one waiting task, with its open ask.
    const queued = page.getByTestId('superslay-preview-queue').getByTestId('superslay-preview-row')
    await expect(queued).toHaveCount(1)
    await expect(queued).toHaveAttribute('data-reason', 'asks')

    // Only crashed tasks: this one is left out.
    await page
      .getByTestId('conditions-empty')
      .getByRole('button', { name: 'Add condition' })
      .click()
    await mainWindow.getByTestId('add-condition-menu').getByText('Waiting reason').click()
    await mainWindow.getByTestId('condition-values').getByText('Crashed').click()
    await mainWindow.keyboard.press('Escape')
    await expect(count).toHaveText('0 of 1 waiting tasks')
    await expect(
      page.getByTestId('superslay-preview-left').getByTestId('superslay-preview-row')
    ).toHaveCount(1)
    await page.getByRole('button', { name: 'Remove condition' }).click()
    await expect(page.getByTestId('conditions-empty')).toBeVisible()
    await expect(count).toHaveText('1 of 1 waiting tasks')

    // A sort rule: Title, flipped to Z → A.
    await page.getByRole('button', { name: 'Add sort' }).click()
    await mainWindow.getByTestId('add-sort-menu').getByText('Title').click()
    const title = page.locator('[data-testid="sort-rule"][data-field="title"]')
    await expect(title.getByTestId('sort-rule-dir')).toHaveText('A → Z')
    await title.getByTestId('sort-rule-dir').click()
    await expect(title.getByTestId('sort-rule-dir')).toHaveText('Z → A')

    // Waiting reason ranks one value: that one first.
    const reason = page.locator('[data-testid="sort-rule"][data-field="reason"]')
    await reason.getByTestId('sort-rule-values').click()
    const rank = mainWindow.getByTestId('sort-rank')
    for (const label of ['Needs permission', 'Crashed', 'Done', 'Background work'])
      await rank.getByRole('checkbox', { name: label }).click()
    await expect(rank.getByRole('checkbox', { checked: true })).toHaveCount(1)
    await mainWindow.keyboard.press('Escape')
    await expect(reason.getByTestId('sort-rule-values')).toHaveText('Has a question first')

    // Not the project's tasks: none left to slay.
    await page.getByRole('button', { name: 'Add condition' }).first().click()
    await mainWindow.getByTestId('add-condition-menu').getByText('Project').click()
    await mainWindow.getByTestId('condition-values').getByText('Slay Test').click()
    await mainWindow.keyboard.press('Escape')
    await page.getByRole('button', { name: 'Project operator' }).click()
    await mainWindow.getByRole('menuitem', { name: 'is not' }).click()
    await expect(count).toHaveText('0 of 1 waiting tasks')

    await closeSettingsView(mainWindow)
    await expect(mainWindow.getByTestId('superslay-all-slain')).toBeVisible()
    await expect(mainWindow.getByTestId('superslay-waiting-value')).toHaveText('0')
    await mainWindow.getByTestId('superslay-exit').click()
    await expect(superslay(mainWindow)).toBeHidden()
  })
})
