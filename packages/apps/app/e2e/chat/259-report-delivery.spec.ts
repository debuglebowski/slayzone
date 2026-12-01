/**
 * Agent reports reach the agent (docs/plans/spaces-and-views.md, phases 1 and 4).
 * Answering an ask (`slay report answer`, REST) or handing one to another agent
 * (✦ Send to agent, `reports.handoff`) delivers a message into that task's MAIN
 * agent session — `sendToTaskAgent(…, { startIfCold: false })`:
 * - a running chat agent gets it as a queued chat message;
 * - a running terminal agent gets it submitted into its pty;
 * - a stopped agent gets nothing: the report is kept, `delivered: false` says so,
 *   nothing is started and the app stays where the user is.
 * Against the scripted fake CLI (the terminal agent too, by absolute path).
 */
import path from 'node:path'
import type { Page } from '@playwright/test'
import {
  cliEnv,
  cliRoot,
  createIsolatedGitRepo,
  goHome,
  openTaskById,
  resetApp,
  seed
} from '../fixtures/electron'
import { readFullBuffer, waitForPtySession } from '../fixtures/terminal'
import { echoTurn, expect, fakeTerminalAgent, test } from '../fixtures/chat'

interface Delivery {
  report: { id: string; type: string }
  delivered: boolean
  deliveryError: string | null
}

interface AgentStatus {
  kind: 'chat' | 'pty'
  state: string
  sessionId?: string
}

interface TabWindow {
  __slayzone_tabStore: {
    getState: () => {
      tabs: Array<{ type: string; taskId?: string }>
      activeTabIndex: number
    }
  }
}

/** The active tab and every open task tab (what a delivery must not change). */
const tabs = (page: Page) =>
  page.evaluate(() => {
    const s = (window as unknown as TabWindow).__slayzone_tabStore.getState()
    const active = s.tabs[s.activeTabIndex]
    return {
      active: { type: active?.type ?? null, taskId: active?.taskId ?? null },
      taskIds: s.tabs.flatMap((t) => (t.taskId ? [t.taskId] : []))
    }
  })

/** `Answer to your question …` — `answerMessage` (task-contracts/reports.ts). */
const answerMessage = (question: string, askId: string, answer: string) =>
  `Answer to your question “${question}” (ask ${askId.slice(0, 8)}): ${answer}`

