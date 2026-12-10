/**
 * REST: /api/agent/:id/* — one surface for a task's main agent, chat or terminal.
 * Run with: ELECTRON_RUN_AS_NODE=1 ./node_modules/.bin/electron node_modules/vitest/vitest.mjs run --config packages/shared/test-utils/vitest.harness.config.ts packages/apps/api/src/http/rest-api/agent/agent.test.ts
 */
import express from 'express'
import { afterAll, beforeEach, describe, expect, test, vi } from 'vitest'
import { TypedEmitter } from '@slayzone/platform/events'
import type { ChatTurnStatus, TerminalState } from '@slayzone/terminal-contracts'
import { createTestHarness } from '../../../../../../shared/test-utils/ipc-harness.js'
import { mountRestApp } from '../../../../../../shared/test-utils/rest-harness.js'
import type { ChatAccess, PtyAccess } from '../types'
import { recordAgentState, setController } from '@slayzone/task/server'
import { registerAgentRoutes, sendToTaskAgent, taskAgentTarget } from './index.js'

const h = await createTestHarness()
const projectId = crypto.randomUUID()
h.db
  .prepare('INSERT INTO projects (id, name, color, path) VALUES (?, ?, ?, ?)')
  .run(projectId, 'Alpha', '#000', '/tmp/alpha')
const chatTask = crypto.randomUUID()
const ptyTask = crypto.randomUUID()
const insertTask = h.db.prepare('INSERT INTO tasks (id, project_id, title) VALUES (?, ?, ?)')
insertTask.run(chatTask, projectId, 'Chat')
insertTask.run(ptyTask, projectId, 'Terminal')
const ptySession = `${ptyTask}:${ptyTask}`

let calls: unknown[][] = []
/** `content` of each queue push, in order. */
let pushedContent: unknown[] = []
let chatStatus: ChatTurnStatus | null = null
let chatMode: 'claude-chat' | 'codex-chat' = 'claude-chat'
let ptyState: TerminalState = 'running'
let ptyLive = true
const stateCbs = new Set<(s: TerminalState) => void>()

const events = new TypedEmitter<{ event: [string, unknown, number]; exit: [string] }>()
const queueEvents = new TypedEmitter<{ 'queue-changed': [string] }>()
const chat: ChatAccess = {
  deps: () =>
    ({
      ops: {
        getTurnStatus: () => chatStatus,
        getInfo: () => ({ cwd: '/live' }),
        getBufferSince: () => [],
        interrupt: (o: unknown) => calls.push(['chat.interrupt', o])
      },
      queueOps: {
        list: () => [],
        push: (
          tabId: string,
          send: string,
          _o: string,
          opts: { id: string; content?: unknown }
        ) => {
          calls.push(['chat.push', tabId, send])
          pushedContent.push(opts.content)
          return { id: opts.id }
        }
      },
      events,
      queueEvents
    }) as unknown as ReturnType<ChatAccess['deps']>,
  onStateChange: () => () => {},
  launch: async (taskId) =>
    ({
      taskId,
      tabId: taskId,
      sessionId: `${taskId}:${taskId}`,
      mode: taskId === ptyTask ? 'claude-code' : chatMode,
      kind: taskId === ptyTask ? 'pty' : 'chat',
      props: {} as never,
      providerFlagsOverride: null,
      resolveCwd: async () => '/repo'
    }) as Awaited<ReturnType<ChatAccess['launch']>>,
  startMain: async (taskId) => {
    calls.push(['chat.startMain', taskId])
    return {} as Awaited<ReturnType<ChatAccess['startMain']>>
  }
}
let ptyAwaiting = false
const pty = {
  listPtys: () => [
    {
      sessionId: ptySession,
      taskId: ptyTask,
      tabId: ptyTask,
      state: ptyState,
      awaitingUser: ptyAwaiting
    }
  ],
  hasLivePty: () => ptyLive,
  hasPty: () => ptyLive,
  getState: () => ptyState,
  getBuffer: () => 'line 1\nline 2\nline 3',
  requestEnsureAlive: async (taskId: string) => (calls.push(['pty.ensureAlive', taskId]), 'ok'),
  submitPty: (id: string, text: string) => (calls.push(['pty.submit', id, text]), true),
  writePty: (id: string, data: string) => (calls.push(['pty.write', id, data]), true),
  subscribeToStateChange: (_id: string, cb: (s: TerminalState) => void) => {
    stateCbs.add(cb)
    return () => stateCbs.delete(cb)
  },
  onSessionChange: () => () => {}
} as unknown as PtyAccess

