/**
 * SuperSlay moves on as you send, not once the agent reports its turn: a message sent
 * from a chat task's composer reads as working at once (`assumeTurnStarted`,
 * `terminal-state-reducer.ts`) — the agent's own `running` trails the send by the
 * workspace baseline and the trip back through the hub. Here: the first `running`
 * the renderer shows is the assumed one, and SuperSlay slays the task. Against the
 * scripted fake CLI.
 */
import fs from 'node:fs'
import { enableSuperSlayLab, resetApp } from '../fixtures/electron'
import { echoTurn, expect, reply, step, test } from '../fixtures/chat'

type Store = {
  getState(): { byId: Record<string, string>; assumedById: Record<string, unknown> }
  subscribe(cb: (s: ReturnType<Store['getState']>) => void): () => void
}

test.describe('SuperSlay, moving on at send', () => {
  test.beforeAll(async ({ mainWindow }) => {
    // SuperSlay is a labs feature; the flag is this device's, so set it before the reset.
    await enableSuperSlayLab(mainWindow)
    await resetApp(mainWindow)
  })

  test('a chat message slays the task before its agent reports the turn', async ({
    chat
  }, testInfo) => {
    // Holds the second turn: the task stays dealt with while the test looks.
    const release = testInfo.outputPath('release-turn')
    const t = await chat.openTask({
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
    // A finished turn: the task waits on you.
    await t.send('first')
    await expect(t.panel.getByText('echo: first')).toBeVisible()

    const superslay = t.page.getByTestId('superslay')
    await t.page.keyboard.press('ControlOrMeta+Shift+S')
    await expect(superslay).toBeVisible()
    await expect(t.page.getByTestId('superslay-task')).toHaveAttribute('data-task-id', t.taskId)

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
    await superslay.focus()
    await t.page.keyboard.press('Enter')
    await expect(superslay).toHaveAttribute('data-mode', 'task')
    const composer = t.page.getByTestId('superslay-task').locator('[data-chat-panel] textarea')
    await expect(composer).toBeFocused()
    await t.page.keyboard.type('go on')
    await t.page.keyboard.press('Enter')

    await expect(t.page.getByTestId('superslay-all-slain')).toBeVisible()
    await expect(t.page.getByTestId('superslay-slain-value')).toHaveText('1')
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
    fs.writeFileSync(release, '')
  })
})
