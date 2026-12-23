/**
 * Claude Code chat: switching to another task and back keeps the timeline where
 * the user left it (the chat stays mounted, hidden with display:none). Reload and
 * tab-group remounts: 163-chat-draft-scroll.spec.ts.
 */
import type { Page } from '@playwright/test'
import { randomUUID } from 'node:crypto'
import { hubClientReady, openTaskById, resetApp, seed } from '../fixtures/electron'
import { directSockets } from '../fixtures/direct-sockets'
import { ev, expect, step, streamMessage, test, type ChatTask } from '../fixtures/chat'
import { answeredLongSessionEvents, LAST_REPLY } from '../fixtures/chat-long-session'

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
    const answer = Array.from({ length: 6 }, (_, l) => `answer ${i}, line ${l}`).join('\n\n')
    out.push(
      { kind: 'user-message', id: `u${i}`, text: `question ${i}` },
      { kind: 'assistant-text', messageId: `a${i}`, text: answer },
      { ...RESULT, text: answer }
    )
  }
  return out
}

/**
 * scrollTop of this chat's timeline when it is on screen, and the row at its top.
 * Scoped to the chat's own tab: an earlier test's chat can be on screen too.
 */
function position(page: Page, tabId: string) {
  return page.evaluate((tabId) => {
    const panel = Array.from(
      document.querySelectorAll<HTMLElement>(`[data-chat-panel][data-chat-tab-id="${tabId}"]`)
    ).find((p) => p.offsetParent !== null)
    const scroller = panel?.querySelector<HTMLElement>('[data-testid="chat-timeline-scroller"]')
    if (!scroller) return null
    const top = scroller.getBoundingClientRect().top
    for (const row of scroller.querySelectorAll<HTMLElement>('[data-anchor-key]')) {
      const box = row.getBoundingClientRect()
      if (box.bottom > top)
        return {
          scrollTop: Math.round(scroller.scrollTop),
          key: row.dataset.anchorKey,
          offset: Math.round(top - box.top)
        }
    }
    return null
  }, tabId)
}

/**
 * Wait until the hub holds this position. The timeline saves it once scrolling
 * pauses, through the hub; a reload (of the app or of the chat's history) before that
 * save lands restores the previous one, which under suite load takes well past a
 * fixed wait.
 */
async function savedAt(
  t: ChatTask,
  at: { key?: string; offset: number } | null | undefined
): Promise<void> {
  await expect
    .poll(
      () =>
        t.page
          .evaluate(
            (tabId) => window.getTrpcVanillaClient().chat.tabState.get.query({ tabId }),
            t.tabId
          )
          .then((state) =>
            state?.scroll && !state.scroll.atBottom
              ? { key: state.scroll.key, offset: state.scroll.offsetPx }
              : null
          ),
      { timeout: 15_000 }
    )
    .toEqual({ key: at?.key, offset: at?.offset })
}

/** A second task in the same project, opened, then the chat task again. */
async function switchTaskAndBack(t: ChatTask, otherId: string, dwellMs: number): Promise<void> {
  await openTaskById(t.page, otherId)
  await expect(t.panel).toHaveCount(0)
  await t.page.waitForTimeout(dwellMs)
  await openTaskById(t.page, t.taskId)
  await expect(t.panel).toBeVisible()
}

async function otherTask(t: ChatTask, title: string): Promise<string> {
  const task = await t.page.evaluate(
    (id) => window.getTrpcVanillaClient().task.get.query({ id }),
    t.taskId
  )
  const s = seed(t.page)
  const other = await s.createTask({
    projectId: (task as { project_id: string }).project_id,
    title,
    status: 'todo',
    agentId: 'claude-chat'
  })
  await s.refreshData()
  return other.id
}

