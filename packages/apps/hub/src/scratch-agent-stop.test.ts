/**
 * A temporary (scratch) task's tab IS its agent: once no tab of it is open on the hub
 * (`open_task_tabs`, every user), the hub stops the task's agents itself — whichever
 * client closed it, and even when that client's own `pty.killTask` never came.
 */
import crypto from 'node:crypto'
import { afterEach, expect, test } from 'vitest'
import { createTestHarness } from '../../../shared/test-utils/ipc-harness'
import { openTabsRouter } from '@slayzone/tabs-state/server'
import { wireScratchAgentStop } from './scratch-agent-stop'

const GRACE_MS = 40
const settle = () => new Promise((resolve) => setTimeout(resolve, GRACE_MS * 4))

const cleanup: Array<() => void> = []
afterEach(() => {
  for (const close of cleanup.splice(0).reverse()) close()
})

async function fixture() {
  const h = await createTestHarness()
  cleanup.push(() => h.cleanup())
  const projectId = crypto.randomUUID()
  h.db
    .prepare('INSERT INTO projects (id, name, color) VALUES (?, ?, ?)')
    .run(projectId, 'P', '#000')
  const newTask = (temporary: boolean): string => {
    const id = crypto.randomUUID()
    h.db
      .prepare('INSERT INTO tasks (id, project_id, title, is_temporary) VALUES (?, ?, ?, ?)')
      .run(id, projectId, 'T', temporary ? 1 : 0)
    return id
  }
  const stopped: string[] = []
  cleanup.push(
    wireScratchAgentStop(h.slayDb, {
      stopTaskAgents: async (taskId) => {
        stopped.push(taskId)
      },
      graceMs: GRACE_MS
    })
  )
  const caller = (userId?: string) =>
    openTabsRouter.createCaller({
      db: h.slayDb,
      dataRoot: '',
      ...(userId ? { principal: { userId, role: 'user' as const, scopes: ['full' as const] } } : {})
    })
  const keepAsTask = (id: string) =>
    h.db.prepare('UPDATE tasks SET is_temporary = 0 WHERE id = ?').run(id)
  return { newTask, stopped, caller, keepAsTask }
}

test('closing the last tab of a temporary task stops its agents', async () => {
  const { newTask, stopped, caller } = await fixture()
  const scratch = newTask(true)
  await caller().open({ taskId: scratch })
  await caller().close({ taskId: scratch })
  await settle()
  expect(stopped).toEqual([scratch])
})

test('closing a regular task tab leaves its agents running', async () => {
  const { newTask, stopped, caller } = await fixture()
  const regular = newTask(false)
  await caller().open({ taskId: regular })
  await caller().close({ taskId: regular })
  await settle()
  expect(stopped).toEqual([])
})

test('reopened within the grace period (⌘⇧T, a rolled-back close): keeps running', async () => {
  const { newTask, stopped, caller } = await fixture()
  const scratch = newTask(true)
  await caller().open({ taskId: scratch })
  await caller().close({ taskId: scratch })
  await caller().open({ taskId: scratch })
  await settle()
  expect(stopped).toEqual([])
})

test('still open for another user: keeps running until their tab closes too', async () => {
  const { newTask, stopped, caller } = await fixture()
  const scratch = newTask(true)
  await caller('a').open({ taskId: scratch })
  await caller('b').open({ taskId: scratch })
  await caller('a').close({ taskId: scratch })
  await settle()
  expect(stopped).toEqual([])
  await caller('b').close({ taskId: scratch })
  await settle()
  expect(stopped).toEqual([scratch])
})

test('a close that changed nothing (tab was not open) stops nothing', async () => {
  const { newTask, stopped, caller } = await fixture()
  const scratch = newTask(true)
  await caller().close({ taskId: scratch })
  await settle()
  expect(stopped).toEqual([])
})

test('kept as a regular task within the grace period: keeps running', async () => {
  const { newTask, stopped, caller, keepAsTask } = await fixture()
  const scratch = newTask(true)
  await caller().open({ taskId: scratch })
  await caller().close({ taskId: scratch })
  // "Keep as task" turns it regular: its agent now lives like any task's.
  keepAsTask(scratch)
  await settle()
  expect(stopped).toEqual([])
})
