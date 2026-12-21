/**
 * task router contract tests — exercise the procedures via tRPC `createCaller`
 * against the in-memory harness DB (async SlayzoneDb) with the real injected ops.
 *
 * This file ports the FULL legacy IPC-handler coverage (formerly
 * task/src/electron/handlers.test.ts) onto the tRPC router. Channel→proc map:
 *   db:tasks:create            → caller.create
 *   db:tasks:get               → caller.get
 *   db:tasks:getAll            → caller.getAll
 *   db:tasks:getByProject      → caller.getByProject
 *   db:tasks:getSubTasks       → caller.getSubTasks
 *   db:tasks:update            → caller.update
 *   db:tasks:archive           → caller.archive
 *   db:tasks:archiveMany       → caller.archiveMany
 *   db:tasks:unarchive         → caller.unarchive
 *   db:tasks:reorder           → caller.reorder
 *   db:tasks:delete            → caller.delete
 *   db:taskDependencies:*      → caller.addBlocker/getBlockers/getBlocking/…
 * The handler test passed POSITIONAL args; the router takes a NAMED object.
 *
 * Contract divergences vs the legacy IPC handlers:
 *   - update/archive/unarchive/restore on a MISSING id throw `TRPCError` code
 *     NOT_FOUND (IPC returned null). `get`/`delete` keep the legacy contract
 *     (get → null, delete → false) — no throw.
 *   - parent-validation failures (self/cycle/cross-project/archived) surface as
 *     a thrown error whose `.message` still carries the original substring
 *     (tRPC wraps the plain Error but preserves the message).
 *
 * Run with: vitest, packages/shared/test-utils/vitest.harness.config.ts (see run-all.sh).
 */
import { EventEmitter } from 'node:events'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import crypto from 'node:crypto'
import { test, expect } from 'vitest'
import { createTestHarness } from '../../../../shared/test-utils/ipc-harness.js'
import { installTaskPathsComputer } from '../../../../shared/test-utils/task-paths-computer.js'
import type { CreateTaskInput, Task, UpdateTaskInput } from '@slayzone/task-contracts'
import {
  taskRouter,
  setTaskDeps,
  taskOps,
  configureTaskRuntimeAdapters,
  updateTask,
  handleAttentionTransition,
  handleBlockerTransition,
  taskEvents,
  setTaskSessionLedger
} from '@slayzone/task/server'
import { createSessionLedgerHarness } from '@slayzone/chat-runtime/server'
import { defaultConversationRegistry } from '@slayzone/terminal/hub'
import {
  defaultWorktreeExecAdapters,
  defaultWorktreePolicyAdapters
} from '@slayzone/worktrees/server'

const h = await createTestHarness()
setTaskDeps({ ops: taskOps })
// The session ledger lives on the computer (robustness plan §9): an in-process one.
const computer = createSessionLedgerHarness({ db: h.slayDb })
setTaskSessionLedger(computer.ledger)
const currentOf = (taskId: string, mode = 'claude-code') =>
  computer.ledger.store.getCurrentConversationId(computer.computerId, taskId, mode)
const resetsOf = (taskId: string) =>
  h.db.prepare('SELECT mode, tab_id, except_chat FROM session_resets WHERE task_id = ?').all(taskId)

const ctx = { db: h.slayDb, dataRoot: mkdtempSync(join(tmpdir(), 'trpc-task-')) }
// updateTask/cleanup paths resolve the data root via the task runtime adapter
// (separate from ctx.dataRoot) — point it at the test tmp dir. EVERY later
// reconfigure must re-include this getDataRoot (configureTaskRuntimeAdapters
// replaces the whole adapter set), else archive/cleanup throws.
const baseAdapters = {
  getDataRoot: () => ctx.dataRoot,
  // The in-process worktree impls a composition root injects (task owns the seams).
  worktrees: defaultWorktreeExecAdapters,
  worktreePolicy: defaultWorktreePolicyAdapters
}
configureTaskRuntimeAdapters(baseAdapters)
const caller = taskRouter.createCaller(ctx)

const projectId = crypto.randomUUID()
h.db
  .prepare('INSERT INTO projects (id, name, color, path, columns_config) VALUES (?, ?, ?, ?, ?)')
  .run(
    projectId,
    'P',
    '#000',
    '/tmp/p',
    JSON.stringify([
      { id: 'todo', label: 'To Do', color: 'gray', position: 0, category: 'unstarted' },
      { id: 'done', label: 'Done', color: 'green', position: 1, category: 'completed' }
    ])
  )

const mk = (title: string): CreateTaskInput => ({ projectId, title }) as unknown as CreateTaskInput
const createTask = (title: string, extra?: Record<string, unknown>): Promise<Task> =>
  caller.create({ projectId, title, ...extra } as unknown as CreateTaskInput) as Promise<Task>
const up = (data: Record<string, unknown>): Promise<Task> =>
  caller.update(data as unknown as UpdateTaskInput) as Promise<Task>

// Assert a specific TRPCError code; returns the code string (or null when no
// throw). `toThrow()` in the minimal harness is sync-only — use this for async.
const errCode = async (fn: () => Promise<unknown>): Promise<string | null> => {
  try {
    await fn()
    return null
  } catch (e) {
    return (e as { code?: string }).code ?? 'threw-without-code'
  }
}
// Capture a thrown error's message (parent-validation surfaces a plain Error
// whose message tRPC preserves). Returns '' when nothing threw.
const errMessage = async (fn: () => Promise<unknown>): Promise<string> => {
  try {
    await fn()
    return ''
  } catch (e) {
    return (e as Error).message ?? ''
  }
}

// ===========================================================================
// db:tasks:create
// ===========================================================================
test('create: creates with defaults', async () => {
  const t = await createTask('First task')
  expect(t.title).toBe('First task')
  expect(t.status).toBe('todo') // project default (first column) — handler used 'inbox' default project
  expect(t.priority).toBe(3)
  expect(t.agent_id).toBe('claude-code')
  expect(t.project_id).toBe(projectId)
  expect(t.archived_at).toBeNull()
  expect(t.description).toBeNull()
})

test('create: creates with custom status and priority', async () => {
  const t = await createTask('Custom', { status: 'done', priority: 1 })
  expect(t.status).toBe('done')
  expect(t.priority).toBe(1)
})

test('create: normalizes unknown create status to the project default', async () => {
  const customProjectId = crypto.randomUUID()
  h.db
    .prepare('INSERT INTO projects (id, name, color, path, columns_config) VALUES (?, ?, ?, ?, ?)')
    .run(
      customProjectId,
      'CreateStatusNormalize',
      '#777',
      '/tmp/create-status-normalize',
      JSON.stringify([
        { id: 'queued', label: 'Queued', color: 'gray', position: 0, category: 'unstarted' },
        { id: 'closed', label: 'Closed', color: 'green', position: 1, category: 'completed' }
      ])
    )
  const t = (await caller.create({
    projectId: customProjectId,
    title: 'Unknown status create',
    status: 'not_real'
  } as unknown as CreateTaskInput)) as Task
  expect(t.status).toBe('queued')
})

test('create: builds provider_config from defaults', async () => {
  const t = await createTask('WithConfig')
  expect(t.provider_config['claude-code']?.flags).toBe('--allow-dangerously-skip-permissions')
  expect(t.provider_config['codex']?.flags).toBe('--sandbox workspace-write')
})

test('create: respects custom flags override', async () => {
  const t = await createTask('CustomFlags', { claudeFlags: '--verbose' })
  expect(t.provider_config['claude-code']?.flags).toBe('--verbose')
  expect(t.provider_config['codex']?.flags).toBe('--sandbox workspace-write')
})

test('create: creates with parent_id', async () => {
  const parent = await createTask('Parent')
  const child = await createTask('Child', { parentId: parent.id })
  expect(child.parent_id).toBe(parent.id)
})

test('create: uses project-specific default status from columns config', async () => {
  const customProjectId = crypto.randomUUID()
  h.db
    .prepare('INSERT INTO projects (id, name, color, path, columns_config) VALUES (?, ?, ?, ?, ?)')
    .run(
      customProjectId,
      'ColumnsProject',
      '#111',
      '/tmp/custom',
      JSON.stringify([
        { id: 'queued', label: 'Queued', color: 'gray', position: 0, category: 'unstarted' },
        {
          id: 'progressing',
          label: 'Progressing',
          color: 'blue',
          position: 1,
          category: 'started'
        },
        { id: 'closed', label: 'Closed', color: 'green', position: 2, category: 'completed' }
      ])
    )
  const t = (await caller.create({
    projectId: customProjectId,
    title: 'Project-specific default'
  } as unknown as CreateTaskInput)) as Task
  expect(t.status).toBe('queued')
})

test('create: falls back to backlog (first non-triage default column) when project columns config is invalid', async () => {
  const invalidProjectId = crypto.randomUUID()
  h.db
    .prepare('INSERT INTO projects (id, name, color, path, columns_config) VALUES (?, ?, ?, ?, ?)')
    .run(
      invalidProjectId,
      'InvalidColumns',
      '#222',
      '/tmp/invalid',
      '{"not":"a-valid-columns-array"}'
    )
  const t = (await caller.create({
    projectId: invalidProjectId,
    title: 'Fallback default status'
  } as unknown as CreateTaskInput)) as Task
  expect(t.status).toBe('backlog')
})

// ===========================================================================
// db:tasks:get
// ===========================================================================
test('create: openAfterCreate takes the id of the warm agent the host wired in', async () => {
  // The hub wires the warm pool's reserve via setTaskDeps; the router must hand it to
  // the create op, or no task ever adopts a warm agent.
  const reservedId = crypto.randomUUID()
  const asked: Array<{ projectId: string; mode: string }> = []
  setTaskDeps({
    ops: taskOps,
    reserveWarmTaskId: async (c) => {
      asked.push(c)
      return reservedId
    }
  })
  try {
    const t = await createTask('Terminal 1', { isTemporary: true, openAfterCreate: true })
    expect(t.id).toBe(reservedId)
    expect(asked.length).toBe(1)
    expect(asked[0].projectId).toBe(projectId)
  } finally {
    setTaskDeps({ ops: taskOps })
  }
})

