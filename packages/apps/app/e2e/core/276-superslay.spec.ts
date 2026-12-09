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
import type { Page } from '@playwright/test'

const DEFAULT_PINS = ['new', 'superslay', 'search', 'usage-analytics', 'leaderboard']

const superslay = (page: Page) => page.getByTestId('superslay')
// The rail's ⚡ (the sidebar e2e starts in); the tree toolbar's pin: 96-tree-view-filters.
const button = (page: Page) =>
  page.locator('[data-sidebar="footer"]').getByTestId('footer-superslay')
const shownTaskId = (page: Page) => page.getByTestId('superslay-task').getAttribute('data-task-id')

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
    // once that attaches, which can land after a blur (late under load): press Esc
    // with focus outside any field, again if the terminal took it meanwhile.
    await expect(async () => {
      await mainWindow.evaluate(() => (document.activeElement as HTMLElement | null)?.blur())
      await mainWindow.keyboard.press('Escape')
      await expect(superslay(mainWindow)).toBeHidden({ timeout: 1_000 })
    }).toPass({ timeout: 10_000 })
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
    await expect(finished).toHaveAttribute('aria-pressed', 'true')
    await finished.click()
    await expect(finished).toHaveAttribute('aria-pressed', 'false')
    await finished.click()
    await expect(finished).toHaveAttribute('aria-pressed', 'true')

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
