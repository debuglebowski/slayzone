/**
 * REST: GET+POST+DELETE /api/tasks/:id/blockers contract tests.
 * Run with: ELECTRON_RUN_AS_NODE=1 ./node_modules/.bin/electron node_modules/vitest/vitest.mjs run --config packages/shared/test-utils/vitest.harness.config.ts packages/apps/api/src/http/rest-api/tasks/blockers.test.ts
 */
import express from 'express'
import { describe, test, expect, afterAll } from 'vitest'
import { createTestHarness } from '../../../../../../shared/test-utils/ipc-harness.js'
import { mountRestApp } from '../../../../../../shared/test-utils/rest-harness.js'
import { registerTaskBlockersRoutes } from './blockers.js'

const h = await createTestHarness()

const projectId = crypto.randomUUID()
h.db
  .prepare('INSERT INTO projects (id, name, color, path) VALUES (?, ?, ?, ?)')
  .run(projectId, 'Alpha', '#000', '/tmp/alpha')
const insertTask = h.db.prepare('INSERT INTO tasks (id, project_id, title) VALUES (?, ?, ?)')
const a = crypto.randomUUID()
const b = crypto.randomUUID()
const c = crypto.randomUUID()
insertTask.run(a, projectId, 'A')
insertTask.run(b, projectId, 'B')
insertTask.run(c, projectId, 'C')

let notifyCount = 0
const app = express()
app.use(express.json())
registerTaskBlockersRoutes(app, {
  db: h.slayDb,
  notifyRenderer: () => {
    notifyCount++
  }
})
const rest = await mountRestApp(app)

type BlockersResponse = { ok: boolean; data: { id: string }[]; error?: string }

describe('GET/POST/DELETE /api/tasks/:id/blockers', () => {
  test('GET: empty initially', async () => {
    const res = await rest.request<BlockersResponse>('GET', `/api/tasks/${a}/blockers`)
    expect(res.status).toBe(200)
    expect(res.body.data).toEqual([])
  })

  test('POST add: inserts dependency + returns blockers + notifies', async () => {
    notifyCount = 0
    const res = await rest.request<BlockersResponse>('POST', `/api/tasks/${a}/blockers`, {
      add: [b]
    })
    expect(res.status).toBe(200)
    expect(res.body.data.map((t) => t.id)).toEqual([b])
    expect(notifyCount).toBe(1)
    const dep = h.db
      .prepare('SELECT 1 AS x FROM task_dependencies WHERE task_id = ? AND blocks_task_id = ?')
      .get(b, a)
    expect(Boolean(dep)).toBe(true)
  })

  test('POST set: replaces existing blockers', async () => {
    const res = await rest.request<BlockersResponse>('POST', `/api/tasks/${a}/blockers`, {
      set: [c]
    })
    expect(res.status).toBe(200)
    expect(res.body.data.map((t) => t.id)).toEqual([c])
  })

  test('POST add with until: the link waits for that state', async () => {
    const res = await rest.request<{
      ok: boolean
      data: { id: string; wait_state: string | null; met_at: number | null }[]
    }>('POST', `/api/tasks/${c}/blockers`, { add: [b], until: 'agent:stopped' })
    expect(res.status).toBe(200)
    const link = res.body.data.find((t) => t.id === b)!
    expect(JSON.parse(link.wait_state!)).toEqual({ kind: 'agent', agent: 'stopped' })
    expect(link.met_at).toBeNull()
  })

  test('POST 400: an unknown state is refused', async () => {
    const res = await rest.request<BlockersResponse>('POST', `/api/tasks/${c}/blockers`, {
      add: [b],
      until: 'nowhere'
    })
    expect(res.status).toBe(400)
    expect(res.body.error).toMatch(/Unknown state "nowhere"/)
  })

  test('POST match: any is stored on the task; anything else refused', async () => {
    const d = crypto.randomUUID()
    insertTask.run(d, projectId, 'D')
    const res = await rest.request<{ ok: boolean; data: { blocker_match: string | null }[] }>(
      'POST',
      `/api/tasks/${d}/blockers`,
      { add: [a, b], match: 'any' }
    )
    expect(res.status).toBe(200)
    expect(res.body.data.every((x) => x.blocker_match === 'any')).toBe(true)
    const bad = await rest.request<BlockersResponse>('POST', `/api/tasks/${d}/blockers`, {
      add: [c],
      match: 'some'
    })
    expect(bad.status).toBe(400)
  })

  test('blocked by a link: acknowledged; its last link removed: asks for you again', async () => {
    const e = crypto.randomUUID()
    h.db
      .prepare(
        'INSERT INTO tasks (id, project_id, title, needs_attention, acknowledged) VALUES (?, ?, ?, 1, 0)'
      )
      .run(e, projectId, 'E')
    const flags = () =>
      h.db.prepare('SELECT needs_attention, acknowledged FROM tasks WHERE id = ?').get(e)
    await rest.request('POST', `/api/tasks/${e}/blockers`, { add: [a] })
    expect(flags()).toEqual({ needs_attention: 0, acknowledged: 1 })
    await rest.request('DELETE', `/api/tasks/${e}/blockers`, { clear: true })
    expect(flags()).toEqual({ needs_attention: 1, acknowledged: 0 })
  })

  test('POST 400: self-block rejected', async () => {
    const res = await rest.request<BlockersResponse>('POST', `/api/tasks/${a}/blockers`, {
      add: [a]
    })
    expect(res.status).toBe(400)
  })

  test('POST 400: add and set together rejected', async () => {
    const res = await rest.request<BlockersResponse>('POST', `/api/tasks/${a}/blockers`, {
      add: [b],
      set: [c]
    })
    expect(res.status).toBe(400)
  })

  test('POST 404: unknown blocker ref', async () => {
    const res = await rest.request<BlockersResponse>('POST', `/api/tasks/${a}/blockers`, {
      add: ['ffffffff']
    })
    expect(res.status).toBe(404)
  })

  test('DELETE remove: removes one blocker', async () => {
    const res = await rest.request<BlockersResponse>('DELETE', `/api/tasks/${a}/blockers`, {
      remove: [c]
    })
    expect(res.status).toBe(200)
    expect(res.body.data).toEqual([])
  })

  test('DELETE clear: removes all blockers', async () => {
    await rest.request('POST', `/api/tasks/${a}/blockers`, { set: [b, c] })
    const res = await rest.request<BlockersResponse>('DELETE', `/api/tasks/${a}/blockers`, {
      clear: true
    })
    expect(res.status).toBe(200)
    expect(res.body.data).toEqual([])
  })

  test('DELETE 400: neither remove nor clear', async () => {
    const res = await rest.request<BlockersResponse>('DELETE', `/api/tasks/${a}/blockers`, {})
    expect(res.status).toBe(400)
  })

  test('404: unknown task', async () => {
    const res = await rest.request<BlockersResponse>('GET', '/api/tasks/ffffffff/blockers')
    expect(res.status).toBe(404)
  })
})

afterAll(async () => {
  await rest.close()
  h.cleanup()
})
