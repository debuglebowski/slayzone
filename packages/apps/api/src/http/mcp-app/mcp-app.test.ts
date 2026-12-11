/**
 * The AI-app tools (`mcp-app/`), end to end over the real REST API on a real database:
 * the in-process REST caller binds the caller; every tool does what it says, by task
 * NAME; ambiguous names ask "which one"; refusals come back as plain tool errors.
 * Run with: ELECTRON_RUN_AS_NODE=1 ./node_modules/.bin/electron node_modules/vitest/vitest.mjs run \
 *   --config packages/shared/test-utils/vitest.harness.config.ts packages/apps/api/src/http/mcp-app/mcp-app.test.ts
 */
import * as fs from 'node:fs'
import * as os from 'node:os'
import * as path from 'node:path'
import express from 'express'
import { beforeAll, describe, expect, test } from 'vitest'
import type { PtyInfo } from '@slayzone/terminal-contracts'
import { currentSecurityContext } from '@slayzone/platform/security-log'
import { createTestHarness } from '../../../../../shared/test-utils/ipc-harness.js'
import { mountRestApp } from '../../../../../shared/test-utils/rest-harness.js'

// The artifact store writes under <ROOT>: a throwaway dir, before the routes load.
const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'slay-mcp-app-'))
process.env.SLAYZONE_ROOT = tmpRoot

const { createRestCall } = await import('./rest-call.js')
const { APP_TOOLS, registerAppTools, runTool } = await import('./index.js')
const { configureTaskRuntimeAdapters } = await import('@slayzone/task/server')
configureTaskRuntimeAdapters({ getDataRoot: () => tmpRoot })
const { toolContext, principalOf } = await import('./kit.js')
const { restPrincipalOf } = await import('../rest-api/principal.js')
const { injectRequest, InjectAborted, InjectTooLarge } = await import('./inject.js')
const { terminalText } = await import('./tools/agents.js')

const h = await createTestHarness()
const projectId = crypto.randomUUID()
h.db
  .prepare('INSERT INTO projects (id, name, color, path) VALUES (?, ?, ?, ?)')
  .run(projectId, 'Apollo', '#000', tmpRoot)
const insertTask = (title: string): string => {
  const id = crypto.randomUUID()
  h.db
    .prepare(
      'INSERT INTO tasks (id, project_id, title, status, priority, "order") VALUES (?, ?, ?, ?, ?, ?)'
    )
    .run(id, projectId, title, 'todo', 3, 0)
  return id
}
const loginTask = insertTask('Fix the login bug')
insertTask('Login page copy')
const mainTabOf = (taskId: string): string => {
  const tabId = crypto.randomUUID()
  h.db
    .prepare(
      'INSERT INTO terminal_tabs (id, task_id, mode, is_main, position) VALUES (?, ?, ?, 1, 0)'
    )
    .run(tabId, taskId, 'claude-code')
  return tabId
}
const loginTab = mainTabOf(loginTask)

const sessions: PtyInfo[] = [
  {
    sessionId: `${loginTask}:${loginTab}`,
    taskId: loginTask,
    tabId: loginTab,
    label: null,
    lastOutputTime: Date.now(),
    createdAt: Date.now(),
    mode: 'claude-code',
    state: 'idle',
    backgroundJobs: 0,
    awaitingUser: true
  }
]

const principal = {
  userId: 'ada',
  role: 'admin' as const,
  orgId: null,
  scopes: ['full' as const],
  client: 'claude'
}
const call = createRestCall({
  db: h.slayDb,
  notifyRenderer: () => {},
  pty: { listPtys: () => sessions } as never
})
const ctx = toolContext(call, principal)

const tool = (name: string) => {
  const t = APP_TOOLS.find((x) => x.name === name)
  if (!t) throw new Error(`no tool ${name}`)
  return (args: Record<string, unknown> = {}) => runTool(t, args, ctx)
}
const said = (r: { content: { text: string }[] }) => r.content[0]!.text.split('\n\n')[0]!
const details = (r: { content: { text: string }[] }) =>
  JSON.parse(r.content[0]!.text.split('\n\n')[1]!)

