/**
 * Triage on the hub: where a new task lands (`createTaskOp`'s intake) and the four
 * triage actions (`triageTaskOp`): accept, decline, mark duplicate, snooze.
 * Run with: vitest (packages/shared/test-utils/vitest.harness.config.ts).
 */
import crypto from 'node:crypto'
import { afterAll, describe, expect, test } from 'vitest'
import { TRIAGE_EXTERNAL_SETTING } from '@slayzone/task-contracts'
import { createTestHarness } from '../../../../../shared/test-utils/ipc-harness.js'
import { createTaskOp } from './create.js'
import { triageTaskOp } from './triage.js'
import { updateTaskOp } from './update.js'
import { InvalidTaskUpdateError } from './shared.js'

const NOOP_DEPS = { ipcMain: undefined, onMutation: undefined } as never

const h = await createTestHarness()
afterAll(() => h.cleanup())

function project(columns: unknown = null, owner: string | null = null): string {
  const id = crypto.randomUUID()
  h.db
    .prepare(
      'INSERT INTO projects (id, name, color, path, columns_config, owner_user_id) VALUES (?, ?, ?, ?, ?, ?)'
    )
    .run(
      id,
      `P-${id.slice(0, 4)}`,
      '#000',
      '/tmp/p',
      columns ? JSON.stringify(columns) : null,
      owner
    )
  return id
}

function triageExternal(projectId: string): void {
  h.db
    .prepare('INSERT INTO project_settings (project_id, key, value) VALUES (?, ?, ?)')
    .run(projectId, TRIAGE_EXTERNAL_SETTING, '1')
}

const statusOf = (id: string): string =>
  (h.db.prepare('SELECT status FROM tasks WHERE id = ?').get(id) as { status: string }).status

const historyOf = (id: string) =>
  h.db
    .prepare(
      "SELECT kind, summary, payload_json AS payload FROM activity_events WHERE task_id = ? AND kind = 'task.triaged'"
    )
    .all(id) as { kind: string; summary: string; payload: string }[]

describe('intake: where a new task lands', () => {
  test('the board: the first column past triage', async () => {
    const p = project()
    const t = await createTaskOp(h.slayDb, { projectId: p, title: 'board' }, NOOP_DEPS)
    expect(t?.status).toBe('backlog')
  })

  test('asked for triage: the triage column', async () => {
    const p = project()
    const t = await createTaskOp(
      h.slayDb,
      { projectId: p, title: 'cli', intake: 'triage' },
      NOOP_DEPS
    )
    expect(t?.status).toBe('inbox')
  })

  test('from outside the board: triage only when the project says so', async () => {
    const off = project()
    const on = project()
    triageExternal(on)
    const a = await createTaskOp(
      h.slayDb,
      { projectId: off, title: 'x', intake: 'external' },
      NOOP_DEPS
    )
    const b = await createTaskOp(
      h.slayDb,
      { projectId: on, title: 'x', intake: 'external' },
      NOOP_DEPS
    )
    expect(a?.status).toBe('backlog')
    expect(b?.status).toBe('inbox')
  })

  test('an explicit status always wins', async () => {
    const on = project()
    triageExternal(on)
    const t = await createTaskOp(
      h.slayDb,
      { projectId: on, title: 'x', intake: 'external', status: 'todo' },
      NOOP_DEPS
    )
    expect(t?.status).toBe('todo')
  })

  test("a teammate's create on a shared hub is external; the owner's is not", async () => {
    const on = project(null, 'u_owner')
    triageExternal(on)
    const mine = await createTaskOp(h.slayDb, { projectId: on, title: 'x' }, NOOP_DEPS, {
      userId: 'u_owner'
    })
    const theirs = await createTaskOp(h.slayDb, { projectId: on, title: 'x' }, NOOP_DEPS, {
      userId: 'u_teammate'
    })
    expect(mine?.status).toBe('backlog')
    expect(theirs?.status).toBe('inbox')
  })
})

