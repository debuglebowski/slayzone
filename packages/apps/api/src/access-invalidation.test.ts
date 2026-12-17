/**
 * A tab or agent-session change re-decides only what it can change (T5): the tabs and
 * that task's runtime sessions, in every live scope — not every decision of every
 * subscription. A share revoked still takes effect on the very next decision.
 *
 * Run with: ELECTRON_RUN_AS_NODE=1 ./node_modules/.bin/electron node_modules/vitest/vitest.mjs run \
 *   --config packages/shared/test-utils/vitest.harness.config.ts \
 *   packages/apps/api/src/access-invalidation.test.ts
 */
import { describe, expect, test } from 'vitest'
import { agentSessionsEvents, taskEvents } from '@slayzone/task/server'
import { tabsEvents } from '@slayzone/task-terminals/server'
import { createTestHarness } from '../../../shared/test-utils/ipc-harness.js'
import { createAccessScope, invalidateAccessCache, resource, type AccessRequest } from './access'

const h = await createTestHarness()
const db = h.slayDb
const sql = (s: string, ...p: unknown[]): void => void h.db.prepare(s).run(...p)

const A = 'inv-a'
const B = 'inv-b'
sql(`INSERT INTO projects (id, name, color, owner_user_id) VALUES ('ip', 'p', '#1', ?)`, A)
sql(`INSERT INTO project_members (project_id, user_id, role) VALUES ('ip', ?, 'view')`, B)
sql(
  `INSERT INTO tasks (id, project_id, title, created_by_user_id) VALUES ('it1', 'ip', '1', ?), ('it2', 'ip', '2', ?)`,
  A,
  A
)
sql(
  `INSERT INTO tasks (id, project_id, parent_id, title, created_by_user_id) VALUES ('it1c', 'ip', 'it1', 'c', ?)`,
  A
)
sql(
  `INSERT INTO terminal_tabs (id, task_id, mode, is_main, owner_user_id) VALUES
   ('itab1', 'it1', 'terminal', 0, ?), ('itab2', 'it2', 'terminal', 0, ?)`,
  A,
  A
)

const req = (userId: string): AccessRequest => ({ authRequired: true, principal: { userId } })
const stream = (userId: string) => createAccessScope(db, req(userId), { ttlMs: 60_000 })
/** Decided from the memo: a plain boolean. Re-decided: a promise. */
const cached = (v: unknown): boolean => typeof v === 'boolean'

const task1 = resource('task', 'it1')
const task2 = resource('task', 'it2')
const child1 = resource('task', 'it1c')
const project = resource('project', 'ip')
const tab1 = resource('tab', 'itab1')
const session1 = resource('session', 'it1:itab1')
const session2 = resource('session', 'it2:itab2')

async function decideAll(scope: ReturnType<typeof stream>): Promise<void> {
  for (const r of [task1, task2, tab1, session1, session2]) await scope.allows(r)
}

describe('tabs:changed', () => {
  test('keeps task decisions; re-decides tabs and that task’s sessions only', async () => {
    const scope = stream(A)
    await decideAll(scope)
    tabsEvents.emit('tabs:changed', { taskId: 'it1' })
    expect(cached(scope.allows(task1))).toBe(true)
    expect(cached(scope.allows(task2))).toBe(true)
    expect(cached(scope.allows(session2))).toBe(true)
    expect(cached(scope.allows(session1))).toBe(false)
    expect(cached(scope.allows(tab1))).toBe(false)
  })

  test('a tab handed to another user takes effect on the next decision', async () => {
    const scope = stream(A)
    expect(await scope.allows(tab1)).toBe(true)
    expect(await scope.allows(session1)).toBe(true)
    sql(`UPDATE terminal_tabs SET owner_user_id = ? WHERE id = 'itab1'`, B)
    tabsEvents.emit('tabs:changed', { taskId: 'it1' })
    expect(await scope.allows(tab1)).toBe(false)
    expect(await scope.allows(session1)).toBe(false)
    sql(`UPDATE terminal_tabs SET owner_user_id = ? WHERE id = 'itab1'`, A)
    tabsEvents.emit('tabs:changed', { taskId: 'it1' })
    expect(await scope.allows(tab1)).toBe(true)
  })
})

describe('agent-sessions:changed', () => {
  test('re-decides that task’s sessions only', async () => {
    const scope = stream(A)
    await decideAll(scope)
    agentSessionsEvents.emit('agent-sessions:changed', { taskId: 'it2' })
    expect(cached(scope.allows(task1))).toBe(true)
    expect(cached(scope.allows(tab1))).toBe(true)
    expect(cached(scope.allows(session1))).toBe(true)
    expect(cached(scope.allows(session2))).toBe(false)
  })
})

describe('task:access-changed (visibility, parent, project of a task)', () => {
  // Tabs and sessions are decided through their task without recording which one, so
  // they are all re-decided (these writes are rare); tasks and projects keep theirs.
  test('re-decides that task, its descendants, tabs and sessions; keeps other tasks', async () => {
    const scope = stream(A)
    await decideAll(scope)
    await scope.allows(child1)
    await scope.allows(project)
    taskEvents.emit('task:access-changed', { taskIds: ['it1'] })
    expect(cached(scope.allows(task1))).toBe(false)
    expect(cached(scope.allows(child1))).toBe(false)
    expect(cached(scope.allows(tab1))).toBe(false)
    expect(cached(scope.allows(session1))).toBe(false)
    expect(cached(scope.allows(task2))).toBe(true)
    expect(cached(scope.allows(project))).toBe(true)
  })

  test('a private flip takes effect on the next decision, descendants included', async () => {
    const scope = stream(B)
    expect(await scope.allows(task1)).toBe(true)
    expect(await scope.allows(child1)).toBe(true)
    sql(`UPDATE tasks SET visibility = 'private' WHERE id = 'it1'`)
    taskEvents.emit('task:access-changed', { taskIds: ['it1'] })
    expect(await scope.allows(task1)).toBe(false)
    expect(await scope.allows(child1)).toBe(false)
    expect(await scope.allows(task2)).toBe(true)
    sql(`UPDATE tasks SET visibility = 'project' WHERE id = 'it1'`)
    taskEvents.emit('task:access-changed', { taskIds: ['it1'] })
    expect(await scope.allows(child1)).toBe(true)
  })

  test('a decision in flight while the task changes is not remembered', async () => {
    const scope = stream(B)
    const pending = scope.allows(task2)
    expect(cached(pending)).toBe(false)
    taskEvents.emit('task:access-changed', { taskIds: ['it2'] })
    await pending
    expect(cached(scope.allows(task2))).toBe(false)
  })
})

describe('a sharing change still re-decides everything at once', () => {
  test('a revoked member loses the task on the next decision', async () => {
    const scope = stream(B)
    expect(await scope.allows(task1)).toBe(true)
    sql(`DELETE FROM project_members WHERE project_id = 'ip' AND user_id = ?`, B)
    invalidateAccessCache()
    expect(await scope.allows(task1)).toBe(false)
  })
})

describe('many changes between two decisions', () => {
  test('a scope that missed more than the log holds re-decides everything', async () => {
    const scope = stream(A)
    await decideAll(scope)
    for (let i = 0; i < 2_000; i++) tabsEvents.emit('tabs:changed', { taskId: `other-${i}` })
    expect(cached(scope.allows(task1))).toBe(false)
  })
})
