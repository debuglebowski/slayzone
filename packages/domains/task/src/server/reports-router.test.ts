/**
 * The app's side of reports and orchestration (tRPC `reports.*`, `controls.*`): the user
 * adds notes only; `asks` / `handoff` stay for older apps (none / refused); controls
 * refuse loops and signal changes; a message reaches the task's agent.
 * Run with: ELECTRON_RUN_AS_NODE=1 ./node_modules/.bin/electron node_modules/vitest/vitest.mjs run --config packages/shared/test-utils/vitest.harness.config.ts packages/domains/task/src/server/reports-router.test.ts
 */
import { beforeEach, describe, expect, it } from 'vitest'
import { createTestHarness } from '../../../../shared/test-utils/ipc-harness.js'
import { reportsRouter, setReportsRouterDeps } from './reports-router'
import { controlsRouter, setControlsRouterDeps } from './controls-router'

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
const ctx = { db: h.slayDb, principal: { userId: 'u1', role: 'owner', scopes: ['full'] } } as never
const reports = reportsRouter.createCaller(ctx)
const controls = controlsRouter.createCaller(ctx)

let changed: string[] = []
beforeEach(() => {
  changed = []
  setReportsRouterDeps({
    changed: (taskId) => changed.push(taskId)
  })
  setControlsRouterDeps({ changed: (ids) => changed.push(...ids) })
})
describe('reports.add', () => {
  it('a note is stored as the user and signals the task', async () => {
    const t = task('Noted')
    const r = await reports.add({ taskId: t, report: { type: 'note', text: 'Looks good' } })
    expect(r).toMatchObject({
      delivered: false,
      report: { type: 'note', text: 'Looks good', author: { type: 'user', id: 'u1' } }
    })
    expect(changed).toEqual([t])
    expect((await reports.listForTask({ taskId: t })).headline?.text).toBe('Looks good')
  })

  it('anything but a note is a BAD_REQUEST naming the replacement; nothing is stored', async () => {
    const t = task('Refused')
    await expect(
      reports.add({ taskId: t, report: { type: 'answer', text: 'Yes' } })
    ).rejects.toMatchObject({
      code: 'BAD_REQUEST',
      message: expect.stringMatching(/slay agent send/)
    })
    await expect(reports.add({ taskId: t, report: { type: 'note' } })).rejects.toMatchObject({
      code: 'BAD_REQUEST'
    })
    expect((await reports.listForTask({ taskId: t })).reports).toEqual([])
    expect(changed).toEqual([])
  })
})

describe('asks (removed; kept for older apps)', () => {
  it('reports.asks is always empty; reports.handoff refuses', async () => {
    expect(await reports.asks({ state: 'open' })).toEqual([])
    expect(await reports.asks({ state: 'answered' })).toEqual([])
    await expect(
      reports.handoff({ taskId: task('W'), askId: 'a1', toTaskId: task('H') })
    ).rejects.toMatchObject({
      code: 'BAD_REQUEST',
      message: expect.stringMatching(/Asks were removed/)
    })
  })
})

describe('controls', () => {
  it('set, list, refuse a loop, clear; each change signals the task', async () => {
    const orch = task('Orch')
    const sub = task('Sub')
    expect(await controls.set({ taskId: sub, controllerId: orch })).toEqual({
      taskId: sub,
      controllerId: orch
    })
    expect(await controls.list()).toContainEqual({ taskId: sub, controllerId: orch })
    expect(changed).toEqual([sub])
    await expect(controls.set({ taskId: orch, controllerId: sub })).rejects.toMatchObject({
      code: 'CONFLICT'
    })
    expect(await controls.set({ taskId: sub, controllerId: null })).toBeNull()
    expect((await controls.list()).some((c) => c.taskId === sub)).toBe(false)
  })
})