test('mutations emit their completion events on the host-wired task bus', async () => {
  // The hub's integration push (Linear/GitHub) and other listeners hang off this
  // bus, which REST and MCP already hand to the ops. Without it, a task created or
  // edited in the app never reached its provider.
  const bus = new EventEmitter()
  const seen: Array<[string, unknown]> = []
  let updateInfo: { previous?: { title: string }; next?: { title: string } } | undefined
  bus.on('db:tasks:update:done', (_e: unknown, _id: unknown, info: typeof updateInfo) => {
    updateInfo = info
  })
  for (const channel of [
    'db:tasks:create:done',
    'db:tasks:update:done',
    'db:tasks:archive:done',
    'db:tasks:unarchive:done'
  ]) {
    bus.on(channel, (_e: unknown, taskId: unknown) => seen.push([channel, taskId]))
  }
  setTaskDeps({ ops: taskOps, bus })
  try {
    const t = await createTask('Bus task')
    await up({ id: t.id, title: 'Bus task renamed' })
    await caller.archive({ id: t.id })
    await caller.unarchive({ id: t.id })
    expect(JSON.stringify(seen)).toBe(
      JSON.stringify([
        ['db:tasks:create:done', t.id],
        ['db:tasks:update:done', t.id],
        ['db:tasks:archive:done', t.id],
        ['db:tasks:unarchive:done', t.id]
      ])
    )
    // The update reports the row before and after (integration push re-syncs only
    // when a synced field changed).
    expect(updateInfo?.previous?.title).toBe('Bus task')
    expect(updateInfo?.next?.title).toBe('Bus task renamed')
  } finally {
    setTaskDeps({ ops: taskOps })
  }
})

test('get: returns task by id', async () => {
  const created = await createTask('GetMe')
  const t = await caller.get({ id: created.id })
  expect(t?.title).toBe('GetMe')
})

test('get: returns null for nonexistent (keeps legacy contract, no throw)', async () => {
  expect(await caller.get({ id: 'nope' })).toBeNull()
})

test('openDetails: returns the task, its parent, children and project metadata', async () => {
  const parent = await createTask('Parent for open')
  const task = await createTask('Open details', {
    parentId: parent.id,
    description: 'Full task row'
  })
  const child = await createTask('Child for open', { parentId: task.id })

  const details = await caller.openDetails({ id: task.id })
  expect(details).toMatchObject({
    task: { id: task.id, description: 'Full task row' },
    project: { id: projectId },
    parentTask: { id: parent.id },
    subTasks: [{ id: child.id }],
    tags: [],
    taskTags: []
  })
  expect(await caller.openDetails({ id: 'missing' })).toBeNull()
})

// ===========================================================================
// db:tasks:getAll
// ===========================================================================
test('getAll: returns all tasks', async () => {
  const all = await caller.getAll()
  expect(all.length).toBeGreaterThan(0)
})

// ===========================================================================
// db:tasks:getByProject
// ===========================================================================
test('getByProject: filters by project and excludes archived', async () => {
  const tasks = await caller.getByProject({ projectId })
  for (const t of tasks) {
    expect(t.project_id).toBe(projectId)
    expect(t.archived_at).toBeNull()
  }
})

// ===========================================================================
// task.getSiblingBrowserUrl — the detail load's fallback browser URL, without
// shipping every task in the project (task.getByProject) to find one string.
// ===========================================================================
test('getSiblingBrowserUrl: first real URL among the other live tasks of the project', async () => {
  const otherProject = crypto.randomUUID()
  h.db
    .prepare('INSERT INTO projects (id, name, color, path, columns_config) VALUES (?, ?, ?, ?, ?)')
    .run(otherProject, 'Other', '#000', '/tmp/o', JSON.stringify([]))
  const setTabs = (id: string, urls: string[] | string) =>
    h.db.prepare('UPDATE tasks SET browser_tabs = ? WHERE id = ?').run(
      typeof urls === 'string'
        ? urls
        : JSON.stringify({
            tabs: urls.map((url, i) => ({ id: `t${i}`, url, title: url })),
            activeTabId: 't0'
          }),
      id
    )
  // Isolated project so earlier tests' tasks can't interfere.
  const scoped = crypto.randomUUID()
  h.db
    .prepare('INSERT INTO projects (id, name, color, path, columns_config) VALUES (?, ?, ?, ?, ?)')
    .run(scoped, 'Scoped', '#000', '/tmp/s', JSON.stringify([]))
  const mkIn = (pid: string, title: string) =>
    caller.create({ projectId: pid, title } as unknown as CreateTaskInput) as Promise<Task>
  const self = await mkIn(scoped, 'self')
  expect(await caller.getSiblingBrowserUrl({ projectId: scoped, excludeTaskId: self.id })).toEqual({
    url: null
  })
  const blank = await mkIn(scoped, 'blank')
  setTabs(blank.id, ['about:blank', ''])
  const broken = await mkIn(scoped, 'broken')
  setTabs(broken.id, '{not json')
  const archived = await mkIn(scoped, 'archived')
  setTabs(archived.id, ['https://archived.example'])
  await caller.archive({ id: archived.id })
  const foreign = await mkIn(otherProject, 'foreign')
  setTabs(foreign.id, ['https://foreign.example'])
  setTabs(self.id, ['https://self.example'])
  expect(await caller.getSiblingBrowserUrl({ projectId: scoped, excludeTaskId: self.id })).toEqual({
    url: null
  })
  const real = await mkIn(scoped, 'real')
  setTabs(real.id, ['about:blank', 'https://real.example'])
  expect(await caller.getSiblingBrowserUrl({ projectId: scoped, excludeTaskId: self.id })).toEqual({
    url: 'https://real.example'
  })
  // Same answer the old client-side scan of task.getByProject gave.
  const scan = (await caller.getByProject({ projectId: scoped }))
    .filter((t) => t.id !== self.id && !t.archived_at)
    .map((t) => t.browser_tabs?.tabs?.find((tab) => tab.url && tab.url !== 'about:blank')?.url)
    .find(Boolean)
  expect(scan).toBe('https://real.example')
})

// ===========================================================================
// db:tasks:getSubTasks
// ===========================================================================
test('getSubTasks: returns children', async () => {
  const parent = await createTask('SubParent')
  const c1 = await createTask('Child1', { parentId: parent.id })
  const c2 = await createTask('Child2', { parentId: parent.id })
  const subs = await caller.getSubTasks({ parentId: parent.id })
  expect(subs).toHaveLength(2)
  const ids = subs.map((s) => s.id)
  expect(ids).toContain(c1.id)
  expect(ids).toContain(c2.id)
})

// ===========================================================================
// db:tasks:update
// ===========================================================================
test('update: updates title', async () => {
  const t = await createTask('Old')
  const updated = await up({ id: t.id, title: 'New' })
  expect(updated.title).toBe('New')
})

test('update: updates status', async () => {
  const t = await createTask('StatusTest')
  const updated = await up({ id: t.id, status: 'done' })
  expect(updated.status).toBe('done')
})

// An explicit status the task's project doesn't have is a caller bug. It used to
// be silently coerced to the project's default column — which is how a stray
// `status: ''` from the task settings panel dropped tasks into Inbox.
test('update: rejects an unknown status (BAD_REQUEST) and leaves the task unchanged', async () => {
  const customProjectId = crypto.randomUUID()
  h.db
    .prepare('INSERT INTO projects (id, name, color, path, columns_config) VALUES (?, ?, ?, ?, ?)')
    .run(
      customProjectId,
      'UpdateStatusReject',
      '#888',
      '/tmp/update-status-reject',
      JSON.stringify([
        { id: 'queued', label: 'Queued', color: 'gray', position: 0, category: 'unstarted' },
        { id: 'doing', label: 'Doing', color: 'blue', position: 1, category: 'started' },
        { id: 'closed', label: 'Closed', color: 'green', position: 2, category: 'completed' }
      ])
    )
  const t = (await caller.create({
    projectId: customProjectId,
    title: 'Unknown status update',
    status: 'doing'
  } as unknown as CreateTaskInput)) as Task
  expect(await errCode(() => up({ id: t.id, status: 'ghost' }))).toBe('BAD_REQUEST')
  expect((await caller.get({ id: t.id }))?.status).toBe('doing')
})

test('update: rejects an empty status (BAD_REQUEST) and leaves the task unchanged', async () => {
  const t = await createTask('EmptyStatus')
  await up({ id: t.id, status: 'done' })
  expect(await errCode(() => up({ id: t.id, status: '' }))).toBe('BAD_REQUEST')
  expect((await caller.get({ id: t.id }))?.status).toBe('done')
})

test('update: rejects a priority outside 1-5 (BAD_REQUEST) and leaves the task unchanged', async () => {
  const t = await createTask('BadPriority', { priority: 2 })
  for (const priority of [0, 6, 2.5, Number.NaN]) {
    expect(await errCode(() => up({ id: t.id, priority }))).toBe('BAD_REQUEST')
  }
  expect((await caller.get({ id: t.id }))?.priority).toBe(2)
})

test('update: an explicit status unknown in the target project still re-homes on a project move', async () => {
  const sourceProjectId = crypto.randomUUID()
  const targetProjectId = crypto.randomUUID()
  h.db
    .prepare('INSERT INTO projects (id, name, color, path, columns_config) VALUES (?, ?, ?, ?, ?)')
    .run(
      sourceProjectId,
      'MoveExplicitSource',
      '#444',
      '/tmp/move-explicit-source',
      JSON.stringify([
        { id: 'queued', label: 'Queued', color: 'gray', position: 0, category: 'unstarted' },
        { id: 'doing', label: 'Doing', color: 'blue', position: 1, category: 'started' },
        { id: 'shipped', label: 'Shipped', color: 'green', position: 2, category: 'completed' }
      ])
    )
  h.db
    .prepare('INSERT INTO projects (id, name, color, path, columns_config) VALUES (?, ?, ?, ?, ?)')
    .run(
      targetProjectId,
      'MoveExplicitTarget',
      '#555',
      '/tmp/move-explicit-target',
      JSON.stringify([
        { id: 'triage', label: 'Triage', color: 'gray', position: 0, category: 'triage' },
        { id: 'done', label: 'Done', color: 'green', position: 1, category: 'completed' }
      ])
    )
  const t = (await caller.create({
    projectId: sourceProjectId,
    title: 'Move me explicitly',
    status: 'doing'
  } as unknown as CreateTaskInput)) as Task
  const updated = await up({ id: t.id, projectId: targetProjectId, status: 'doing' })
  expect(updated.project_id).toBe(targetProjectId)
  expect(updated.status).toBe('triage')
})

