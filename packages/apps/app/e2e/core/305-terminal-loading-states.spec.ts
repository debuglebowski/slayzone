/**
 * A terminal agent's loading, as the user sees it, frame by frame
 * (fixtures/loading-probe): once its terminal is on screen, nothing goes back to
 * loading — not when the task moves between its tab and Slay Mode, not when output
 * came in while it was elsewhere. Chat agents: chat/305-chat-loading-states.
 */
import type { TestInfo } from '@playwright/test'
import {
  test,
  expect,
  seed,
  resetApp,
  enableSlayModeLab,
  openTaskById,
  TEST_PROJECT_PATH
} from '../fixtures/electron'
import { shortcutKey } from '../fixtures/shortcuts'
import {
  getMainSessionId,
  runCommand,
  waitForBufferContains,
  waitForPtySession
} from '../fixtures/terminal'
import {
  anyLoader,
  describeFrames,
  startLoadingProbe,
  stopLoadingProbe,
  type LoadingFrame
} from '../fixtures/loading-probe'

const SHOWN = '[data-testid="slay-mode-task"]'

async function record(info: TestInfo, name: string, frames: LoadingFrame[]): Promise<string> {
  const text = describeFrames(frames)
  await info.attach(name, { body: text, contentType: 'text/plain' })
  return text
}

test.describe('Terminal loading states', () => {
  let taskId = ''

  test.beforeAll(async ({ mainWindow }) => {
    await enableSlayModeLab(mainWindow)
    await resetApp(mainWindow)
    const s = seed(mainWindow)
    const project = await s.createProject({
      name: 'Loading Term',
      color: '#22c55e',
      path: TEST_PROJECT_PATH
    })
    const t = await s.createTask({
      projectId: project.id,
      title: 'Loading terminal',
      status: 'in_progress',
      agentId: 'terminal'
    })
    taskId = t.id
    await s.updateTask({ id: t.id, acknowledged: false })
    await s.refreshData()
    await openTaskById(mainWindow, taskId)
    const sid = getMainSessionId(taskId)
    await waitForPtySession(mainWindow, sid)
    await runCommand(mainWindow, sid, 'for i in $(seq 1 200); do echo "line $i"; done')
    await waitForBufferContains(mainWindow, sid, 'line 200')
  })

  test.afterAll(async ({ mainWindow }) => {
    await seed(mainWindow).setSetting('slay-mode', '{}')
  })

  test('moving a running terminal between its tab and Slay Mode never shows a loader', async ({
    mainWindow: page
  }, info) => {
    const sid = getMainSessionId(taskId)
    await page.waitForTimeout(1_000)
    await startLoadingProbe(page)
    for (let round = 0; round < 2; round++) {
      await page.keyboard.press('ControlOrMeta+Shift+S')
      await expect(page.getByTestId('slay-mode')).toBeVisible()
      await expect(page.locator(SHOWN)).toHaveAttribute('data-task-id', taskId)
      await expect(page.locator(`${SHOWN} .xterm`)).toBeVisible()
      // Output while it shows in Slay Mode, then back to the tab.
      await runCommand(page, sid, `echo "slay round ${round}"`)
      await waitForBufferContains(page, sid, `slay round ${round}`)
      await page.waitForTimeout(800)
      await page.keyboard.press(shortcutKey('slay-mode-open-task'))
      await expect(page.getByTestId('slay-mode')).toBeHidden()
      await page.waitForTimeout(800)
    }
    const frames = await stopLoadingProbe(page)
    const text = await record(info, 'frames', frames)
    expect(anyLoader(frames), `a loader showed:\n${text}`).toEqual([])
  })
})
