/**
 * `task.openPage` in the composition: each section is what its own procedure answers
 * the same caller, and each is decided by that procedure's own gates (task-page.ts).
 *
 * Run with: ELECTRON_RUN_AS_NODE=1 ./node_modules/.bin/electron node_modules/vitest/vitest.mjs run \
 *   --config packages/shared/test-utils/vitest.harness.config.ts packages/apps/api/src/routers/task-open-page.test.ts
 */
import { EventEmitter } from 'node:events'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import crypto from 'node:crypto'
import { afterEach, expect, test } from 'vitest'
import { createTestHarness } from '../../../../shared/test-utils/ipc-harness.js'
import type { CreateTaskInput, Task } from '@slayzone/task-contracts'
import { setTaskDeps, taskOps, configureTaskRuntimeAdapters } from '@slayzone/task/server'
import { setPtyDeps, setChatDeps } from '@slayzone/terminal/hub'
import { setAuthGate, type TrpcContext } from '@slayzone/trpc-server'
import {
  defaultWorktreeExecAdapters,
  defaultWorktreePolicyAdapters
} from '@slayzone/worktrees/server'
import { appRouter } from '../router'

const h = await createTestHarness()
setTaskDeps({ ops: taskOps })
const dataRoot = mkdtempSync(join(tmpdir(), 'trpc-open-page-'))
configureTaskRuntimeAdapters({
  getDataRoot: () => dataRoot,
  worktrees: defaultWorktreeExecAdapters,
  worktreePolicy: defaultWorktreePolicyAdapters
})

// A live main session, as the pty runtime answers it.
const ptyCalls: string[] = []
setPtyDeps({
  ops: {
    ptyExists: (id: string) => (ptyCalls.push(`exists ${id}`), true),
    ptyGetState: (id: string) => (ptyCalls.push(`state ${id}`), 'running'),
    ptyGetSize: () => ({ cols: 80, rows: 24 }),
    ptyGetBufferSince: (id: string, after: number) => (
      ptyCalls.push(`buffer ${id} ${after}`), { chunks: [{ seq: 3, data: 'hello' }], currentSeq: 3 }
    )
  } as never,
  events: new EventEmitter() as never
})
setChatDeps({
  availability: async () => ({ state: 'ready', computer: null })
} as never)

const ctx: TrpcContext = { db: h.slayDb, dataRoot }
const call = appRouter.createCaller(ctx)

const projectId = crypto.randomUUID()
h.db
  .prepare('INSERT INTO projects (id, name, color, path, columns_config) VALUES (?, ?, ?, ?, ?)')
  .run(
    projectId,
    'P',
    '#000',
    '/tmp/p',
    JSON.stringify([
      { id: 'todo', label: 'To Do', color: 'gray', position: 0, category: 'unstarted' }
    ])
  )

const createTask = (title: string): Promise<Task> =>
  call.task.create({ projectId, title } as unknown as CreateTaskInput) as Promise<Task>

afterEach(() => {
  setAuthGate(() => false)
  ptyCalls.length = 0
})

test('each section is what its own procedure answers', async () => {
  const task = await createTask('Open page')
  await call.taskTerminals.ensureMain({ taskId: task.id, mode: 'claude-code' })
  const sessionId = `${task.id}:${task.id}`

  const page = await call.task.openPage({
    id: task.id,
    settingKeys: ['terminal_agent_startup'],
    main: { buffer: true }
  })

  expect(page?.details).toEqual(await call.task.openDetails({ id: task.id }))
  expect(page?.tabs).toEqual({ value: await call.taskTerminals.list({ taskId: task.id }) })
  expect(page?.settings).toEqual({
    terminal_agent_startup: {
      value: await call.settings.effective({ key: 'terminal_agent_startup', taskId: task.id })
    }
  })
  expect(page?.main).toEqual({
    sessionId,
    value: { kind: 'pty', ...(await call.pty.attach({ sessionId, afterSeq: -1 })) }
  })
})

test('a hover read (no `main`) reads nothing live; `buffer: false` reads no scrollback', async () => {
  const task = await createTask('Hover')
  await call.taskTerminals.ensureMain({ taskId: task.id, mode: 'claude-code' })

  const hover = await call.task.openPage({ id: task.id })
  expect(hover?.main).toBeUndefined()
  expect(ptyCalls).toEqual([])

  const live = await call.task.openPage({ id: task.id, main: { buffer: false } })
  expect(live?.main).toMatchObject({ value: { kind: 'pty', exists: true, buffer: null } })
  expect(ptyCalls.some((c) => c.startsWith('buffer'))).toBe(false)
})

test("a chat main tab answers the chat's availability", async () => {
  const task = await createTask('Chat')
  await call.taskTerminals.ensureMain({ taskId: task.id, mode: 'claude-chat' })
  const page = await call.task.openPage({ id: task.id, main: { buffer: true } })
  expect(page?.main).toEqual({
    sessionId: `${task.id}:${task.id}`,
    value: { kind: 'chat', tabId: task.id, availability: { state: 'ready', computer: null } }
  })
  expect(ptyCalls).toEqual([])
})

test('a missing task answers null', async () => {
  expect(await call.task.openPage({ id: 'missing' })).toBeNull()
})

test('a setting the caller may not read is refused in its section only', async () => {
  const task = await createTask('Refused setting')
  // `settings.effective` refuses a per-user key (BAD_REQUEST): the page still opens.
  const page = await call.task.openPage({ id: task.id, settingKeys: ['viewState'] })
  expect(page?.settings).toEqual({ viewState: { error: 'BAD_REQUEST' } })
  expect(page?.details.task.id).toBe(task.id)
})

test("on a hub with login, the agent's terminal needs the agent scope (its own gate)", async () => {
  const userId = crypto.randomUUID()
  const task = await createTask('Scoped')
  h.db.prepare('UPDATE projects SET owner_user_id = ? WHERE id = ?').run(userId, projectId)
  await call.taskTerminals.ensureMain({ taskId: task.id, mode: 'claude-code' })
  setAuthGate(() => true)

  const scoped = appRouter.createCaller({
    ...ctx,
    principal: { userId, role: 'user', scopes: ['tasks', 'read'] }
  })
  const page = await scoped.task.openPage({ id: task.id, main: { buffer: true } })
  expect(page?.details.task.id).toBe(task.id)
  expect(page?.main).toEqual({ sessionId: `${task.id}:${task.id}`, error: 'FORBIDDEN' })
  expect(ptyCalls).toEqual([])

  const full = appRouter.createCaller({
    ...ctx,
    principal: { userId, role: 'user', scopes: ['full'] }
  })
  const fullPage = await full.task.openPage({ id: task.id, main: { buffer: true } })
  expect(fullPage?.main).toMatchObject({ value: { kind: 'pty', exists: true } })
})
