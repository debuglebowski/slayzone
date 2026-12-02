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
import { registerAgentRoutes, sendToTaskAgent } from './index.js'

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
        push: (tabId: string, send: string, _o: string, opts: { id: string }) => {
          calls.push(['chat.push', tabId, send])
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
const pty = {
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
  chatMode = 'claude-chat'
  chatStatus = { state: 'idle', turnOpen: false, pendingRequestIds: [], outboxInFlight: 0 }
  ptyState = 'running'
  ptyLive = true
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

// A report (an answered ask, a handoff) goes to the agent only while it runs: it never
// starts one (`startIfCold: false`), chat or terminal.
describe('sendToTaskAgent without a cold start', () => {
  const deliver = (taskId: string) =>
    sendToTaskAgent(deps, taskId, 'Answer to your question', { startIfCold: false })

  test('a running chat gets it queued', async () => {
    await deliver(chatTask)
    expect(calls).toEqual([['chat.push', chatTask, 'Answer to your question']])
  })

  test('a running chat mid-turn gets it queued after the turn', async () => {
    chatStatus = { state: 'running', turnOpen: true, pendingRequestIds: [], outboxInFlight: 0 }
    await deliver(chatTask)
    expect(calls).toEqual([['chat.push', chatTask, 'Answer to your question']])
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
    expect(calls).toEqual([['pty.submit', ptySession, 'Answer to your question']])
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
