/**
 * Settings › Slay Mode › Tasks start: Unfocused (the default — the keys stay on
 * Slay Mode's controls until ⏎) or Focused (the keys go straight into the task shown, its
 * terminal here). Focused holds for entering Slay Mode, next / previous (from Slay Mode and
 * from inside the task) and a pick from the queue; ⇧Esc still leaves the task.
 * Two tasks whose shell agents stopped and wait on you.
 */
import type { Page } from '@playwright/test'
import {
  test,
  expect,
  seed,
  resetApp,
  enableSlayModeLab,
  openTaskById,
  closeSettingsView,
  settingsView,
  TEST_PROJECT_PATH
} from '../fixtures/electron'
import { getMainSessionId, waitForPtySession } from '../fixtures/terminal'
import { shortcutKey } from '../fixtures/shortcuts'

const slayMode = (page: Page) => page.getByTestId('slay-mode')
const shownTaskId = (page: Page) => page.getByTestId('slay-mode-task').getAttribute('data-task-id')
const storedTaskFocus = (page: Page) =>
  page.evaluate(async () => {
    const raw = await window.getTrpcVanillaClient().settings.get.query({ key: 'slay-mode' })
    return (raw ? JSON.parse(raw) : {}).taskFocus ?? null
  })
// Where focus is: on Slay Mode, in its task panel, in a terminal.
const focus = (page: Page) =>
  page.evaluate(() => {
    const active = document.activeElement
    const inside = (sel: string) => !!document.querySelector(sel)?.contains(active)
    return {
      onSlayMode: inside('[data-testid="slay-mode"]'),
      inTask: inside('[data-panel-id="slay-mode:task"]'),
      inTerminal: !!active?.classList.contains('xterm-helper-textarea')
    }
  })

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

/** Shown, the keys in its terminal: task mode. */
async function showsFocused(page: Page, taskId: string): Promise<void> {
  await expect.poll(() => shownTaskId(page)).toBe(taskId)
  await expect(slayMode(page)).toHaveAttribute('data-mode', 'task')
  await expect.poll(() => focus(page)).toEqual({ onSlayMode: true, inTask: true, inTerminal: true })
}

/** Shown, the keys Slay Mode's for a while after its terminal attached: control mode. */
async function showsUnfocused(page: Page, taskId: string): Promise<void> {
  await expect.poll(() => shownTaskId(page)).toBe(taskId)
  await expect(page.getByTestId('slay-mode-task').locator('.xterm-helper-textarea')).toBeAttached()
  await expect(slayMode(page)).toHaveAttribute('data-mode', 'control')
  for (let i = 0; i < 5; i++) {
    expect(await focus(page)).toEqual({ onSlayMode: true, inTask: false, inTerminal: false })
    await page.waitForTimeout(100)
  }
}

/** Settings › Slay Mode › Moving on › Tasks start. */
async function setTaskFocus(page: Page, label: 'Focused' | 'Unfocused'): Promise<void> {
  await page.getByTestId('slay-mode-menu').click()
  await page.getByTestId('slay-mode-settings').click()
  await expect(settingsView(page)).toBeVisible()
  const section = page.getByTestId('slay-mode-section-moving')
  await section.getByRole('button', { name: 'Moving on' }).click()
  await expect(section).toHaveAttribute('data-open', 'true')
  const choice = page.getByTestId('slay-mode-settings-task-focus')
  await choice.click()
  await page.getByRole('option', { name: label, exact: true }).click()
  await expect(choice).toHaveText(label)
  await expect.poll(() => storedTaskFocus(page)).toBe(label.toLowerCase())
  await closeSettingsView(page)
}

