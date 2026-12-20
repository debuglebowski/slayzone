/**
 * Task automation integration tests: `createTaskAutomation` auto-moves tasks on their
 * agents' state changes, as their project's config says. "When Agent starts working"
 * moves only on a real turn (`realTurn`, the hub's own gate: user input, or an agent that
 * reports only real turns), from the columns "Move from" names.
 * Run with: vitest (packages/shared/test-utils/vitest.harness.config.ts).
 */
import { afterAll, describe, expect, test } from 'vitest'
import { createTestHarness } from '../../../../shared/test-utils/ipc-harness.js'
import { createTaskAutomation } from './task-automation.js'

const h = await createTestHarness()

function seedProject(
  config: {
    on_terminal_active: string | null
    on_terminal_idle: string | null
    move_from?: string[] | null
  } | null
): string {
  const id = crypto.randomUUID()
  const columns = JSON.stringify([
    { id: 'todo', label: 'Todo', color: 'blue', position: 0, category: 'unstarted' },
    { id: 'in_progress', label: 'In Progress', color: 'yellow', position: 1, category: 'started' },
    { id: 'review', label: 'Review', color: 'purple', position: 2, category: 'started' },
    { id: 'done', label: 'Done', color: 'green', position: 3, category: 'completed' }
  ])
  h.db
    .prepare(
      'INSERT INTO projects (id, name, color, path, columns_config, task_automation_config) VALUES (?, ?, ?, ?, ?, ?)'
    )
    .run(
      id,
      `Proj-${id.slice(0, 6)}`,
      '#ff0000',
      '/tmp/test',
      columns,
      config ? JSON.stringify(config) : null
    )
  return id
}

function seedTask(projectId: string, status = 'todo'): string {
  const id = crypto.randomUUID()
  h.db
    .prepare(
      'INSERT INTO tasks (id, project_id, title, status, priority, "order") VALUES (?, ?, ?, ?, 3, 0)'
    )
    .run(id, projectId, `Task-${id.slice(0, 6)}`, status)
  return id
}

function getStatus(taskId: string): string {
  const row = h.db.prepare('SELECT status FROM tasks WHERE id = ?').get(taskId) as {
    status: string
  }
  return row.status
}

// The hub's task update, as injected: records each move and writes it.
let notifyCalls = 0
let lastChange: { taskId: string; status: string } | undefined
function resetNotify(): void {
  notifyCalls = 0
  lastChange = undefined
}
async function setStatus(taskId: string, status: string): Promise<void> {
  notifyCalls++
  lastChange = { taskId, status }
  h.db.prepare('UPDATE tasks SET status = ? WHERE id = ?').run(status, taskId)
}

const auto = createTaskAutomation({ db: h.slayDb, setStatus })
/** A state change; a real turn unless said otherwise. */
const change = (sessionId: string, newState: string, oldState: string, realTurn = true) =>
  auto.onStateChange(sessionId, newState, oldState, realTurn)

describe('task automation: state change triggers', () => {
  test('running triggers on_terminal_active status change', async () => {
    resetNotify()
    const projId = seedProject({ on_terminal_active: 'in_progress', on_terminal_idle: null })
    const taskId = seedTask(projId, 'todo')
    await change(`${taskId}:0`, 'running', 'idle')
    expect(getStatus(taskId)).toBe('in_progress')
    expect(notifyCalls).toBe(1)
    // Through the hub's one task update.
    expect(lastChange).toEqual({ taskId, status: 'in_progress' })
  })

  test('running->idle triggers on_terminal_idle', async () => {
    resetNotify()
    const projId = seedProject({ on_terminal_active: null, on_terminal_idle: 'review' })
    const taskId = seedTask(projId, 'in_progress')
    await change(`${taskId}:0`, 'idle', 'running')
    expect(getStatus(taskId)).toBe('review')
    expect(notifyCalls).toBe(1)
  })

  test('both configs work in sequence (active then idle)', async () => {
    resetNotify()
    const projId = seedProject({ on_terminal_active: 'in_progress', on_terminal_idle: 'review' })
    const taskId = seedTask(projId, 'todo')
    await change(`${taskId}:0`, 'running', 'idle')
    expect(getStatus(taskId)).toBe('in_progress')
    await change(`${taskId}:0`, 'idle', 'running')
    expect(getStatus(taskId)).toBe('review')
    expect(notifyCalls).toBe(2)
  })
})