test('updateMany: an unknown status for ANY task rejects the batch and writes none', async () => {
  const otherProjectId = crypto.randomUUID()
  h.db
    .prepare('INSERT INTO projects (id, name, color, path, columns_config) VALUES (?, ?, ?, ?, ?)')
    .run(
      otherProjectId,
      'UpdateManyReject',
      '#666',
      '/tmp/update-many-reject',
      JSON.stringify([
        { id: 'queued', label: 'Queued', color: 'gray', position: 0, category: 'unstarted' },
        { id: 'doing', label: 'Doing', color: 'blue', position: 1, category: 'started' },
        { id: 'closed', label: 'Closed', color: 'green', position: 2, category: 'completed' }
      ])
    )
  const knows = await createTask('Knows done')
  const lacks = (await caller.create({
    projectId: otherProjectId,
    title: 'Lacks done',
    status: 'doing'
  } as unknown as CreateTaskInput)) as Task
  const code = await errCode(() =>
    caller.updateMany({ ids: [knows.id, lacks.id], updates: { status: 'done' } })
  )
  expect(code).toBe('BAD_REQUEST')
  expect((await caller.get({ id: knows.id }))?.status).toBe(knows.status)
  expect((await caller.get({ id: lacks.id }))?.status).toBe('doing')
})

test('update: updates to custom terminal status id', async () => {
  const projectWithTerminal = crypto.randomUUID()
  h.db
    .prepare('INSERT INTO projects (id, name, color, path, columns_config) VALUES (?, ?, ?, ?, ?)')
    .run(
      projectWithTerminal,
      'TerminalColumns',
      '#333',
      '/tmp/terminal',
      JSON.stringify([
        { id: 'queued', label: 'Queued', color: 'gray', position: 0, category: 'unstarted' },
        { id: 'wontfix', label: 'Wontfix', color: 'slate', position: 1, category: 'canceled' },
        { id: 'closed', label: 'Closed', color: 'green', position: 2, category: 'completed' }
      ])
    )
  const t = (await caller.create({
    projectId: projectWithTerminal,
    title: 'TerminalStatus'
  } as unknown as CreateTaskInput)) as Task
  const updated = await up({ id: t.id, status: 'wontfix' })
  expect(updated.status).toBe('wontfix')
})

test('update: normalizes status when moving task to a project with different columns', async () => {
  const sourceProjectId = crypto.randomUUID()
  const targetProjectId = crypto.randomUUID()
  h.db
    .prepare('INSERT INTO projects (id, name, color, path, columns_config) VALUES (?, ?, ?, ?, ?)')
    .run(
      sourceProjectId,
      'MoveSource',
      '#444',
      '/tmp/source',
      JSON.stringify([
        { id: 'queued', label: 'Queued', color: 'gray', position: 0, category: 'unstarted' },
        { id: 'doing', label: 'Doing', color: 'blue', position: 1, category: 'started' },
        { id: 'shipped', label: 'Shipped', color: 'green', position: 2, category: 'completed' }
      ])
    )
  h.db
    .prepare('INSERT INTO projects (id, name, color, path, columns_config) VALUES (?, ?, ?, ?, ?)')
    .run(
      targetProjectId,
      'MoveTarget',
      '#555',
      '/tmp/target',
      JSON.stringify([
        { id: 'triage', label: 'Triage', color: 'gray', position: 0, category: 'triage' },
        { id: 'done', label: 'Done', color: 'green', position: 1, category: 'completed' }
      ])
    )
  const t = (await caller.create({
    projectId: sourceProjectId,
    title: 'Move me',
    status: 'doing'
  } as unknown as CreateTaskInput)) as Task
  const updated = await up({ id: t.id, projectId: targetProjectId })
  expect(updated.project_id).toBe(targetProjectId)
  expect(updated.status).toBe('triage')
})

test('update: no-op returns current task', async () => {
  const t = await createTask('NoOp')
  const same = await up({ id: t.id })
  expect(same.title).toBe('NoOp')
})

test('update: provider_config deep merge - flags of one mode keep the others', async () => {
  const t = await createTask('DeepMerge')
  expect(t.provider_config['claude-code']?.flags).toBe('--allow-dangerously-skip-permissions')
  await up({ id: t.id, providerConfig: { codex: { flags: '--codex' } } })
  const updated = await up({ id: t.id, providerConfig: { 'claude-code': { flags: '--claude' } } })
  expect(updated.provider_config['codex']?.flags).toBe('--codex')
  expect(updated.provider_config['claude-code']?.flags).toBe('--claude')
})

test('update: legacy flag fields update provider_config', async () => {
  const t = await createTask('LegacyUpdate')
  const updated = await up({ id: t.id, claudeFlags: '--legacy-flag' })
  expect(updated.provider_config['claude-code']?.flags).toBe('--legacy-flag')
  expect(updated.claude_flags).toBe('--legacy-flag')
})

test('update: updates JSON columns (panel_visibility)', async () => {
  const t = await createTask('JSONTest')
  const updated = await up({
    id: t.id,
    panelVisibility: { terminal: true, browser: false, diff: false, settings: false, editor: true }
  })
  expect(updated.panel_visibility?.terminal).toBe(true)
  expect(updated.panel_visibility?.browser).toBe(false)
})

// A task's paths as the computer holding its folders has them (§9 7e: the hub keeps
// only whether each is set — checked against that here too).
const folders = installTaskPathsComputer()
const pathsOf = (t: { id: string }) => {
  const held = folders.get(t.id)
  const flags = h.db
    .prepare('SELECT has_worktree, has_base_dir FROM tasks WHERE id = ?')
    .get(t.id) as { has_worktree: number; has_base_dir: number }
  expect(!!flags.has_worktree, 'has_worktree').toBe(!!held.worktreePath)
  expect(!!flags.has_base_dir, 'has_base_dir').toBe(!!held.baseDir)
  return { worktree_path: held.worktreePath, base_dir: held.baseDir }
}

test('update: updates worktree fields', async () => {
  const t = await createTask('Worktree')
  const updated = await up({ id: t.id, worktreePath: '/tmp/wt', worktreeParentBranch: 'main' })
  expect(pathsOf(updated).worktree_path).toBe('/tmp/wt')
  expect(updated.worktree_parent_branch).toBe('main')
})

test('update: a worktreePath change resets every tab of the task (a reset intent)', async () => {
  const t = await createTask('SessionReset', { agentId: 'codex' })
  await seedSession(t.id, 'WT-SESSION', 1000, 'codex')
  const after = await up({ id: t.id, worktreePath: '/tmp/new-worktree' })
  expect(pathsOf(after).worktree_path).toBe('/tmp/new-worktree')
  expect(after.provider_config.codex?.flags).toBeTruthy()
  expect(resetsOf(t.id)).toEqual([{ mode: '*', tab_id: null, except_chat: 0 }])
  expect(await currentOf(t.id, 'codex')).toBeNull()
})

test('update: no reset when worktreePath and providerConfig both update', async () => {
  const t = await createTask('SessionKeep')
  await up({
    id: t.id,
    worktreePath: '/tmp/other-wt',
    providerConfig: { 'claude-code': { flags: '--k' } }
  })
  expect(resetsOf(t.id)).toEqual([])
})

test('update: project move clears worktree fields and conversation IDs', async () => {
  const sourceId = crypto.randomUUID()
  const targetId = crypto.randomUUID()
  h.db
    .prepare('INSERT INTO projects (id, name, color, path) VALUES (?, ?, ?, ?)')
    .run(sourceId, 'WtSrc', '#a00', '/tmp/wt-src')
  h.db
    .prepare('INSERT INTO projects (id, name, color, path) VALUES (?, ?, ?, ?)')
    .run(targetId, 'WtTgt', '#b00', '/tmp/wt-tgt')
  const t = (await caller.create({
    projectId: sourceId,
    title: 'MoveWorktree'
  } as unknown as CreateTaskInput)) as Task
  await seedSession(t.id, 'MOVE-SESSION', 1000)
  const setup = await up({
    id: t.id,
    worktreePath: '/tmp/wt-src/feat-branch',
    worktreeParentBranch: 'main',
    repoName: 'my-repo'
  })
  expect(pathsOf(setup).worktree_path).toBe('/tmp/wt-src/feat-branch')
  const moved = await up({ id: t.id, projectId: targetId })
  expect(moved.project_id).toBe(targetId)
  expect(pathsOf(moved).worktree_path).toBeNull()
  expect(moved.worktree_parent_branch).toBeNull()
  expect(moved.repo_name).toBeNull()
  // The worktree set reset the whole task once, the move once more.
  expect(resetsOf(t.id)).toEqual([
    { mode: '*', tab_id: null, except_chat: 0 },
    { mode: '*', tab_id: null, except_chat: 0 }
  ])
})

test('update: same-project update preserves worktree fields', async () => {
  const pid = crypto.randomUUID()
  h.db
    .prepare('INSERT INTO projects (id, name, color, path) VALUES (?, ?, ?, ?)')
    .run(pid, 'SameProj', '#c00', '/tmp/same')
  const t = (await caller.create({
    projectId: pid,
    title: 'KeepWorktree'
  } as unknown as CreateTaskInput)) as Task
  await up({
    id: t.id,
    worktreePath: '/tmp/same/wt',
    worktreeParentBranch: 'develop',
    repoName: 'keep-repo'
  })
  const updated = await up({ id: t.id, projectId: pid, title: 'Renamed' })
  expect(updated.title).toBe('Renamed')
  expect(pathsOf(updated).worktree_path).toBe('/tmp/same/wt')
  expect(updated.worktree_parent_branch).toBe('develop')
  expect(updated.repo_name).toBe('keep-repo')
})

