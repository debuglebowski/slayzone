/**
 * Slay Mode moves on as you send, not once the agent reports its turn: a message sent
 * from a chat task's composer reads as working at once (`assumeTurnStarted`,
 * `terminal-state-reducer.ts`) — the agent's own `running` trails the send by the
 * workspace baseline and the trip back through the hub. Here: the first `running`
 * the renderer shows is the assumed one, and Slay Mode slays the task. Against the
 * scripted fake CLI.
 */
import fs from 'node:fs'
import { enableSlayModeLab, resetApp, seed } from '../fixtures/electron'
import { echoTurn, expect, reply, step, test, type ChatHarness } from '../fixtures/chat'

type Store = {
  getState(): { byId: Record<string, string>; assumedById: Record<string, unknown> }
  subscribe(cb: (s: ReturnType<Store['getState']>) => void): () => void
}

/** Leave the first reply waiting on us, then keep the agent busy after we answer. */
async function waitingChat(chat: ChatHarness, release: string) {
  const task = await chat.openTask({
    title: 'Slay at send',
    scenario: {
      processes: [
        {
          turns: [echoTurn(), [step.waitForFile(release), ...reply('Second.')]],
          defaultTurn: echoTurn()
        }
      ]
    }
  })
  await task.send('first')
  await expect(task.panel.getByText('echo: first')).toBeVisible()
  return task
}

test.describe('Slay Mode, moving on at send', () => {
  test.beforeAll(async ({ mainWindow }) => {
    // Slay Mode is a labs feature; the flag is this device's, so set it before the reset.
    await enableSlayModeLab(mainWindow)
    await resetApp(mainWindow)
  })

  test('a chat message slays the task before its agent reports the turn', async ({
    chat
  }, testInfo) => {
    // Holds the second turn: the task stays dealt with while the test looks.
    const release = testInfo.outputPath('release-turn')
    const t = await waitingChat(chat, release)

    const slayMode = t.page.getByTestId('slay-mode')
    await t.page.keyboard.press('ControlOrMeta+Shift+S')
    await expect(slayMode).toBeVisible()
    await expect(t.page.getByTestId('slay-mode-task')).toHaveAttribute('data-task-id', t.taskId)

    // How the session first reads `running` after the send: assumed, or reported.
    const sessionId = `${t.taskId}:${t.tabId}`
    await t.page.evaluate((sid) => {
      const w = window as unknown as Record<string, unknown>
      const store = w.__slayzone_terminalStateStore as Store
      w.__firstRunning = null
      const stop = store.subscribe((s) => {
        if (s.byId[sid] !== 'running') return
        w.__firstRunning = { assumed: !!s.assumedById?.[sid] }
        stop()
      })
    }, sessionId)

    // Into the task (⏎), and a reply from its composer.
    await expect(slayMode).toBeFocused()
    await t.page.keyboard.press('Enter')
    await expect(slayMode).toHaveAttribute('data-mode', 'task')
    const composer = t.page.getByTestId('slay-mode-task').locator('[data-chat-panel] textarea')
    await expect(composer).toBeFocused()
    await t.page.keyboard.type('go on')
    await t.page.keyboard.press('Enter')

    await expect(t.page.getByTestId('slay-mode-all-slain')).toBeVisible()
    await expect(t.page.getByTestId('slay-mode-slain-value')).toHaveText('1')
    expect(
      await t.page.evaluate(() => (window as unknown as Record<string, unknown>).__firstRunning)
    ).toEqual({ assumed: true })

    // The agent's own turn confirms it: still working, nothing assumed any more.
    await expect
      .poll(() =>
        t.page.evaluate((sid) => {
          const store = (window as unknown as Record<string, unknown>)
            .__slayzone_terminalStateStore as Store
          const s = store.getState()
          return { state: s.byId[sid], assumed: !!s.assumedById[sid] }
        }, sessionId)
      )
      .toEqual({ state: 'running', assumed: false })
    // The last page returns to its active tab underneath Slay Mode. Its chat mounts
    // again and requests focus. No click or .focus() to rescue the next shortcut.
    const returned = t.page.locator(`[data-task-pane-id="${t.taskId}"] [data-chat-panel] textarea`)
    await expect(returned).toBeAttached()
    await expect(slayMode).toBeFocused()
    await t.page.keyboard.press('?')
    await expect(t.page.getByTestId('slay-mode-keys')).toBeVisible()
    await t.page.keyboard.press('Escape')
    await expect(t.page.getByTestId('slay-mode-keys')).toBeHidden()
    await t.page.keyboard.press('Escape')
    await expect(slayMode).toBeHidden()
    await returned.focus()
    await expect(returned).toBeFocused()
    fs.writeFileSync(release, '')
  })
})

test.describe('Slay Mode, advancing between chats', () => {
  test.beforeAll(async ({ mainWindow }) => {
    await enableSlayModeLab(mainWindow)
    await resetApp(mainWindow)
  })

  test('after a reply, shortcuts work immediately and only the next composer gets the draft', async ({
    chat
  }, testInfo) => {
    const next = await chat.openTask({
      title: 'Next waiting chat',
      spawn: 'on-send',
      scenario: { processes: [] }
    })
    const release = testInfo.outputPath('release-turn')
    const first = await waitingChat(chat, release)
    const { page } = first
    const slayMode = page.getByTestId('slay-mode')
    const shown = page.getByTestId('slay-mode-task')
    const s = seed(page)
    await page.keyboard.press('ControlOrMeta+Shift+S')
    await expect(shown).toHaveAttribute('data-task-id', first.taskId)
    await s.updateTask({
      id: next.taskId,
      status: 'in_progress',
      needsAttention: true,
      acknowledged: false
    })
    await s.refreshData()
    await expect(page.getByTestId('slay-mode-waiting-value')).toHaveText('2')

    await page.keyboard.press('Enter')
    await expect(shown.locator(`[data-chat-tab-id="${first.tabId}"] textarea`)).toBeFocused()
    await page.keyboard.type('go on')
    await page.keyboard.press('Enter')
    await expect(shown).toHaveAttribute('data-task-id', next.taskId, { timeout: 10_000 })
    await expect(slayMode).toBeFocused()
    await page.keyboard.press('?')
    await expect(page.getByTestId('slay-mode-keys')).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(page.getByTestId('slay-mode-keys')).toBeHidden()
    await page.keyboard.press('Enter')
    const composer = shown.locator(`[data-chat-tab-id="${next.tabId}"] textarea`)
    await expect(composer).toBeFocused()
    await page.keyboard.type('jk')
    await expect(composer).toHaveValue('jk')
    await expect(first.composer).toHaveValue('')
    await page.keyboard.press('Shift+Escape')
    await expect(slayMode).toBeFocused()
    fs.writeFileSync(release, '')
  })
})