const deps = { db: h.slayDb, notifyRenderer: () => {}, chat, pty }
const app = express()
app.use(express.json())
registerAgentRoutes(app, deps)
const rest = await mountRestApp(app)
afterAll(async () => {
  await rest.close()
  h.cleanup()
})
beforeEach(() => {
  calls = []
  pushedContent = []
  chatMode = 'claude-chat'
  chatStatus = { state: 'idle', turnOpen: false, pendingRequestIds: [], outboxInFlight: 0 }
  ptyState = 'running'
  ptyLive = true
  ptyAwaiting = false
})

type Ok<T> = { ok: true; data: T }

describe('a chat task', () => {
  test.each(['claude-chat', 'codex-chat'] as const)(
    'send to running %s only queues; never restarts or interrupts',
    async (mode) => {
      chatMode = mode
      chatStatus = { state: 'running', turnOpen: true, pendingRequestIds: [], outboxInFlight: 0 }
      const res = await rest.request<Ok<{ started: boolean }>>(
        'POST',
        `/api/agent/${chatTask}/send`,
        { text: 'next', deliver: 'queue' }
      )
      expect(res.status).toBe(200)
      expect(res.body.data.started).toBe(false)
      expect(calls).toEqual([['chat.push', chatTask, 'next']])
      expect(chatStatus).toMatchObject({ state: 'running', turnOpen: true })
    }
  )

  test('send mid-turn without deliver is a 409; nothing queued', async () => {
    chatStatus = { state: 'running', turnOpen: true, pendingRequestIds: [], outboxInFlight: 0 }
    const res = await rest.request('POST', `/api/agent/${chatTask}/send`, { text: 'next' })
    expect(res.status).toBe(409)
    expect(calls).toEqual([])
  })

  test('send queues into the chat; status/wait read the turn', async () => {
    const sent = await rest.request<Ok<{ kind: string }>>('POST', `/api/agent/${chatTask}/send`, {
      text: 'go'
    })
    expect(sent.body.data.kind).toBe('chat')
    expect(calls).toContainEqual(['chat.push', chatTask, 'go'])
    chatStatus = { state: 'idle', turnOpen: true, pendingRequestIds: ['p'], outboxInFlight: 0 }
    const status = await rest.request<Ok<{ pendingPrompts: number }>>(
      'GET',
      `/api/agent/${chatTask}/status`
    )
    expect(status.body.data.pendingPrompts).toBe(1)
    const waited = await rest.request<Ok<{ outcome: string }>>('GET', `/api/agent/${chatTask}/wait`)
    expect(waited.body.data.outcome).toBe('prompt')
  })

  test('start spawns a cold chat without sending anything', async () => {
    chatStatus = null
    const res = await rest.request<Ok<{ kind: string; started: boolean }>>(
      'POST',
      `/api/agent/${chatTask}/start`,
      {}
    )
    expect(res.body.data).toMatchObject({ kind: 'chat', started: true })
    expect(calls).toEqual([['chat.startMain', chatTask]])
  })

  test('start is a no-op on a running chat', async () => {
    const res = await rest.request<Ok<{ started: boolean }>>(
      'POST',
      `/api/agent/${chatTask}/start`,
      {}
    )
    expect(res.body.data.started).toBe(false)
    expect(calls).toEqual([])
  })

  test('interrupt stops an open turn', async () => {
    chatStatus = { state: 'running', turnOpen: true, pendingRequestIds: [], outboxInFlight: 0 }
    await rest.request('POST', `/api/agent/${chatTask}/interrupt`, {})
    expect(calls[0]?.[0]).toBe('chat.interrupt')
  })
})

