/**
 * A chat tab reloads its history (chat.hydrate + replay) when its inputs change
 * while it stays mounted — e.g. the task's agent flags are edited. The reload
 * must show the history once, exactly as a fresh open does, not replay it on top
 * of the messages already on screen.
 *
 * No agent subprocess: the history is seeded straight into the chat's event log on its computer (`chat.testSeedEvents`), which
 * chat.hydrate loads into a session skeleton without spawning (startup = manual).
 */
import { test, expect, seed, resetApp, TEST_PROJECT_PATH } from '../fixtures/electron'
import { openTaskViaSearch } from '../fixtures/browser-view'
import { seedChatEvents } from '../fixtures/chat-seed'
import { recordTrpcSends } from '../fixtures/trpc-sends'

const MESSAGES = ['seeded-alpha-message', 'seeded-beta-message']

test.describe('Chat reload', () => {
  let taskId = ''

  test.beforeAll(async ({ mainWindow }) => {
    await resetApp(mainWindow)
    await mainWindow.evaluate(() =>
      window
        .getTrpcVanillaClient()
        .settings.set.mutate({ key: 'terminal_agent_startup', value: 'manual' })
    )
    const s = seed(mainWindow)
    const p = await s.createProject({
      name: 'Chat Reload',
      color: '#22d3ee',
      path: TEST_PROJECT_PATH
    })
    const task = await s.createTask({ projectId: p.id, title: 'Chat reload task', status: 'todo' })
    taskId = task.id
    await mainWindow.evaluate(
      (id) =>
        window.getTrpcVanillaClient().task.update.mutate({ id, agentId: 'claude-chat' } as never),
      taskId
    )
    const tabId = await mainWindow.evaluate(async (id) => {
      const tab = await window
        .getTrpcVanillaClient()
        .taskTerminals.ensureMain.mutate({ taskId: id, mode: 'claude-chat' })
      return tab.id
    }, taskId)

    // Two completed turns: user message → assistant reply → result.
    const events = MESSAGES.flatMap((text, i) => [
      { kind: 'user-message', text },
      { kind: 'assistant-text', messageId: `m${i}`, text: `reply ${i}` },
      {
        kind: 'result',
        subtype: 'success',
        isError: false,
        durationMs: 1,
        durationApiMs: 1,
        numTurns: 1,
        totalCostUsd: 0,
        stopReason: null,
        terminalReason: null,
        text: `reply ${i}`,
        modelUsage: {},
        usage: {
          inputTokens: 0,
          outputTokens: 0,
          cacheReadInputTokens: 0,
          cacheCreationInputTokens: 0
        },
        permissionDenials: []
      }
    ])
    // Seeded on the chat's computer, where chat history lives (robustness plan §9;
    // the hub's legacy chat tables are gone once nothing is left to migrate).
    await seedChatEvents(mainWindow, tabId, events)
    await s.refreshData()
    await openTaskViaSearch(mainWindow, 'Chat reload task')
  })

  test('editing the agent flags reloads the chat without duplicating it', async ({
    mainWindow
  }) => {
    const first = mainWindow.getByText(MESSAGES[0], { exact: true })
    await expect(first).toHaveCount(1, { timeout: 10_000 })
    await expect(mainWindow.getByText(MESSAGES[1], { exact: true })).toHaveCount(1)

    // Record every change in how many times the first message is on screen: a reload
    // keeps the shown history until the new one is in (same conversation), so it must
    // stay at 1 — neither cleared (→ 0) nor replayed on top (→ 2).
    await mainWindow.evaluate((msg) => {
      const count = (): number => {
        let n = 0
        const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT)
        while (walker.nextNode()) if (walker.currentNode.textContent?.trim() === msg) n++
        return n
      }
      const seen: number[] = [count()]
      ;(window as unknown as { __msgCounts: number[] }).__msgCounts = seen
      new MutationObserver(() => {
        const n = count()
        if (n !== seen[seen.length - 1]) seen.push(n)
      }).observe(document.body, { childList: true, subtree: true, characterData: true })
    }, MESSAGES[0])
    const counts = (): Promise<number[]> =>
      mainWindow.evaluate(() => (window as unknown as { __msgCounts: number[] }).__msgCounts)

    // The reload itself: the panel opens the chat again with the new flags.
    const calls = await recordTrpcSends(mainWindow)
    await mainWindow.evaluate(
      (id) =>
        window.getTrpcVanillaClient().task.update.mutate({
          id,
          providerConfig: { 'claude-chat': { flags: '--verbose' } }
        } as never),
      taskId
    )
    await seed(mainWindow).refreshData()
    await expect
      .poll(() => calls.sent().find((c) => c.path === 'chat.hydrate')?.input, { timeout: 10_000 })
      .toMatchObject({ taskId, providerFlagsOverride: '--verbose' })
    await calls.stop()
    // Let the reloaded history land before counting.
    await mainWindow.waitForTimeout(1_000)
    await expect(first).toHaveCount(1)
    expect(await counts()).toEqual([1])
    await expect(mainWindow.getByText(MESSAGES[1], { exact: true })).toHaveCount(1)
  })
})