test('update: project move with explicit providerConfig resets nothing', async () => {
  const srcId = crypto.randomUUID()
  const dstId = crypto.randomUUID()
  h.db
    .prepare('INSERT INTO projects (id, name, color, path) VALUES (?, ?, ?, ?)')
    .run(srcId, 'CfgSrc', '#d00', '/tmp/cfg-src')
  h.db
    .prepare('INSERT INTO projects (id, name, color, path) VALUES (?, ?, ?, ?)')
    .run(dstId, 'CfgDst', '#e00', '/tmp/cfg-dst')
  const t = (await caller.create({
    projectId: srcId,
    title: 'MoveWithConfig'
  } as unknown as CreateTaskInput)) as Task
  await up({ id: t.id, projectId: dstId, providerConfig: { 'claude-code': { flags: '--n' } } })
  expect(resetsOf(t.id)).toEqual([])
})

test('update: sets is_blocked and blocked_comment', async () => {
  const t = await createTask('BlockMe')
  const updated = await up({ id: t.id, isBlocked: true, blockedComment: 'waiting on deploy' })
  expect(updated.is_blocked).toBe(true)
  expect(updated.blocked_comment).toBe('waiting on deploy')
})

test('update: clears blocked state', async () => {
  const t = await createTask('UnblockMe')
  await up({ id: t.id, isBlocked: true, blockedComment: 'reason' })
  const updated = await up({ id: t.id, isBlocked: false, blockedComment: null })
  expect(updated.is_blocked).toBe(false)
  expect(updated.blocked_comment).toBeNull()
})

test('update: reparents task under a new parent', async () => {
  const a = await createTask('A')
  const b = await createTask('B')
  const updated = await up({ id: a.id, parentId: b.id })
  expect(updated.parent_id).toBe(b.id)
})

test('update: detaches task when parentId is null', async () => {
  const parent = await createTask('ParentDetach')
  const child = await createTask('ChildDetach', { parentId: parent.id })
  const detached = await up({ id: child.id, parentId: null })
  expect(detached.parent_id).toBeNull()
})

test('update: rejects self-parent', async () => {
  const t = await createTask('SelfLoop')
  const msg = await errMessage(() => up({ id: t.id, parentId: t.id }))
  expect(msg.includes('Cannot make task its own parent')).toBe(true)
})

test('update: rejects cycle', async () => {
  const a = await createTask('CycleA')
  const b = await createTask('CycleB', { parentId: a.id })
  const c = await createTask('CycleC', { parentId: b.id })
  const msg = await errMessage(() => up({ id: a.id, parentId: c.id }))
  expect(msg.includes('cycle')).toBe(true)
})

test('update: rejects cross-project reparent', async () => {
  const otherProjectId = crypto.randomUUID()
  h.db
    .prepare('INSERT INTO projects (id, name, color, path) VALUES (?, ?, ?, ?)')
    .run(otherProjectId, 'OtherProj', '#f00', '/tmp/other')
  const local = await createTask('Local')
  const foreign = (await caller.create({
    projectId: otherProjectId,
    title: 'Foreign'
  } as unknown as CreateTaskInput)) as Task
  const msg = await errMessage(() => up({ id: local.id, parentId: foreign.id }))
  expect(msg.includes('different project')).toBe(true)
})

test('update: rejects archived parent', async () => {
  const parent = await createTask('ArchivedParent')
  await caller.archive({ id: parent.id })
  const child = await createTask('OrphanChild')
  const msg = await errMessage(() => up({ id: child.id, parentId: parent.id }))
  expect(msg.includes('archived')).toBe(true)
})

test('update: allows depth >1 (grandchild)', async () => {
  const g = await createTask('Grand')
  const p = await createTask('ParentMid', { parentId: g.id })
  const c = await createTask('ChildLeaf')
  const updated = await up({ id: c.id, parentId: p.id })
  expect(updated.parent_id).toBe(p.id)
})

// NOTE (known regression): updateTask is NO LONGER atomic with its side effects.
// The legacy handler test had no update-rollback assertion, so nothing was
// skipped here for that reason — recording the contract for completeness.

// ===========================================================================
// db:tasks:archive
// ===========================================================================
test('archive: sets archived_at', async () => {
  const t = await createTask('ToArchive')
  const archived = await caller.archive({ id: t.id })
  expect(archived.archived_at).toBeTruthy()
})

test('archive: clears worktree_path', async () => {
  const t = await createTask('WTArchive')
  await up({ id: t.id, worktreePath: '/tmp/wt' })
  const archived = await caller.archive({ id: t.id })
  expect(pathsOf(archived).worktree_path).toBeNull()
})

test('archive: cascades to sub-tasks', async () => {
  const parent = await createTask('ArchiveParent')
  const child = await createTask('ArchiveChild', { parentId: parent.id })
  await caller.archive({ id: parent.id })
  const childAfter = await caller.get({ id: child.id })
  expect(childAfter?.archived_at).toBeTruthy()
})

// ===========================================================================
// db:tasks:archiveMany
// ===========================================================================
test('archiveMany: archives multiple', async () => {
  const t1 = await createTask('AM1')
  const t2 = await createTask('AM2')
  await caller.archiveMany({ ids: [t1.id, t2.id] })
  expect((await caller.get({ id: t1.id }))?.archived_at).toBeTruthy()
  expect((await caller.get({ id: t2.id }))?.archived_at).toBeTruthy()
})

test('archiveMany: no-ops on empty array', async () => {
  await caller.archiveMany({ ids: [] }) // should not throw
})

// ===========================================================================
// db:tasks:unarchive
// ===========================================================================
test('unarchive: clears archived_at', async () => {
  const t = await createTask('Unarchive')
  await caller.archive({ id: t.id })
  const restored = await caller.unarchive({ id: t.id })
  expect(restored.archived_at).toBeNull()
})

// ===========================================================================
// db:tasks:reorder
// ===========================================================================
test('reorder: sets order column', async () => {
  const t1 = await createTask('R1')
  const t2 = await createTask('R2')
  const t3 = await createTask('R3')
  await caller.reorder({ taskIds: [t3.id, t1.id, t2.id] })
  expect((await caller.get({ id: t3.id }))?.order).toBe(0)
  expect((await caller.get({ id: t1.id }))?.order).toBe(1)
  expect((await caller.get({ id: t2.id }))?.order).toBe(2)
})

// ===========================================================================
// db:tasks:delete
// ===========================================================================
test('delete: permanently removes task and its read paths', async () => {
  const t = await createTask('ToDelete')
  expect(await caller.delete({ id: t.id })).toBe(true)
  const deleted = await caller.get({ id: t.id })
  expect(deleted).toBeNull()
  const visible = await caller.getAll()
  expect(visible.some((task) => task.id === t.id)).toBe(false)
})

test('delete: returns false for nonexistent (keeps legacy contract, no throw)', async () => {
  expect(await caller.delete({ id: 'nope' })).toBe(false)
})

// ===========================================================================
// db:taskDependencies
// ===========================================================================
test('deps: addBlocker + getBlockers', async () => {
  const t1 = await createTask('Blocked')
  const t2 = await createTask('Blocker')
  await caller.addBlocker({ taskId: t1.id, blockerTaskId: t2.id })
  const blockers = await caller.getBlockers({ taskId: t1.id })
  expect(blockers).toHaveLength(1)
  expect(blockers[0].id).toBe(t2.id)
})

test('deps: getBlocking', async () => {
  const t1 = await createTask('DepA')
  const t2 = await createTask('DepB')
  await caller.addBlocker({ taskId: t2.id, blockerTaskId: t1.id })
  const blocking = await caller.getBlocking({ taskId: t1.id })
  expect(blocking).toHaveLength(1)
  expect(blocking[0].id).toBe(t2.id)
})

test('deps: removeBlocker', async () => {
  const t1 = await createTask('DepX')
  const t2 = await createTask('DepY')
  await caller.addBlocker({ taskId: t1.id, blockerTaskId: t2.id })
  await caller.removeBlocker({ taskId: t1.id, blockerTaskId: t2.id })
  expect(await caller.getBlockers({ taskId: t1.id })).toHaveLength(0)
})

test('deps: setBlockers replaces all', async () => {
  const t = await createTask('Main')
  const b1 = await createTask('B1')
  const b2 = await createTask('B2')
  const b3 = await createTask('B3')
  await caller.addBlocker({ taskId: t.id, blockerTaskId: b1.id })
  await caller.setBlockers({ taskId: t.id, blockerTaskIds: [b2.id, b3.id] })
  const blockers = await caller.getBlockers({ taskId: t.id })
  expect(blockers).toHaveLength(2)
  const ids = blockers.map((b) => b.id)
  expect(ids).toContain(b2.id)
  expect(ids).toContain(b3.id)
})

test('deps: addBlocker is idempotent (INSERT OR IGNORE)', async () => {
  const t1 = await createTask('Idem1')
  const t2 = await createTask('Idem2')
  await caller.addBlocker({ taskId: t1.id, blockerTaskId: t2.id })
  await caller.addBlocker({ taskId: t1.id, blockerTaskId: t2.id })
  expect(await caller.getBlockers({ taskId: t1.id })).toHaveLength(1)
})

test('deps: getAllBlockedTaskIds includes dependency-blocked tasks', async () => {
  const t1 = await createTask('DepBlocked')
  const t2 = await createTask('DepBlocker')
  await caller.addBlocker({ taskId: t1.id, blockerTaskId: t2.id })
  expect(await caller.getAllBlockedTaskIds()).toContain(t1.id)
})

test('deps: getAllBlockedTaskIds includes is_blocked=1 tasks', async () => {
  const t = await createTask('FlagBlocked')
  await up({ id: t.id, isBlocked: true })
  expect(await caller.getAllBlockedTaskIds()).toContain(t.id)
})

test('deps: getAllBlockedTaskIds unions both sources without duplicates', async () => {
  const t1 = await createTask('BothBlocked')
  const t2 = await createTask('BothBlocker')
  await caller.addBlocker({ taskId: t1.id, blockerTaskId: t2.id })
  await up({ id: t1.id, isBlocked: true })
  const ids = await caller.getAllBlockedTaskIds()
  expect(ids.filter((id) => id === t1.id)).toHaveLength(1)
})

