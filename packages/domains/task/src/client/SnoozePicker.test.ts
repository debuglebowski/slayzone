/**
 * Snooze presets: a preset that wakes at a set clock time says the time in its label
 * ("Tomorrow 08:00"), so a snooze for "Tomorrow" never hides when it comes back.
 */
import { describe, expect, it } from 'vitest'
import { getSnoozePresets } from './SnoozePicker'

describe('getSnoozePresets', () => {
  const now = new Date(2026, 11, 9, 14, 30) // Wed 2026-12-09 14:30 local

  it('Tomorrow says its wake time', () => {
    const tomorrow = getSnoozePresets(now).find((p) => p.id === 'tomorrow')!
    const at = tomorrow.getDate()
    expect([at.getDate(), at.getHours(), at.getMinutes(), at.getSeconds()]).toEqual([10, 8, 0, 0])
    expect(tomorrow.label).toMatch(/^Tomorrow 0?8[:.]00/)
  })

  it('ids stay stable while labels carry the time', () => {
    expect(getSnoozePresets(now).map((p) => p.id)).toEqual([
      '1h',
      '3h',
      'later-today',
      'tomorrow',
      'next-week'
    ])
  })
})
