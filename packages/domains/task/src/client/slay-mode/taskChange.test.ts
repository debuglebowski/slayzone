import { describe, expect, it } from 'vitest'
import { landedPatches, replayTaskChange, taskHolds, taskPatchOf } from './taskChange'

const task = {
  needs_attention: true,
  is_blocked: false,
  blocked_comment: null,
  snoozed_until: null,
  status: 'in_progress'
}

describe('task changes (Slay Mode undo)', () => {
  it("reads the task's values of the fields an action writes", () => {
    expect(taskPatchOf(task, { status: 'todo', needsAttention: false })).toEqual({
      status: 'in_progress',
      needsAttention: true
    })
    expect(taskPatchOf(task, { status: 'done' })).toEqual({ status: 'in_progress' })
  })

  it('a snooze: its time', () => {
    expect(taskPatchOf(task, { snoozedUntil: '2026-12-11T08:00:00.000Z' })).toEqual({
      snoozedUntil: null
    })
  })

  it('holds while the task keeps what was written; the unread flag does not count', () => {
    const moved = { ...task, status: 'todo', needs_attention: true }
    expect(taskHolds(moved, { status: 'todo', needsAttention: false })).toBe(true)
    // Its agent's next turn moved it back to In progress: undo would overwrite that.
    expect(taskHolds(task, { status: 'todo', needsAttention: false })).toBe(false)
    expect(taskHolds({ ...task, status: 'done' }, { status: 'done' })).toBe(true)
    expect(taskHolds(task, { status: 'done' })).toBe(false)
  })

  it("Done: the hub's reading comes along, so undo restores it", () => {
    const closed = { ...task, status: 'done', needs_attention: false }
    expect(landedPatches(task, { status: 'done' }, closed)).toEqual({
      before: { status: 'in_progress', needsAttention: true },
      after: { status: 'done', needsAttention: false }
    })
  })

  it('Unsnooze: the wake (unread) comes along', () => {
    const snoozed = { ...task, needs_attention: false, snoozed_until: 'x' }
    const woke = { ...snoozed, snoozed_until: null, needs_attention: true }
    expect(landedPatches(snoozed, { snoozedUntil: null }, woke)).toEqual({
      before: { snoozedUntil: 'x', needsAttention: false },
      after: { snoozedUntil: null, needsAttention: true }
    })
  })

  it('a snooze its agent ended (a message reached it): undo leaves it, redo too', () => {
    const until = '2026-12-11T08:00:00.000Z'
    const snooze = { snoozedUntil: until }
    // The hub cleared the snooze as the agent's turn started (`attention.ts`).
    const working = { ...task, snoozed_until: null, needs_attention: false }
    expect(taskHolds(working, snooze)).toBe(false)
    expect(taskHolds({ ...working, snoozed_until: until }, snooze)).toBe(true)
  })

  it('nothing else changed: just the fields written; no row back: as written', () => {
    const moved = { ...task, status: 'todo', needs_attention: false }
    const written = { status: 'todo', needsAttention: false }
    const expected = { before: { status: 'in_progress', needsAttention: true }, after: written }
    expect(landedPatches(task, written, moved)).toEqual(expected)
    expect(landedPatches(task, written, null)).toEqual(expected)
  })

  it('a row from an older hub still carries acknowledged: not a field undo knows', () => {
    const old = { ...task, acknowledged: false } as typeof task
    const moved = { ...old, status: 'todo', acknowledged: true } as typeof task
    expect(landedPatches(old, { status: 'todo' }, moved)).toEqual({
      before: { status: 'in_progress' },
      after: { status: 'todo' }
    })
  })

  it('field edits: priority, size, due date undo, and refuse once changed since', () => {
    const fields = { ...task, priority: 3, task_size_estimate: null, due_date: null }
    expect(taskPatchOf(fields, { priority: 1 })).toEqual({ priority: 3 })
    expect(taskPatchOf(fields, { taskSizeEstimate: 5 })).toEqual({ taskSizeEstimate: null })
    expect(taskPatchOf(fields, { dueDate: '2026-12-20' })).toEqual({ dueDate: null })
    expect(taskHolds({ ...fields, priority: 1 }, { priority: 1 })).toBe(true)
    expect(taskHolds({ ...fields, priority: 2 }, { priority: 1 })).toBe(false)
    expect(taskHolds({ ...fields, task_size_estimate: 8 }, { taskSizeEstimate: 5 })).toBe(false)
    expect(taskHolds({ ...fields, due_date: '2026-12-21' }, { dueDate: '2026-12-20' })).toBe(false)
  })

  it('an edit writing no field (tags) holds', () => {
    expect(taskHolds(task, {})).toBe(true)
  })
})

describe('replayTaskChange: undo writes before, redo after, while the task holds', () => {
  const change = {
    kind: 'back-to-todo' as const,
    taskId: 't1',
    before: { status: 'in_progress', needsAttention: true },
    after: { status: 'todo', needsAttention: false }
  }
  const clientWith = (row: Record<string, unknown> | null) => {
    const writes: unknown[] = []
    let current = row
    const client = {
      task: {
        get: { query: async () => current },
        update: {
          mutate: async (input: Record<string, unknown>) => {
            writes.push(input)
            if (current && typeof input.status === 'string')
              current = { ...current, status: input.status }
            return current
          }
        }
      }
    }
    return { client: client as never, writes }
  }

  it('undo writes `before`; redo `after`', async () => {
    const { client, writes } = clientWith({ ...task, status: 'todo' })
    const replay = replayTaskChange(client, change)
    expect(await replay('undo')).toBeUndefined()
    expect(writes).toEqual([{ id: 't1', status: 'in_progress', needsAttention: true }])
    expect(await replay('redo')).toBeUndefined()
    expect(writes[1]).toEqual({ id: 't1', status: 'todo', needsAttention: false })
  })

  it('stale once the task changed since; gone: stale too; nothing written', async () => {
    const moved = clientWith({ ...task, status: 'review' })
    expect(await replayTaskChange(moved.client, change)('undo')).toEqual({
      stale: 'it changed since'
    })
    const gone = clientWith(null)
    expect(await replayTaskChange(gone.client, change)('undo')).toEqual({
      stale: 'the task is gone'
    })
    expect([...moved.writes, ...gone.writes]).toEqual([])
  })

  it('beforeWrite runs just before the write', async () => {
    const { client } = clientWith({ ...task, status: 'in_progress' })
    const seen: string[] = []
    await replayTaskChange(client, change, { beforeWrite: (which) => seen.push(which) })('redo')
    expect(seen).toEqual(['redo'])
  })
})
