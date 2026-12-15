/**
 * `--until` of `slay tasks snooze`, `tasks triage snooze` and `tasks blocked`: the exact
 * forms first (+Nd / +Nh, YYYY-MM-DD at 08:00, an ISO time), then what the Snooze dialog
 * reads ("fri 9", "eod", "imorgon kl 14"). A past time and text naming no time are refused.
 */
import { describe, expect, it } from 'vitest'
import { parseSnoozeUntil } from './snooze-until'

const WED = new Date(2026, 11, 9, 11, 20) // Wed 2026-12-09 11:20 local

const local = (y: number, m: number, d: number, h: number, min = 0): string =>
  new Date(y, m - 1, d, h, min).toISOString()
const until = (input: string): string => {
  const r = parseSnoozeUntil(input, WED)
  if (!r.ok) throw new Error(`refused "${input}": ${r.error}`)
  return r.until
}
const refused = (input: string): string => {
  const r = parseSnoozeUntil(input, WED)
  if (r.ok) throw new Error(`read "${input}" as ${r.until}`)
  return r.error
}

describe('exact forms keep their meaning', () => {
  it.each([
    ['+3d', new Date(WED.getTime() + 3 * 86_400_000).toISOString()],
    ['+12h', new Date(WED.getTime() + 12 * 3_600_000).toISOString()],
    ['+2D', new Date(WED.getTime() + 2 * 86_400_000).toISOString()],
    ['2026-12-20', local(2026, 12, 20, 8)],
    ['2026-12-20T15:30:00.000Z', '2026-12-20T15:30:00.000Z'],
    ['2026-12-20T15:30:00+01:00', '2026-12-20T14:30:00.000Z']
  ])('%j → %s', (input, expected) => {
    expect(until(input)).toBe(expected)
  })
})

describe('typed times read like the dialog', () => {
  it.each([
    ['fri 9', local(2026, 12, 11, 9)],
    ['tomorrow morning', local(2026, 12, 10, 8)],
    ['eod', local(2026, 12, 9, 17)],
    ['imorgon kl 14', local(2026, 12, 10, 14)],
    ['in 2h', local(2026, 12, 9, 13, 20)],
    ['9', local(2026, 12, 10, 9)],
    ['  Fri  ', local(2026, 12, 11, 8)]
  ])('%j → %s', (input, expected) => {
    expect(until(input)).toBe(expected)
  })
})

describe('refused', () => {
  it.each(['2026-12-01', '2026-12-09T10:00:00Z', 'yesterday', 'today 9', '+0h'])(
    'a past time: %j',
    (input) => {
      expect(refused(input)).toMatch(/has passed/)
    }
  )

  it.each(['banana', '', '   ', 'next'])('no time: %j', (input) => {
    const error = refused(input)
    expect(error).toMatch(/no time/i)
    // Names examples of what it does read.
    for (const example of [
      'fri 9',
      'tomorrow morning',
      'eod',
      'imorgon kl 14',
      '+3d',
      'YYYY-MM-DD'
    ])
      expect(error).toContain(example)
  })

  it('quotes what was typed', () => {
    expect(refused('banana')).toContain('"banana"')
    expect(refused('yesterday')).toContain('"yesterday"')
  })
})

describe('the system region', () => {
  it('decides "3/1": day first in en-SE, month first in en-US', () => {
    const at = (locale: string) => {
      const r = parseSnoozeUntil('3/1 10:00', WED, locale)
      if (!r.ok) throw new Error(r.error)
      return r.until
    }
    expect(at('en-SE')).toBe(local(2027, 1, 3, 10))
    expect(at('en-US')).toBe(local(2027, 3, 1, 10))
  })

  it('formats the passed time in it', () => {
    const r = parseSnoozeUntil('2026-12-09T10:00:00Z', WED, 'en-SE')
    if (r.ok) throw new Error('read a past time')
    expect(r.error).toMatch(/\(2026-12-09, \d\d:00:00\)/)
  })
})

describe('a date with no year is the next one ahead', () => {
  // Typed on Tue 15 Dec 2026: "jan 11" is 11 Jan 2027, in every region (day-first ones
  // once read it as January 2011 and refused it as passed).
  const DEC15 = new Date(2026, 11, 15, 20, 18)
  const read = (input: string, locale: string) => parseSnoozeUntil(input, DEC15, locale)

  it.each(['en-US', 'en-GB', 'en-SE', 'sv-SE'])('%s', (locale) => {
    for (const input of ['jan 11', '11 jan', 'january 11th', '11 januari'])
      expect(read(input, locale)).toEqual({ ok: true, until: local(2027, 1, 11, 8) })
    expect(read('dec 10', locale)).toEqual({ ok: true, until: local(2027, 12, 10, 8) })
  })

  it('reads 11/1 and 11.1 day first where the region does', () => {
    expect(read('11/1', 'sv-SE')).toEqual({ ok: true, until: local(2027, 1, 11, 8) })
    expect(read('11.1', 'sv-SE')).toEqual({ ok: true, until: local(2027, 1, 11, 8) })
    expect(read('1/11', 'en-US')).toEqual({ ok: true, until: local(2027, 1, 11, 8) })
  })

  it('refuses a year typed out that has passed', () => {
    for (const input of ['jan 11 2026', '2026-01-11']) {
      const r = read(input, 'sv-SE')
      expect(r.ok).toBe(false)
      if (!r.ok) expect(r.error).toMatch(/has passed/)
    }
  })
})
