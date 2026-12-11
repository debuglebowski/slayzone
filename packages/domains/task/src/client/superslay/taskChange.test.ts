import { describe, expect, it } from 'vitest'
import { landedPatches, taskHolds, taskPatchOf } from './taskChange'

const task = {
  acknowledged: false,
  needs_attention: true,
  is_blocked: false,
  blocked_comment: null,
  snoozed_until: null,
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

  it('a snooze: its time', () => {
    expect(taskPatchOf(task, { snoozedUntil: '2026-12-11T08:00:00.000Z' })).toEqual({
      snoozedUntil: null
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

  it("Done: the hub's acknowledging comes along, so undo restores it", () => {
    const closed = { ...task, status: 'done', acknowledged: true, needs_attention: false }
    expect(landedPatches(task, { status: 'done' }, closed)).toEqual({
      before: { status: 'in_progress', acknowledged: false, needsAttention: true },
      after: { status: 'done', acknowledged: true, needsAttention: false }
    })
  })

  it('Unsnooze: the wake (unread, unacknowledged) comes along', () => {
    const snoozed = { ...task, acknowledged: true, needs_attention: false, snoozed_until: 'x' }
    const woke = { ...snoozed, snoozed_until: null, acknowledged: false, needs_attention: true }
    expect(landedPatches(snoozed, { snoozedUntil: null }, woke)).toEqual({
      before: { snoozedUntil: 'x', acknowledged: true, needsAttention: false },
      after: { snoozedUntil: null, acknowledged: false, needsAttention: true }
    })
  })

  it('nothing else changed: just the fields written; no row back: as written', () => {
    const acked = { ...task, acknowledged: true, needs_attention: false }
    const written = { acknowledged: true, needsAttention: false }
    const expected = { before: { acknowledged: false, needsAttention: true }, after: written }
    expect(landedPatches(task, written, acked)).toEqual(expected)
    expect(landedPatches(task, written, null)).toEqual(expected)
  })
})