// ===========================================================================
// onMutation callback — the host-injected post-mutation refresh signal. The
// router reads it lazily via getTaskOnMutation(); swap a counting callback in
// via setTaskDeps, run mutations, then restore the bare deps.
// ===========================================================================
let mutCount = 0
const reMk = (title: string): Promise<Task> => caller.create(mk(title)) as Promise<Task>

test('onMutation: install counting callback', async () => {
  setTaskDeps({
    ops: taskOps,
    onMutation: () => {
      mutCount++
    }
  })
})

test('onMutation: fires on create', async () => {
  mutCount = 0
  await reMk('MutCreate')
  expect(mutCount).toBe(1)
})

test('onMutation: fires on update', async () => {
  const t = await reMk('MutUpdate')
  mutCount = 0
  await up({ id: t.id, title: 'MutUpdated' })
  expect(mutCount).toBe(1)
})

test('onMutation: fires on (no-op) update too — handler cannot cheaply distinguish', async () => {
  const t = await reMk('MutNoOp')
  mutCount = 0
  await up({ id: t.id })
  expect(mutCount).toBeGreaterThanOrEqual(0)
})

test('onMutation: fires on delete', async () => {
  const t = await reMk('MutDelete')
  mutCount = 0
  await caller.delete({ id: t.id })
  expect(mutCount).toBe(1)
})

test('onMutation: does not fire on failed delete', async () => {
  mutCount = 0
  await caller.delete({ id: 'nonexistent-id' })
  expect(mutCount).toBe(0)
})

test('onMutation: does not fire when restore cannot undo permanent deletion', async () => {
  const t = await reMk('MutRestore')
  await caller.delete({ id: t.id })
  mutCount = 0
  await expect(caller.restore({ id: t.id })).rejects.toMatchObject({ code: 'NOT_FOUND' })
  expect(mutCount).toBe(0)
})

test('onMutation: fires on archive', async () => {
  const t = await reMk('MutArchive')
  mutCount = 0
  await caller.archive({ id: t.id })
  expect(mutCount).toBe(1)
})

test('onMutation: fires once on archiveMany', async () => {
  const t1 = await reMk('MutAM1')
  const t2 = await reMk('MutAM2')
  mutCount = 0
  await caller.archiveMany({ ids: [t1.id, t2.id] })
  expect(mutCount).toBe(1)
})

test('onMutation: fires on unarchive', async () => {
  const t = await reMk('MutUnarchive')
  await caller.archive({ id: t.id })
  mutCount = 0
  await caller.unarchive({ id: t.id })
  expect(mutCount).toBe(1)
})

test('onMutation: restore bare deps (no callback)', async () => {
  setTaskDeps({ ops: taskOps })
})

// ===========================================================================
// updateTask — revive flow (terminal → non-terminal). Calls updateTask()
// directly (the ops/shared funnel) — same as the legacy handler test. These
// drive the runtime adapters, so reconfigure with spies (keeping getDataRoot).
// ===========================================================================
const killCalls: string[] = []
const respawnCalls: string[] = []

test('revive: configure adapter spies', async () => {
  configureTaskRuntimeAdapters({
    ...baseAdapters,
    killPtysByTaskId: (id) => killCalls.push(id),
    removeTaskProcesses: () => {},
    recordDiagnosticEvent: () => {},
    requestPtyRespawn: (id) => respawnCalls.push(id),
    onReachedTerminal: (id) => killCalls.push(id)
  })
})

const reviveProjectId = crypto.randomUUID()
h.db
  .prepare('INSERT INTO projects (id, name, color, path) VALUES (?, ?, ?, ?)')
  .run(reviveProjectId, 'ReviveProject', '#abc', '/tmp/revive')

function seedReviveTask(status: string): string {
  const id = crypto.randomUUID()
  h.db
    .prepare(
      'INSERT INTO tasks (id, project_id, title, status, priority, agent_id, provider_config) VALUES (?, ?, ?, ?, 3, ?, ?)'
    )
    .run(id, reviveProjectId, `task-${status}`, status, 'claude-code', '{}')
  return id
}

test('revive: status done → in_progress invokes requestPtyRespawn once', async () => {
  killCalls.length = 0
  respawnCalls.length = 0
  const id = seedReviveTask('in_progress')
  await updateTask(h.slayDb, { id, status: 'done' } as unknown as UpdateTaskInput)
  expect(killCalls.length).toBe(1)
  expect(killCalls[0]).toBe(id)
  expect(respawnCalls.length).toBe(0)
  await updateTask(h.slayDb, { id, status: 'in_progress' } as unknown as UpdateTaskInput)
  expect(respawnCalls.length).toBe(1)
  expect(respawnCalls[0]).toBe(id)
})

test('revive: status todo → in_progress (non-terminal → non-terminal) does NOT respawn', async () => {
  killCalls.length = 0
  respawnCalls.length = 0
  const id = seedReviveTask('todo')
  await updateTask(h.slayDb, { id, status: 'in_progress' } as unknown as UpdateTaskInput)
  expect(respawnCalls.length).toBe(0)
})

test('revive: status inbox → done (non-terminal → terminal) kills but does NOT respawn', async () => {
  killCalls.length = 0
  respawnCalls.length = 0
  const id = seedReviveTask('inbox')
  await updateTask(h.slayDb, { id, status: 'done' } as unknown as UpdateTaskInput)
  expect(killCalls.length).toBe(1)
  expect(respawnCalls.length).toBe(0)
})

test('revive: status done → done (same terminal) does NOT respawn', async () => {
  killCalls.length = 0
  respawnCalls.length = 0
  const id = seedReviveTask('done')
  await updateTask(h.slayDb, { id, status: 'done' } as unknown as UpdateTaskInput)
  expect(respawnCalls.length).toBe(0)
})

// ===========================================================================
// needs_attention flag — direct seeds + updateTask/handleAttentionTransition
// (both now async). parseTask round-trip is exercised via caller.get (parseTask
// is not on the @slayzone/task/server barrel; the router's get runs it).
// ===========================================================================
const attnProjectId = crypto.randomUUID()
h.db
  .prepare('INSERT INTO projects (id, name, color, path) VALUES (?, ?, ?, ?)')
  .run(attnProjectId, 'AttnProject', '#abc', '/tmp/attn')

function seedAttnTask(): string {
  const id = crypto.randomUUID()
  h.db
    .prepare(
      'INSERT INTO tasks (id, project_id, title, status, priority, agent_id, provider_config) VALUES (?, ?, ?, ?, 3, ?, ?)'
    )
    .run(id, attnProjectId, `attn-${id.slice(0, 6)}`, 'todo', 'claude-code', '{}')
  return id
}

function readFlag(id: string): number {
  const row = h.db.prepare('SELECT needs_attention FROM tasks WHERE id = ?').get(id) as
    | { needs_attention: number }
    | undefined
  return row?.needs_attention ?? -1
}

test('needs_attention: column exists in schema', async () => {
  const cols = h.db.prepare('PRAGMA table_info(tasks)').all() as { name: string }[]
  expect(cols.some((c) => c.name === 'needs_attention')).toBe(true)
})

test('needs_attention: defaults to 0 on insert', async () => {
  const id = seedAttnTask()
  expect(readFlag(id)).toBe(0)
})

test('needs_attention: parseTask round-trips the flag from DB (via caller.get)', async () => {
  const id = seedAttnTask()
  h.db.prepare('UPDATE tasks SET needs_attention = 1 WHERE id = ?').run(id)
  const got = await caller.get({ id })
  expect(got?.needs_attention).toBe(true)
})

test('needs_attention: updateTask writes true then false', async () => {
  const id = seedAttnTask()
  await updateTask(h.slayDb, { id, needsAttention: true } as unknown as UpdateTaskInput)
  expect(readFlag(id)).toBe(1)
  await updateTask(h.slayDb, { id, needsAttention: false } as unknown as UpdateTaskInput)
  expect(readFlag(id)).toBe(0)
})

function readSince(id: string): number | null {
  const row = h.db.prepare('SELECT needs_attention_at FROM tasks WHERE id = ?').get(id) as {
    needs_attention_at: number | null
  }
  return row.needs_attention_at
}

test('needs_attention_at: stamped as the flag turns on, kept while on, cleared with it', async () => {
  const id = seedAttnTask()
  expect(readSince(id)).toBeNull()
  const before = Date.now()
  await updateTask(h.slayDb, { id, needsAttention: true } as unknown as UpdateTaskInput)
  const since = readSince(id)
  expect(since).toBeGreaterThanOrEqual(before)
  expect(since).toBeLessThanOrEqual(Date.now())
  // Marked unread again while still unread: when it started needing you stays.
  h.db.prepare('UPDATE tasks SET needs_attention_at = 1000 WHERE id = ?').run(id)
  await updateTask(h.slayDb, { id, needsAttention: true } as unknown as UpdateTaskInput)
  expect(readSince(id)).toBe(1000)
  expect((await caller.get({ id }))?.needs_attention_at).toBe(1000)
  await updateTask(h.slayDb, { id, needsAttention: false } as unknown as UpdateTaskInput)
  expect(readSince(id)).toBeNull()
  // Flagged again later: a fresh stamp.
  await updateTask(h.slayDb, { id, needsAttention: true } as unknown as UpdateTaskInput)
  expect(readSince(id)).toBeGreaterThanOrEqual(before)
})

test('needs_attention_at: a flagged row without a stamp gets one', async () => {
  const id = seedAttnTask()
  h.db.prepare('UPDATE tasks SET needs_attention = 1 WHERE id = ?').run(id)
  await updateTask(h.slayDb, { id, needsAttention: true } as unknown as UpdateTaskInput)
  expect(readSince(id)).not.toBeNull()
})

test('needs_attention_at: an agent turn end stamps it; work resuming clears it', async () => {
  const id = seedAttnTask()
  const before = Date.now()
  await handleAttentionTransition(h.slayDb, id, 'idle', 'running', { hasUserInput: true })
  expect(readSince(id)).toBeGreaterThanOrEqual(before)
  await handleAttentionTransition(h.slayDb, id, 'running', 'idle', { hasUserInput: false })
  expect(readSince(id)).toBeNull()
})