test.describe('Report delivery to the agent', () => {
  test.describe.configure({ timeout: 90_000 })
  let hub = ''

  test.beforeAll(async ({ electronApp, mainWindow }) => {
    await resetApp(mainWindow)
    hub = cliEnv(await cliRoot(electronApp)).SLAYZONE_HUB_ADDRESS!
  })

  /** The hub's REST API, as `slay` calls it from an agent's terminal. */
  async function api<T>(method: 'GET' | 'POST', route: string, body?: object) {
    const res = await fetch(`http://${hub}${route}`, {
      method,
      headers: { 'content-type': 'application/json', 'x-slayzone-caller': 'agent' },
      body: body ? JSON.stringify(body) : undefined
    })
    return { status: res.status, body: (await res.json()) as { ok: boolean; data: T } }
  }

  /** `slay report ask "<question>"` on a task: the ask's id. */
  async function ask(taskId: string, question: string): Promise<string> {
    const r = await api<Delivery>('POST', `/api/tasks/${taskId}/reports`, {
      type: 'ask',
      text: question,
      author: { type: 'agent', id: 'claude-code' }
    })
    expect(r.status).toBe(200)
    return r.body.data.report.id
  }

  /** `slay report answer "<text>" --ask <id>` (the CLI's body, from an orchestrator). */
  async function answer(taskId: string, askId: string, text: string): Promise<Delivery> {
    const r = await api<Delivery>('POST', `/api/tasks/${taskId}/reports`, {
      type: 'answer',
      ref: askId,
      text,
      author: { type: 'agent', id: 'claude-code' }
    })
    expect(r.status).toBe(200)
    return r.body.data
  }

  const storedAnswer = async (taskId: string, askId: string) =>
    (
      await api<{ asks: Array<{ id: string; answer: { text: string } | null }> }>(
        'GET',
        `/api/tasks/${taskId}/reports`
      )
    ).body.data.asks.find((a) => a.id === askId)?.answer?.text ?? null

  const agentStatus = async (taskId: string) =>
    (await api<AgentStatus>('GET', `/api/agent/${taskId}/status`)).body.data

  /** A plain task (no agent started) in a project of its own. */
  async function plainTask(page: Page, title: string, agentId?: string) {
    const s = seed(page)
    const project = await s.createProject({
      name: `Reports ${title}`,
      color: '#a78bfa',
      path: createIsolatedGitRepo(`reports-${Date.now()}`)
    })
    const task = await s.createTask({
      projectId: project.id,
      title,
      status: 'todo',
      ...(agentId ? { agentId } : {})
    })
    await s.refreshData()
    return task.id
  }

  test('an answer reaches a running chat agent as a message', async ({ chat }) => {
    const t = await chat.openTask({
      title: 'Asking chat agent',
      scenario: { processes: [{ defaultTurn: echoTurn() }] }
    })
    const question = 'Which SDK should I use?'
    const askId = await ask(t.taskId, question)

    const res = await answer(t.taskId, askId, 'Use the v2 SDK')
    expect(res).toMatchObject({ delivered: true, deliveryError: null })

    const message = answerMessage(question, askId, 'Use the v2 SDK')
    const run = await t.run(0, (r) => r.userMessages().includes(message))
    expect(run.userMessages()).toEqual([message])
    // Queued like the composer: it shows in the chat and the agent answers it.
    await expect(t.panel.getByText(`echo: ${message}`)).toBeVisible()
    expect(await storedAnswer(t.taskId, askId)).toBe('Use the v2 SDK')
    expect(t.epoch.runs()).toHaveLength(1)
  })

  test('a handoff reaches the running agent it is handed to', async ({ chat }) => {
    const helper = await chat.openTask({
      title: 'Helper agent',
      scenario: { processes: [{ defaultTurn: echoTurn() }] }
    })
    const askingTitle = 'Task with a question'
    const asking = await plainTask(helper.page, askingTitle)
    const question = 'Is the cache safe to drop?'
    const askId = await ask(asking, question)

    // What the Inbox's ✦ Send to agent calls.
    const res = await helper.page.evaluate(
      (input) => window.getTrpcVanillaClient().reports.handoff.mutate(input),
      { taskId: asking, askId, toTaskId: helper.taskId }
    )
    expect(res).toMatchObject({ delivered: true, deliveryError: null })

    const run = await helper.run(0, (r) => r.userMessages().length === 1)
    const [message] = run.userMessages()
    expect(message.split('\n')).toEqual([
      `Can you answer this question from the task “${askingTitle}” (task:${asking})?`,
      `“${question}”`,
      `Answer it with: slay report answer "<answer>" --ask ${askId} --task ${asking}`,
      `or pass it back to the user with: slay report forward --ask ${askId} --task ${asking}`
    ])
    // Handed over, not answered.
    expect(await storedAnswer(asking, askId)).toBeNull()
  })

  test('an answer is submitted into a running terminal agent', async ({
    chat,
    electronApp,
    mainWindow: page
  }) => {
    const undo = await fakeTerminalAgent(electronApp, path.join(chat.fake.binDir, 'claude'))
    try {
      const epoch = chat.fake.setScenario({ processes: [{ tui: true }] })
      const taskId = await plainTask(page, 'Asking terminal agent', 'claude-code')
      await openTaskById(page, taskId)
      // Manual startup (the chat group's): the idle gate's button starts it.
      await page
        .locator(`[data-task-pane-id="${taskId}"]:not([inert])`)
        .getByRole('button', { name: 'Open Claude Code' })
        .click()
      const tui = await epoch.waitForRun(0)
      expect(tui.tui).toBe(true)
      const status = await agentStatus(taskId)
      expect(status.kind).toBe('pty')
      await waitForPtySession(page, status.sessionId!)

      const question = 'Merge now or after review?'
      const askId = await ask(taskId, question)
      const res = await answer(taskId, askId, 'After review')
      expect(res).toMatchObject({ delivered: true, deliveryError: null })
      const message = answerMessage(question, askId, 'After review')
      await expect
        .poll(async () => (await readFullBuffer(page, status.sessionId!)).includes(message))
        .toBe(true)
      expect(epoch.runs()).toHaveLength(1)
    } finally {
      await undo()
    }
  })

  for (const how of ['never started', 'stopped after running'] as const) {
    test(`a chat agent ${how} gets nothing: the answer is kept, nothing starts, the app stays put`, async ({
      chat
    }) => {
      // One spawn scripted at most: a second (a start by the delivery) fails the guard.
      const t = await chat.openTask({
        title: `Chat agent ${how}`,
        scenario: { processes: how === 'never started' ? [] : [{ defaultTurn: echoTurn() }] },
        spawn: how === 'never started' ? 'on-send' : 'on-open'
      })
      if (how === 'stopped after running') {
        await t.page.evaluate(
          (tabId) => window.getTrpcVanillaClient().chat.kill.mutate({ tabId }),
          t.tabId
        )
        await expect.poll(async () => (await agentStatus(t.taskId)).state).toBe('dead')
      }
      const spawned = t.epoch.runs().length
      const state = (await agentStatus(t.taskId)).state
      await goHome(t.page)
      const before = await tabs(t.page)
      expect(before.active.type).toBe('home')

      const question = 'Rename the table?'
      const askId = await ask(t.taskId, question)
      const res = await answer(t.taskId, askId, 'Yes')
      expect(await storedAnswer(t.taskId, askId)).toBe('Yes')
      expect(res.delivered).toBe(false)
      expect(res.deliveryError).toMatch(/not running/)
      expect((await agentStatus(t.taskId)).state).toBe(state)
      expect(t.epoch.runs()).toHaveLength(spawned)
      expect(await tabs(t.page)).toEqual(before)
    })
  }

  test('a stopped terminal agent gets nothing: the answer is kept, nothing starts, the app stays put', async ({
    mainWindow: page
  }) => {
    const taskId = await plainTask(page, 'Stopped terminal agent', 'claude-code')
    await goHome(page)
    const before = await tabs(page)
    expect(before.taskIds).not.toContain(taskId)

    const question = 'Drop the legacy flag?'
    const askId = await ask(taskId, question)
    const res = await answer(taskId, askId, 'Keep it')
    expect(await storedAnswer(taskId, askId)).toBe('Keep it')
    expect(res.delivered).toBe(false)
    expect(res.deliveryError).toMatch(/not running/)
    const status = await agentStatus(taskId)
    expect(status).toMatchObject({ kind: 'pty', state: 'not-spawned' })
    expect(
      await page.evaluate(
        (id) => window.getTrpcVanillaClient().pty.exists.query({ sessionId: id }),
        status.sessionId!
      )
    ).toBe(false)
    expect(await tabs(page)).toEqual(before)
  })
})
