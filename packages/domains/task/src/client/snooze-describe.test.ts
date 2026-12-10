import { describe, expect, it } from 'vitest'
import type { SnoozeWakeOn } from '@slayzone/task-contracts'
import { describeSnooze, formatSnoozeTimeLeft } from './snooze-describe'

const NOW = new Date('2026-12-09T12:00:00Z')
const at = (ms: number) => new Date(NOW.getTime() + ms).toISOString()
const lookup = (id: string) => ({ a: { title: 'Alpha' }, b: { title: 'Beta' } })[id]
const wait = (match: 'all' | 'any', metA = false): SnoozeWakeOn => ({
  match,
  watches: [
    { taskId: 'a', state: { kind: 'category', category: 'completed' }, metAt: metA ? 1 : null },
    { taskId: 'b', state: { kind: 'agent', agent: 'stopped' } }
  ]
})

describe('formatSnoozeTimeLeft', () => {
  it('minutes, hours, days left', () => {
    expect(formatSnoozeTimeLeft(at(5 * 60_000), NOW)).toBe('5m')
    expect(formatSnoozeTimeLeft(at(3 * 3_600_000), NOW)).toBe('3h')
    expect(formatSnoozeTimeLeft(at(50 * 3_600_000), NOW)).toBe('2d')
    expect(formatSnoozeTimeLeft(at(-1), NOW)).toBe('0m')
  })
})

describe('describeSnooze', () => {
  it('not snoozed: null', () => {
    expect(describeSnooze({ snoozed_until: null }, lookup, NOW)).toBeNull()
    expect(describeSnooze({ snoozed_until: at(-1) }, lookup, NOW)).toBeNull()
  })

  it('a time: time left, and when', () => {
    const d = describeSnooze({ snoozed_until: at(3 * 3_600_000) }, lookup, NOW)!
    expect(d.short).toBe('3h')
    expect(d.long).toMatch(/^Snoozed until /)
  })

  it('waiting on tasks: how many got there (all), else "waiting"; the sentence names them', () => {
    const all = describeSnooze(
      { snoozed_until: null, snooze_wake_on: wait('all', true) },
      lookup,
      NOW
    )!
    expect(all.short).toBe('1/2')
    expect(all.long).toBe("Snoozed until Alpha is done ✓ and Beta's agent stops")
    const any = describeSnooze({ snoozed_until: null, snooze_wake_on: wait('any') }, lookup, NOW)!
    expect(any.short).toBe('waiting')
    expect(any.long).toBe("Snoozed until Alpha is done or Beta's agent stops")
  })

  it('waiting with a time limit: time left; the limit follows the sentence', () => {
    const d = describeSnooze(
      { snoozed_until: at(2 * 3_600_000), snooze_wake_on: wait('any') },
      lookup,
      NOW
    )!
    expect(d.short).toBe('2h')
    expect(d.long).toMatch(
      /^Snoozed until Alpha is done or Beta's agent stops, or until .+ at the latest$/
    )
  })
})