test.describe('Slay Mode › Tasks start', () => {
  let first = ''
  let second = ''

  test.beforeAll(async ({ mainWindow }) => {
    await enableSlayModeLab(mainWindow)
    await resetApp(mainWindow)
    const s = seed(mainWindow)
    const project = await s.createProject({
      name: 'Slay Focus',
      color: '#a855f7',
      path: TEST_PROJECT_PATH
    })
    const task = (title: string) =>
      s.createTask({ projectId: project.id, title, status: 'todo', agentId: 'terminal' })
    const a = await task('Focus A')
    const b = await task('Focus B')
    const idle = await task('Not waiting')
    for (const t of [a, b]) {
      await openTaskById(mainWindow, t.id)
      await waitForPtySession(mainWindow, getMainSessionId(t.id))
      await expect.poll(() => mainState(mainWindow, t.id)).toBe('idle')
    }
    // Neither on screen: the task in the active tab is never left unread.
    await openTaskById(mainWindow, idle.id)
    await s.updateTask({ id: a.id, needsAttention: true, status: 'in_progress' })
    await s.updateTask({ id: b.id, needsAttention: true, status: 'in_progress' })
    await s.refreshData()
    first = a.id
    second = b.id
  })

  test.afterAll(async ({ mainWindow }) => {
    await seed(mainWindow).setSetting('slay-mode', '{}')
  })

  test("Settings from Slay Mode's menu keeps the keys: the closing menu gives none back under it", async ({
    mainWindow
  }) => {
    await mainWindow.keyboard.press('ControlOrMeta+Shift+S')
    await expect(slayMode(mainWindow)).toBeVisible()
    const openSettings = async () => {
      await mainWindow.getByTestId('slay-mode-menu').click()
      await mainWindow.getByTestId('slay-mode-settings').click()
      await expect(settingsView(mainWindow)).toBeVisible()
    }
    // Once before: loaded, Settings shows at once, before the menu has faded out.
    await openSettings()
    await closeSettingsView(mainWindow)
    await openSettings()
    // At once, while the menu still fades out: a menu of the page opens, and stays open.
    await mainWindow
      .getByTestId('slay-mode-settings-page')
      .getByTestId('conditions-empty')
      .getByRole('button', { name: 'Add condition' })
      .click()
    const menu = mainWindow.getByTestId('add-condition-menu')
    await expect(menu).toBeVisible()
    await expect(mainWindow.locator('[role="menu"]')).toHaveCount(0)
    await mainWindow.waitForTimeout(300)
    await expect(menu).toBeVisible()
    expect(
      await mainWindow.evaluate(() => document.activeElement?.getAttribute('data-testid'))
    ).not.toBe('slay-mode-menu')
    await mainWindow.keyboard.press('Escape')
    await expect(menu).toBeHidden()
    await closeSettingsView(mainWindow)
    await mainWindow.getByTestId('slay-mode-exit').click()
    await expect(slayMode(mainWindow)).toBeHidden()
  })

  test('Unfocused by default: entering, J / K and a pick keep the keys on Slay Mode', async ({
    mainWindow
  }) => {
    await mainWindow.keyboard.press('ControlOrMeta+Shift+S')
    await showsUnfocused(mainWindow, first)
    await mainWindow.keyboard.press('j')
    await showsUnfocused(mainWindow, second)
    await mainWindow.keyboard.press('k')
    await showsUnfocused(mainWindow, first)
    await mainWindow.getByTestId(`slay-mode-queue-row-${second}`).click()
    await expect.poll(() => shownTaskId(mainWindow)).toBe(second)
    await expect(slayMode(mainWindow)).toHaveAttribute('data-mode', 'control')
    expect((await focus(mainWindow)).inTask).toBe(false)
  })

  test('Focused: every task shows with the keys in it; ⇧Esc still leaves', async ({
    mainWindow
  }) => {
    await expect(slayMode(mainWindow)).toBeVisible()
    await setTaskFocus(mainWindow, 'Focused')

    // Previous / next, from Slay Mode (K) and from inside the task (⌘]).
    await mainWindow.keyboard.press('k')
    await showsFocused(mainWindow, first)
    await mainWindow.keyboard.press(shortcutKey('slay-mode-next'))
    await showsFocused(mainWindow, second)
    // ⇧Esc leaves the task, and the keys stay out until another task shows.
    await mainWindow.keyboard.press('Shift+Escape')
    await expect(slayMode(mainWindow)).toHaveAttribute('data-mode', 'control')
    for (let i = 0; i < 5; i++) {
      expect((await focus(mainWindow)).inTask).toBe(false)
      await mainWindow.waitForTimeout(100)
    }
    // Picked from the queue.
    await mainWindow.getByTestId(`slay-mode-queue-row-${first}`).click()
    await showsFocused(mainWindow, first)
    // Entering: the task shown last.
    await mainWindow.keyboard.press('Shift+Escape')
    await mainWindow.keyboard.press('Escape')
    await expect(slayMode(mainWindow)).toBeHidden()
    await mainWindow.keyboard.press('ControlOrMeta+Shift+S')
    await showsFocused(mainWindow, first)
  })

  test('back to Unfocused: the next task shows on Slay Mode again', async ({ mainWindow }) => {
    await expect(slayMode(mainWindow)).toBeVisible()
    await mainWindow.keyboard.press('Shift+Escape')
    await setTaskFocus(mainWindow, 'Unfocused')
    await mainWindow.keyboard.press('j')
    await showsUnfocused(mainWindow, second)
    await mainWindow.getByTestId('slay-mode-exit').click()
    await expect(slayMode(mainWindow)).toBeHidden()
  })
})