describe('a terminal task', () => {
  test('send submits to the main pty', async () => {
    const res = await rest.request<Ok<{ kind: string }>>('POST', `/api/agent/${ptyTask}/send`, {
      text: 'ls'
    })
    expect(res.body.data.kind).toBe('pty')
    expect(calls).toContainEqual(['pty.submit', ptySession, 'ls'])
  })

  test('send reports a refusal returned asynchronously by the terminal', async () => {
    const submit = vi.spyOn(pty, 'submitPty').mockResolvedValue(false)
    try {
      const res = await rest.request('POST', `/api/agent/${ptyTask}/send`, { text: 'ls' })
      expect(res.status).toBe(404)
      expect(res.body).toMatchObject({ ok: false, error: 'PTY session could not accept input' })
      expect(submit).toHaveBeenCalledWith(ptySession, 'ls')
    } finally {
      submit.mockRestore()
    }
  })

  test('start spawns a cold main terminal without submitting anything', async () => {
    ptyLive = false
    const res = await rest.request<Ok<{ kind: string; started: boolean }>>(
      'POST',
      `/api/agent/${ptyTask}/start`,
      {}
    )
    expect(res.body.data).toMatchObject({ kind: 'pty', started: true })
    expect(calls).toEqual([['pty.ensureAlive', ptyTask]])
  })

  test('start is a no-op on a live terminal', async () => {
    const res = await rest.request<Ok<{ started: boolean }>>(
      'POST',
      `/api/agent/${ptyTask}/start`,
      {}
    )
    expect(res.body.data.started).toBe(false)
    expect(calls).toEqual([])
  })

  test('wait resolves when the terminal goes idle', async () => {
    const pending = rest.request<Ok<{ outcome: string }>>(
      'GET',
      `/api/agent/${ptyTask}/wait?timeout=10000`
    )
    await new Promise((r) => setTimeout(r, 100))
    for (const cb of stateCbs) cb('idle')
    expect((await pending).body.data.outcome).toBe('idle')
  })

  test('a terminal with no session waits for nothing', async () => {
    ptyLive = false
    const res = await rest.request<Ok<{ outcome: string }>>('GET', `/api/agent/${ptyTask}/wait`)
    expect(res.body.data.outcome).toBe('dead')
  })

  test('read returns the buffer (last N lines); interrupt is Ctrl-C', async () => {
    expect(await (await fetch(`${rest.url}/api/agent/${ptyTask}/read?last=2`)).text()).toBe(
      'line 2\nline 3'
    )
    await rest.request('POST', `/api/agent/${ptyTask}/interrupt`, {})
    expect(calls).toContainEqual(['pty.write', ptySession, '\x03'])
  })
})

// A wake or a message from the app goes to the agent only while it runs: it never
// starts one (`startIfCold: false`), chat or terminal.
describe('sendToTaskAgent without a cold start', () => {
  const deliver = (taskId: string) =>
    sendToTaskAgent(deps, taskId, 'Wake up', { startIfCold: false })

  test('a running chat gets it queued', async () => {
    await deliver(chatTask)
    expect(calls).toEqual([['chat.push', chatTask, 'Wake up']])
  })

  test('a running chat mid-turn gets it queued after the turn', async () => {
    chatStatus = { state: 'running', turnOpen: true, pendingRequestIds: [], outboxInFlight: 0 }
    await deliver(chatTask)
    expect(calls).toEqual([['chat.push', chatTask, 'Wake up']])
  })

  test.each([
    ['never started', null],
    ['dead', { state: 'dead', turnOpen: false, pendingRequestIds: [], outboxInFlight: 0 }]
  ] as const)('a chat that is %s is left alone: 409, nothing started or queued', async (_, s) => {
    chatStatus = s as ChatTurnStatus | null
    await expect(deliver(chatTask)).rejects.toMatchObject({
      status: 409,
      message: expect.stringMatching(/not running/)
    })
    expect(calls).toEqual([])
  })

  test('a live terminal gets it submitted', async () => {
    await deliver(ptyTask)
    expect(calls).toEqual([['pty.submit', ptySession, 'Wake up']])
  })

  test('a terminal that is not running is left alone: 409, nothing started', async () => {
    ptyLive = false
    await expect(deliver(ptyTask)).rejects.toMatchObject({
      status: 409,
      message: expect.stringMatching(/not running/)
    })
    expect(calls).toEqual([])
  })

  test('without the flag a cold chat is started first (slay agent send)', async () => {
    chatStatus = null
    await sendToTaskAgent(deps, chatTask, 'go')
    expect(calls).toEqual([
      ['chat.startMain', chatTask],
      ['chat.push', chatTask, 'go']
    ])
  })
})

