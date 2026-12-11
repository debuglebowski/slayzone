import { describe, expect, test } from 'vitest'
import { DEFAULT_POMODORO } from './defaults'
import { pomodoroState, type PomodoroInput } from './pomodoro'
import type { RestInterval } from './types'

const MIN = 60_000
const T0 = Date.parse('2026-12-11T09:00:00Z')
const at = (m: number): number => T0 + m * MIN
const iv = (kind: RestInterval['kind'], from: number, to: number | null): RestInterval => ({
  kind,
  start: at(from),
  end: to === null ? null : at(to)
})
const input = (
  intervals: RestInterval[],
  now: number,
  levers = DEFAULT_POMODORO
): PomodoroInput => ({
  intervals,
  levers,
  awayAfterMinutes: 5,
  now: at(now)
})

test('defaults: 25 min work, 5 min short, 15 min long, every 4th long', () => {
  expect(DEFAULT_POMODORO).toEqual({
    workMinutes: 25,
    shortBreakMinutes: 5,
    longBreakMinutes: 15,
    longEvery: 4
  })
})

describe('pomodoroState', () => {
  test('counts slaying minutes toward workMinutes', () => {
    expect(pomodoroState(input([iv('slaying', 0, null)], 10))).toMatchObject({
      workedMs: 10 * MIN,
      untilBreakMs: 15 * MIN,
      next: 'short'
    })
    expect(pomodoroState(input([iv('slaying', 0, null)], 40)).untilBreakMs).toBe(0)
  })

  test('time outside SuperSlay does not count', () => {
    expect(pomodoroState(input([iv('slaying', 0, 10), iv('slaying', 60, null)], 65)).workedMs).toBe(
      15 * MIN
    )
  })

  test('a break starts the clock again', () => {
    const log = [iv('slaying', 0, 25), iv('break', 25, 30), iv('slaying', 30, null)]
    expect(pomodoroState(input(log, 40)).workedMs).toBe(10 * MIN)
  })

  test('short idle is work; idle past awayAfterMinutes pauses; idle as long as a short break is one', () => {
    const slay = iv('slaying', 0, null)
    expect(pomodoroState(input([slay, iv('away', 10, 13)], 20)).workedMs).toBe(20 * MIN)
    const levers = { ...DEFAULT_POMODORO, shortBreakMinutes: 10 }
    expect(pomodoroState(input([slay, iv('away', 10, 16)], 20, levers)).workedMs).toBe(14 * MIN)
    expect(pomodoroState(input([slay, iv('away', 10, 21)], 25, levers)).workedMs).toBe(4 * MIN)
  })

  test('every longEvery-th break is the long one; a long rest starts the count again', () => {
    const log = (breaks: Array<[number, number]>): RestInterval[] => [
      iv('slaying', 0, null),
      ...breaks.map(([a, b]) => iv('break', a, b))
    ]
    expect(
      pomodoroState(
        input(
          log([
            [25, 30],
            [55, 60]
          ]),
          70
        )
      ).next
    ).toBe('short')
    expect(
      pomodoroState(
        input(
          log([
            [25, 30],
            [55, 60],
            [85, 90]
          ]),
          100
        )
      ).next
    ).toBe('long')
    expect(
      pomodoroState(
        input(
          log([
            [25, 30],
            [55, 60],
            [85, 90],
            [115, 130]
          ]),
          140
        )
      ).next
    ).toBe('short')
  })
})
