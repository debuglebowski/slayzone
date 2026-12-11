/**
 * REST: POST / DELETE /api/tasks/:id/snooze (CLI `slay tasks snooze` / `unsnooze`):
 * snooze until a time; unsnooze wakes the task. Waiting on other tasks is blocking
 * (`/api/tasks/:id/blockers`): a `wait` is refused, saying so.
 * Run with: ELECTRON_RUN_AS_NODE=1 ./node_modules/.bin/electron node_modules/vitest/vitest.mjs run --config packages/shared/test-utils/vitest.harness.config.ts packages/apps/api/src/http/rest-api/tasks/snooze.test.ts
 */
import express from 'express'
import { afterAll, describe, expect, test } from 'vitest'
import { createTestHarness } from '../../../../../../shared/test-utils/ipc-harness.js'
import { mountRestApp } from '../../../../../../shared/test-utils/rest-harness.js'
import { ipcMain } from '../../../../../../shared/test-utils/mock-electron.js'
import { configureTaskRuntimeAdapters } from '@slayzone/task/server'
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
    needs_attention: boolean
  }
}
const task = async (): Promise<string> =>
  (await rest.request<TaskBody>('POST', '/api/tasks', { title: 'T', projectId, status: 'todo' }))
    .body.data.id
const snooze = (id: string, body: Record<string, unknown>) =>
  rest.request<TaskBody>('POST', `/api/tasks/${id}/snooze`, body)

describe('POST /api/tasks/:id/snooze', () => {
  test('until a time: by id prefix', async () => {
    const b = await task()
    const until = new Date(Date.now() + 3_600_000).toISOString()
    const res = await snooze(b.slice(0, 12), { until })
    expect(res.status).toBe(200)
    expect(res.body.data.snoozed_until).toBe(until)
  })

  test('refuses no time, a past time, a missing task', async () => {
    const b = await task()
    expect((await snooze(b, {})).status).toBe(400)
    expect((await snooze(b, { until: '2020-01-01T00:00:00Z' })).status).toBe(400)
    const future = new Date(Date.now() + 3_600_000).toISOString()
    expect((await snooze('ffffffff', { until: future })).status).toBe(404)
  })

  test('a wait on other tasks is refused: that is blocking', async () => {
    const a = await task()
    const b = await task()
    const res = await snooze(b, { wait: [{ task: a, state: 'done' }] })
    expect(res.status).toBe(400)
    expect(res.body.error).toMatch(/blockers/)
  })
})

describe('DELETE /api/tasks/:id/snooze', () => {
  test('unsnoozes: the task wakes now', async () => {
    const b = await task()
    await snooze(b, { until: new Date(Date.now() + 3_600_000).toISOString() })
    const res = await rest.request<TaskBody>('DELETE', `/api/tasks/${b.slice(0, 12)}/snooze`)
    expect(res.status).toBe(200)
    expect(res.body.data.snoozed_until).toBeNull()
    expect(res.body.data.needs_attention).toBe(true)
  })
})
