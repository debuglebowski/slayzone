import { describe, expect, it } from 'vitest'
import {
  SLAY_MODE_VICTORY_LOOKS,
  VICTORY_PLAY_WINDOW_MS,
  formatVictoryClock,
  nextVictoryLook,
  playsVictory,
  victoryActions,
  victoryClock
} from './slayModeVictoryRules'

describe('victoryClock: what the all-slain card counts', () => {
  const now = 1_000_000

  it('agents running, one with a stated run: the soonest one still ahead', () => {
    expect(
      victoryClock({
        currentTurnEndsAt: [now + 90_000, null, now + 30_000],
        emptySince: now - 5_000,
        now
      })
    ).toEqual({ kind: 'eta', ms: 30_000 })
  })

  it('a stated run already over counts as none: queue empty since it emptied', () => {
    expect(
      victoryClock({ currentTurnEndsAt: [now - 1, null], emptySince: now - 65_000, now })
    ).toEqual({
      kind: 'empty',
      ms: 65_000
    })
  })

  it('agents running, none with a stated run: queue empty for', () => {
    expect(
      victoryClock({ currentTurnEndsAt: [null, undefined], emptySince: now - 1_000, now })
    ).toEqual({
      kind: 'empty',
      ms: 1_000
    })
  })

  it('no agents running: idle', () => {
    expect(victoryClock({ currentTurnEndsAt: [], emptySince: now, now })).toEqual({ kind: 'idle' })
  })

  it('a clock never reads below zero (emptied a moment "after" now)', () => {
    expect(victoryClock({ currentTurnEndsAt: [null], emptySince: now + 500, now })).toEqual({
      kind: 'empty',
      ms: 0
    })
  })
})

describe('formatVictoryClock', () => {
  it('m:ss under an hour, h:mm:ss from one; whole seconds, up for a countdown', () => {
    expect(formatVictoryClock(0)).toBe('0:00')
    expect(formatVictoryClock(5_400)).toBe('0:06')
    expect(formatVictoryClock(348_000)).toBe('5:48')
    expect(formatVictoryClock(3_600_000)).toBe('1:00:00')
    expect(formatVictoryClock(3_725_000)).toBe('1:02:05')
    expect(formatVictoryClock(-50)).toBe('0:00')
  })
})

describe('nextVictoryLook: the celebrations take turns', () => {
  it('goes round all three, the first one after none is Burst', () => {
    expect(nextVictoryLook(null)).toBe('burst')
    expect(nextVictoryLook('burst')).toBe('trophy')
    expect(nextVictoryLook('trophy')).toBe('dawn')
    expect(nextVictoryLook('dawn')).toBe('burst')
    expect(SLAY_MODE_VICTORY_LOOKS).toEqual(['burst', 'trophy', 'dawn'])
  })
})

describe('playsVictory: the celebration plays only for the moment itself', () => {
  it('plays right after the last task was slain, never later or with none', () => {
    expect(playsVictory(null, 10)).toBe(false)
    expect(playsVictory({ at: 0, look: 'burst' }, 10)).toBe(true)
    expect(playsVictory({ at: 0, look: 'burst' }, VICTORY_PLAY_WINDOW_MS + 1)).toBe(false)
  })
})

describe('victoryActions: the buttons under the card', () => {
  it('a break due while agents work: the break first, primary', () => {
    expect(victoryActions({ breakDue: true, working: 3, inbox: 4 })).toEqual({
      order: ['break', 'triage'],
      primary: 'break'
    })
  })

  it('no break due: Triage first, primary', () => {
    expect(victoryActions({ breakDue: false, working: 3, inbox: 4 })).toEqual({
      order: ['triage', 'break'],
      primary: 'triage'
    })
  })

  it('no agents running: Triage leads, even with a break due', () => {
    expect(victoryActions({ breakDue: true, working: 0, inbox: 4 })).toEqual({
      order: ['triage', 'break'],
      primary: 'triage'
    })
  })

  it('nothing in triage: no Triage; the break is the one way on', () => {
    expect(victoryActions({ breakDue: false, working: 0, inbox: 0 })).toEqual({
      order: ['break'],
      primary: 'break'
    })
  })

  it('tasks to refine: Refine after Triage, before the break', () => {
    expect(victoryActions({ breakDue: false, working: 0, inbox: 4, refine: 9 })).toEqual({
      order: ['triage', 'refine', 'break'],
      primary: 'triage'
    })
  })

  it('nothing in triage, tasks to refine: Refine leads', () => {
    expect(victoryActions({ breakDue: false, working: 2, inbox: 0, refine: 9 })).toEqual({
      order: ['refine', 'break'],
      primary: 'refine'
    })
  })

  it('a break due while agents work still leads Refine', () => {
    expect(victoryActions({ breakDue: true, working: 2, inbox: 0, refine: 9 })).toEqual({
      order: ['break', 'refine'],
      primary: 'break'
    })
  })
})