describe('triageTaskOp', () => {
  const inTriage = async (projectId: string, title = 'new'): Promise<string> =>
    (await createTaskOp(h.slayDb, { projectId, title, intake: 'triage' }, NOOP_DEPS))!.id

  test('accept: to the project default column, snooze cleared', async () => {
    const p = project()
    const id = await inTriage(p)
    h.db.prepare("UPDATE tasks SET snoozed_until = '2020-01-01T00:00:00Z' WHERE id = ?").run(id)
    const t = await triageTaskOp(h.slayDb, { id, action: 'accept' }, NOOP_DEPS)
    expect(t.status).toBe('backlog')
    expect(t.snoozed_until).toBeNull()
    expect(historyOf(id).map((e) => e.summary)).toEqual(['Accepted from triage'])
  })

  test('accept: new again — untouched, since now', async () => {
    const p = project()
    const id = await inTriage(p)
    // Looked at while in triage: its agent ran a turn (no longer untouched).
    h.db.prepare('UPDATE tasks SET untouched = 0 WHERE id = ?').run(id)
    const before = Date.now()
    const t = await triageTaskOp(h.slayDb, { id, action: 'accept' }, NOOP_DEPS)
    expect(t.untouched).toBe(true)
    expect(t.accepted_at).toBeGreaterThanOrEqual(before)
  })

  test('accept to a column: In progress, Todo or Backlog (Slay Mode names its column)', async () => {
    const p = project()
    for (const status of ['in_progress', 'todo', 'backlog']) {
      const id = await inTriage(p)
      const t = await triageTaskOp(h.slayDb, { id, action: 'accept', status }, NOOP_DEPS)
      expect(t.status).toBe(status)
      expect(t.untouched).toBe(true)
      expect(historyOf(id).map((e) => e.summary)).toEqual(['Accepted from triage'])
    }
  })

  test('accept to a column: never triage itself, Done, Canceled or an unknown one', async () => {
    const p = project()
    const id = await inTriage(p)
    for (const status of ['inbox', 'done', 'canceled', 'nope'])
      await expect(
        triageTaskOp(h.slayDb, { id, action: 'accept', status }, NOOP_DEPS)
      ).rejects.toThrow(/accept/i)
    expect(h.db.prepare('SELECT status FROM tasks WHERE id = ?').get(id)).toEqual({
      status: 'inbox'
    })
  })

  test('decline and duplicate: never accepted', async () => {
    const p = project()
    const id = await inTriage(p)
    const t = await triageTaskOp(h.slayDb, { id, action: 'decline' }, NOOP_DEPS)
    expect(t.accepted_at ?? null).toBeNull()
  })

  test('decline: to canceled, the reason kept in history', async () => {
    const p = project()
    const id = await inTriage(p)
    const t = await triageTaskOp(
      h.slayDb,
      { id, action: 'decline', reason: 'Out of scope' },
      NOOP_DEPS
    )
    expect(t.status).toBe('canceled')
    const [event] = historyOf(id)
    expect(event.summary).toBe('Declined: Out of scope')
    expect(JSON.parse(event.payload)).toMatchObject({
      action: 'decline',
      from: 'inbox',
      to: 'canceled',
      reason: 'Out of scope'
    })
  })

  test('duplicate: canceled and linked to the original', async () => {
    const p = project()
    const original = (await createTaskOp(h.slayDb, { projectId: p, title: 'Original' }, NOOP_DEPS))!
    const id = await inTriage(p)
    const t = await triageTaskOp(
      h.slayDb,
      { id, action: 'duplicate', duplicateOfId: original.id },
      NOOP_DEPS
    )
    expect(t.status).toBe('canceled')
    expect(t.duplicate_of_id).toBe(original.id)
    const [event] = historyOf(id)
    expect(event.summary).toBe('Marked duplicate of “Original”')
    expect(JSON.parse(event.payload)).toMatchObject({ duplicateOfId: original.id })
  })

  test('duplicate of a task that does not exist is refused', async () => {
    const p = project()
    const id = await inTriage(p)
    await expect(
      triageTaskOp(h.slayDb, { id, action: 'duplicate', duplicateOfId: 'nope' }, NOOP_DEPS)
    ).rejects.toBeInstanceOf(InvalidTaskUpdateError)
    expect(statusOf(id)).toBe('inbox')
  })

  test('snooze: stays in triage, hidden until the date', async () => {
    const p = project()
    const id = await inTriage(p)
    const until = '2099-01-02T09:00:00.000Z'
    const t = await triageTaskOp(h.slayDb, { id, action: 'snooze', until }, NOOP_DEPS)
    expect(t.status).toBe('inbox')
    expect(t.snoozed_until).toBe(until)
  })

  test('a snooze in the past is refused', async () => {
    const p = project()
    const id = await inTriage(p)
    await expect(
      triageTaskOp(h.slayDb, { id, action: 'snooze', until: '2001-01-01T00:00:00Z' }, NOOP_DEPS)
    ).rejects.toBeInstanceOf(InvalidTaskUpdateError)
  })

  test('a task not in triage is refused', async () => {
    const p = project()
    const t = (await createTaskOp(h.slayDb, { projectId: p, title: 'x' }, NOOP_DEPS))!
    await expect(triageTaskOp(h.slayDb, { id: t.id, action: 'accept' }, NOOP_DEPS)).rejects.toThrow(
      /not in triage/
    )
  })

  test('a missing task is refused', async () => {
    await expect(
      triageTaskOp(h.slayDb, { id: 'missing', action: 'accept' }, NOOP_DEPS)
    ).rejects.toThrow(/not found/i)
  })
})

describe('the duplicate link (tasks.duplicate_of_id)', () => {
  const twoTasks = async () => {
    const p = project()
    const a = (await createTaskOp(h.slayDb, { projectId: p, title: 'A' }, NOOP_DEPS))!
    const b = (await createTaskOp(h.slayDb, { projectId: p, title: 'B' }, NOOP_DEPS))!
    return { a, b }
  }

  test('a new task links to nothing', async () => {
    const { b } = await twoTasks()
    expect(b.duplicate_of_id ?? null).toBeNull()
  })

  test('an update sets and clears it (undo of Mark duplicate)', async () => {
    const { a, b } = await twoTasks()
    expect(
      (await updateTaskOp(h.slayDb, { id: b.id, duplicateOfId: a.id }, NOOP_DEPS))?.duplicate_of_id
    ).toBe(a.id)
    expect(
      (await updateTaskOp(h.slayDb, { id: b.id, duplicateOfId: null }, NOOP_DEPS))?.duplicate_of_id
    ).toBeNull()
  })

  test('a task cannot duplicate itself', async () => {
    const { b } = await twoTasks()
    await expect(
      updateTaskOp(h.slayDb, { id: b.id, duplicateOfId: b.id }, NOOP_DEPS)
    ).rejects.toBeInstanceOf(InvalidTaskUpdateError)
  })

  test('nor a task that does not exist', async () => {
    const { b } = await twoTasks()
    await expect(
      updateTaskOp(h.slayDb, { id: b.id, duplicateOfId: 'nope' }, NOOP_DEPS)
    ).rejects.toBeInstanceOf(InvalidTaskUpdateError)
  })
})
