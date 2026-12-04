import { formatTokens } from './LeaderboardPage.utils'

/** `leaderboard.getMyRankSummary`'s result (convex/leaderboard.ts). */
export interface RankSummary {
  rank: number
  rankedUsers: number
  above: { displayName: string; tokenGap: number } | null
}

/** The last rank card this device showed: on which local day, at which rank. */
export interface RankCardRecord {
  shownOn: string
  rank: number
}

export interface RankCardContent {
  title: string
  /** Places moved since the previous card; null when unchanged or there was none. */
  change: { direction: 'up' | 'down'; places: number } | null
  detail: string
}

/** The local calendar day, `YYYY-MM-DD`: the card's once-a-day key. */
export function localDay(date: Date): string {
  const pad = (n: number): string => String(n).padStart(2, '0')
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`
}

/** At most one card per local day. */
export function rankCardDue(record: RankCardRecord | null, today: string): boolean {
  return record?.shownOn !== today
}

export function rankCardContent(
  summary: RankSummary,
  previousRank: number | null
): RankCardContent {
  const moved = previousRank === null ? 0 : previousRank - summary.rank
  return {
    title: `You're #${summary.rank} on the leaderboard`,
    change: moved === 0 ? null : { direction: moved > 0 ? 'up' : 'down', places: Math.abs(moved) },
    detail: summary.above ? passDetail(summary.above) : `Top of ${summary.rankedUsers} ranked users`
  }
}

function passDetail(above: NonNullable<RankSummary['above']>): string {
  if (above.tokenGap <= 0) return `Tied with ${above.displayName}`
  const gap = above.tokenGap < 1_000 ? String(above.tokenGap) : formatTokens(above.tokenGap)
  return `${gap} tokens to pass ${above.displayName}`
}
