/**
 * SuperSlay's message window: M (or ⌘⇧O) opens a line to the Agent panel's task — your
 * orchestrator — while that panel is off. ⏎ sends it (here into a plain shell, so the
 * line runs) and logs it above the composer with how far it got (a terminal takes it at
 * once: Sent). The log stays for the session; Esc closes the window and stays on
 * SuperSlay; its ⧉ shows the task's agent in the Agent panel. With the Agent panel shown
 * on that task, M goes to the panel's own composer instead. The panel's ⚡ toggle leaves
 * the task out of the queue.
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

/** A 1×1 PNG. */
const PNG =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg=='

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

  test('M sends a line and logs it as Sent; the log stays; Esc closes; ⧉ shows the panel', async ({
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
    const input = mainWindow.getByTestId('superslay-message-input')
    await expect(input).toBeFocused()
    // The output differs from the line typed: only the shell running it prints it.
    await input.fill("printf 'ssmsg-%s\\n' delivered")
    await input.press('Enter')
    await expect(input).toHaveValue('')
    const row = mainWindow.getByTestId('superslay-message-row')
    await expect(row).toHaveCount(1)
    await expect(row).toContainText("printf 'ssmsg-%s\\n' delivered")
    await expect(row).toHaveAttribute('data-status', 'sent')
    await expect(row.getByTestId('superslay-message-status')).toHaveText('Sent')
    await waitForBufferContains(mainWindow, getMainSessionId(orchestrator), 'ssmsg-delivered')

    // Esc closes the window, not SuperSlay; the log is there when it opens again.
    await mainWindow.keyboard.press('Escape')
    await expect(win(mainWindow)).toBeHidden()
    await expect(superslay(mainWindow)).toBeVisible()
    await mainWindow.keyboard.press('ControlOrMeta+Shift+O')
    await expect(win(mainWindow)).toBeVisible()
    await expect(row).toHaveCount(1)

    // ⧉: the task's agent, in the Agent panel.
    await mainWindow.getByTestId('superslay-message-show-in-panel').click()
    await expect(win(mainWindow)).toBeHidden()
    await expect(panel(mainWindow, 'agent')).toBeVisible()
  })

  test('images go along: 📎, paste and drop each attach one; a terminal gets their paths', async ({
    mainWindow
  }) => {
    // The last test left the Agent panel shown: hide it; M opens the window on its task.
    await expect(panel(mainWindow, 'agent')).toBeVisible()
    await press(mainWindow, 'g')
    await expect(panel(mainWindow, 'agent')).toHaveCount(0)
    await press(mainWindow, 'm')
    await expect(win(mainWindow)).toBeVisible()
    const input = mainWindow.getByTestId('superslay-message-input')
    await expect(input).toBeFocused()

    // 📎: the picker.
    await mainWindow.getByTestId('superslay-message-attach-input').setInputFiles({
      name: 'picked.png',
      mimeType: 'image/png',
      buffer: Buffer.from(PNG, 'base64')
    })
    const chips = win(mainWindow).getByTestId('chat-attachment-chip')
    await expect(chips).toHaveCount(1)

    // Paste into the line, and a drop anywhere on the window.
    await mainWindow.evaluate((png) => {
      const file = (name: string) =>
        new File([Uint8Array.from(atob(png), (c) => c.charCodeAt(0))], name, { type: 'image/png' })
      const pasted = new DataTransfer()
      pasted.items.add(file('pasted.png'))
      document
        .querySelector('[data-testid="superslay-message-input"]')!
        .dispatchEvent(
          new ClipboardEvent('paste', { clipboardData: pasted, bubbles: true, cancelable: true })
        )
      const dropped = new DataTransfer()
      dropped.items.add(file('dropped.png'))
      const frame = document.querySelector('[data-testid="superslay-message-files"]')!
      for (const type of ['dragenter', 'dragover', 'drop'])
        frame.dispatchEvent(
          new DragEvent(type, { dataTransfer: dropped, bubbles: true, cancelable: true })
        )
    }, PNG)
    await expect(chips).toHaveCount(3)
    await expect(chips.nth(1)).toContainText('pasted.png')
    await expect(chips.nth(2)).toContainText('dropped.png')

    // Sent: logged with its files; the terminal got each image as its path.
    await input.fill('echo ssimg-sent')
    await input.press('Enter')
    await expect(chips).toHaveCount(0)
    const row = mainWindow.getByTestId('superslay-message-row').last()
    await expect(row).toContainText('echo ssimg-sent')
    await expect(row).toHaveAttribute('data-status', 'sent')
    await expect(row.locator('[data-testid="chat-message-attachments"] button')).toHaveCount(3)
    for (const name of ['picked.png', 'pasted.png', 'dropped.png'])
      await waitForBufferContains(mainWindow, getMainSessionId(orchestrator), `![${name}](`)

    // ⧉ puts the Agent panel back for the next test.
    await mainWindow.getByTestId('superslay-message-show-in-panel').click()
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