// SuperSlay's message window with files: a chat that takes files gets them as blocks
// before the text; every other agent takes images as paths in the text.
describe('sendToTaskAgent with files', () => {
  const shot = {
    artifactId: 'art-1',
    name: 'shot.png',
    kind: 'image' as const,
    mediaType: 'image/png' as const,
    size: 12
  }

  test('a chat queues the files first, then the text', async () => {
    await sendToTaskAgent(deps, chatTask, 'Look', { startIfCold: false, attachments: [shot] })
    expect(calls).toEqual([['chat.push', chatTask, 'Look']])
    expect(pushedContent).toEqual([
      [
        { type: 'attachment', attachment: shot },
        { type: 'text', text: 'Look' }
      ]
    ])
  })

  test('files without text are a message', async () => {
    await sendToTaskAgent(deps, chatTask, '', { startIfCold: false, attachments: [shot] })
    expect(pushedContent).toEqual([[{ type: 'attachment', attachment: shot }]])
  })

  test('text alone is one text block, as before', async () => {
    await sendToTaskAgent(deps, chatTask, 'Hi', { startIfCold: false, attachments: [] })
    expect(pushedContent).toEqual([[{ type: 'text', text: 'Hi' }]])
  })

  test('a terminal refuses files (400), nothing submitted', async () => {
    await expect(
      sendToTaskAgent(deps, ptyTask, 'Look', { startIfCold: false, attachments: [shot] })
    ).rejects.toMatchObject({ status: 400, message: expect.stringMatching(/paths/) })
    expect(calls).toEqual([])
  })
})

describe('taskAgentTarget', () => {
  test('a chat task: its main tab and mode', async () => {
    chatMode = 'codex-chat'
    await expect(taskAgentTarget(deps, chatTask)).resolves.toEqual({
      kind: 'chat',
      tabId: chatTask,
      mode: 'codex-chat'
    })
  })

  test('a terminal task: its mode', async () => {
    await expect(taskAgentTarget(deps, ptyTask)).resolves.toEqual({
      kind: 'pty',
      mode: 'claude-code'
    })
  })
})

