/**
 * Slay Mode shows every task at its agent's latest: entering, J, K and a pick from the
 * queue put the shown task's chat at its newest message — however it was scrolled in
 * its tab or in Slay Mode before, and through the slide and the rows settling — and
 * the Agent panel's chat too. Terminal agents: core/293-slay-mode-show-latest-terminal.
 */
import type { Page } from '@playwright/test'
import { shortcutKey } from '../fixtures/shortcuts'
import { enableSlayModeLab, resetApp, seed } from '../fixtures/electron'
import { expect, test, type ChatTask } from '../fixtures/chat'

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

/** A long saved conversation: `turns` questions, each with a six-paragraph answer. */
function history(turns: number): Array<Record<string, unknown>> {
  const out: Array<Record<string, unknown>> = []
  for (let i = 0; i < turns; i++) {
    const answer = Array.from({ length: 6 }, (_, l) => `answer ${i}, line ${l}`).join('\n\n')
    out.push(
      { kind: 'user-message', id: `u${i}`, text: `question ${i}` },
      { kind: 'assistant-text', messageId: `a${i}`, text: answer },
      { ...RESULT, text: answer }
    )
  }
  return out
}

/** The shown task's page, and the Agent panel. */
const SHOWN = '[data-testid="slay-mode-task"]'
const AGENT = '[data-testid="slay-mode-agent"]'

/**
 * How far (px) the chat in `root` is scrolled up from its newest message (the follow
 * lock's own measure, `getFollowBottomOffset`); null while it shows no timeline.
 */
function aboveLatest(page: Page, root: string): Promise<number | null> {
  return page.evaluate((root) => {
    const scroller = document.querySelector<HTMLElement>(
      `${root} [data-testid="chat-timeline-scroller"]`
    )
    if (!scroller || scroller.clientHeight === 0) return null
    const content = scroller.querySelector<HTMLElement>('[data-chat-scroll-content]')
    const padding = content ? Number.parseFloat(getComputedStyle(content).paddingBottom) || 0 : 0
    const end = Math.max(0, scroller.scrollHeight - padding - scroller.clientHeight)
    // Past the end (into the trailing padding) counts as there too.
    return Math.max(0, Math.round(end - scroller.scrollTop))
  }, root)
}

/** At the newest message — and still there once the show settled (slide, rows measured). */
async function expectAtLatest(page: Page, root: string): Promise<void> {
  await expect.poll(() => aboveLatest(page, root), { timeout: 10_000 }).toBe(0)
  await page.waitForTimeout(1_500)
  expect(await aboveLatest(page, root)).toBe(0)
}

/** Scrolls the chat in `root` well up from its newest message, by the wheel. */
async function scrollUp(page: Page, root: string): Promise<void> {
  await page.locator(`${root} [data-testid="chat-timeline-scroller"]`).hover()
  for (let i = 0; i < 8; i++) await page.mouse.wheel(0, -600)
  await expect.poll(() => aboveLatest(page, root)).toBeGreaterThan(1_000)
}

/** Scrolled up in its own tab, and that place saved (a show opened it there before). */
async function scrolledUpInTab(t: ChatTask): Promise<void> {
  await expect(t.panel.getByText('question 29')).toBeVisible()
  await t.panel.getByTestId('chat-timeline-scroller').hover()
  for (let i = 0; i < 8; i++) await t.page.mouse.wheel(0, -600)
  await expect
    .poll(
      () =>
        t.page
          .evaluate(
            (tabId) => window.getTrpcVanillaClient().chat.tabState.get.query({ tabId }),
            t.tabId
          )
          .then((state) => state?.scroll?.atBottom ?? null),
      { timeout: 15_000 }
    )
    .toBe(false)
}

const shownTaskId = (page: Page) => page.locator(SHOWN).getAttribute('data-task-id')

test.describe('Slay Mode: every show is at the agent’s latest (chat)', () => {
  test.beforeAll(async ({ mainWindow }) => {
    // Slay Mode is a labs feature; the flag is this device's, so set it before the reset.
    await enableSlayModeLab(mainWindow)
    await resetApp(mainWindow)
  })

  test.afterAll(async ({ mainWindow }) => {
    await seed(mainWindow).setSetting('slay-mode', '{}')
  })

  test('entering, J, K, a pick: the shown chat and the Agent panel at the newest message', async ({
    chat
  }) => {
    // Its 7 settle checks alone wait 10.5 s: 18 s in all on a quiet machine.
    test.setTimeout(60_000)
    const open = (title: string) =>
      chat.openTask({
        title,
        spawn: 'on-send',
        seedEvents: history(30),
        scenario: { processes: [] }
      })
    const a = await open('Latest A')
    await scrolledUpInTab(a)
    const b = await open('Latest B')
    await scrolledUpInTab(b)
    // The Agent panel's task: not waiting on you.
    const c = await open('Latest agent')
    await scrolledUpInTab(c)
    const page = c.page

    const s = seed(page)
    for (const t of [a, b])
      await s.updateTask({ id: t.taskId, status: 'in_progress', acknowledged: false })
    await s.updateTask({ id: c.taskId, status: 'in_progress', acknowledged: true })
    await s.setSetting('slay-mode', JSON.stringify({ agentTaskId: c.taskId }))
    await s.refreshData()

    // Entering: the task shown and the Agent panel at their newest message.
    await page.keyboard.press('ControlOrMeta+Shift+S')
    await expect(page.getByTestId('slay-mode')).toBeVisible()
    await expect(page.getByTestId('slay-mode-waiting-value')).toHaveText('2')
    const first = (await shownTaskId(page)) ?? ''
    expect([a.taskId, b.taskId]).toContain(first)
    const second = first === a.taskId ? b.taskId : a.taskId
    await expectAtLatest(page, SHOWN)
    await expectAtLatest(page, AGENT)

    // Scrolled up in Slay Mode, then J: the next at its newest, the Agent panel back there.
    await scrollUp(page, SHOWN)
    await scrollUp(page, AGENT)
    await page.keyboard.press('j')
    await expect(page.locator(SHOWN)).toHaveAttribute('data-task-id', second)
    await expectAtLatest(page, SHOWN)
    await expectAtLatest(page, AGENT)

    // K: the one left scrolled up comes back at its newest.
    await page.keyboard.press('k')
    await expect(page.locator(SHOWN)).toHaveAttribute('data-task-id', first)
    await expectAtLatest(page, SHOWN)

    // Leave a focused composer for another chat, then steer straight back during the slide.
    await page.keyboard.press('Enter')
    const composer = page.locator(`${SHOWN} [data-chat-panel] textarea`)
    await expect(composer).toBeFocused()
    await page.keyboard.press(shortcutKey('slay-mode-next'))
    await expect(page.locator(SHOWN)).toHaveAttribute('data-task-id', second)
    await expect(page.getByTestId('slay-mode')).toBeFocused()
    await page.keyboard.press('k')
    await expect(page.locator(SHOWN)).toHaveAttribute('data-task-id', first)

    // Picked from the queue, there and back: each at its newest.
    await scrollUp(page, SHOWN)
    await page.getByTestId(`slay-mode-queue-row-${second}`).click()
    await expect(page.locator(SHOWN)).toHaveAttribute('data-task-id', second)
    await expectAtLatest(page, SHOWN)
    await page.getByTestId(`slay-mode-queue-row-${first}`).click()
    await expect(page.locator(SHOWN)).toHaveAttribute('data-task-id', first)
    await expectAtLatest(page, SHOWN)
  })
})
