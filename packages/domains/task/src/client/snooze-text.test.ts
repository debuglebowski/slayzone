/**
 * Typed snooze times ("tue 3pm", "in 2 days", "3h"): the date they mean, from `now`.
 * A day without a time wakes at 08:00, like the presets.
 */
import { describe, expect, it } from 'vitest'
import { parseSnoozeText } from './snooze-text'

const now = new Date(2026, 11, 9, 11, 20) // Wed 2026-12-09 11:20 local
const at = (text: string) => {
  const d = parseSnoozeText(text, now)
  return d && [d.getMonth() + 1, d.getDate(), d.getHours(), d.getMinutes(), d.getSeconds()]
}

describe('parseSnoozeText', () => {
  it('nothing typed, or nothing a time: null', () => {
    expect(parseSnoozeText('', now)).toBeNull()
    expect(parseSnoozeText('   ', now)).toBeNull()
    expect(parseSnoozeText('banana', now)).toBeNull()
  })

  it('a day alone wakes at 08:00', () => {
    expect(at('tomorrow')).toEqual([12, 10, 8, 0, 0])
    expect(at('friday')).toEqual([12, 11, 8, 0, 0])
    expect(at('dec 24')).toEqual([12, 24, 8, 0, 0])
    expect(at('in 2 days')).toEqual([12, 11, 8, 0, 0])
  })

  it('a day with a time keeps the time', () => {
    expect(at('tomorrow 3pm')).toEqual([12, 10, 15, 0, 0])
    expect(at('tue 15:30')).toEqual([12, 15, 15, 30, 0])
  })

  it('reads 15.00 as 15:00', () => {
    expect(at('tomorrow 08.00')).toEqual([12, 10, 8, 0, 0])
    expect(at('fri 15.30')).toEqual([12, 11, 15, 30, 0])
  })

  it('a weekday is the next one, never today or the past', () => {
    expect(at('wednesday')).toEqual([12, 16, 8, 0, 0])
    expect(at('monday')).toEqual([12, 14, 8, 0, 0])
  })

  it('a time alone is today when still ahead', () => {
    expect(at('3pm')).toEqual([12, 9, 15, 0, 0])
    expect(at('17:00')).toEqual([12, 9, 17, 0, 0])
  })

  it('offsets in hours and minutes count from now', () => {
    expect(at('in 3 hours')).toEqual([12, 9, 14, 20, 0])
    expect(at('in 30 minutes')).toEqual([12, 9, 11, 50, 0])
  })

  it('shorthand: 3h, 45m, 2d, 1w', () => {
    expect(at('3h')).toEqual([12, 9, 14, 20, 0])
    expect(at('45m')).toEqual([12, 9, 12, 5, 0])
    expect(at('2d')).toEqual([12, 11, 8, 0, 0])
    expect(at('1w')).toEqual([12, 16, 8, 0, 0])
  })

  it('next week is next Monday 08:00', () => {
    expect(at('next week')).toEqual([12, 14, 8, 0, 0])
  })

  it('a past time stays in the past (the dialog refuses it)', () => {
    const d = parseSnoozeText('yesterday', now)
    expect(d && d.getTime() < now.getTime()).toBe(true)
  })
})
