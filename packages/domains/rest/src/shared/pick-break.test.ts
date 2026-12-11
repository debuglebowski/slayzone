import { describe, expect, test } from 'vitest'
import { BREAK_SUGGESTIONS, DEFAULT_BREAKS } from './defaults'
import { MOVE_AFTER_MINUTES, pickBreak, rankBreaks, type PickContext } from './pick-break'
import type { BreakDef } from './types'

const ctx = (patch: Partial<PickContext> = {}): PickContext => ({
  recent: [],
  stillForMinutes: 0,
  localMinute: 10 * 60,
  exclude: [],
  ...patch
})
const slot = (minutes: number) => ({
  minMinutes: minutes,
  maxMinutes: minutes,
  targetMinutes: minutes
})
const ids = (list: BreakDef[]) => list.map((b) => b.id)

test('defaults: your list and the suggestions', () => {
  expect(ids(DEFAULT_BREAKS)).toEqual(['eyes', 'stretch', 'walk', 'nothing'])
  expect(ids(BREAK_SUGGESTIONS)).toEqual([
    'breathe',
    'workout',
    'meditate',
    'coffee',
    'water',
    'outside',
    'lunch'
  ])
  for (const b of [...DEFAULT_BREAKS, ...BREAK_SUGGESTIONS]) {
    expect(b.minMinutes).toBeLessThanOrEqual(b.preferredMinutes)
    expect(b.preferredMinutes).toBeLessThanOrEqual(b.maxMinutes)
  }
})

describe('pickBreak', () => {
  test('a break whose length range meets the budget, closest to the target; ties: list order', () => {
    expect(pickBreak(DEFAULT_BREAKS, slot(5), ctx())).toMatchObject({
      break: { id: 'stretch' },
      minutes: 5
    })
    expect(
      pickBreak(DEFAULT_BREAKS, { minMinutes: 1, maxMinutes: 30, targetMinutes: 14 }, ctx())
    ).toMatchObject({
      break: { id: 'walk' },
      minutes: 10
    })
  })

  test('its length: the preferred one, inside both ranges', () => {
    expect(
      pickBreak(DEFAULT_BREAKS, { minMinutes: 12, maxMinutes: 30, targetMinutes: 12 }, ctx())
    ).toMatchObject({
      break: { id: 'walk' },
      minutes: 12
    })
  })

  test('only a minute left: the eye rest', () => {
    expect(
      pickBreak(DEFAULT_BREAKS, { minMinutes: 0, maxMinutes: 1, targetMinutes: 14 }, ctx())?.break
        .id
    ).toBe('eyes')
  })

  test('not the one you just had, when another fits', () => {
    expect(pickBreak(DEFAULT_BREAKS, slot(5), ctx({ recent: ['stretch'] }))?.break.id).toBe('walk')
    const onlyStretch = DEFAULT_BREAKS.filter((b) => b.id === 'stretch')
    expect(pickBreak(onlyStretch, slot(5), ctx({ recent: ['stretch'] }))?.break.id).toBe('stretch')
  })

  test(`still for ${MOVE_AFTER_MINUTES} min or more: a break that moves you`, () => {
    expect(
      pickBreak(DEFAULT_BREAKS, slot(5), ctx({ stillForMinutes: MOVE_AFTER_MINUTES }))?.break.id
    ).toBe('walk')
    expect(
      pickBreak(DEFAULT_BREAKS, slot(5), ctx({ stillForMinutes: MOVE_AFTER_MINUTES - 1 }))?.break.id
    ).toBe('stretch')
  })

  test('swap (⟳): the excluded ones are left out', () => {
    expect(
      pickBreak(DEFAULT_BREAKS, slot(5), ctx({ exclude: ['stretch', 'walk'] }))?.break.id
    ).toBe('nothing')
  })

  test('switched-off breaks and breaks outside their hours are left out', () => {
    const lunch = BREAK_SUGGESTIONS.find((b) => b.id === 'lunch')!
    const list = [{ ...DEFAULT_BREAKS[1], enabled: false }, lunch]
    const budget = { minMinutes: 5, maxMinutes: 60, targetMinutes: 45 }
    expect(pickBreak(list, budget, ctx({ localMinute: 10 * 60 }))).toBeNull()
    expect(pickBreak(list, budget, ctx({ localMinute: 12 * 60 }))?.break.id).toBe('lunch')
  })

  test('hours may run past midnight', () => {
    const late: BreakDef = {
      ...DEFAULT_BREAKS[1],
      id: 'late',
      hours: { from: 22 * 60, to: 2 * 60 }
    }
    expect(pickBreak([late], slot(5), ctx({ localMinute: 23 * 60 }))?.break.id).toBe('late')
    expect(pickBreak([late], slot(5), ctx({ localMinute: 60 }))?.break.id).toBe('late')
    expect(pickBreak([late], slot(5), ctx({ localMinute: 12 * 60 }))).toBeNull()
  })

  test('nothing fits: null', () => {
    expect(pickBreak(DEFAULT_BREAKS, slot(90), ctx())).toBeNull()
  })
})

describe('rankBreaks (⟳ swap)', () => {
  test('every fitting break, each the pick once the ones before it are offered', () => {
    const ranked = rankBreaks(
      DEFAULT_BREAKS,
      { minMinutes: 0, maxMinutes: 30, targetMinutes: 5 },
      ctx()
    )
    expect(ranked[0]).toEqual(
      pickBreak(DEFAULT_BREAKS, { minMinutes: 0, maxMinutes: 30, targetMinutes: 5 }, ctx())
    )
    expect(new Set(ranked.map((r) => r.break.id)).size).toBe(ranked.length)
    expect(ranked.map((r) => r.break.id).sort()).toEqual(['eyes', 'nothing', 'stretch', 'walk'])
  })

  test('the last one taken comes last; none fits: empty', () => {
    const ranked = rankBreaks(DEFAULT_BREAKS, slot(5), ctx({ recent: ['stretch'] }))
    expect(ranked.at(-1)?.break.id).toBe('stretch')
    expect(rankBreaks(DEFAULT_BREAKS, slot(500), ctx())).toEqual([])
  })
})
