import { describe, expect, it } from 'vitest'
import { currentTurnTimeEstimateChip, nextTurnTimeEstimateChip } from './turn-time-estimate'

const MIN = 60_000

describe('currentTurnTimeEstimateChip', () => {
  const now = 1_000_000_000

  it('is null with no estimate', () => {
    expect(currentTurnTimeEstimateChip(null, now)).toBeNull()
    expect(currentTurnTimeEstimateChip(undefined, now)).toBeNull()
  })

  it('counts down whole minutes left, rounding up', () => {
    expect(currentTurnTimeEstimateChip(now + 12 * MIN, now)).toEqual({
      text: 'turn ~12m left',
      overdue: false,
      title: 'Current turn time estimate: ~12 min left'
    })
    expect(currentTurnTimeEstimateChip(now + 30_000, now)?.text).toBe('turn ~1m left')
  })

  it('shows hours past an hour', () => {
    expect(currentTurnTimeEstimateChip(now + 90 * MIN, now)?.text).toBe('turn ~1h 30m left')
    expect(currentTurnTimeEstimateChip(now + 120 * MIN, now)?.text).toBe('turn ~2h left')
  })

  it('says how far over once the end passed', () => {
    expect(currentTurnTimeEstimateChip(now - 3 * MIN, now)).toEqual({
      text: 'turn +3m over',
      overdue: true,
      title: 'Current turn time estimate: 3 min over'
    })
    expect(currentTurnTimeEstimateChip(now, now)?.text).toBe('turn +0m over')
  })
})

describe('nextTurnTimeEstimateChip', () => {
  it('is null with no estimate', () => {
    expect(nextTurnTimeEstimateChip(null)).toBeNull()
    expect(nextTurnTimeEstimateChip(0)).toBeNull()
  })

  it('names the next turn', () => {
    expect(nextTurnTimeEstimateChip(45)).toEqual({
      text: 'next turn ~45m',
      title: 'Next turn time estimate: ~45 min'
    })
    expect(nextTurnTimeEstimateChip(90)?.text).toBe('next turn ~1h 30m')
  })
})
