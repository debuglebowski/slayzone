import { describe, expect, test } from 'vitest'
import { snoozeWakeNotices } from './snooze-wake-notice'

const NOW = Date.parse('2026-12-09T12:00:00Z')
const row = (id: string, snoozed_until: string | null) => ({
  id,
  title: `T ${id}`,
  snoozed_until
})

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
