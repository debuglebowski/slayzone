import { describe, expect, it } from 'vitest'
import { localDay, rankCardContent, rankCardDue, type RankSummary } from './rankCard'

const summary = (over: Partial<RankSummary> = {}): RankSummary => ({
  rank: 12,
  rankedUsers: 150,
  above: { displayName: 'alex', tokenGap: 1_200_000 },
  ...over
})

describe('rankCardDue', () => {
  it('is due with no record, and once per local day', () => {
    expect(rankCardDue(null, '2026-12-04')).toBe(true)
    expect(rankCardDue({ shownOn: '2026-12-04', rank: 3 }, '2026-12-04')).toBe(false)
    expect(rankCardDue({ shownOn: '2026-12-03', rank: 3 }, '2026-12-04')).toBe(true)
  })
})

describe('localDay', () => {
  it('formats the local calendar day', () => {
    expect(localDay(new Date(2026, 0, 5, 23, 59))).toBe('2026-01-05')
  })
})

describe('rankCardContent', () => {
  it('the gap to the person above', () => {
    expect(rankCardContent(summary(), null)).toEqual({
      title: "You're #12 on the leaderboard",
      change: null,
      detail: '1.2M tokens to pass alex'
    })
  })

  it('climbing and falling since the last card', () => {
    expect(rankCardContent(summary(), 15).change).toEqual({ direction: 'up', places: 3 })
    expect(rankCardContent(summary(), 10).change).toEqual({ direction: 'down', places: 2 })
    expect(rankCardContent(summary(), 12).change).toBeNull()
  })

  it('small gaps and ties', () => {
    const near = (tokenGap: number) =>
      rankCardContent(summary({ above: { displayName: 'alex', tokenGap } }), null).detail
    expect(near(420)).toBe('420 tokens to pass alex')
    expect(near(0)).toBe('Tied with alex')
  })

  it('at the top: no one to pass', () => {
    expect(rankCardContent(summary({ rank: 1, above: null }), null).detail).toBe(
      'Top of 150 ranked users'
    )
  })
})
