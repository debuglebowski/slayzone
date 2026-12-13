import { afterAll, expect, test } from 'vitest'
import { createTestHarness } from '../../../../shared/test-utils/ipc-harness.js'
import { createAutomation, getAutomation, listAutomationRuns } from './automations-store'
import { AutomationEngine } from './engine'
import type { ActionConfig, TriggerConfig } from '../shared'

const h = await createTestHarness()
afterAll(() => h.cleanup())

function fixture() {
  const projectId = crypto.randomUUID()
  const taskId = crypto.randomUUID()
  h.db
    .prepare('INSERT INTO projects (id, name, color) VALUES (?, ?, ?)')
    .run(projectId, 'Repeat', '#000')
  h.db
    .prepare(
      "INSERT INTO tasks (id, project_id, title, status, created_at) VALUES (?, ?, 'Original', 'done', '2026-01-01 09:00:00')"
    )
    .run(taskId, projectId)
  return { projectId, taskId }
}

const daily: TriggerConfig = {
  type: 'recurring',
  params: { mode: 'calendar', every: 1, unit: 'day', time: '09:00', weekday: 0 }
}
const due = new Date(2026, 0, 3, 10)
const createAction: ActionConfig = {
  type: 'create_task',
  params: { title: 'Snapshot', priority: 2, tagIds: [] }
}

async function seed(
  projectId: string,
  taskId: string | null,
  actions: ActionConfig[],
  trigger = daily
) {
  const rule = await createAutomation(h.slayDb, {
    project_id: projectId,
    task_id: taskId,
    name: 'Recurring',
    trigger_config: trigger,
    actions
  })
  h.db
    .prepare('UPDATE automations SET recurrence_since = ? WHERE id = ?')
    .run(new Date(2026, 0, 1, 10).toISOString(), rule.id)
  return rule
}

test('runs a linked status action without a computer and coalesces duplicate or missed ticks', async () => {
  const { projectId, taskId } = fixture()
  const rule = await seed(projectId, taskId, [
    { type: 'set_task_status', params: { status: 'todo' } }
  ])
  const engine = new AutomationEngine(h.slayDb, () => undefined)
  await Promise.all([engine.tickRecurring(due), engine.tickRecurring(due)])
  await new AutomationEngine(h.slayDb, () => undefined).tickRecurring(due)
  expect(h.db.prepare('SELECT status, due_date FROM tasks WHERE id = ?').get(taskId)).toMatchObject(
    { status: 'todo', due_date: null }
  )
  expect(await listAutomationRuns(h.slayDb, rule.id)).toMatchObject([{ status: 'success' }])
})

test('creates a fresh task from saved defaults and skips the next run while it is open', async () => {
  const { projectId, taskId } = fixture()
  const tagId = crypto.randomUUID()
  h.db
    .prepare("INSERT INTO tags (id, project_id, name, color) VALUES (?, ?, 'weekly', '#000')")
    .run(tagId, projectId)
  const rule = await seed(projectId, taskId, [
    { ...createAction, params: { ...createAction.params, tagIds: [tagId] } }
  ])
  const engine = new AutomationEngine(h.slayDb, () => undefined)
  await engine.tickRecurring(due)
  await engine.tickRecurring(new Date(2026, 0, 4, 10))
  const tasks = h.db
    .prepare(
      'SELECT id, title, status, priority, due_date FROM tasks WHERE created_by_automation_id = ?'
    )
    .all(rule.id) as { id: string }[]
  expect(tasks).toMatchObject([
    { title: 'Snapshot', status: 'todo', priority: 2, due_date: '2026-01-03' }
  ])
  expect(h.db.prepare('SELECT tag_id FROM task_tags WHERE task_id = ?').get(tasks[0]!.id)).toEqual({
    tag_id: tagId
  })
  expect((await listAutomationRuns(h.slayDb, rule.id)).map((run) => run.status).sort()).toEqual([
    'skipped',
    'success'
  ])
})

test('completion timing consumes the completion once and waits while the occurrence is open', async () => {
  const { projectId, taskId } = fixture()
  const rule = await seed(projectId, taskId, [createAction], {
    type: 'recurring',
    params: { mode: 'completion', every: 2, unit: 'day' }
  })
  const engine = new AutomationEngine(h.slayDb, () => undefined)
  await engine.tickRecurring(new Date('2026-01-03T08:59:00Z'))
  expect((await getAutomation(h.slayDb, rule.id))?.run_count).toBe(0)
  await engine.tickRecurring(new Date('2026-01-03T09:00:00Z'))
  await engine.tickRecurring(new Date('2026-01-10T09:00:00Z'))
  expect((await getAutomation(h.slayDb, rule.id))?.run_count).toBe(1)
})

test('a linked rule cannot use a task from another project', async () => {
  const { projectId } = fixture()
  const { taskId } = fixture()
  await expect(seed(projectId, taskId, [createAction])).rejects.toThrow(
    'active task in this project'
  )
})

test('applies the status condition to the linked task at the scheduled time', async () => {
  const { projectId, taskId } = fixture()
  h.db.prepare("UPDATE tasks SET status = 'in_progress' WHERE id = ?").run(taskId)
  const rule = await createAutomation(h.slayDb, {
    project_id: projectId,
    task_id: taskId,
    name: 'Only after Done',
    trigger_config: daily,
    conditions: [
      { type: 'task_property', params: { field: 'status', operator: 'in', value: ['done'] } }
    ],
    actions: [{ type: 'set_task_status', params: { status: 'todo' } }]
  })
  h.db
    .prepare('UPDATE automations SET recurrence_since = ? WHERE id = ?')
    .run(new Date(2026, 0, 1, 10).toISOString(), rule.id)
  await new AutomationEngine(h.slayDb, () => undefined).tickRecurring(due)
  expect(h.db.prepare('SELECT status FROM tasks WHERE id = ?').get(taskId)).toEqual({
    status: 'in_progress'
  })
  expect(await listAutomationRuns(h.slayDb, rule.id)).toMatchObject([{ status: 'skipped' }])
})

test('a scheduled status action respects current task access', async () => {
  const { projectId, taskId } = fixture()
  const rule = await seed(projectId, taskId, [
    { type: 'set_task_status', params: { status: 'todo' } }
  ])
  await new AutomationEngine(h.slayDb, () => undefined, {
    canEditTask: async (_projectId, id) => id !== taskId
  }).tickRecurring(due)
  expect(h.db.prepare('SELECT status FROM tasks WHERE id = ?').get(taskId)).toEqual({
    status: 'done'
  })
  expect(await listAutomationRuns(h.slayDb, rule.id)).toMatchObject([
    { status: 'skipped', error: 'Task is unavailable' }
  ])
})