describe('the in-process REST caller', () => {
  test('binds the caller to the request and names it in audit lines', async () => {
    const probe = createRestCall({ db: h.slayDb, notifyRenderer: () => {} }, (app) => {
      app.post('/api/probe', (req, res) => {
        res.json({
          principal: restPrincipalOf(req),
          audit: currentSecurityContext(),
          body: req.body
        })
      })
    })
    const res = await probe(principal, { method: 'POST', path: '/api/probe', body: { a: 1 } })
    expect(res.status).toBe(200)
    expect(res.json).toEqual({
      principal,
      audit: { actor: 'ada', ip: null, route: 'POST /api/probe' },
      body: { a: 1 }
    })
  })

  test('leaves every other Express app alone (a real server still answers after calls)', async () => {
    const requestProto = Object.getPrototypeOf(express.request)
    const responseProto = Object.getPrototypeOf(express.response)
    await call(principal, { method: 'GET', path: '/api/projects' })
    await call(principal, { method: 'POST', path: '/api/tasks/search', body: { x: 1 } })
    expect(Object.getPrototypeOf(express.request)).toBe(requestProto)
    expect(Object.getPrototypeOf(express.response)).toBe(responseProto)
    const real = express()
    real.get('/ping', (_req, res) => {
      res.json({ pong: true })
    })
    const served = await mountRestApp(real)
    const r = await served.request<{ pong: boolean }>('GET', '/ping')
    expect(r).toMatchObject({ status: 200, body: { pong: true } })
  })

  test('a query string and a text body reach the route', async () => {
    const probe = createRestCall({ db: h.slayDb, notifyRenderer: () => {} }, (app) => {
      app.put('/api/echo', (req, res) => {
        let body = ''
        req.setEncoding('utf8')
        req.on('data', (c: string) => (body += c))
        req.on('end', () => res.json({ q: req.query, body }))
      })
    })
    const r = await probe(principal, {
      method: 'PUT',
      path: '/api/echo',
      query: { a: 'b c', n: 2, skip: undefined },
      text: '# Hi'
    })
    expect(r.json).toEqual({ q: { a: 'b c', n: '2' }, body: '# Hi' })
  })
})

describe('the tool list', () => {
  test('names are unique; every tool has a title and read/destroy hints', () => {
    const names = APP_TOOLS.map((t) => t.name)
    expect(new Set(names).size).toBe(names.length)
    for (const t of APP_TOOLS) {
      expect(t.title.length, t.name).toBeGreaterThan(0)
      expect(t.description.length, t.name).toBeGreaterThan(20)
    }
    const destructive = APP_TOOLS.filter((t) => !t.hints.readOnly && t.hints.destructive).map(
      (t) => t.name
    )
    // Everything that sets an agent acting (it changes files, runs commands) is marked
    // destructive and open-world, so an app can ask first; approving is its own tool.
    // Finishing a task stops its agents: destructive, not open-world.
    expect(destructive).toEqual([
      'tasks_update',
      'tasks_done',
      'tasks_delete',
      'agents_start',
      'agents_message',
      'agents_answer',
      'agents_approve',
      'agents_settings'
    ])
    const openWorld = APP_TOOLS.filter((t) => !t.hints.readOnly && t.hints.openWorld).map(
      (t) => t.name
    )
    expect(openWorld).toEqual(destructive.filter((n) => n.startsWith('agents_')))
    // No other tool reaches an agent: creating or changing a task never messages one.
    for (const name of ['tasks_create', 'tasks_update'])
      expect(Object.keys(APP_TOOLS.find((t) => t.name === name)!.input)).not.toContain(
        'start_agent_with'
      )
    expect(Object.keys(APP_TOOLS.find((t) => t.name === 'tasks_update')!.input)).not.toContain(
      'agent'
    )
  })

  test('registered tools answer as the caller from the request, and refuse without one', async () => {
    const handlers = new Map<string, (args: unknown, extra: unknown) => Promise<unknown>>()
    registerAppTools(
      { registerTool: (name: string, _c: unknown, cb: never) => handlers.set(name, cb) } as never,
      call
    )
    expect([...handlers.keys()]).toEqual(APP_TOOLS.map((t) => t.name))
    const list = handlers.get('projects_list')!
    expect(await list({}, {})).toMatchObject({ isError: true })
    const extra = {
      authInfo: {
        token: '',
        clientId: 'ada',
        scopes: ['full'],
        extra: { role: 'admin', client: 'claude' }
      }
    }
    expect(principalOf(extra)).toEqual(principal)
    const r = (await list({}, extra)) as { content: { text: string }[] }
    expect(said(r)).toBe('1 project: Apollo (2 tasks).')
  })
})

