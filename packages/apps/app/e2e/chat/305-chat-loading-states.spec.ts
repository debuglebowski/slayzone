/**
 * A chat's loading, as the user sees it, frame by frame (fixtures/loading-probe):
 * opening a chat shows one loader at most — never one handing over to another — and
 * once its history (or its empty welcome) is on screen, nothing goes back to loading:
 * not by itself, not when the task moves between its tab and Slay Mode.
 * Terminal agents: core/305-terminal-loading-states.
 */
import type { TestInfo } from '@playwright/test'
import { shortcutKey } from '../fixtures/shortcuts'
import { closeAllTaskTabs } from '../fixtures/terminal'
import { enableSlayModeLab, resetApp, seed } from '../fixtures/electron'
import { expect, test } from '../fixtures/chat'
import {
  anyLoader,
  describeFrames,
  loaderSequence,
  loadersAfterContent,
  startLoadingProbe,
  stopLoadingProbe,
  type LoadingFrame
} from '../fixtures/loading-probe'

const RESULT = {
  kind: 'result',
  subtype: 'success',
  isError: false,
  durationMs: 1,
  durationApiMs: 1,
  numTurns: 1,
  totalCostUsd: 0,
  stopReason: null,
  terminalReason: null,
  modelUsage: {},
  usage: { inputTokens: 0, outputTokens: 0, cacheReadInputTokens: 0, cacheCreationInputTokens: 0 },
  permissionDenials: []
}

function history(turns: number): Array<Record<string, unknown>> {
  const out: Array<Record<string, unknown>> = []
  for (let i = 0; i < turns; i++) {
    out.push(
      { kind: 'user-message', id: `u${i}`, text: `question ${i}` },
      { kind: 'assistant-text', messageId: `a${i}`, text: `answer ${i}` },
      { ...RESULT, text: `answer ${i}` }
    )
  }
  return out
}

const SHOWN = '[data-testid="slay-mode-task"]'

async function record(info: TestInfo, name: string, frames: LoadingFrame[]): Promise<string> {
  const text = describeFrames(frames)
  await info.attach(name, { body: text, contentType: 'text/plain' })
  return text
}

test.describe('Chat loading states', () => {
  test.beforeAll(async ({ mainWindow }) => {
    await enableSlayModeLab(mainWindow)
    await resetApp(mainWindow)
  })

  test.afterAll(async ({ mainWindow }) => {
    await seed(mainWindow).setSetting('slay-mode', '{}')
  })

  test('an empty chat opens with one loader at most, then stays open', async ({
    chat,
    mainWindow: page
  }, info) => {
    // The previous test's chat off screen first: only this chat's frames count.
    await closeAllTaskTabs(page)
    await startLoadingProbe(page)
    const t = await chat.openTask({
      title: 'Loading empty chat',
      spawn: 'on-send',
      scenario: { processes: [] }
    })
    await expect(t.panel.getByTestId('chat-empty-provider-logo')).toBeVisible({ timeout: 15_000 })
    // Long enough for the availability check and a poll after the load.
    await page.waitForTimeout(3_000)
    const frames = await stopLoadingProbe(page)
    const text = await record(info, 'frames', frames)
    expect(
      loaderSequence(frames).length,
      `loaders handed over to each other:\n${text}`
    ).toBeLessThanOrEqual(1)
    expect(loadersAfterContent(frames), `went back to loading:\n${text}`).toEqual([])
  })

  test('a chat with history opens with one loader at most, then stays open', async ({
    chat,
    mainWindow: page
  }, info) => {
    // The previous test's chat off screen first: only this chat's frames count.
    await closeAllTaskTabs(page)
    await startLoadingProbe(page)
    const t = await chat.openTask({
      title: 'Loading history chat',
      spawn: 'on-send',
      seedEvents: history(20),
      scenario: { processes: [] }
    })
    await expect(t.panel.getByText('question 19')).toBeVisible({ timeout: 15_000 })
    await page.waitForTimeout(3_000)
    const frames = await stopLoadingProbe(page)
    const text = await record(info, 'frames', frames)
    expect(
      loaderSequence(frames).length,
      `loaders handed over to each other:\n${text}`
    ).toBeLessThanOrEqual(1)
    expect(loadersAfterContent(frames), `went back to loading:\n${text}`).toEqual([])
  })

  test('moving a loaded chat between its tab and Slay Mode never shows a loader', async ({
    chat,
    mainWindow: page
  }, info) => {
    const t = await chat.openTask({
      title: 'Loading Slay Mode chat',
      spawn: 'on-send',
      seedEvents: history(20),
      scenario: { processes: [] }
    })
    await expect(t.panel.getByText('question 19')).toBeVisible({ timeout: 15_000 })
    const s = seed(page)
    await s.updateTask({ id: t.taskId, status: 'in_progress', acknowledged: false })
    await s.refreshData()
    await page.waitForTimeout(1_000)

    await startLoadingProbe(page)
    for (let round = 0; round < 2; round++) {
      // Into Slay Mode: the task's page leaves its tab for Slay Mode.
      await page.keyboard.press('ControlOrMeta+Shift+S')
      await expect(page.getByTestId('slay-mode')).toBeVisible()
      await expect(page.locator(SHOWN)).toHaveAttribute('data-task-id', t.taskId)
      await expect(page.locator(SHOWN).getByText('question 19')).toBeVisible({ timeout: 15_000 })
      await page.waitForTimeout(1_000)
      // Back to its tab (the Open Task key).
      await page.keyboard.press(shortcutKey('slay-mode-open-task'))
      await expect(page.getByTestId('slay-mode')).toBeHidden()
      await expect(t.panel.getByText('question 19')).toBeVisible({ timeout: 15_000 })
      await page.waitForTimeout(1_000)
    }
    const frames = await stopLoadingProbe(page)
    const text = await record(info, 'frames', frames)
    expect(anyLoader(frames), `a loader showed:\n${text}`).toEqual([])
  })
})