describe('task automation: non-triggering state changes', () => {
  test('starting->idle does NOT trigger on_terminal_idle', async () => {
    resetNotify()
    const projId = seedProject({ on_terminal_active: 'in_progress', on_terminal_idle: 'review' })
    const taskId = seedTask(projId, 'todo')
    await change(`${taskId}:0`, 'idle', 'starting')
    expect(getStatus(taskId)).toBe('todo')
    expect(notifyCalls).toBe(0)
  })

  test('running->error does NOT trigger anything', async () => {
    resetNotify()
    const projId = seedProject({ on_terminal_active: 'in_progress', on_terminal_idle: 'review' })
    const taskId = seedTask(projId, 'in_progress')
    await change(`${taskId}:0`, 'error', 'running')
    expect(getStatus(taskId)).toBe('in_progress')
    expect(notifyCalls).toBe(0)
  })

  test('running->dead does NOT trigger anything', async () => {
    resetNotify()
    const projId = seedProject({ on_terminal_active: 'in_progress', on_terminal_idle: 'review' })
    const taskId = seedTask(projId, 'in_progress')
    await change(`${taskId}:0`, 'dead', 'running')
    expect(getStatus(taskId)).toBe('in_progress')
    expect(notifyCalls).toBe(0)
  })

  test('idle->running DOES trigger on_terminal_active', async () => {
    resetNotify()
    const projId = seedProject({ on_terminal_active: 'in_progress', on_terminal_idle: null })
    const taskId = seedTask(projId, 'todo')
    await change(`${taskId}:0`, 'running', 'idle')
    expect(getStatus(taskId)).toBe('in_progress')
  })

  test('starting->running triggers on_terminal_active', async () => {
    resetNotify()
    const projId = seedProject({ on_terminal_active: 'in_progress', on_terminal_idle: null })
    const taskId = seedTask(projId, 'todo')
    await change(`${taskId}:0`, 'running', 'starting')
    expect(getStatus(taskId)).toBe('in_progress')
  })

  test('error->idle does NOT trigger on_terminal_idle', async () => {
    resetNotify()
    const projId = seedProject({ on_terminal_active: null, on_terminal_idle: 'review' })
    const taskId = seedTask(projId, 'in_progress')
    await change(`${taskId}:0`, 'idle', 'error')
    expect(getStatus(taskId)).toBe('in_progress')
    expect(notifyCalls).toBe(0)
  })

  test('idle->dead does NOT trigger anything', async () => {
    resetNotify()
    const projId = seedProject({ on_terminal_active: 'in_progress', on_terminal_idle: 'review' })
    const taskId = seedTask(projId, 'todo')
    await change(`${taskId}:0`, 'dead', 'idle')
    expect(getStatus(taskId)).toBe('todo')
    expect(notifyCalls).toBe(0)
  })
})

