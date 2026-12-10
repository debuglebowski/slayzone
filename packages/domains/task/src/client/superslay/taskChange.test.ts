import { describe, expect, it } from 'vitest'
import { taskHolds, taskPatchOf } from './taskChange'

const task = {
  acknowledged: false,
  needs_attention: true,
  is_blocked: false,
  blocked_comment: null,
  snoozed_until: null,
  snooze_wake_on: null,
  status: 'in_progress'
}

describe('task changes (SuperSlay undo)', () => {
  it("reads the task's values of the fields an action writes", () => {
    expect(taskPatchOf(task, { acknowledged: true, needsAttention: false })).toEqual({
      acknowledged: false,
      needsAttention: true
    })
    expect(taskPatchOf(task, { status: 'done' })).toEqual({ status: 'in_progress' })
  })

  it('a snooze keeps its time and its wait together', () => {
    expect(taskPatchOf(task, { snoozedUntil: '2026-12-11T08:00:00.000Z' })).toEqual({
      snoozedUntil: null,
      snoozeWakeOn: null
    })
  })

  it('holds while the task keeps what was written; the unread flag does not count', () => {
    const acked = { ...task, acknowledged: true, needs_attention: true }
    expect(taskHolds(acked, { acknowledged: true, needsAttention: false })).toBe(true)
    // Its agent's next turn cleared Acknowledge: undo would overwrite that.
    expect(taskHolds(task, { acknowledged: true, needsAttention: false })).toBe(false)
    expect(taskHolds({ ...task, status: 'done' }, { status: 'done' })).toBe(true)
    expect(taskHolds(task, { status: 'done' })).toBe(false)
  })
})
