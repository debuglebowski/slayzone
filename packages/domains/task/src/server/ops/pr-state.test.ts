/**
 * A task's PR phase (`tasks.pr_state`, v239) — written by the hub's PR watcher with a
 * status it moved the task to, logged "Moved by PR #N" in the task's history.
 * Run with: vitest (packages/shared/test-utils/vitest.harness.config.ts).
 */
import crypto from 'node:crypto'
import { afterAll, expect, test } from 'vitest'
import { createTestHarness } from '../../../../../shared/test-utils/ipc-harness.js'
import { createTaskOp } from './create.js'
import { updateTask } from './shared.js'

const h = await createTestHarness()
afterAll(() => h.cleanup())

async function newTask() {
  const projectId = crypto.randomUUID()
  h.db
    .prepare('INSERT INTO projects (id, name, color, path) VALUES (?, ?, ?, ?)')
    .run(projectId, 'Proj', '#000', '/tmp/proj')
  return (await createTaskOp(h.slayDb, { projectId, title: 'A', status: 'in_progress' }, {}))!
}

const statusEvents = (taskId: string) =>
  h.db
    .prepare(
      `SELECT summary, actor_type, payload_json FROM activity_events
        WHERE task_id = ? AND kind = 'task.status_changed'`
    )
    .all(taskId) as Array<{ summary: string; actor_type: string; payload_json: string }>

test('pr_state round-trips on the task; a changed PR link clears it', async () => {
  const task = await newTask()
  expect(task.pr_state ?? null).toBeNull()
  const approved = await updateTask(h.slayDb, { id: task.id, prState: 'approved' })
  expect(approved?.pr_state).toBe('approved')
  const relinked = await updateTask(h.slayDb, {
    id: task.id,
    prUrl: 'https://github.com/a/b/pull/2'
  })
  expect(relinked?.pr_state).toBeNull()
})

test('a status the PR moved is logged as moved by the PR', async () => {
  const task = await newTask()
  await updateTask(h.slayDb, {
    id: task.id,
    status: 'review',
    prState: 'ready',
    statusCause: { kind: 'pr', prNumber: 12, prUrl: 'https://github.com/a/b/pull/12' }
  })
  const [event] = statusEvents(task.id)
  expect(event.summary).toBe('Moved by PR #12: In Progress → Review')
  expect(event.actor_type).toBe('system')
  expect(JSON.parse(event.payload_json)).toEqual({
    from: 'in_progress',
    to: 'review',
    pr: { number: 12, url: 'https://github.com/a/b/pull/12' }
  })
})

test('a hand move is still logged as a plain status change', async () => {
  const task = await newTask()
  await updateTask(h.slayDb, { id: task.id, status: 'review' })
  const [event] = statusEvents(task.id)
  expect(event.summary).toBe('Status changed from In Progress to Review')
  expect(event.actor_type).toBe('user')
})
