import { describe, expect, test } from 'vitest'
import { addInterval, calendarSlot, recurrenceParams } from './recurrence'

describe('recurring automation schedules', () => {
  test('weekly schedule uses its weekday and preserves its interval across missed slots', () => {
    const rule = {
      mode: 'calendar' as const,
      every: 2,
      unit: 'week' as const,
      weekday: 1,
      time: '09:00'
    }
    const anchor = new Date(2026, 11, 7, 10)
    const result = calendarSlot(rule, anchor, null, new Date(2027, 0, 20, 10))
    expect(result.due).toEqual(new Date(2027, 0, 18, 9))
    expect(result.next).toEqual(new Date(2027, 1, 1, 9))
  })

  test('monthly schedule returns to its anchor day after a shorter month', () => {
    const rule = {
      mode: 'calendar' as const,
      every: 1,
      unit: 'month' as const,
      weekday: 1,
      time: '09:00'
    }
    const anchor = new Date(2027, 0, 31, 10)
    const february = new Date(2027, 1, 28, 9)
    expect(calendarSlot(rule, anchor, null, february)).toEqual({
      due: february,
      next: new Date(2027, 2, 31, 9)
    })
    expect(addInterval(anchor, 1, 'month')).toEqual(new Date(2027, 1, 28, 10))
  })

  test('rejects invalid interval and clock values', () => {
    expect(recurrenceParams({ mode: 'completion', every: 0, unit: 'day' })).toBeNull()
    expect(
      recurrenceParams({ mode: 'calendar', every: 1, unit: 'day', time: '25:02', weekday: 1 })
    ).toBeNull()
  })
})