describe('task automation: no-op cases', () => {
  test('task already in target status is no-op', async () => {
    resetNotify()
    const projId = seedProject({ on_terminal_active: 'in_progress', on_terminal_idle: null })
    const taskId = seedTask(projId, 'in_progress')
    await change(`${taskId}:0`, 'running', 'idle')
    expect(getStatus(taskId)).toBe('in_progress')
    expect(notifyCalls).toBe(0)
  })

  test('project with no automation config does nothing', async () => {
    resetNotify()
    const projId = seedProject(null)
    const taskId = seedTask(projId, 'todo')
    await change(`${taskId}:0`, 'running', 'idle')
    expect(getStatus(taskId)).toBe('todo')
    expect(notifyCalls).toBe(0)
  })

  test('config field is null for relevant trigger does nothing', async () => {
    resetNotify()
    const projId = seedProject({ on_terminal_active: null, on_terminal_idle: 'review' })
    const taskId = seedTask(projId, 'todo')
    await change(`${taskId}:0`, 'running', 'idle')
    expect(getStatus(taskId)).toBe('todo')
    expect(notifyCalls).toBe(0)
  })

  test('task not found does not throw', async () => {
    resetNotify()
    seedProject({ on_terminal_active: 'in_progress', on_terminal_idle: null })
    await change('nonexistent-task:0', 'running', 'idle')
    expect(notifyCalls).toBe(0)
  })

  test('project not found does not throw', async () => {
    resetNotify()
    h.db.pragma('foreign_keys = OFF')
    const taskId = crypto.randomUUID()
    h.db
      .prepare(
        'INSERT INTO tasks (id, project_id, title, status, priority, "order") VALUES (?, ?, ?, ?, 3, 0)'
      )
      .run(taskId, 'nonexistent-project', 'Orphan', 'todo')
    h.db.pragma('foreign_keys = ON')
    await change(`${taskId}:0`, 'running', 'idle')
    expect(getStatus(taskId)).toBe('todo')
    expect(notifyCalls).toBe(0)
  })
})

describe('task automation: sessionId parsing', () => {
  test('extracts taskId from taskId:suffix format', async () => {
    resetNotify()
    const projId = seedProject({ on_terminal_active: 'in_progress', on_terminal_idle: null })
    const taskId = seedTask(projId, 'todo')
    await change(`${taskId}:0`, 'running', 'idle')
    expect(getStatus(taskId)).toBe('in_progress')
  })

  test('handles bare taskId (no colon)', async () => {
    resetNotify()
    const projId = seedProject({ on_terminal_active: 'in_progress', on_terminal_idle: null })
    const taskId = seedTask(projId, 'todo')
    await change(taskId, 'running', 'idle')
    expect(getStatus(taskId)).toBe('in_progress')
  })

  test('handles sessionId with multiple colons', async () => {
    resetNotify()
    const projId = seedProject({ on_terminal_active: 'in_progress', on_terminal_idle: null })
    const taskId = seedTask(projId, 'todo')
    await change(`${taskId}:sub:extra`, 'running', 'idle')
    expect(getStatus(taskId)).toBe('in_progress')
  })
})

describe('task automation: edge cases', () => {
  test('malformed JSON in config does not throw', async () => {
    resetNotify()
    const projId = crypto.randomUUID()
    h.db
      .prepare(
        'INSERT INTO projects (id, name, color, path, task_automation_config) VALUES (?, ?, ?, ?, ?)'
      )
      .run(projId, 'BadJSON', '#ff0000', '/tmp/bad', '{not valid json')
    const taskId = seedTask(projId, 'todo')
    await change(`${taskId}:0`, 'running', 'idle')
    expect(getStatus(taskId)).toBe('todo')
    expect(notifyCalls).toBe(0)
  })

  test('second terminal for same task already at target status is no-op', async () => {
    resetNotify()
    const projId = seedProject({ on_terminal_active: 'in_progress', on_terminal_idle: null })
    const taskId = seedTask(projId, 'todo')
    await change(`${taskId}:0`, 'running', 'idle')
    expect(getStatus(taskId)).toBe('in_progress')
    expect(notifyCalls).toBe(1)
    await change(`${taskId}:1`, 'running', 'idle')
    expect(getStatus(taskId)).toBe('in_progress')
    expect(notifyCalls).toBe(1)
  })

  test('task in completed status is NOT un-completed by automation', async () => {
    resetNotify()
    const projId = seedProject({ on_terminal_active: 'in_progress', on_terminal_idle: null })
    const taskId = seedTask(projId, 'done')
    await change(`${taskId}:0`, 'running', 'idle')
    expect(getStatus(taskId)).toBe('done')
    expect(notifyCalls).toBe(0)
  })

  test('task in canceled status is NOT un-canceled by automation', async () => {
    resetNotify()
    const projId = crypto.randomUUID()
    const columns = JSON.stringify([
      { id: 'todo', label: 'Todo', color: 'blue', position: 0, category: 'unstarted' },
      {
        id: 'in_progress',
        label: 'In Progress',
        color: 'yellow',
        position: 1,
        category: 'started'
      },
      { id: 'done', label: 'Done', color: 'green', position: 2, category: 'completed' },
      { id: 'canceled', label: 'Canceled', color: 'slate', position: 3, category: 'canceled' }
    ])
    h.db
      .prepare(
        'INSERT INTO projects (id, name, color, path, columns_config, task_automation_config) VALUES (?, ?, ?, ?, ?, ?)'
      )
      .run(
        projId,
        `Proj-${projId.slice(0, 6)}`,
        '#ff0000',
        '/tmp/test',
        columns,
        JSON.stringify({ on_terminal_active: 'in_progress', on_terminal_idle: null })
      )
    const taskId = seedTask(projId, 'canceled')
    await change(`${taskId}:0`, 'running', 'idle')
    expect(getStatus(taskId)).toBe('canceled')
    expect(notifyCalls).toBe(0)
  })
})