describe('tasks, by name', () => {
  test('ambiguous words ask which one; exact or unique words resolve', async () => {
    const r = await tool('tasks_get')({ task: 'login' })
    expect(r.isError).toBe(true)
    expect(said(r)).toMatch(
      /Several tasks match "login"\. Which one\?.*Fix the login bug.*Login page copy/
    )
    const one = await tool('tasks_get')({ task: 'login bug' })
    expect(said(one)).toMatch(/^"Fix the login bug" is todo in Apollo\./)
    const byId = await tool('tasks_get')({ task: loginTask.slice(0, 8) })
    expect(details(byId).id).toBe(loginTask)
  })

  test('create, find, change, tag, block, note, snooze, finish, archive, restore, delete', async () => {
    const created = await tool('tasks_create')({
      title: 'Write release notes',
      project: 'apol',
      priority: 2,
      description: 'For v1'
    })
    expect(said(created)).toBe('Created "Write release notes".')
    const id = details(created).id as string

    const found = await tool('tasks_find')({ words: 'release notes' })
    expect(details(found).map((t: { id: string }) => t.id)).toEqual([id])

    const updated = await tool('tasks_update')({
      task: 'release notes',
      status: 'in progress',
      add_to_description: 'and v2'
    })
    expect(said(updated)).toBe('Updated "Write release notes".')
    expect(
      h.db.prepare('SELECT status, description FROM tasks WHERE id = ?').get(id)
    ).toMatchObject({
      status: 'in_progress',
      description: expect.stringContaining('and v2')
    })

    h.db
      .prepare('INSERT INTO tags (id, project_id, name, color) VALUES (?, ?, ?, ?)')
      .run(crypto.randomUUID(), projectId, 'docs', '#000')
    expect(said(await tool('tasks_tags')({ task: 'release notes', add: ['docs'] }))).toBe(
      '"Write release notes" is tagged docs.'
    )

    const blocked = await tool('tasks_blockers')({ task: 'release notes', add: ['login bug'] })
    expect(said(blocked)).toBe('"Write release notes" is blocked by "Fix the login bug".')
    expect(said(await tool('tasks_blockers')({ task: 'release notes', clear: true }))).toBe(
      'Nothing blocks "Write release notes" now.'
    )

    expect(said(await tool('tasks_note')({ task: 'release notes', text: 'Drafted' }))).toBe(
      'Added your note to "Write release notes".'
    )
    const latest = await tool('tasks_get')({ task: 'release notes' })
    expect(said(latest)).toContain('Latest report: Drafted')

    const until = new Date(Date.now() + 86_400_000).toISOString()
    expect(said(await tool('tasks_snooze')({ task: 'release notes', until }))).toBe(
      'Snoozed "Write release notes".'
    )
    expect(said(await tool('tasks_snooze')({ task: 'release notes', wake_now: true }))).toBe(
      '"Write release notes" is awake.'
    )

    expect(said(await tool('tasks_done')({ task: 'release notes' }))).toBe(
      '"Write release notes" is done.'
    )
    expect(said(await tool('tasks_archive')({ tasks: ['release notes'] }))).toBe(
      'Archived "Write release notes".'
    )
    expect(said(await tool('tasks_archive')({ tasks: [id], restore: true }))).toBe(
      'Restored "Write release notes".'
    )
    expect(said(await tool('tasks_delete')({ task: id }))).toBe('Deleted "Write release notes".')
    expect(said(await tool('tasks_get')({ task: id }))).toBe(`No task matches "${id}".`)
  })

  test('a subtask by its parent name; refusals are said plainly', async () => {
    const sub = await tool('tasks_create')({ title: 'Reproduce it', parent: 'login bug' })
    expect(said(sub)).toBe('Created "Reproduce it".')
    expect(
      h.db.prepare('SELECT parent_id FROM tasks WHERE id = ?').get(details(sub).id)
    ).toMatchObject({
      parent_id: loginTask
    })
    const noProject = await tool('tasks_create')({ title: 'Orphan' })
    expect(noProject).toMatchObject({ isError: true })
    expect(said(noProject)).toBe('Say which project the task goes in.')
    const badStatus = await tool('tasks_update')({ task: 'login bug', status: 'nonsense' })
    expect(badStatus.isError).toBe(true)
    const missing = await tool('tasks_get')({ task: 'no such thing anywhere' })
    expect(said(missing)).toBe('No task matches "no such thing anywhere".')
  })
})