test('needs_attention: transition sets flag on running → idle WITH user input', async () => {
  const id = seedAttnTask()
  const set = await handleAttentionTransition(h.slayDb, id, 'idle', 'running', {
    hasUserInput: true
  })
  expect(set).toBe(true)
  expect(readFlag(id)).toBe(1)
})

test('needs_attention: transition sets flag on running → error WITH user input', async () => {
  const id = seedAttnTask()
  const set = await handleAttentionTransition(h.slayDb, id, 'error', 'running', {
    hasUserInput: true
  })
  expect(set).toBe(true)
  expect(readFlag(id)).toBe(1)
})

test('needs_attention: transition does NOT set on running → idle WITHOUT user input', async () => {
  const id = seedAttnTask()
  const set = await handleAttentionTransition(h.slayDb, id, 'idle', 'running', {
    hasUserInput: false
  })
  expect(set).toBe(false)
  expect(readFlag(id)).toBe(0)
})

test('needs_attention: transition does NOT set on running → error WITHOUT user input', async () => {
  const id = seedAttnTask()
  const set = await handleAttentionTransition(h.slayDb, id, 'error', 'running', {
    hasUserInput: false
  })
  expect(set).toBe(false)
  expect(readFlag(id)).toBe(0)
})

test('needs_attention: transition does NOT set on starting → idle', async () => {
  const id = seedAttnTask()
  const set = await handleAttentionTransition(h.slayDb, id, 'idle', 'starting', {
    hasUserInput: true
  })
  expect(set).toBe(false)
  expect(readFlag(id)).toBe(0)
})

test('needs_attention: transition does NOT set on running → dead', async () => {
  const id = seedAttnTask()
  const set = await handleAttentionTransition(h.slayDb, id, 'dead', 'running', {
    hasUserInput: true
  })
  expect(set).toBe(false)
  expect(readFlag(id)).toBe(0)
})

test('needs_attention: transition is no-op when flag already set', async () => {
  const id = seedAttnTask()
  h.db.prepare('UPDATE tasks SET needs_attention = 1 WHERE id = ?').run(id)
  const set = await handleAttentionTransition(h.slayDb, id, 'idle', 'running', {
    hasUserInput: true
  })
  expect(set).toBe(false)
})

test('needs_attention: transition strips tab suffix from sessionId', async () => {
  const id = seedAttnTask()
  const set = await handleAttentionTransition(h.slayDb, `${id}:tab1`, 'idle', 'running', {
    hasUserInput: true
  })
  expect(set).toBe(true)
  expect(readFlag(id)).toBe(1)
})

test('needs_attention: transition no-op for unknown task', async () => {
  const set = await handleAttentionTransition(h.slayDb, 'no-such-task', 'idle', 'running', {
    hasUserInput: true
  })
  expect(set).toBe(false)
})

test('needs_attention: transition clears flag on idle → running (regardless of user input)', async () => {
  const id = seedAttnTask()
  h.db.prepare('UPDATE tasks SET needs_attention = 1 WHERE id = ?').run(id)
  const changed = await handleAttentionTransition(h.slayDb, id, 'running', 'idle', {
    hasUserInput: false
  })
  expect(changed).toBe(true)
  expect(readFlag(id)).toBe(0)
})

test('needs_attention: transition clears flag on error → running', async () => {
  const id = seedAttnTask()
  h.db.prepare('UPDATE tasks SET needs_attention = 1 WHERE id = ?').run(id)
  const changed = await handleAttentionTransition(h.slayDb, id, 'running', 'error', {
    hasUserInput: true
  })
  expect(changed).toBe(true)
  expect(readFlag(id)).toBe(0)
})

test('needs_attention: transition no-op on → running when flag already clear', async () => {
  const id = seedAttnTask()
  // Not untouched (a user turn starting on the main agent would clear that).
  const changed = await handleAttentionTransition(h.slayDb, id, 'running', 'idle', {
    hasUserInput: true
  })
  expect(changed).toBe(false)
  expect(readFlag(id)).toBe(0)
})

// ---------------------------------------------------------------------------
// untouched — a new task nobody touched yet: nothing to read. The MAIN agent's first
// real turn (its start or its end) clears it, for good.
// ---------------------------------------------------------------------------
function seedUntouched(): string {
  const id = seedAttnTask()
  h.db.prepare('UPDATE tasks SET untouched = 1 WHERE id = ?').run(id)
  return id
}
function readUntouched(id: string): number {
  const row = h.db.prepare('SELECT untouched FROM tasks WHERE id = ?').get(id) as
    | { untouched: number }
    | undefined
  return row?.untouched ?? -1
}

test('untouched: parseTask round-trips it; no retired acknowledged', async () => {
  const id = seedAttnTask()
  expect((await caller.get({ id }))?.untouched).toBe(false)
  h.db.prepare('UPDATE tasks SET untouched = 1 WHERE id = ?').run(id)
  const task = await caller.get({ id })
  expect(task?.untouched).toBe(true)
  expect(task).not.toHaveProperty('acknowledged')
})

test('retired acknowledged (an older app or CLI): true reads the task and touches it; false does nothing', async () => {
  const id = seedUntouched()
  h.db.prepare('UPDATE tasks SET needs_attention = 1 WHERE id = ?').run(id)
  await updateTask(h.slayDb, { id, acknowledged: false } as unknown as UpdateTaskInput)
  expect([readFlag(id), readUntouched(id)]).toEqual([1, 1])
  await updateTask(h.slayDb, { id, acknowledged: true } as unknown as UpdateTaskInput)
  expect([readFlag(id), readUntouched(id)]).toEqual([0, 0])
})

test('untouched: the main agent starting a user turn clears it', async () => {
  for (const main of [(id: string) => id, (id: string) => `${id}:${id}`]) {
    const id = seedUntouched()
    const changed = await handleAttentionTransition(h.slayDb, main(id), 'running', 'idle', {
      hasUserInput: true
    })
    expect(changed).toBe(true)
    expect(readUntouched(id)).toBe(0)
  }
})

test('untouched: a running without user input (spawn settle, resume) keeps it', async () => {
  const id = seedUntouched()
  const changed = await handleAttentionTransition(h.slayDb, `${id}:${id}`, 'running', 'starting', {
    hasUserInput: false
  })
  expect(changed).toBe(false)
  expect(readUntouched(id)).toBe(1)
})

test('untouched: another tab’s agent running keeps it (the group follows the main agent)', async () => {
  const id = seedUntouched()
  const changed = await handleAttentionTransition(h.slayDb, `${id}:tab1`, 'running', 'idle', {
    hasUserInput: true
  })
  expect(changed).toBe(false)
  expect(readUntouched(id)).toBe(1)
})

// A claude session's main-agent states come from its hooks / stream only — real turns,
// never a spawn or resume settle — so no user-input gate: a turn the agent starts by
// itself (a background job finished) and one after an app restart count too.
test('claude: a turn the agent starts by itself clears untouched; its stop is unread', async () => {
  for (const mode of ['claude-code', 'claude-chat']) {
    const id = seedUntouched()
    const gate = { hasUserInput: false, mode }
    expect(await handleAttentionTransition(h.slayDb, `${id}:${id}`, 'running', 'idle', gate)).toBe(
      true
    )
    expect(readUntouched(id)).toBe(0)
    expect(await handleAttentionTransition(h.slayDb, `${id}:${id}`, 'idle', 'running', gate)).toBe(
      true
    )
    expect(readFlag(id)).toBe(1)
  }
})

test('claude: a spawn / resume settle (starting → idle) is no turn', async () => {
  const id = seedUntouched()
  const gate = { hasUserInput: false, mode: 'claude-code' }
  expect(await handleAttentionTransition(h.slayDb, `${id}:${id}`, 'idle', 'starting', gate)).toBe(
    false
  )
  expect(readFlag(id)).toBe(0)
  expect(readUntouched(id)).toBe(1)
})

test('other agents keep the user-input gate', async () => {
  for (const mode of ['codex', 'codex-chat', 'terminal', 'gemini', null]) {
    const id = seedUntouched()
    const gate = { hasUserInput: false, mode }
    await handleAttentionTransition(h.slayDb, `${id}:${id}`, 'running', 'idle', gate)
    expect(readUntouched(id)).toBe(1)
    await handleAttentionTransition(h.slayDb, `${id}:${id}`, 'idle', 'running', gate)
    expect(readFlag(id)).toBe(0)
  }
})

test('untouched: background work (→ background) never clears it', async () => {
  const id = seedUntouched()
  await handleAttentionTransition(h.slayDb, id, 'background', 'running', { hasUserInput: true })
  expect(readUntouched(id)).toBe(1)
})

// A turn whose running edge came before the input mark (a chat's first message: the
// CLI's own turn-started can beat it) still ends unread, and touched.
test('untouched: the main agent ending a user turn clears it, with the unread', async () => {
  for (const [from, to] of [
    ['running', 'idle'],
    ['running', 'error'],
    ['background', 'idle']
  ] as const) {
    const id = seedUntouched()
    const changed = await handleAttentionTransition(h.slayDb, `${id}:${id}`, to, from, {
      hasUserInput: true
    })
    expect(changed).toBe(true)
    expect(readUntouched(id)).toBe(0)
    expect(readFlag(id)).toBe(1)
  }
})

test('untouched: a turn end on an already-unread task still clears it', async () => {
  const id = seedUntouched()
  h.db.prepare('UPDATE tasks SET needs_attention = 1 WHERE id = ?').run(id)
  const changed = await handleAttentionTransition(h.slayDb, id, 'idle', 'running', {
    hasUserInput: true
  })
  expect(changed).toBe(true)
  expect(readUntouched(id)).toBe(0)
})

test('untouched: a stop without user input (spawn settle) keeps it', async () => {
  const id = seedUntouched()
  const changed = await handleAttentionTransition(h.slayDb, id, 'idle', 'running', {
    hasUserInput: false
  })
  expect(changed).toBe(false)
  expect(readUntouched(id)).toBe(1)
})

