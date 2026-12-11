/**
 * SuperSlay shows every task at its agent's latest, terminal agents too: a terminal
 * scrolled up in SuperSlay is back at its last line when its task shows again (J, K,
 * a pick). Chat agents and the Agent panel: chat/293-superslay-show-latest.
 */
import type { Page } from '@playwright/test'
import {
  test,
  expect,
  seed,
  resetApp,
  enableSuperSlayLab,
  openTaskById,
  TEST_PROJECT_PATH
} from '../fixtures/electron'
import {
  getMainSessionId,
  runCommand,
  waitForBufferContains,
  waitForPtySession
} from '../fixtures/terminal'

type Xterm = {
  buffer: { active: { viewportY: number; baseY: number } }
  scrollLines(n: number): void
}
type LinksWindow = Window & {
  __slayzone_terminalLinks?: Record<string, { _terminal: Xterm } | undefined>
}

/** How many lines the session's terminal is scrolled up from its last; null: none yet. */
function linesAboveLatest(page: Page, sessionId: string): Promise<number | null> {
  return page.evaluate((sid) => {
    const term = (window as LinksWindow).__slayzone_terminalLinks?.[sid]?._terminal
    if (!term) return null
    return term.buffer.active.baseY - term.buffer.active.viewportY
  }, sessionId)
}

async function scrollUp(page: Page, sessionId: string): Promise<void> {
  await page.evaluate((sid) => {
    ;(window as LinksWindow).__slayzone_terminalLinks?.[sid]?._terminal.scrollLines(-100)
  }, sessionId)
  await expect.poll(() => linesAboveLatest(page, sessionId)).toBeGreaterThan(50)
}

/** At the last line, and still there once the show settled. */
async function expectAtLatest(page: Page, sessionId: string): Promise<void> {
  await expect.poll(() => linesAboveLatest(page, sessionId), { timeout: 10_000 }).toBe(0)
  await page.waitForTimeout(1_000)
  expect(await linesAboveLatest(page, sessionId)).toBe(0)
}

const shownTaskId = (page: Page) => page.getByTestId('superslay-task').getAttribute('data-task-id')

async function press(page: Page, key: string): Promise<void> {
  await page.getByTestId('superslay-exit').focus()
  await page.keyboard.press(key)
}

test.describe('SuperSlay: every show is at the agent’s latest (terminal)', () => {
  const ids: string[] = []

  test.beforeAll(async ({ mainWindow }) => {
    await enableSuperSlayLab(mainWindow)
    await resetApp(mainWindow)
    const s = seed(mainWindow)
    const project = await s.createProject({
      name: 'Slay Latest',
      color: '#22c55e',
      path: TEST_PROJECT_PATH
    })
    for (const title of ['Latest T1', 'Latest T2']) {
      const t = await s.createTask({
        projectId: project.id,
        title,
        status: 'in_progress',
        agentId: 'terminal'
      })
      await s.updateTask({ id: t.id, acknowledged: false })
      ids.push(t.id)
    }
    await s.refreshData()
    for (const id of ids) {
      await openTaskById(mainWindow, id)
      const sid = getMainSessionId(id)
      await waitForPtySession(mainWindow, sid)
      // Far more lines than the terminal shows: a scrollback to scroll up in.
      await runCommand(mainWindow, sid, 'for i in $(seq 1 400); do echo "line $i"; done')
      await waitForBufferContains(mainWindow, sid, 'line 400')
    }
  })

  test.afterAll(async ({ mainWindow }) => {
    await seed(mainWindow).setSetting('superslay', '{}')
  })

  test('J, K and a pick show the terminal at its last line', async ({ mainWindow: page }) => {
    await page.keyboard.press('ControlOrMeta+Shift+S')
    await expect(page.getByTestId('superslay')).toBeVisible()
    await expect(page.getByTestId('superslay-waiting-value')).toHaveText('2')
    const first = (await shownTaskId(page))!
    const second = ids.find((id) => id !== first)!
    expect(ids).toContain(first)
    await expectAtLatest(page, getMainSessionId(first))

    // Scrolled up, J away, K back: at its last line.
    await scrollUp(page, getMainSessionId(first))
    await press(page, 'j')
    await expect(page.getByTestId('superslay-task')).toHaveAttribute('data-task-id', second)
    await expectAtLatest(page, getMainSessionId(second))
    await press(page, 'k')
    await expect(page.getByTestId('superslay-task')).toHaveAttribute('data-task-id', first)
    await expectAtLatest(page, getMainSessionId(first))

    // Scrolled up, picked away and back from the queue: at its last line.
    await scrollUp(page, getMainSessionId(first))
    await page.getByTestId(`superslay-queue-row-${second}`).click()
    await expect(page.getByTestId('superslay-task')).toHaveAttribute('data-task-id', second)
    await page.getByTestId(`superslay-queue-row-${first}`).click()
    await expect(page.getByTestId('superslay-task')).toHaveAttribute('data-task-id', first)
    await expectAtLatest(page, getMainSessionId(first))
  })
})
