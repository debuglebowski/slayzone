/**
 * REST: `estimate` on POST /api/tasks and PATCH /api/tasks/:id (`slay tasks
 * create|update --estimate`). Checked against the task's project scale
 * (projects-contracts estimates.ts): a t-shirt size is accepted by name, a value
 * off the scale or on a project with estimates off is a 400, null clears.
 * Run with: ./node_modules/.bin/vitest run --config packages/shared/test-utils/vitest.harness.config.ts packages/apps/api/src/http/rest-api/tasks/estimate.test.ts
 */
import express from 'express'
import { afterAll, describe, expect, test } from 'vitest'
import { tmpdir } from 'node:os'
import { createTestHarness } from '../../../../../../shared/test-utils/ipc-harness.js'
import { mountRestApp } from '../../../../../../shared/test-utils/rest-harness.js'
import { ipcMain } from '../../../../../../shared/test-utils/mock-electron.js'
import { configureTaskRuntimeAdapters } from '@slayzone/task/server'
import { registerCreateTaskRoute } from './create.js'
import { registerUpdateTaskRoute } from './update.js'

const h = await createTestHarness()
configureTaskRuntimeAdapters({ getDataRoot: () => tmpdir() })

function seedProject(name: string, scale: string | null): string {
  const id = crypto.randomUUID()
  h.db
    .prepare('INSERT INTO projects (id, name, color, path, estimate_scale) VALUES (?, ?, ?, ?, ?)')
    .run(id, name, '#000', '/tmp/p', scale)
  return id
}
const tshirt = seedProject('TSHIRTPROJ', 'tshirt')
const fib = seedProject('FIBPROJ', 'fibonacci')
const off = seedProject('OFFPROJ', null)

const app = express()
app.use(express.json())
const deps = { db: h.slayDb, taskBus: ipcMain, notifyRenderer: () => {} }
registerCreateTaskRoute(app, deps)
registerUpdateTaskRoute(app, deps)
const rest = await mountRestApp(app)

type Res = { ok: boolean; data: { id: string; estimate: number | null }; error: string }
const create = (body: Record<string, unknown>) =>
  rest.request<Res>('POST', '/api/tasks', { title: 'T', ...body })
const patch = (id: string, body: Record<string, unknown>) =>
  rest.request<Res>('PATCH', `/api/tasks/${id}`, body)

describe('POST /api/tasks estimate', () => {
  test('a size by name on a t-shirt project', async () => {
    const res = await create({ project: tshirt, estimate: 'M' })
    expect(res.status).toBe(200)
    expect(res.body.data.estimate).toBe(3)
  })

  test('a number on the scale', async () => {
    const res = await create({ project: fib, estimate: 8 })
    expect(res.body.data.estimate).toBe(8)
  })

  test('400 off the scale, naming it', async () => {
    const res = await create({ project: fib, estimate: '4' })
    expect(res.status).toBe(400)
    expect(res.body.error).toContain('1, 2, 3, 5, 8')
  })

  test('400 on a project with estimates off', async () => {
    const res = await create({ project: off, estimate: 2 })
    expect(res.status).toBe(400)
    expect(res.body.error).toMatch(/Estimates are off/)
  })
})

describe('PATCH /api/tasks/:id estimate', () => {
  test('sets, then null clears', async () => {
    const { body } = await create({ project: fib })
    expect((await patch(body.data.id, { estimate: '5' })).body.data.estimate).toBe(5)
    expect((await patch(body.data.id, { estimate: null })).body.data.estimate).toBeNull()
  })

  test('400 off the scale; the row is unchanged', async () => {
    const { body } = await create({ project: fib, estimate: 3 })
    const res = await patch(body.data.id, { estimate: 'XL' })
    expect(res.status).toBe(400)
    const row = h.db.prepare('SELECT estimate FROM tasks WHERE id = ?').get(body.data.id) as {
      estimate: number
    }
    expect(row.estimate).toBe(3)
  })

  test('with a project move, the target project scale decides', async () => {
    const { body } = await create({ project: fib })
    const res = await patch(body.data.id, { project: 'TSHIRTPROJ', estimate: 'L' })
    expect(res.status).toBe(200)
    expect(res.body.data.estimate).toBe(5)
  })
})

afterAll(async () => {
  await rest.close()
  h.cleanup()
})
