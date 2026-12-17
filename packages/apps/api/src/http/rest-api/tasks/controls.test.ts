/**
 * REST: who controls a task (`slay tasks update --controlled-by`). What an orchestrator
 * waits for is `/api/agent/:id/controlled/wait` (agent/agent.test.ts).
 * Run with: ELECTRON_RUN_AS_NODE=1 ./node_modules/.bin/electron node_modules/vitest/vitest.mjs run --config packages/shared/test-utils/vitest.harness.config.ts packages/apps/api/src/http/rest-api/tasks/controls.test.ts
 */
import express from 'express'
import { describe, test, expect } from 'vitest'
import { createTestHarness } from '../../../../../../shared/test-utils/ipc-harness.js'
import { mountRestApp } from '../../../../../../shared/test-utils/rest-harness.js'
import { registerTaskControlRoutes } from './controls.js'

const h = await createTestHarness()
const projectId = crypto.randomUUID()
h.db
  .prepare('INSERT INTO projects (id, name, color, path) VALUES (?, ?, ?, ?)')
  .run(projectId, 'Alpha', '#000', '/tmp/alpha')
const task = (title: string): string => {
  const id = crypto.randomUUID()
  h.db
    .prepare(
      'INSERT INTO tasks (id, project_id, title, status, priority, "order") VALUES (?, ?, ?, ?, ?, ?)'
    )
    .run(id, projectId, title, 'in_progress', 3, 0)
  return id
}
const orch = task('Orchestrator')
const sub = task('#184 Sub-orchestrator')
const leaf = task('Patch')

const notified: unknown[] = []
const app = express()
app.use(express.json())
registerTaskControlRoutes(app, {
  db: h.slayDb,
  notifyRenderer: (c: unknown) => notified.push(c)
} as never)
const rest = await mountRestApp(app)
type Ok<T> = { ok: boolean; data: T; error?: string }
const put = (id: string, controllerId: string | null) =>
  rest.request<Ok<{ controllerId: string | null }>>('PUT', `/api/tasks/${id}/controller`, {
    controllerId
  })

describe('/api/tasks/:id/controller', () => {
  test('a chain: orchestrator → #184 → patch (prefixes resolve)', async () => {
    expect((await put(sub, orch.slice(0, 8))).body.data.controllerId).toBe(orch)
    expect((await put(leaf, sub)).status).toBe(200)
    expect(notified.at(-1)).toEqual({ taskIds: [leaf], kinds: ['controls'] })
    const got = await rest.request<Ok<{ controllerId: string; controls: string[] }>>(
      'GET',
      `/api/tasks/${sub}/controller`
    )
    expect(got.body.data).toEqual({ controllerId: orch, controls: [leaf] })
  })

  test('loops and self-control are refused', async () => {
    expect((await put(orch, leaf)).status).toBe(409)
    expect((await put(orch, orch)).status).toBe(409)
    expect((await put(orch, 'ffffffff-nope')).status).toBe(404)
  })

  test('null clears', async () => {
    const t = task('Loose')
    await put(t, orch)
    expect((await put(t, null)).body.data.controllerId).toBeNull()
  })
})

test('the removed /controlled/reports long-poll is gone', async () => {
  expect((await rest.request('GET', `/api/tasks/${orch}/controlled/reports`)).status).toBe(404)
})