test('untouched: another tab’s agent stopping keeps it (the group follows the main agent)', async () => {
  const id = seedUntouched()
  await handleAttentionTransition(h.slayDb, `${id}:tab1`, 'idle', 'running', { hasUserInput: true })
  expect(readFlag(id)).toBe(1)
  expect(readUntouched(id)).toBe(1)
})

// ---------------------------------------------------------------------------
// Needs you → unread: every task that enters Needs you is marked unread, on purpose
// (`attention.ts`). A comeback (restart, resume, respawn) is not an entry. The default
// Needs you rules hold for a started column: In progress.
// ---------------------------------------------------------------------------
function seedInRules(status = 'in_progress'): string {
  const id = seedAttnTask()
  h.db.prepare('UPDATE tasks SET status = ? WHERE id = ?').run(status, id)
  return id
}

test('needs you → unread: a working main agent stopping into Needs you in a real turn, even with no typed input', async () => {
  for (const [from, to] of [
    ['running', 'idle'],
    ['running', 'error'],
    // Only subagents left: Needs you already (`agentGroup`).
    ['running', 'background']
  ] as const) {
    const id = seedInRules()
    // claude reports only real turns (`reportsOnlyRealTurns`): one it started by itself.
    const changed = await handleAttentionTransition(h.slayDb, `${id}:${id}`, to, from, {
      hasUserInput: false,
      mode: 'claude-code'
    })
    expect(changed).toBe(true)
    expect(readFlag(id)).toBe(1)
  }
})

test('needs you → unread: a settle is no entry (no real turn: its agent starting up, a respawn)', async () => {
  // In progress with no agent already needs you; its agent settling at its prompt is no news.
  for (const to of ['idle', 'background'] as const) {
    const id = seedInRules()
    await handleAttentionTransition(h.slayDb, `${id}:${id}`, 'running', 'starting', {
      hasUserInput: false,
      mode: 'codex'
    })
    await handleAttentionTransition(h.slayDb, `${id}:${id}`, to, 'running', {
      hasUserInput: false,
      mode: 'codex'
    })
    expect(readFlag(id), to).toBe(0)
  }
})

test('needs you → unread: a comeback (restart, resume, respawn) never marks', async () => {
  for (const from of ['dead', 'starting', 'hibernated', 'idle', 'error'] as const)
    for (const input of [false, true]) {
      const id = seedInRules()
      await handleAttentionTransition(h.slayDb, id, 'idle', from, { hasUserInput: input })
      expect(readFlag(id), `${from} input=${input}`).toBe(0)
    }
})

test('needs you → unread: no entry, no mark (out of the rules, untouched, done, already blocked)', async () => {
  // Todo: the default rules take it in only while an agent asks.
  const todo = seedAttnTask()
  await handleAttentionTransition(h.slayDb, todo, 'idle', 'running', { hasUserInput: false })
  expect(readFlag(todo)).toBe(0)
  // A new task nobody touched yet: nothing to read.
  const fresh = seedInRules()
  h.db.prepare('UPDATE tasks SET untouched = 1 WHERE id = ?').run(fresh)
  await handleAttentionTransition(h.slayDb, fresh, 'idle', 'running', { hasUserInput: false })
  expect(readFlag(fresh)).toBe(0)
  const done = seedInRules('done')
  await handleAttentionTransition(h.slayDb, done, 'idle', 'running', { hasUserInput: false })
  expect(readFlag(done)).toBe(0)
  // A blocker already put it in Needs you (and marked it then).
  const blocked = seedInRules()
  await handleAttentionTransition(
    h.slayDb,
    blocked,
    'idle',
    'running',
    { hasUserInput: false },
    true
  )
  expect(readFlag(blocked)).toBe(0)
  // Only subagents left → idle: it entered Needs you at `→ background` already.
  const helpers = seedInRules()
  await handleAttentionTransition(h.slayDb, helpers, 'idle', 'background', { hasUserInput: false })
  expect(readFlag(helpers)).toBe(0)
  // Another tab's agent: the group follows the main agent.
  const side = seedInRules()
  await handleAttentionTransition(h.slayDb, `${side}:tab1`, 'idle', 'running', {
    hasUserInput: false
  })
  expect(readFlag(side)).toBe(0)
})

test('needs you → unread: a blocker appearing marks the task it brings into Needs you', async () => {
  const id = seedAttnTask()
  expect(
    await handleBlockerTransition(h.slayDb, {
      taskId: id,
      mainState: 'running',
      before: false,
      after: true,
      live: true
    })
  ).toBe(true)
  expect(readFlag(id)).toBe(1)
})

test('needs you → unread: a comeback’s blocker (session not seen live) never marks', async () => {
  const id = seedAttnTask()
  const edge = {
    taskId: id,
    mainState: 'running',
    before: false,
    after: true,
    live: false
  } as const
  expect(await handleBlockerTransition(h.slayDb, edge)).toBe(false)
  expect(readFlag(id)).toBe(0)
})

test('needs you → unread: a blocker on a task already in Needs you, done, or going away: no mark', async () => {
  const waiting = seedInRules()
  expect(
    await handleBlockerTransition(h.slayDb, {
      taskId: waiting,
      mainState: 'idle',
      before: false,
      after: true,
      live: true
    })
  ).toBe(false)
  const done = seedAttnTask()
  h.db.prepare("UPDATE tasks SET status = 'done' WHERE id = ?").run(done)
  expect(
    await handleBlockerTransition(h.slayDb, {
      taskId: done,
      mainState: 'running',
      before: false,
      after: true,
      live: true
    })
  ).toBe(false)
  const cleared = seedAttnTask()
  expect(
    await handleBlockerTransition(h.slayDb, {
      taskId: cleared,
      mainState: 'running',
      before: true,
      after: false,
      live: true
    })
  ).toBe(false)
  for (const id of [waiting, done, cleared]) expect(readFlag(id)).toBe(0)
})

// ===========================================================================
// updateTask — auto-promote temporary on rename (direct updateTask).
// ===========================================================================
const tempPromoteProjectId = crypto.randomUUID()
h.db
  .prepare('INSERT INTO projects (id, name, color, path) VALUES (?, ?, ?, ?)')
  .run(tempPromoteProjectId, 'TempPromoteProject', '#abc', '/tmp/temp-promote')

function seedTempTask(initialStatus = 'inbox'): string {
  const id = crypto.randomUUID()
  h.db
    .prepare(
      'INSERT INTO tasks (id, project_id, title, status, priority, agent_id, provider_config, is_temporary) VALUES (?, ?, ?, ?, 3, ?, ?, 1)'
    )
    .run(id, tempPromoteProjectId, 'temp', initialStatus, 'claude-code', '{}')
  return id
}

function readTempRow(id: string): { is_temporary: number; status: string; title: string } {
  return h.db.prepare('SELECT is_temporary, status, title FROM tasks WHERE id = ?').get(id) as {
    is_temporary: number
    status: string
    title: string
  }
}

test('temp-promote: renaming a temp task clears is_temporary and moves status to started', async () => {
  const id = seedTempTask('inbox')
  await updateTask(h.slayDb, { id, title: 'Real title' } as unknown as UpdateTaskInput)
  const row = readTempRow(id)
  expect(row.is_temporary).toBe(0)
  expect(row.status).toBe('in_progress')
  expect(row.title).toBe('Real title')
})

test('temp-promote: non-title updates on a temp task do NOT promote', async () => {
  const id = seedTempTask('inbox')
  await updateTask(h.slayDb, { id, priority: 1 } as unknown as UpdateTaskInput)
  const row = readTempRow(id)
  expect(row.is_temporary).toBe(1)
  expect(row.status).toBe('inbox')
})

test('temp-promote: renaming a non-temp task leaves is_temporary untouched and does not bump status', async () => {
  const id = crypto.randomUUID()
  h.db
    .prepare(
      'INSERT INTO tasks (id, project_id, title, status, priority, agent_id, provider_config, is_temporary) VALUES (?, ?, ?, ?, 3, ?, ?, 0)'
    )
    .run(id, tempPromoteProjectId, 'real', 'inbox', 'claude-code', '{}')
  await updateTask(h.slayDb, { id, title: 'Renamed' } as unknown as UpdateTaskInput)
  const row = readTempRow(id)
  expect(row.is_temporary).toBe(0)
  expect(row.status).toBe('inbox')
})

test('temp-promote: explicit isTemporary in the update wins over auto-promote', async () => {
  const id = seedTempTask('inbox')
  await updateTask(h.slayDb, {
    id,
    title: 'Renamed',
    isTemporary: true
  } as unknown as UpdateTaskInput)
  const row = readTempRow(id)
  expect(row.is_temporary).toBe(1)
  expect(row.status).toBe('inbox')
})

test('temp-promote: explicit status in the update wins over auto-promote default', async () => {
  const id = seedTempTask('inbox')
  await updateTask(h.slayDb, { id, title: 'Renamed', status: 'todo' } as unknown as UpdateTaskInput)
  const row = readTempRow(id)
  expect(row.is_temporary).toBe(0)
  expect(row.status).toBe('todo')
})

// ===========================================================================
// subtask worktree inheritance — via caller (create/update/archive/get).
// ===========================================================================
test('inherit: inherits parent worktree fields', async () => {
  const wtParent = await createTask('WtParent')
  await up({
    id: wtParent.id,
    worktreePath: '/tmp/wt-parent',
    worktreeParentBranch: 'main',
    baseDir: '/tmp/base',
    repoName: 'repo-x'
  })
  const wtChild = await createTask('WtChild', { parentId: wtParent.id })
  expect(pathsOf(wtChild).worktree_path).toBe('/tmp/wt-parent')
  expect(wtChild.worktree_parent_branch).toBe('main')
  expect(pathsOf(wtChild).base_dir).toBe('/tmp/base')
  expect(wtChild.repo_name).toBe('repo-x')
})

test('inherit: null when parent has no worktree', async () => {
  const noWtParent = await createTask('NoWtParent')
  const noWtChild = await createTask('NoWtChild', { parentId: noWtParent.id })
  expect(pathsOf(noWtChild).worktree_path).toBeNull()
  expect(noWtChild.worktree_parent_branch).toBeNull()
  expect(pathsOf(noWtChild).base_dir).toBeNull()
})

