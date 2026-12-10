/**
 * REST: POST / DELETE /api/tasks/:id/snooze (CLI `slay tasks snooze` / `unsnooze`):
 * snooze until a time, until other tasks reach a state (ids by prefix, states as typed),
 * or both; unsnooze wakes the task.
 * Run with: ELECTRON_RUN_AS_NODE=1 ./node_modules/.bin/electron node_modules/vitest/vitest.mjs run --config packages/shared/test-utils/vitest.harness.config.ts packages/apps/api/src/http/rest-api/tasks/snooze.test.ts
 */
import express from 'express'
import { afterAll, describe, expect, test } from 'vitest'
import { createTestHarness } from '../../../../../../shared/test-utils/ipc-harness.js'
import { mountRestApp } from '../../../../../../shared/test-utils/rest-harness.js'
import { ipcMain } from '../../../../../../shared/test-utils/mock-electron.js'
import { configureTaskRuntimeAdapters } from '@slayzone/task/server'
import type { SnoozeWakeOn } from '@slayzone/task-contracts'
import { tmpdir } from 'node:os'
import { registerCreateTaskRoute } from './create.js'
import { registerSnoozeTaskRoutes } from './snooze.js'

const h = await createTestHarness()
configureTaskRuntimeAdapters({ getDataRoot: () => tmpdir() })

const projectId = crypto.randomUUID()
h.db
  .prepare('INSERT INTO projects (id, name, color, path) VALUES (?, ?, ?, ?)')
  .run(projectId, 'P', '#000', '/tmp/p')

const app = express()
app.use(express.json())
const deps = { db: h.slayDb, taskBus: ipcMain, notifyRenderer: () => undefined }
registerCreateTaskRoute(app, deps)
registerSnoozeTaskRoutes(app, deps)
const rest = await mountRestApp(app)
afterAll(async () => {
  await rest.close()
  h.cleanup()
})

type TaskBody = {
  ok: boolean
  error?: string
  data: {
    id: string
    snoozed_until: string | null
    snooze_wake_on: SnoozeWakeOn | null
    needs_attention: boolean
  }
}
const task = async (): Promise<string> =>
  (await rest.request<TaskBody>('POST', '/api/tasks', { title: 'T', projectId, status: 'todo' }))
    .body.data.id
const snooze = (id: string, body: Record<string, unknown>) =>
  rest.request<TaskBody>('POST', `/api/tasks/${id}/snooze`, body)

describe('POST /api/tasks/:id/snooze', () => {
  test('until other tasks reach a state: ids by prefix, states as typed', async () => {
    const a = await task()
    const c = await task()
    const b = await task()
    const res = await snooze(b.slice(0, 12), {
      wait: [
        { task: a.slice(0, 12), state: 'Done' },
        { task: c, state: 'stopped' }
      ],
      match: 'any'
    })
    expect(res.status).toBe(200)
    expect(res.body.data.snooze_wake_on).toEqual({
      match: 'any',
      watches: [
        { taskId: a, state: { kind: 'status', status: 'done' } },
        { taskId: c, state: { kind: 'agent', agent: 'stopped' } }
      ]
    })
    expect(res.body.data.snoozed_until).toBeNull()
  })

  test('with a time limit; match defaults to all', async () => {
    const a = await task()
    const b = await task()
    const until = new Date(Date.now() + 3_600_000).toISOString()
    const res = await snooze(b, { until, wait: [{ task: a, state: 'category:completed' }] })
    expect(res.body.data.snoozed_until).toBe(until)
    expect(res.body.data.snooze_wake_on?.match).toBe('all')
  })

  test('refuses nothing to wait for, a past time, an unknown state, a missing task', async () => {
    const a = await task()
    const b = await task()
    expect((await snooze(b, {})).status).toBe(400)
    expect((await snooze(b, { until: '2020-01-01T00:00:00Z' })).status).toBe(400)
    const unknown = await snooze(b, { wait: [{ task: a, state: 'dancing' }] })
    expect(unknown.status).toBe(400)
    expect(unknown.body.error).toMatch(/Unknown state "dancing"/)
    expect((await snooze(b, { wait: [{ task: 'ffffffff', state: 'done' }] })).status).toBe(404)
  })

  test('a condition already met is refused (400), saying which', async () => {
    const a = await task()
    const b = await task()
    h.db.prepare("UPDATE tasks SET status = 'done' WHERE id = ?").run(a)
    const res = await snooze(b, { wait: [{ task: a, state: 'done' }] })
    expect(res.status).toBe(400)
    expect(res.body.error).toMatch(/Already the case/)
  })
})

describe('DELETE /api/tasks/:id/snooze', () => {
  test('unsnoozes: the task wakes now', async () => {
    const a = await task()
    const b = await task()
    await snooze(b, { wait: [{ task: a, state: 'done' }] })
    const res = await rest.request<TaskBody>('DELETE', `/api/tasks/${b.slice(0, 12)}/snooze`)
    expect(res.status).toBe(200)
    expect(res.body.data.snooze_wake_on).toBeNull()
    expect(res.body.data.needs_attention).toBe(true)
  })
})