describe('agents and overview', () => {
  test('agents_list and inbox name the agent waiting for you', async () => {
    const agents = await tool('agents_list')()
    expect(said(agents)).toBe('1 agent running. Waiting for you: "Fix the login bug".')
    const inbox = await tool('inbox')()
    expect(said(inbox)).toMatch(/^1 agent waiting for you: "Fix the login bug"\./)
  })

  test('activity reads the newest reports', async () => {
    await tool('tasks_note')({ task: 'login bug', text: 'Looked into it' })
    const r = await tool('activity')({ limit: 5 })
    expect(said(r)).toMatch(/Newest: "Fix the login bug": Looked into it$/)
  })

  test('agent control on a hub without chat says so instead of failing', async () => {
    const r = await tool('agents_read')({ task: 'login bug' })
    expect(r.isError).toBe(true)
  })

  test('pause answers why it did not pause', async () => {
    const r = await tool('agents_pause')({ task: 'login bug' })
    expect(r).toMatchObject({ isError: true })
    expect(said(r)).toBe('Pausing agents is not available on this hub')
  })
})

describe('artifacts', () => {
  test('write a new file, replace it by name, list and read it', async () => {
    expect(
      said(await tool('artifacts_write')({ task: 'login bug', file: 'notes.md', content: '# One' }))
    ).toBe('Added "notes.md" to "Fix the login bug".')
    expect(
      said(await tool('artifacts_write')({ task: 'login bug', file: 'NOTES.md', content: '# Two' }))
    ).toBe('Updated "notes.md" on "Fix the login bug".')
    expect(said(await tool('artifacts_list')({ task: 'login bug' }))).toBe(
      '"Fix the login bug" has 1 file: notes.md.'
    )
    const read = await tool('artifacts_read')({ task: 'login bug', file: 'notes' })
    expect(read.content[0]!.text).toBe('"notes.md":\n\n# Two')
  })
})

describe('the in-process REST caller, under load it should not carry', () => {
  test('an aborted call ends the route as a dropped connection', async () => {
    let closed = false
    const app = express()
    app.get('/slow', (req) => {
      req.on('close', () => (closed = true))
    })
    const abort = new AbortController()
    const pending = injectRequest(app, { method: 'GET', url: '/slow', signal: abort.signal })
    abort.abort()
    await expect(pending).rejects.toBeInstanceOf(InjectAborted)
    await new Promise((r) => setTimeout(r, 10))
    expect(closed).toBe(true)
  })

  test('an answer past the cap is dropped, not buffered', async () => {
    const app = express()
    app.get('/big', (_req, res) => {
      res.write(Buffer.alloc(600))
      res.write(Buffer.alloc(600))
      res.end()
    })
    await expect(
      injectRequest(app, { method: 'GET', url: '/big', maxBytes: 1000 })
    ).rejects.toBeInstanceOf(InjectTooLarge)
  })

  test("a server fault's message stays in the hub's log", async () => {
    const probe = createRestCall({ db: h.slayDb, notifyRenderer: () => {} }, (app) => {
      app.get('/api/projects', (_req, res) => {
        res.status(500).json({ ok: false, error: 'SQLITE_ERROR: no such column: secret_path' })
      })
    })
    const r = await runTool(
      APP_TOOLS.find((t) => t.name === 'projects_list')!,
      {},
      toolContext(probe, principal)
    )
    expect(r).toMatchObject({ isError: true })
    expect(said(r)).toBe('Something went wrong in SlayZone. Try again.')
  })
})