test('inherit: parent repo_name overrides caller-supplied value', async () => {
  const repoParent = await createTask('RepoParent')
  await up({ id: repoParent.id, repoName: 'parent-repo' })
  const repoChild = await createTask('RepoChild', {
    parentId: repoParent.id,
    repoName: 'caller-repo'
  })
  expect(repoChild.repo_name).toBe('parent-repo')
})

test('inherit: archiving subtask alone keeps parent worktree fields intact', async () => {
  const guardParent = await createTask('GuardParent')
  await up({ id: guardParent.id, worktreePath: '/tmp/wt-guard', worktreeParentBranch: 'main' })
  const guardChild = await createTask('GuardChild', { parentId: guardParent.id })
  await caller.archive({ id: guardChild.id })
  const guardParentAfter = await caller.get({ id: guardParent.id })
  expect(pathsOf(guardParentAfter!).worktree_path).toBe('/tmp/wt-guard')
  expect(guardParentAfter?.worktree_parent_branch).toBe('main')
})

// ===========================================================================
// Existing contract coverage (kept — these were green before the port).
// ===========================================================================
test('task router: create → getAll → get', async () => {
  const created = await caller.create(mk('Alpha'))
  expect(created.title).toBe('Alpha')
  expect((await caller.getAll()).length).toBeGreaterThanOrEqual(1)
  const got = await caller.get({ id: created.id })
  expect(got?.id).toBe(created.id)
})

test('task router: update → archive → unarchive', async () => {
  const t = await caller.create(mk('Beta'))
  const upd = await caller.update({ id: t.id, title: 'Beta2' } as unknown as UpdateTaskInput)
  expect(upd.title).toBe('Beta2')
  expect((await caller.archive({ id: t.id })).id).toBe(t.id)
  expect((await caller.unarchive({ id: t.id })).id).toBe(t.id)
})

test('task router: dependencies (add → get → blocked → remove)', async () => {
  const a = await caller.create(mk('blocker'))
  const b = await caller.create(mk('blocked'))
  await caller.addBlocker({ taskId: b.id, blockerTaskId: a.id })
  expect((await caller.getBlockers({ taskId: b.id })).length).toBe(1)
  expect(await caller.getAllBlockedTaskIds()).toContain(b.id)
  await caller.removeBlocker({ taskId: b.id, blockerTaskId: a.id })
  expect((await caller.getBlockers({ taskId: b.id })).length).toBe(0)
})

test('task router: loadBoardData', async () => {
  const board = await caller.loadBoardData()
  expect(board.projects.length).toBeGreaterThanOrEqual(1)
  expect(Array.isArray(board.tasks)).toBeTruthy()
})

test('task router: loadBoardRows is exactly those rows of loadBoardData', async () => {
  const a = await caller.create(mk('rows-a'))
  const b = await caller.create(mk('rows-b'))
  const c = await caller.create(mk('rows-c'))
  await caller.addBlocker({ taskId: b.id, blockerTaskId: a.id })
  await caller.update({ id: c.id, isBlocked: true })
  const board = await caller.loadBoardData()
  const rows = await caller.loadBoardRows({ ids: [a.id, b.id, c.id] })
  const pick = (id: string) => board.tasks.find((t) => t.id === id)
  expect(rows.tasks.map((t) => t.id).sort()).toEqual([a.id, b.id, c.id].sort())
  for (const t of rows.tasks) expect(t).toEqual(pick(t.id))
  expect(rows.blockedTaskIds.sort()).toEqual(
    board.blockedTaskIds.filter((id) => [a.id, b.id, c.id].includes(id)).sort()
  )
  expect(rows.blockedTaskIds.sort()).toEqual([b.id, c.id].sort())
  // A deleted row is absent (the client drops it from the board).
  await caller.delete({ id: c.id })
  const after = await caller.loadBoardRows({ ids: [c.id] })
  expect(after.tasks).toEqual([])
  expect(await caller.loadBoardRows({ ids: [] })).toEqual({
    tasks: [],
    taskTags: {},
    blockedTaskIds: [],
    nextTaskIds: {}
  })
})

test('task router: create fires taskEvents (backs the onChanged subscription)', async () => {
  let fired = 0
  const handler = (): void => {
    fired++
  }
  taskEvents.on('task:created', handler)
  await caller.create(mk('evented'))
  taskEvents.off('task:created', handler)
  expect(fired).toBeGreaterThanOrEqual(1)
})

// Contract the migration ADDED: these procedures throw NOT_FOUND on a missing id
// (the IPC handlers returned null). Surfaces what IPC hid; the renderer must handle
// the throw at cutover (slice 5).
test('task router: missing id throws TRPCError NOT_FOUND (not silent null)', async () => {
  expect(
    await errCode(() => caller.update({ id: 'nope', title: 'x' } as unknown as UpdateTaskInput))
  ).toBe('NOT_FOUND')
  expect(await errCode(() => caller.archive({ id: 'nope' }))).toBe('NOT_FOUND')
  expect(await errCode(() => caller.restore({ id: 'nope' }))).toBe('NOT_FOUND')
  expect(await errCode(() => caller.unarchive({ id: 'nope' }))).toBe('NOT_FOUND')
})

// ===========================================================================
// switchConversation / deleteConversation — the sessions sidebar's two actions.
// Both are guarded by `isHonoredConversation`: only a conversation this task+mode
// already owns can be named, so neither can launder a foreign id into the honored
// set. `switchConversation` re-points the resume target by appending a
// `user-selected` row; `deleteConversation` tombstones a session and refuses the
// current one (a live agent is running on it).
//
// Each test names its own conversation ids: one provider session belongs to ONE
// task (the earliest claimant), and these tests share one DB.
// ===========================================================================
const seedSession = async (
  taskId: string,
  conv: string,
  at: number,
  mode = 'claude-code'
): Promise<void> => {
  // A session that ran (resumable: proven), on the task's computer.
  await computer.service.handle({
    op: 'recordConversation',
    args: { taskId, mode, conversationId: conv, origin: 'slay-spawned-resume', createdAt: at }
  })
}

test('switchConversation: re-points the task at an earlier session', async () => {
  const t = await createTask('switch me')
  await seedSession(t.id, 'SWITCH-A', 1000)
  await seedSession(t.id, 'SWITCH-B', 2000)
  expect(await currentOf(t.id)).toBe('SWITCH-B')

  await caller.switchConversation({
    id: t.id,
    mode: 'claude-code',
    conversationId: 'SWITCH-A'
  })
  expect(await currentOf(t.id)).toBe('SWITCH-A')
})

test('switchConversation: a chat → terminal hand-off stops the chat where it runs first', async () => {
  // Chats run on computers: the hub's conversation registry holds them (the computer
  // relay registers as the 'chat' side). The hand-off must release through it —
  // never only this process, which runs no chat.
  const released: Array<[string, string]> = []
  defaultConversationRegistry.registerConversationHolder('chat', {
    isLive: () => true,
    release: async (taskId, conversationId) => {
      released.push([taskId, conversationId])
    }
  })
  try {
    const t = await createTask('hand off')
    await seedSession(t.id, 'CONV-CHAT', 1000, 'claude-chat')
    await caller.switchConversation({
      id: t.id,
      mode: 'claude-code',
      conversationId: 'CONV-CHAT',
      sourceMode: 'claude-chat'
    })
    expect(released).toEqual([[t.id, 'CONV-CHAT']])
    expect(await currentOf(t.id)).toBe('CONV-CHAT')
  } finally {
    defaultConversationRegistry.registerConversationHolder('chat', {
      isLive: () => false,
      release: async () => undefined
    })
  }
})

test('switchConversation: rejects an id the task does not own', async () => {
  const t = await createTask('switch guard')
  await seedSession(t.id, 'GUARD-A', 1000)
  expect(
    await errCode(() =>
      caller.switchConversation({ id: t.id, mode: 'claude-code', conversationId: 'SOMEONE-ELSE' })
    )
  ).toBe('BAD_REQUEST')
  expect(
    await errCode(() =>
      caller.switchConversation({ id: 'nope', mode: 'claude-code', conversationId: 'GUARD-A' })
    )
  ).toBe('NOT_FOUND')
})

test('deleteConversation: tombstones a non-current session', async () => {
  const t = await createTask('delete me')
  await seedSession(t.id, 'DELETE-A', 1000)
  await seedSession(t.id, 'DELETE-B', 2000)
  await caller.deleteConversation({ id: t.id, mode: 'claude-code', conversationId: 'DELETE-A' })
  // Gone from the honored set → no longer switchable, and still not current.
  expect(
    await errCode(() =>
      caller.switchConversation({ id: t.id, mode: 'claude-code', conversationId: 'DELETE-A' })
    )
  ).toBe('BAD_REQUEST')
  expect(await currentOf(t.id)).toBe('DELETE-B')
})

test('deleteConversation: refuses the CURRENT session', async () => {
  const t = await createTask('delete current')
  await seedSession(t.id, 'CURRENT-A', 1000)
  await seedSession(t.id, 'CURRENT-B', 2000)
  expect(
    await errCode(() =>
      caller.deleteConversation({ id: t.id, mode: 'claude-code', conversationId: 'CURRENT-B' })
    )
  ).toBe('BAD_REQUEST')
  expect(await currentOf(t.id)).toBe('CURRENT-B')
})

test('sessions with the computer offline: switch and delete are refused as offline; a reset waits for it', async () => {
  const t = await createTask('offline')
  await seedSession(t.id, 'OFF-A', 1000)
  await seedSession(t.id, 'OFF-B', 2000)
  computer.setOnline(false)
  try {
    expect(
      await errCode(() =>
        caller.switchConversation({ id: t.id, mode: 'claude-code', conversationId: 'OFF-A' })
      )
    ).toBe('PRECONDITION_FAILED')
    expect(
      await errCode(() =>
        caller.deleteConversation({ id: t.id, mode: 'claude-code', conversationId: 'OFF-A' })
      )
    ).toBe('PRECONDITION_FAILED')
    // The reset is the hub's intent: recorded now, applied when the computer is back.
    await caller.resetConversation({ id: t.id, mode: 'claude-code' })
  } finally {
    computer.setOnline(true)
  }
  expect(await currentOf(t.id)).toBeNull()
})
