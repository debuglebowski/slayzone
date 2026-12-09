/**
 * Snooze presets: "Next 08:00 · Thu" wakes at the next 08:00 — this morning when
 * snoozed after midnight, else tomorrow — and its label names the time and the day.
 */
import { describe, expect, it } from 'vitest'
import { format } from 'date-fns'
import { getSnoozePresets } from './snooze-time'

const nextMorning = (now: Date) => getSnoozePresets(now).find((p) => p.id === 'next-morning')!

describe('getSnoozePresets', () => {
  it('in the evening, next 08:00 is tomorrow', () => {
    const preset = nextMorning(new Date(2026, 11, 8, 23, 30)) // Tue 23:30
    const at = preset.getDate()
    expect([at.getDate(), at.getHours(), at.getMinutes(), at.getSeconds()]).toEqual([9, 8, 0, 0])
    expect(preset.label).toMatch(/^Next 08[:.]00/)
    expect(preset.label.endsWith(` · ${format(at, 'EEE')}`)).toBe(true)
  })

  it('after midnight, next 08:00 is this morning', () => {
    const at = nextMorning(new Date(2026, 11, 9, 0, 42)).getDate() // Wed 00:42
    expect([at.getDate(), at.getHours()]).toEqual([9, 8])
  })

  it('at 08:00 sharp, next 08:00 is tomorrow', () => {
    const at = nextMorning(new Date(2026, 11, 9, 8, 0)).getDate()
    expect([at.getDate(), at.getHours()]).toEqual([10, 8])
  })

  it('ids stay stable while labels carry the time', () => {
    expect(getSnoozePresets(new Date(2026, 11, 9, 14, 30)).map((p) => p.id)).toEqual([
      '1h',
      '3h',
      'later-today',
      'next-morning',
      'next-week',
      'month'
    ])
  })

  it('still found by "tomorrow"', () => {
    expect(nextMorning(new Date()).keywords).toContain('tomorrow')
  })
})