// `slay agent wait --controlled`: the first of the tasks an orchestrator controls to
// settle (from the agent state history, after the cursor) or wait on a prompt (live).
describe('controlled/wait', () => {
  const orch = crypto.randomUUID()
  const lonely = crypto.randomUUID()
  insertTask.run(orch, projectId, 'Orchestrator')
  insertTask.run(lonely, projectId, 'Controls nothing')
  interface Wait {
    events: { taskId: string; taskTitle: string; outcome: string; at: string }[]
    since: string
    outcome: string
  }
  const wait = (q: Record<string, string>) =>
    rest.request<Ok<Wait> & { error?: string }>(
      'GET',
      `/api/agent/${orch.slice(0, 8)}/controlled/wait?${new URLSearchParams({ timeout: '1000', ...q })}`
    )
  const iso = (ms: number) => new Date(ms).toISOString()

  test('a task that controls none is a 400 saying how to link one', async () => {
    const res = await rest.request<{ error: string }>(
      'GET',
      `/api/agent/${lonely}/controlled/wait?timeout=1000`
    )
    expect(res.status).toBe(400)
    expect(res.body.error).toMatch(/--controlled-by/)
  })

  test('nothing settles: timeout, the cursor unchanged', async () => {
    await setController(h.slayDb, chatTask, orch)
    await setController(h.slayDb, ptyTask, orch)
    const since = iso(Date.now())
    const res = await wait({ since })
    expect(res.body.data).toEqual({ events: [], since, outcome: 'timeout' })
  })

  test('a turn that ended after the cursor, even before the wait began; the next cursor skips it', async () => {
    const t0 = Date.now() + 10_000
    await recordAgentState(h.slayDb, ptySession, 'running', iso(t0))
    await recordAgentState(h.slayDb, ptySession, 'idle', iso(t0 + 1000))
    const res = await wait({ since: iso(t0) })
    expect(res.body.data).toEqual({
      events: [{ taskId: ptyTask, taskTitle: 'Terminal', outcome: 'idle', at: iso(t0 + 1000) }],
      since: iso(t0 + 1000),
      outcome: 'idle'
    })
    expect((await wait({ since: res.body.data.since })).body.data.outcome).toBe('timeout')
  })

  test('it holds until a turn ends during the wait', async () => {
    // Past the earlier tests' (future-dated) spans.
    const t0 = Date.now() + 100_000
    const waiting = wait({ since: iso(t0), timeout: '10000' })
    await new Promise((r) => setTimeout(r, 300))
    await recordAgentState(h.slayDb, `${chatTask}:${chatTask}`, 'running', iso(t0 + 1))
    await recordAgentState(h.slayDb, `${chatTask}:${chatTask}`, 'idle', iso(t0 + 2))
    const res = await waiting
    expect(res.body.data.events).toMatchObject([
      { taskId: chatTask, taskTitle: 'Chat', outcome: 'idle' }
    ])
  })

  test('a chat that settled on a prompt reads prompt; a pending one is reported at once', async () => {
    const t0 = Date.now() + 20_000
    await recordAgentState(h.slayDb, `${chatTask}:${chatTask}`, 'idle', iso(t0))
    chatStatus = { state: 'idle', turnOpen: true, pendingRequestIds: ['p1'], outboxInFlight: 0 }
    expect((await wait({ since: iso(t0 - 1) })).body.data).toMatchObject({
      outcome: 'prompt',
      events: [{ taskId: chatTask, outcome: 'prompt' }]
    })
    // Pending before the cursor: still waiting on the user, so reported.
    expect((await wait({ since: iso(t0 + 1) })).body.data.outcome).toBe('prompt')
  })

  test('a terminal blocked on the user is a prompt, more urgent than a turn end', async () => {
    const t0 = Date.now() + 30_000
    await recordAgentState(h.slayDb, `${chatTask}:${chatTask}`, 'idle', iso(t0))
    ptyAwaiting = true
    const res = await wait({ since: iso(t0 - 1) })
    expect(res.body.data.events.map((e) => [e.taskId, e.outcome])).toEqual([
      [ptyTask, 'prompt'],
      [chatTask, 'idle']
    ])
    expect(res.body.data.outcome).toBe('prompt')
  })

  test('an exit mid-turn is dead once the agent is gone; a live one (hub restart) is not', async () => {
    const t0 = Date.now() + 200_000
    await recordAgentState(h.slayDb, ptySession, 'running', iso(t0))
    await recordAgentState(h.slayDb, ptySession, 'dead', iso(t0 + 1))
    expect((await wait({ since: iso(t0) })).body.data.outcome).toBe('timeout')
    ptyLive = false
    expect((await wait({ since: iso(t0) })).body.data).toMatchObject({
      outcome: 'dead',
      events: [{ taskId: ptyTask, outcome: 'dead' }]
    })
  })
})
