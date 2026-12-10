/**
 * The app's side of reports and orchestration (tRPC `reports.*`, `controls.*`): an
 * answer is delivered to the asking agent, a handoff to the chosen one, a delivery
 * failure keeps the report; controls refuse loops and signal changes.
 * Run with: ELECTRON_RUN_AS_NODE=1 ./node_modules/.bin/electron node_modules/vitest/vitest.mjs run --config packages/shared/test-utils/vitest.harness.config.ts packages/domains/task/src/server/reports-router.test.ts
 */
import { beforeEach, describe, expect, it } from 'vitest'
import { createTestHarness } from '../../../../shared/test-utils/ipc-harness.js'
import { reportsRouter, setReportsRouterDeps } from './reports-router'
import { controlsRouter, setControlsRouterDeps } from './controls-router'
import { addReport } from './reports'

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

let delivered: { taskId: string; text: string }[] = []
let changed: string[] = []
let failDelivery = false
beforeEach(() => {
  delivered = []
  changed = []
  failDelivery = false
  setReportsRouterDeps({
    deliver: async (taskId, text) => {
      if (failDelivery) throw new Error('The agent is not running')
      delivered.push({ taskId, text })
    },
    changed: (taskId) => changed.push(taskId)
  })
  setControlsRouterDeps({ changed: (ids) => changed.push(...ids) })
})
const agent = { type: 'agent' as const, id: 'claude-code' }

describe('reports.add', () => {
  it('an answer is stored as the user and delivered to the asking agent', async () => {
    const t = task('Asker')
    const ask = (await addReport(h.slayDb, t, { type: 'ask', text: 'Ship?' }, agent)).report
    const r = await reports.add({ taskId: t, report: { type: 'answer', ref: ask.id, text: 'Yes' } })
    expect(r).toMatchObject({ delivered: true, report: { author: { type: 'user', id: 'u1' } } })
    expect(delivered).toEqual([
      { taskId: t, text: `Answer to your question “Ship?” (ask ${ask.id.slice(0, 8)}): Yes` }
    ])
    expect(changed).toEqual([t])
  })

  it('a delivery that fails keeps the answer and says why', async () => {
    const t = task('Stopped')
    const ask = (await addReport(h.slayDb, t, { type: 'ask', text: 'Q?' }, agent)).report
    failDelivery = true
    const r = await reports.add({ taskId: t, report: { type: 'answer', ref: ask.id, text: 'A' } })
    expect(r).toMatchObject({ delivered: false, deliveryError: 'The agent is not running' })
    expect((await reports.listForTask({ taskId: t })).asks[0].answer?.text).toBe('A')
  })

  it('a second answer is a CONFLICT; a bad report is a BAD_REQUEST', async () => {
    const t = task('Twice')
    const ask = (await addReport(h.slayDb, t, { type: 'ask', text: 'Q?' }, agent)).report
    await reports.add({ taskId: t, report: { type: 'answer', ref: ask.id, text: 'A' } })
    await expect(
      reports.add({ taskId: t, report: { type: 'answer', ref: ask.id, text: 'B' } })
    ).rejects.toMatchObject({ code: 'CONFLICT' })
    await expect(reports.add({ taskId: t, report: { type: 'note' } })).rejects.toMatchObject({
      code: 'BAD_REQUEST'
    })
  })
})

describe('reports.handoff', () => {
  it('hands the ask to another agent with how to answer it; the Inbox shows who has it', async () => {
    const t = task('Worker')
    const helper = task('Helper')
    const ask = (
      await addReport(
        h.slayDb,
        t,
        { type: 'ask', text: 'Which SDK?', context: '26.1 or 26.2' },
        agent
      )
    ).report
    const r = await reports.handoff({ taskId: t, askId: ask.id, toTaskId: helper })
    expect(r.delivered).toBe(true)
    expect(delivered[0].taskId).toBe(helper)
    expect(delivered[0].text).toContain('“Which SDK?” — 26.1 or 26.2')
    expect(delivered[0].text).toContain(`slay report answer "<answer>" --ask ${ask.id} --task ${t}`)
    const open = await reports.asks({ state: 'open' })
    expect(open.find((a) => a.id === ask.id)).toMatchObject({
      handedTo: helper,
      handedToTitle: 'Helper',
      taskTitle: 'Worker'
    })
  })

  it('an answered ask cannot be handed over', async () => {
    const t = task('Done asker')
    const ask = (await addReport(h.slayDb, t, { type: 'ask', text: 'Q?' }, agent)).report
    await addReport(h.slayDb, t, { type: 'answer', ref: ask.id, text: 'A' }, agent)
    await expect(
      reports.handoff({ taskId: t, askId: ask.id, toTaskId: task('Late helper') })
    ).rejects.toMatchObject({ code: 'CONFLICT' })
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

  it("the Inbox names a controlled task's orchestrator until it forwards", async () => {
    const orch = task('The orchestrator')
    const w = task('Controlled worker')
    await controls.set({ taskId: w, controllerId: orch })
    const ask = (await addReport(h.slayDb, w, { type: 'ask', text: 'Held?' }, agent)).report
    const held = (await reports.asks({ state: 'open' })).find((a) => a.id === ask.id)
    expect(held).toMatchObject({
      controllerId: orch,
      controllerTitle: 'The orchestrator',
      forwardedAt: null
    })
    await addReport(h.slayDb, w, { type: 'forward', ref: ask.id }, agent)
    expect(
      (await reports.asks({ state: 'open' })).find((a) => a.id === ask.id)?.forwardedAt
    ).not.toBeNull()
  })
})

describe('reports.message', () => {
  it('delivers what you typed to the task’s agent, as typed', async () => {
    const t = task('Orchestrator')
    await expect(reports.message({ taskId: t, text: 'Status?\nAnd the PR?' })).resolves.toEqual({
      delivered: true
    })
    expect(delivered).toEqual([{ taskId: t, text: 'Status?\nAnd the PR?' }])
  })

  it('a blank message is a BAD_REQUEST and goes nowhere', async () => {
    const t = task('Blank')
    await expect(reports.message({ taskId: t, text: '  \n ' })).rejects.toMatchObject({
      code: 'BAD_REQUEST'
    })
    expect(delivered).toEqual([])
  })

  it('an agent that cannot take it is a CONFLICT with the reason', async () => {
    const t = task('Stopped')
    failDelivery = true
    await expect(reports.message({ taskId: t, text: 'Hi' })).rejects.toMatchObject({
      code: 'CONFLICT',
      message: 'The agent is not running'
    })
  })

  it('an unknown task is NOT_FOUND', async () => {
    await expect(
      reports.message({ taskId: crypto.randomUUID(), text: 'Hi' })
    ).rejects.toMatchObject({ code: 'NOT_FOUND' })
    expect(delivered).toEqual([])
  })
})
