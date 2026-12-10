/**
 * SuperSlay's message window: M (or ⌘⇧O) shows the Agent panel's task — your
 * orchestrator — over the bottom of SuperSlay while that panel is off: its real agent
 * (here a plain shell, so a typed line runs), keys on it as it opens. Esc closes it and
 * stays on SuperSlay; its ⧉ (or G) moves the agent into the Agent panel. With the Agent
 * panel shown on that task, M goes to the panel's own composer instead. The panel's ⚡
 * toggle leaves the task out of the queue.
 */
import {
  test,
  expect,
  seed,
  resetApp,
  TEST_PROJECT_PATH,
  openTaskById,
  enableSuperSlayLab
} from '../fixtures/electron'
import { getMainSessionId, waitForBufferContains, waitForPtySession } from '../fixtures/terminal'
import type { Page } from '@playwright/test'

const superslay = (page: Page) => page.getByTestId('superslay')
const win = (page: Page) => page.getByTestId('superslay-message')
const panel = (page: Page, p: string) => page.locator(`[data-panel-id="superslay:${p}"]`)

/** A key on SuperSlay's own control: what a page's terminal does with focus is beside it. */
async function press(page: Page, key: string): Promise<void> {
  await page.getByTestId('superslay-exit').focus()
  await page.keyboard.press(key)
}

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

test.describe('SuperSlay message window', () => {
  let orchestrator = ''

  test.beforeAll(async ({ mainWindow }) => {
    // SuperSlay is a labs feature; the flag is this device's, so set it before the reset.
    await enableSuperSlayLab(mainWindow)
    await resetApp(mainWindow)
    const s = seed(mainWindow)
    const project = await s.createProject({
      name: 'Slay Message',
      color: '#22c55e',
      path: TEST_PROJECT_PATH
    })
    // A plain shell: a line typed in the window runs, so it shows in the buffer.
    const t = await s.createTask({
      projectId: project.id,
      title: 'The Orchestrator',
      status: 'in_progress',
      agentId: 'terminal'
    })
    orchestrator = t.id
    await s.refreshData()
    await openTaskById(mainWindow, t.id)
    await waitForPtySession(mainWindow, getMainSessionId(t.id))
    await expect.poll(() => mainState(mainWindow, t.id)).toBe('idle')
  })

  test.afterAll(async ({ mainWindow }) => {
    await seed(mainWindow).setSetting('superslay', '{}')
  })

  test('M shows the orchestrator without its panel; Esc closes it; ⧉ and G move it to the panel', async ({
    mainWindow
  }) => {
    await mainWindow.keyboard.press('ControlOrMeta+Shift+S')
    await expect(superslay(mainWindow)).toBeVisible()
    // The Agent panel is shown by default: hide it.
    await expect(panel(mainWindow, 'agent')).toBeVisible()
    await press(mainWindow, 'g')
    await expect(panel(mainWindow, 'agent')).toHaveCount(0)

    // No task picked yet: the window picks one first (the Agent panel's pick too).
    await press(mainWindow, 'm')
    await expect(win(mainWindow)).toBeVisible()
    await win(mainWindow).getByTestId(`orchestrator-pick-${orchestrator}`).click()
    await expect(mainWindow.getByTestId('superslay-message-target')).toHaveText('The Orchestrator')
    await expect(mainWindow.getByTestId('superslay-message-state')).toHaveAttribute(
      'data-state',
      'idle'
    )
    // Its agent, keys on it: a line typed runs in the orchestrator's shell. The output
    // differs from the line typed: only the shell running it prints it.
    await expect
      .poll(() => win(mainWindow).evaluate((el) => el.contains(document.activeElement)), {
        timeout: 10_000
      })
      .toBe(true)
    await mainWindow.keyboard.type("printf 'ssmsg-%s\\n' delivered")
    await mainWindow.keyboard.press('Enter')
    await waitForBufferContains(mainWindow, getMainSessionId(orchestrator), 'ssmsg-delivered')

    // Esc closes the window, not SuperSlay.
    await mainWindow.keyboard.press('Escape')
    await expect(win(mainWindow)).toBeHidden()
    await expect(superslay(mainWindow)).toBeVisible()

    // ⧉: the same agent, in the Agent panel.
    await mainWindow.keyboard.press('ControlOrMeta+Shift+O')
    await expect(win(mainWindow)).toBeVisible()
    await mainWindow.getByTestId('superslay-message-show-in-panel').click()
    await expect(win(mainWindow)).toBeHidden()
    await expect(panel(mainWindow, 'agent')).toBeVisible()

    // G with the window open: the panel takes the agent, the window closes.
    await press(mainWindow, 'g')
    await expect(panel(mainWindow, 'agent')).toHaveCount(0)
    await press(mainWindow, 'm')
    await expect(win(mainWindow)).toBeVisible()
    await press(mainWindow, 'g')
    await expect(win(mainWindow)).toBeHidden()
    await expect(panel(mainWindow, 'agent')).toBeVisible()
  })

  test('with the Agent panel shown on the orchestrator, M goes to the panel; ⚡ leaves it out', async ({
    mainWindow
  }) => {
    await expect(panel(mainWindow, 'agent')).toBeVisible()
    await waitForPtySession(mainWindow, getMainSessionId(orchestrator))
    await expect(async () => {
      await press(mainWindow, 'm')
      expect(
        await panel(mainWindow, 'agent').evaluate((el) => el.contains(document.activeElement))
      ).toBe(true)
    }).toPass({ timeout: 10_000 })
    await expect(win(mainWindow)).toHaveCount(0)

    const leaveOut = mainWindow.getByTestId('superslay-agent-leave-out')
    await expect(leaveOut).toHaveAttribute('aria-pressed', 'false')
    await leaveOut.click()
    await expect(leaveOut).toHaveAttribute('aria-pressed', 'true')
    // The Queue panel's Left out section holds it now.
    await expect(mainWindow.getByTestId('superslay-queue-left-out')).toBeVisible()
  })
})
