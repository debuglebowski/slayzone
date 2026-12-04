// @vitest-environment jsdom
/**
 * The Leaderboard button's nudge: untouched without Convex; for a signed-in user the
 * rank card shows once per local day (one-shot query), and clicking it opens the board.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { LEADERBOARD_AUTH_DISABLED, type LeaderboardAuthState } from './auth'

let auth: LeaderboardAuthState = LEADERBOARD_AUTH_DISABLED
const query = vi.fn()
vi.mock('./convexAuth', () => ({
  useLeaderboardAuth: () => auth,
  ConvexScope: ({ children }: { children: React.ReactNode }) => <>{children}</>
}))
vi.mock('convex/react', () => ({ useConvex: () => ({ query }) }))
vi.mock('convex/_generated/api', () => ({
  api: { leaderboard: { getMyRankSummary: 'getMyRankSummary' } }
}))
vi.mock('@slayzone/telemetry/client', () => ({ useTrack: () => ({ track: vi.fn() }) }))

import { LeaderboardNudge } from './LeaderboardNudge'

const signedIn: LeaderboardAuthState = {
  ...LEADERBOARD_AUTH_DISABLED,
  configured: true,
  unavailable: null,
  isAuthenticated: true
}

function mount(onOpen = vi.fn()) {
  render(
    <LeaderboardNudge onOpen={onOpen}>
      <button type="button">Leaderboard</button>
    </LeaderboardNudge>
  )
  return onOpen
}

async function passFirstCheck(): Promise<void> {
  await act(async () => {
    vi.advanceTimersByTime(4_000)
    await Promise.resolve()
  })
}

beforeEach(() => {
  vi.useFakeTimers()
  vi.setSystemTime(new Date(2026, 11, 4, 10))
  localStorage.clear()
  query.mockReset()
  query.mockResolvedValue({
    rank: 12,
    rankedUsers: 150,
    above: { displayName: 'alex', tokenGap: 1_200_000 }
  })
})

afterEach(() => {
  cleanup()
  vi.useRealTimers()
})

describe('LeaderboardNudge', () => {
  it('without Convex: just the button, no query', async () => {
    auth = LEADERBOARD_AUTH_DISABLED
    mount()
    await passFirstCheck()
    expect(screen.getByRole('button', { name: 'Leaderboard' })).toBeTruthy()
    expect(screen.queryByTestId('leaderboard-nudge')).toBeNull()
    expect(query).not.toHaveBeenCalled()
  })

  it('signed out: decorated, but no rank card', async () => {
    auth = { ...signedIn, isAuthenticated: false }
    mount()
    await passFirstCheck()
    expect(screen.getByTestId('leaderboard-nudge')).toBeTruthy()
    expect(query).not.toHaveBeenCalled()
  })

  it('signed in: the card shows once a day and opens the board', async () => {
    auth = signedIn
    const onOpen = mount()
    await passFirstCheck()
    const card = screen.getByTestId('leaderboard-rank-card')
    expect(card.textContent).toContain("You're #12 on the leaderboard")
    expect(card.textContent).toContain('1.2M tokens to pass alex')
    fireEvent.click(card)
    expect(onOpen).toHaveBeenCalledOnce()

    cleanup()
    query.mockClear()
    mount()
    await passFirstCheck()
    expect(query).not.toHaveBeenCalled()
    expect(screen.queryByTestId('leaderboard-rank-card')).toBeNull()
  })

  it('the next day: shows the change since the last card', async () => {
    auth = signedIn
    localStorage.setItem(
      'slayzone:leaderboard-rank-card',
      JSON.stringify({ shownOn: '2026-12-03', rank: 15 })
    )
    mount()
    await passFirstCheck()
    expect(screen.getByTestId('leaderboard-rank-card').textContent).toContain('3')
    expect(JSON.parse(localStorage.getItem('slayzone:leaderboard-rank-card')!)).toEqual({
      shownOn: '2026-12-04',
      rank: 12
    })
  })
})