test.describe('Claude chat: scroll position survives a task switch', () => {
  test.beforeAll(async ({ mainWindow }) => {
    await resetApp(mainWindow)
  })

  for (const settleMs of [1_200, 0]) {
    test(`scrolled up, switch task and back (save settled ${settleMs} ms)`, async ({ chat }) => {
      const t = await chat.openTask({
        title: `Switch keeps place ${settleMs}`,
        spawn: 'on-send',
        seedEvents: history(30),
        scenario: { processes: [] }
      })
      const otherId = await otherTask(t, `Other task ${settleMs}`)
      const scroller = t.panel.getByTestId('chat-timeline-scroller')
      await expect(t.panel.getByText('question 29')).toBeVisible()
      await scroller.hover()
      for (let i = 0; i < 8; i++) await t.page.mouse.wheel(0, -600)
      await expect.poll(async () => (await position(t.page, t.tabId))?.key ?? null).not.toBeNull()
      await t.page.waitForTimeout(settleMs || 300)
      const before = await position(t.page, t.tabId)
      expect(before?.key).not.toMatch(/^text:a29(:|$)/)

      for (let round = 0; round < 3; round++) {
        await switchTaskAndBack(t, otherId, 400)
        await t.page.waitForTimeout(800)
        expect(await position(t.page, t.tabId), `round ${round}`).toEqual(before)
      }
    })
  }

  // The agent keeps writing while the user is on the other task.
  for (const { name, upPx, dwellMs } of [
    { name: 'far up in the history', upPx: 4_800, dwellMs: 3_000 },
    { name: 'a little above the end', upPx: 300, dwellMs: 3_000 },
    { name: 'far up, reply ends while away', upPx: 4_800, dwellMs: 12_000 }
  ]) {
    test(`streaming, scrolled ${name}: switch task and back`, async ({ chat }) => {
      test.setTimeout(120_000)
      const conversationId = randomUUID()
      const tokens = Array.from({ length: 40 }, (_, i) => `Line ${i + 1} of the reply.\n\n`)
      const t = await chat.openTask({
        title: `Switch streaming ${name}`,
        conversationId,
        seedEvents: history(30).map((e) =>
          e.kind === 'turn-init' ? { ...e, sessionId: conversationId } : e
        ),
        scenario: {
          processes: [
            {
              turns: [
                [
                  step.emit(ev.init()),
                  ...streamMessage('msg_215', [{ text: tokens }], { gapMs: 250 }),
                  step.emit(ev.result({ text: tokens.join('') }))
                ]
              ]
            }
          ]
        }
      })
      const otherId = await otherTask(t, `Other streaming ${name}`)
      await expect(t.panel.getByText('question 29')).toBeVisible()
      await t.send('stream many lines')
      const progress = t.panel.getByLabel('Message', { exact: true })
      await expect(progress).toBeVisible({ timeout: 5_000 })
      if (await progress.evaluate((el) => el.tagName === 'BUTTON')) await progress.click()
      await expect(t.panel.getByText('Line 4 of the reply.', { exact: true })).toBeVisible({
        timeout: 10_000
      })
      await t.panel.getByTestId('chat-timeline-scroller').hover()
      for (let left = upPx; left > 0; left -= 600) await t.page.mouse.wheel(0, -Math.min(600, left))
      await t.page.waitForTimeout(800)
      const before = await position(t.page, t.tabId)
      expect(before?.key).toBeTruthy()

      await openTaskById(t.page, otherId)
      await expect(t.panel).toHaveCount(0)
      await t.page.waitForTimeout(dwellMs)
      await openTaskById(t.page, t.taskId)
      await expect(t.panel).toBeVisible()
      await t.page.waitForTimeout(800)
      const after = await position(t.page, t.tabId)
      expect({ key: after?.key, offset: after?.offset }).toEqual({
        key: before?.key,
        offset: before?.offset
      })
    })
  }

  // A reload remounts every chat; a task that is not on screen mounts hidden
  // (idle hydration) or on the switch to it. Either way it opens where it was.
  for (const { when, size } of [
    { when: 'hydrated hidden', size: 'short' },
    { when: 'mounted on the switch', size: 'short' },
    { when: 'hydrated hidden', size: 'long' },
    { when: 'mounted on the switch', size: 'long' }
  ] as const) {
    test(`scrolled up, reload while on another task, switch back (${when}, ${size})`, async ({
      chat
    }) => {
      test.setTimeout(120_000)
      const long = size === 'long'
      const t = await chat.openTask({
        title: `Reload keeps place ${when} ${size}`,
        spawn: 'on-send',
        seedEvents: long ? answeredLongSessionEvents(10_000) : history(30),
        scenario: { processes: [] }
      })
      const otherId = await otherTask(t, `Other reload ${when} ${size}`)
      const scroller = t.panel.getByTestId('chat-timeline-scroller')
      await expect(t.panel.getByText(long ? LAST_REPLY : 'question 29')).toBeVisible({
        timeout: 20_000
      })
      await scroller.hover()
      for (let i = 0; i < (long ? 40 : 8); i++) {
        await t.page.mouse.wheel(0, -600)
        if (long) await t.page.waitForTimeout(50)
      }
      await t.page.waitForTimeout(1_200)
      const before = await position(t.page, t.tabId)
      expect(before?.key).not.toMatch(/^text:a29(:|$)/)
      await savedAt(t, before)

      await openTaskById(t.page, otherId)
      await expect(t.panel).toHaveCount(0)
      await t.page.reload({ waitUntil: 'domcontentloaded' })
      await openTaskById(t.page, otherId)
      const hidden = t.page.locator(`[data-chat-panel][data-chat-tab-id="${t.tabId}"]`)
      if (when === 'hydrated hidden') {
        await expect(hidden).toHaveCount(1, { timeout: 15_000 })
        await t.page.waitForTimeout(2_500)
      }
      await openTaskById(t.page, t.taskId)
      await expect(t.panel).toBeVisible()
      // The same row, once the restore settles (it holds the anchor while the rows
      // around it are measured: a few frames alone, longer under load). Remounted, it
      // can land up to ~17 px off inside the row (its neighbours settle after the
      // hold): a separate imprecision.
      await expect
        .poll(
          async () => {
            const after = await position(t.page, t.tabId)
            return {
              key: after?.key,
              near: Math.abs((after?.offset ?? 0) - (before?.offset ?? 0)) <= 20
            }
          },
          { timeout: long ? 20_000 : 15_000 }
        )
        .toEqual({ key: before?.key, near: true })
    })
  }

  // The history loads again when the task's agent flags change; its rows stay on
  // screen while it does (no loader), and the reloaded rows keep the reader's place.
  // Seen live once: a burst of hidden chats reloading, each then opening at the
  // bottom. Losing the direct link to the computer loads nothing again: the chat goes
  // on through the hub, where it was.
  const CASES = (['reloads its history', 'loses the direct link'] as const).flatMap((what) =>
    (['on screen', 'on another task'] as const).map((where) => ({ what, where }))
  )
  for (const { what, where } of CASES) {
    test(`scrolled up, the chat ${what} (${where})`, async ({ chat, mainWindow }) => {
      test.setTimeout(90_000)
      const links = await directSockets(mainWindow)
      // A link opened before that (an earlier test) would not be cut.
      await mainWindow.reload({ waitUntil: 'domcontentloaded' })
      await hubClientReady(mainWindow)
      try {
        const t = await chat.openTask({
          title: `The chat ${what} ${where}`,
          spawn: 'on-send',
          seedEvents: history(30),
          scenario: {
            processes: [
              {
                turns: [
                  [
                    step.emit(
                      ev.init(),
                      ev.text('through the hub'),
                      ev.result({ text: 'through the hub' })
                    )
                  ]
                ]
              }
            ]
          }
        })
        const otherId = await otherTask(t, `Other history ${where}`)
        const direct = () =>
          t.page.evaluate(
            () =>
              (
                window as unknown as { __slayzone_directChat?: () => { tabIds: string[] } | null }
              ).__slayzone_directChat?.()?.tabIds ?? []
          )
        await expect
          .poll(async () => (await direct()).includes(t.tabId), { timeout: 20_000 })
          .toBe(true)
        expect(await links.count()).toBeGreaterThan(0)
        const scroller = t.panel.getByTestId('chat-timeline-scroller')
        await expect(t.panel.getByText('question 29')).toBeVisible()
        await scroller.hover()
        for (let i = 0; i < 8; i++) await t.page.mouse.wheel(0, -600)
        await t.page.waitForTimeout(1_200)
        const before = await position(t.page, t.tabId)
        expect(before?.key).not.toMatch(/^text:a29(:|$)/)
        await savedAt(t, before)

        if (where === 'on another task') {
          await openTaskById(t.page, otherId)
          await expect(t.panel).toHaveCount(0)
        }
        const panel = t.page.locator(`[data-chat-panel][data-chat-tab-id="${t.tabId}"]`)
        const loads = async () => Number(await panel.getAttribute('data-chat-loads'))
        const loadsBefore = await loads()
        await panel.evaluate((el) => {
          const w = window as unknown as { __sawLoading?: boolean; __sawNoRows?: boolean }
          w.__sawLoading = false
          w.__sawNoRows = false
          const mo = new MutationObserver(() => {
            if (el.querySelector('[aria-label="Loading chat"]') !== null) w.__sawLoading = true
            if (el.querySelector('[data-chat-scroll-content]') === null) w.__sawNoRows = true
          })
          mo.observe(el, { subtree: true, childList: true })
          ;(w as unknown as { __stopWatch?: () => void }).__stopWatch = () => mo.disconnect()
        })
        if (what === 'loses the direct link') {
          await links.cut()
          await expect
            .poll(async () => (await direct()).includes(t.tabId), { timeout: 20_000 })
            .toBe(false)
          // Long enough for a reload to have started and finished.
          await t.page.waitForTimeout(2_000)
          expect(await loads()).toBe(loadsBefore)
        } else {
          await t.page.evaluate(
            (id) =>
              window.getTrpcVanillaClient().task.update.mutate({
                id,
                providerConfig: { 'claude-chat': { flags: '--verbose' } }
              } as never),
            t.taskId
          )
          await seed(t.page).refreshData()
          await expect
            .poll(loads, { timeout: 20_000, intervals: [250] })
            .toBeGreaterThan(loadsBefore)
        }
        const seen = await t.page.evaluate(() => {
          const w = window as unknown as {
            __sawLoading?: boolean
            __sawNoRows?: boolean
            __stopWatch?: () => void
          }
          w.__stopWatch?.()
          return { loading: w.__sawLoading, noRows: w.__sawNoRows }
        })
        expect(seen).toEqual({ loading: false, noRows: false })
        if (where === 'on another task') {
          await t.page.waitForTimeout(1_000)
          await openTaskById(t.page, t.taskId)
          await expect(t.panel).toBeVisible()
        }
        // Once the reloaded rows are measured and the restore settles.
        await expect
          .poll(
            async () => {
              const after = await position(t.page, t.tabId)
              return { key: after?.key, offset: after?.offset }
            },
            { timeout: 15_000 }
          )
          .toEqual({ key: before?.key, offset: before?.offset })
        if (what === 'loses the direct link') {
          await t.send('still there?')
          await expect(t.panel.getByText('through the hub', { exact: true })).toBeVisible({
            timeout: 20_000
          })
        }
      } finally {
        await links.dispose()
      }
    })
  }
})
