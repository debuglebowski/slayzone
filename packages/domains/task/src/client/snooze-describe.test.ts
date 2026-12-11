import { describe, expect, it } from 'vitest'
import { describeSnooze, formatSnoozeTimeLeft } from './snooze-describe'

const NOW = new Date('2026-12-09T12:00:00Z')
const at = (ms: number) => new Date(NOW.getTime() + ms).toISOString()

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
    expect(describeSnooze({ snoozed_until: null }, NOW)).toBeNull()
    expect(describeSnooze({ snoozed_until: at(-1) }, NOW)).toBeNull()
  })

  it('a time: time left, and when', () => {
    const d = describeSnooze({ snoozed_until: at(3 * 3_600_000) }, NOW)!
    expect(d.short).toBe('3h')
    expect(d.long).toMatch(/^Snoozed until /)
  })
})
