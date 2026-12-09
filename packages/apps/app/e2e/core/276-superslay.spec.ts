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

const panel = (page: Page, p: string) => page.locator(`[data-superslay-panel="${p}"]`)

async function openMenuItem(page: Page, testId: string) {
  await page.getByTestId('superslay-menu').click()
  await page.getByTestId(testId).click()
}

test.describe('SuperSlay', () => {
  let first = ''
  let second = ''
  let projectId = ''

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
    projectId = project.id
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
    // Queue, Task and Agent by default; the Timeline only when switched on.
    for (const p of ['queue', 'task', 'agent']) await expect(panel(mainWindow, p)).toBeVisible()
    await expect(mainWindow.getByTestId('superslay-timeline')).toHaveCount(0)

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
      await mainWindow.getByTestId('superslay-exit').focus()
      await mainWindow.keyboard.press('Escape')
      await expect(superslay(mainWindow)).toBeHidden({ timeout: 1_000 })
    }).toPass({ timeout: 10_000 })
  })

  test("the panels' keys switch them, J / K and the queue move, ⏎ and ⌃Esc hand the keys over", async ({
    mainWindow
  }) => {
    await button(mainWindow).click()
    await expect.poll(() => shownTaskId(mainWindow)).toBe(second)
    const needsYou = mainWindow.getByTestId('superslay-queue-needs-you')
    await expect(needsYou.getByTestId(`superslay-queue-row-${first}`)).toBeVisible()
    await expect(needsYou.getByTestId(`superslay-queue-row-${second}`)).toHaveAttribute(
      'data-active',
      ''
    )
    // A key on SuperSlay's own control: what the page's terminal does with focus is beside it.
    const press = async (key: string) => {
      await mainWindow.getByTestId('superslay-exit').focus()
      await mainWindow.keyboard.press(key)
    }

    await press('q')
    await expect(panel(mainWindow, 'queue')).toHaveCount(0)
    await expect(mainWindow.getByTestId('superslay-toggle-queue')).toHaveAttribute(
      'aria-pressed',
      'false'
    )
    await press('l')
    await expect(mainWindow.getByTestId('superslay-timeline')).toBeVisible()
    await press('l')
    await press('g')
    await expect(panel(mainWindow, 'agent')).toHaveCount(0)
    // The last panel shown stays.
    await press('t')
    await expect(panel(mainWindow, 'task')).toBeVisible()
    await press('q')
    await press('g')
    for (const p of ['queue', 'task', 'agent']) await expect(panel(mainWindow, p)).toBeVisible()
    await expect(mainWindow.getByTestId('superslay-timeline')).toHaveCount(0)

    await press('k')
    await expect.poll(() => shownTaskId(mainWindow)).toBe(first)
    await press('j')
    await expect.poll(() => shownTaskId(mainWindow)).toBe(second)
    await needsYou.getByTestId(`superslay-queue-row-${first}`).click()
    await expect.poll(() => shownTaskId(mainWindow)).toBe(first)
    await needsYou.getByTestId(`superslay-queue-row-${second}`).click()
    await expect.poll(() => shownTaskId(mainWindow)).toBe(second)

    // H presses the page's Snooze (its key shown on it), as A its Acknowledge.
    const page = mainWindow.getByTestId('superslay-task')
    await expect(page.getByTestId('acknowledge').locator('kbd')).toHaveText('A')
    await expect(page.getByTestId('snooze').locator('kbd')).toHaveText('H')
    await press('h')
    await expect(mainWindow.getByTestId('snooze-input')).toBeVisible()
    await mainWindow.keyboard.press('Escape')
    await expect(mainWindow.getByTestId('snooze-input')).toBeHidden()
    await expect(superslay(mainWindow)).toBeVisible()

    await press('?')
    await expect(mainWindow.getByTestId('superslay-keys')).toBeVisible()
    await mainWindow.keyboard.press('Escape')
    await expect(mainWindow.getByTestId('superslay-keys')).toBeHidden()
    await expect(superslay(mainWindow)).toBeVisible()

    // ⏎: the keys are the task's (Esc too); ⌃Esc takes them back.
    const exit = mainWindow.getByTestId('superslay-exit')
    await press('Enter')
    await expect(superslay(mainWindow)).toHaveAttribute('data-mode', 'task')
    await expect(exit).toContainText('Back')
    await mainWindow.keyboard.press('Escape')
    await expect(superslay(mainWindow)).toBeVisible()
    await mainWindow.keyboard.press('Control+Escape')
    await expect(superslay(mainWindow)).toHaveAttribute('data-mode', 'control')
    await expect(exit).toContainText('Exit')
    // A press in the task hands it the keys; one elsewhere on SuperSlay takes them back.
    await mainWindow.getByTestId('superslay-task').click({ position: { x: 300, y: 300 } })
    await expect(superslay(mainWindow)).toHaveAttribute('data-mode', 'task')
    await mainWindow.getByTestId('superslay-stats').click()
    await expect(superslay(mainWindow)).toHaveAttribute('data-mode', 'control')

    await exit.click()
    await expect(superslay(mainWindow)).toBeHidden()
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

  test('Settings › SuperSlay narrows the tasks it takes you through', async ({ mainWindow }) => {
    await expect(superslay(mainWindow)).toBeVisible()
    await openMenuItem(mainWindow, 'superslay-settings')
    await expect(settingsView(mainWindow)).toBeVisible()
    const page = mainWindow.getByTestId('superslay-settings-page')
    await expect(page.getByTestId('superslay-settings-count')).toHaveText('1 of 1 waiting tasks')

    const finished = page.getByTestId('superslay-settings-reason-finished')
    await expect(finished).toHaveAttribute('aria-checked', 'true')
    await finished.click()
    await expect(finished).toHaveAttribute('aria-checked', 'false')
    await finished.click()
    await expect(finished).toHaveAttribute('aria-checked', 'true')

    // Not the project's tasks: none left to slay.
    await page.getByTestId('superslay-settings-projects').click()
    await mainWindow.getByTestId(`superslay-settings-project-${projectId}`).click()
    await mainWindow.keyboard.press('Escape')
    await expect(page.getByTestId('superslay-settings-projects')).toContainText('No projects')
    await expect(page.getByTestId('superslay-settings-count')).toHaveText('0 of 1 waiting tasks')

    await closeSettingsView(mainWindow)
    await expect(mainWindow.getByTestId('superslay-all-slain')).toBeVisible()
    await expect(mainWindow.getByTestId('superslay-waiting-value')).toHaveText('0')
    await mainWindow.getByTestId('superslay-exit').click()
    await expect(superslay(mainWindow)).toBeHidden()
  })
})