describe('"When Agent starts working": a real turn, from the "Move from" columns', () => {
  const cfg = { on_terminal_active: 'in_progress', on_terminal_idle: null }

  test('no real turn (a spawn or resume settle, opening the task): no move', async () => {
    resetNotify()
    const taskId = seedTask(seedProject(cfg), 'todo')
    await change(`${taskId}:${taskId}`, 'running', 'starting', false)
    await change(`${taskId}:${taskId}`, 'idle', 'running', false)
    expect(getStatus(taskId)).toBe('todo')
    expect(notifyCalls).toBe(0)
  })

  test('a turn whose start came before its input mark (a chat\'s first message): moved at its end', async () => {
    resetNotify()
    const taskId = seedTask(seedProject(cfg), 'todo')
    const sid = `${taskId}:${taskId}`
    await change(sid, 'running', 'idle', false)
    expect(getStatus(taskId)).toBe('todo')
    await change(sid, 'idle', 'running', true)
    expect(getStatus(taskId)).toBe('in_progress')
  })

  test('a turn whose start moved it: its end leaves where the user put it since', async () => {
    resetNotify()
    const taskId = seedTask(seedProject(cfg), 'todo')
    const sid = `${taskId}:${taskId}`
    await change(sid, 'running', 'idle')
    expect(getStatus(taskId)).toBe('in_progress')
    h.db.prepare("UPDATE tasks SET status = 'todo' WHERE id = ?").run(taskId)
    await change(sid, 'idle', 'running')
    expect(getStatus(taskId)).toBe('todo')
  })

  test('the late move never overrides "When Agent becomes idle"', async () => {
    resetNotify()
    const projId = seedProject({ on_terminal_active: 'in_progress', on_terminal_idle: 'review' })
    const taskId = seedTask(projId, 'review')
    const sid = `${taskId}:${taskId}`
    await change(sid, 'running', 'idle', false)
    await change(sid, 'idle', 'running', true)
    expect(getStatus(taskId)).toBe('review')
  })

  test('Review moves back to In progress; Triage and Backlog too (default columns)', async () => {
    resetNotify()
    const projId = crypto.randomUUID()
    h.db
      .prepare(
        'INSERT INTO projects (id, name, color, path, task_automation_config) VALUES (?, ?, ?, ?, ?)'
      )
      .run(projId, 'Defaults', '#000', '/tmp/d', JSON.stringify(cfg))
    for (const from of ['review', 'inbox', 'backlog']) {
      const taskId = seedTask(projId, from)
      await change(taskId, 'running', 'idle')
      expect(getStatus(taskId), from).toBe('in_progress')
    }
  })

  test('"Move from" leaves a column out', async () => {
    resetNotify()
    const projId = seedProject({ ...cfg, move_from: ['todo'] })
    const review = seedTask(projId, 'review')
    const todo = seedTask(projId, 'todo')
    await change(review, 'running', 'idle')
    await change(todo, 'running', 'idle')
    expect(getStatus(review)).toBe('review')
    expect(getStatus(todo)).toBe('in_progress')
  })
})

afterAll(() => h.cleanup())
