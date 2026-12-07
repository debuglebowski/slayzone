/**
 * REST: triage — the CLI's create lands in triage when asked (or when the project
 * triages external tasks), and POST /api/tasks/:id/triage (CLI `slay tasks triage`).
 * Run with: ELECTRON_RUN_AS_NODE=1 ./node_modules/.bin/electron node_modules/vitest/vitest.mjs run --config packages/shared/test-utils/vitest.harness.config.ts packages/apps/api/src/http/rest-api/tasks/triage.test.ts
 */
import express from 'express'
import { describe, test, expect, afterAll } from 'vitest'
import { createTestHarness } from '../../../../../../shared/test-utils/ipc-harness.js'
import { mountRestApp } from '../../../../../../shared/test-utils/rest-harness.js'
import { ipcMain } from '../../../../../../shared/test-utils/mock-electron.js'
import { configureTaskRuntimeAdapters } from '@slayzone/task/server'
import { TRIAGE_EXTERNAL_SETTING } from '@slayzone/task-contracts'
import { tmpdir } from 'node:os'
import { registerCreateTaskRoute } from './create.js'
import { registerTriageTaskRoute } from './triage.js'
import { registerListTasksRoute } from './list.js'

const h = await createTestHarness()
configureTaskRuntimeAdapters({ getDataRoot: () => tmpdir() })

const project = (name: string): string => {
  const id = crypto.randomUUID()
  h.db
    .prepare('INSERT INTO projects (id, name, color, path) VALUES (?, ?, ?, ?)')
    .run(id, name, '#000', '/tmp/p')
  return id
}
const plain = project('PLAIN')
const triaging = project('TRIAGING')
h.db
  .prepare('INSERT INTO project_settings (project_id, key, value) VALUES (?, ?, ?)')
  .run(triaging, TRIAGE_EXTERNAL_SETTING, '1')

const app = express()
app.use(express.json())
const deps = { db: h.slayDb, taskBus: ipcMain, notifyRenderer: () => undefined }
registerCreateTaskRoute(app, deps)
registerTriageTaskRoute(app, deps)
registerListTasksRoute(app, deps)
const rest = await mountRestApp(app)
afterAll(async () => {
  await rest.close()
  h.cleanup()
})

type TaskBody = { ok: boolean; data: { id: string; status: string; snoozed_until: string | null } }
const create = (body: Record<string, unknown>) =>
  rest.request<TaskBody>('POST', '/api/tasks', { title: 'From CLI', ...body })
const triage = (id: string, body: Record<string, unknown>) =>
  rest.request<TaskBody & { error?: string }>('POST', `/api/tasks/${id}/triage`, body)

describe('POST /api/tasks: intake', () => {
  test('from the CLI without a status: the default column, unless the project triages', async () => {
    expect((await create({ projectId: plain })).body.data.status).toBe('backlog')
    expect((await create({ projectId: triaging })).body.data.status).toBe('inbox')
  })

  test('`triage: true` lands in triage whatever the project says', async () => {
    expect((await create({ projectId: plain, triage: true })).body.data.status).toBe('inbox')
  })

  test('an explicit status wins', async () => {
    expect((await create({ projectId: triaging, status: 'todo' })).body.data.status).toBe('todo')
  })
})

describe('POST /api/tasks/:id/triage', () => {
  const inTriage = async (): Promise<string> =>
    (await create({ projectId: plain, triage: true })).body.data.id

  test('accept (by id prefix)', async () => {
    const id = await inTriage()
    const res = await triage(id.slice(0, 12), { action: 'accept' })
    expect(res.status).toBe(200)
    expect(res.body.data.status).toBe('backlog')
  })

  test('decline with a reason', async () => {
    const id = await inTriage()
    const res = await triage(id, { action: 'decline', reason: 'Not ours' })
    expect(res.status).toBe(200)
    expect(res.body.data.status).toBe('canceled')
  })

  test('duplicate: the original by id prefix', async () => {
    const original = (await create({ projectId: plain, status: 'todo' })).body.data.id
    const id = await inTriage()
    const res = await triage(id, { action: 'duplicate', duplicateOf: original.slice(0, 12) })
    expect(res.status).toBe(200)
    expect(res.body.data.status).toBe('canceled')
  })

  test('snooze', async () => {
    const id = await inTriage()
    const until = '2099-03-04T05:06:07.000Z'
    const res = await triage(id, { action: 'snooze', until })
    expect(res.status).toBe(200)
    expect(res.body.data.snoozed_until).toBe(until)
  })

  test('400: not in triage, or an unknown action', async () => {
    const id = (await create({ projectId: plain, status: 'todo' })).body.data.id
    expect((await triage(id, { action: 'accept' })).status).toBe(400)
    expect((await triage(await inTriage(), { action: 'promote' })).status).toBe(400)
  })

  test('404: no such task', async () => {
    expect((await triage('zzzzzzzz', { action: 'accept' })).status).toBe(404)
  })
})

describe('GET /api/tasks?triage=1 (slay tasks triage list)', () => {
  test('triage tasks of every project, newest first, snoozed left out', async () => {
    const listProject = project('LISTED')
    const ids: string[] = []
    for (const title of ['first', 'second', 'third']) {
      ids.push((await create({ projectId: listProject, title, triage: true })).body.data.id)
    }
    h.db.prepare('UPDATE tasks SET created_at = ? WHERE id = ?').run('2026-01-01 00:00:00', ids[0])
    h.db.prepare('UPDATE tasks SET created_at = ? WHERE id = ?').run('2026-01-03 00:00:00', ids[1])
    h.db
      .prepare(
        "UPDATE tasks SET created_at = ?, snoozed_until = '2099-01-01T00:00:00Z' WHERE id = ?"
      )
      .run('2026-01-02 00:00:00', ids[2])
    await create({ projectId: listProject, title: 'planned', status: 'todo' })
    const res = await rest.request<{ ok: boolean; data: { title: string }[] }>(
      'GET',
      '/api/tasks?triage=1&project=LISTED'
    )
    expect(res.status).toBe(200)
    expect(res.body.data.map((t) => t.title)).toEqual(['second', 'first'])
  })
})