describe('a terminal agent', () => {
  const typed: string[] = []
  const termSessions: PtyInfo[] = []
  beforeAll(() => {
    const quietTask = insertTask('Quiet terminal task')
    const quietTab = mainTabOf(quietTask)
    termSessions.push(
      { ...sessions[0]! },
      {
        ...sessions[0]!,
        sessionId: `${quietTask}:${quietTab}`,
        taskId: quietTask,
        tabId: quietTab,
        awaitingUser: false
      }
    )
  })
  const termCall = createRestCall({
    db: h.slayDb,
    notifyRenderer: () => {},
    chat: {
      launch: async (taskId: string) => ({
        kind: 'pty',
        taskId,
        sessionId: termSessions.find((s) => s.taskId === taskId)!.sessionId,
        mode: 'claude-code'
      })
    } as never,
    pty: {
      listPtys: () => termSessions,
      hasLivePty: () => true,
      getState: () => 'idle',
      submitPty: async (_sid: string, text: string) => {
        typed.push(text)
        return true
      }
    } as never
  })
  const termCtx = toolContext(termCall, principal)
  const send = (args: Record<string, unknown>) =>
    runTool(APP_TOOLS.find((t) => t.name === 'agents_message')!, args, termCtx)

  test('types only text and line breaks: no control key, no escape sequence', async () => {
    // A carriage return is a line break, never Enter on its own.
    expect(terminalText('yes\r1\u001b[A\u0003 ok\r\nnext\ttab')).toBe('yes\n1[A ok\nnext\ttab')
    const r = await send({ task: 'Quiet terminal', text: 'hello\u001b[201~\r1' })
    expect(r.isError, said(r)).toBeFalsy()
    expect(typed).toEqual(['hello[201~\n1'])
  })

  test('never answers a prompt the agent waits at in its terminal', async () => {
    const r = await send({ task: 'login bug', text: '1' })
    expect(r).toMatchObject({ isError: true })
    expect(said(r)).toMatch(/waiting at a prompt in its terminal/)
    expect(typed).toEqual(['hello[201~\n1'])
  })
})

describe('a chat agent', () => {
  test('agents_list and inbox include chat agents; a paused one is not running', async () => {
    const chatTask = insertTask('Chat agent task')
    const chatTab = mainTabOf(chatTask)
    const pausedTask = insertTask('Paused chat task')
    const pausedTab = mainTabOf(pausedTask)
    const chatCall = createRestCall({
      db: h.slayDb,
      notifyRenderer: () => {},
      pty: { listPtys: () => [] } as never,
      chat: {
        sessions: () => [
          {
            sessionId: `${chatTask}:${chatTab}`,
            taskId: chatTask,
            mode: 'claude-chat',
            lastOutputTime: Date.now(),
            state: 'attention',
            awaitingUser: true
          },
          {
            sessionId: `${pausedTask}:${pausedTab}`,
            taskId: pausedTask,
            mode: 'claude-chat',
            lastOutputTime: Date.now(),
            state: 'hibernated'
          }
        ]
      } as never
    })
    const chatCtx = toolContext(chatCall, principal)
    const list = await runTool(APP_TOOLS.find((t) => t.name === 'agents_list')!, {}, chatCtx)
    expect(said(list)).toBe('1 agent running. Waiting for you: "Chat agent task".')
  })
})
