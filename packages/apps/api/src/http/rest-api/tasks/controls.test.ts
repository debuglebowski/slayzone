/**
 * REST: who controls a task (`slay tasks update --controlled-by`) and what the tasks an
 * orchestrator controls reported (`slay report wait --controlled`).
 * Run with: ELECTRON_RUN_AS_NODE=1 ./node_modules/.bin/electron node_modules/vitest/vitest.mjs run --config packages/shared/test-utils/vitest.harness.config.ts packages/apps/api/src/http/rest-api/tasks/controls.test.ts
 */
import express from 'express'
import { describe, test, expect } from 'vitest'
import { addReport } from '@slayzone/task/server'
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
    expect(notified.at(-1)).toEqual({ taskIds: [leaf] })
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

describe('/api/tasks/:id/controlled/reports', () => {
  test("what the controlled tasks reported after `since`, oldest first, with each task's title", async () => {
    const since = new Date(Date.now() - 1000).toISOString()
    await addReport(
      h.slayDb,
      leaf,
      { type: 'ask', text: 'Ship first?' },
      { type: 'agent', id: null }
    )
    // The orchestrator controls #184 only: the patch's ask is #184's to see.
    const mine = await rest.request<Ok<{ reports: { text: string; taskTitle: string }[] }>>(
      'GET',
      `/api/tasks/${sub}/controlled/reports?since=${encodeURIComponent(since)}`
    )
    expect(mine.body.data.reports).toMatchObject([{ text: 'Ship first?', taskTitle: 'Patch' }])
    const top = await rest.request<Ok<{ reports: unknown[]; now: string }>>(
      'GET',
      `/api/tasks/${orch}/controlled/reports?since=${encodeURIComponent(since)}`
    )
    expect(top.body.data.reports).toEqual([])
    expect(top.body.data.now).toBeTruthy()
  })
})
