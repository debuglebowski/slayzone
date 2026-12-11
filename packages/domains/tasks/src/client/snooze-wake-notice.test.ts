import { describe, expect, test } from 'vitest'
import type { SnoozeWokeBy } from '@slayzone/task-contracts'
import { snoozeWakeNotices, unblockBody, unblockNotices } from './snooze-wake-notice'

const NOW = Date.parse('2026-12-09T12:00:00Z')
const row = (id: string, snoozed_until: string | null) => ({ id, title: `T ${id}`, snoozed_until })

describe('snoozeWakeNotices: which tasks the hub just woke (a desktop notification each)', () => {
  test('a snooze that ran out and is now cleared: woken', () => {
    const first = snoozeWakeNotices(new Map(), [row('a', '2026-12-09T11:59:59.000Z')], NOW)
    expect(first.woken).toEqual([])
    const next = snoozeWakeNotices(first.seen, [row('a', null)], NOW)
    expect(next.woken.map((t) => t.id)).toEqual(['a'])
    expect(next.seen.size).toBe(0)
  })

  test('unsnoozed by hand before it ran out: no notification', () => {
    const { seen } = snoozeWakeNotices(new Map(), [row('a', '2026-12-09T15:00:00.000Z')], NOW)
    expect(snoozeWakeNotices(seen, [row('a', null)], NOW).woken).toEqual([])
  })

  test("a hub clock a little ahead of this one still counts (the hub's wake is the truth)", () => {
    const { seen } = snoozeWakeNotices(new Map(), [row('a', '2026-12-09T12:00:30.000Z')], NOW)
    expect(snoozeWakeNotices(seen, [row('a', null)], NOW).woken.map((t) => t.id)).toEqual(['a'])
  })

  test('first sight, re-snoozed, or gone: nothing', () => {
    expect(snoozeWakeNotices(new Map(), [row('a', null)], NOW).woken).toEqual([])
    const { seen } = snoozeWakeNotices(new Map(), [row('a', '2026-12-09T11:00:00.000Z')], NOW)
    const resnoozed = snoozeWakeNotices(seen, [row('a', '2026-12-10T00:00:00.000Z')], NOW)
    expect(resnoozed.woken).toEqual([])
    expect(resnoozed.seen.get('a')).toBe('2026-12-10T00:00:00.000Z')
    const gone = snoozeWakeNotices(seen, [], NOW)
    expect(gone.woken).toEqual([])
    expect(gone.seen.size).toBe(0)
  })
})

describe('unblockBody: what the notification says', () => {
  const titles = (id: string) => ({ x: 'Alpha', y: 'Beta' })[id]
  test('met: which tasks got there', () => {
    expect(
      unblockBody({ title: 'Me' }, { at: 1, reason: 'met', taskIds: ['x', 'y'] }, titles)
    ).toBe('Me — Alpha and Beta got there')
  })
  test('time: a block by hand that lifted', () => {
    expect(unblockBody({ title: 'Me' }, { at: 1, reason: 'time', taskIds: [] }, titles)).toBe(
      'Me — time to look at it again'
    )
  })
  test('gone: which task went', () => {
    expect(unblockBody({ title: 'Me' }, { at: 1, reason: 'gone', taskIds: ['z'] }, titles)).toBe(
      'Me — a task was deleted or archived'
    )
  })
})

describe('unblockNotices: which tasks the hub just unblocked (a desktop notification each)', () => {
  const by = (at: number, taskIds = ['a']): SnoozeWokeBy => ({ at, reason: 'met', taskIds })
  const task = (id: string, unblocked_by: SnoozeWokeBy | null) => ({
    id,
    title: `T ${id}`,
    unblocked_by
  })

  test('nothing on the first look: what was already unblocked is old news', () => {
    const { unblocked } = unblockNotices(null, [task('x', by(Date.parse('2026-12-09T11:00:00Z')))])
    expect(unblocked).toEqual([])
  })

  test('a task the hub newly unblocked, with why', () => {
    const first = unblockNotices(null, [
      task('x', null),
      task('y', by(Date.parse('2026-12-09T11:00:00Z')))
    ])
    const { unblocked } = unblockNotices(first.seen, [
      task('x', by(Date.parse('2026-12-09T12:00:00Z'), ['b'])),
      task('y', by(Date.parse('2026-12-09T11:00:00Z')))
    ])
    expect(unblocked.map((u) => [u.task.id, u.unblockedBy.taskIds])).toEqual([['x', ['b']]])
  })

  test('unblocked again later is news again; a task not seen before is not', () => {
    const first = unblockNotices(null, [task('x', by(Date.parse('2026-12-09T11:00:00Z')))])
    const { unblocked } = unblockNotices(first.seen, [
      task('x', by(Date.parse('2026-12-09T12:00:00Z'))),
      task('new', by(Date.parse('2026-12-09T12:00:00Z')))
    ])
    expect(unblocked.map((u) => u.task.id)).toEqual(['x'])
  })
})
