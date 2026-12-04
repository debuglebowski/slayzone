import { v } from 'convex/values'
import { mutation, query, type MutationCtx, type QueryCtx } from './_generated/server'
import { getAuthUserId } from '@convex-dev/auth/server'
import { components } from './_generated/api'
import type { Doc, Id } from './_generated/dataModel'

const PERIOD_VALUES = v.union(
  v.literal('daily'),
  v.literal('weekly'),
  v.literal('monthly'),
  v.literal('all-time')
)

/**
 * The signed-in user's row, or null. Convex Auth v2's token subject is a session, so the
 * user comes from `getAuthUserId` (null once the session is signed out, revoked or expired).
 */
async function currentUser(ctx: QueryCtx | MutationCtx): Promise<Doc<'users'> | null> {
  const userId = await getAuthUserId(ctx)
  return userId ? await ctx.db.get(userId) : null
}

/** The signed-in user's row; throws when signed out. */
async function requireUser(ctx: QueryCtx | MutationCtx): Promise<Doc<'users'>> {
  const user = await currentUser(ctx)
  if (!user) throw new Error('Unauthorized')
  return user
}

function displayNameForUser(user: Doc<'users'>): string {
  return user.githubLogin ?? user.name ?? 'Unknown'
}

function parseGithubNumericId(value: string | null | undefined): string | null {
  if (!value) return null
  return /^\d+$/.test(value) ? value : null
}

export const getMyBestRank = query({
  args: {},
  handler: async (ctx) => {
    const user = await currentUser(ctx)
    if (!user) return null

    const stats = await ctx.db.query('leaderboardDailyStats').collect()

    const tokenTotals = new Map<Id<'users'>, number>()
    const taskTotals = new Map<Id<'users'>, number>()
    for (const s of stats) {
      tokenTotals.set(s.userId, (tokenTotals.get(s.userId) ?? 0) + s.totalTokens)
      taskTotals.set(s.userId, (taskTotals.get(s.userId) ?? 0) + s.totalCompletedTasks)
    }

    const tokenRank = Array.from(tokenTotals.entries())
      .sort((a, b) => b[1] - a[1])
      .findIndex(([id]) => id === user._id)
    const taskRank = Array.from(taskTotals.entries())
      .sort((a, b) => b[1] - a[1])
      .findIndex(([id]) => id === user._id)

    const best = Math.min(
      tokenRank === -1 ? Infinity : tokenRank + 1,
      taskRank === -1 ? Infinity : taskRank + 1
    )
    return best === Infinity ? null : best
  }
})

/** Returns the ISO date cutoff string (YYYY-MM-DD) for a period, or null for all-time. */
function getDateCutoff(period: string): string | null {
  const now = new Date()
  if (period === 'daily') {
    return now.toISOString().slice(0, 10)
  }
  if (period === 'weekly') {
    const d = new Date(now)
    d.setDate(d.getDate() - 6)
    return d.toISOString().slice(0, 10)
  }
  if (period === 'monthly') {
    const d = new Date(now)
    d.setDate(d.getDate() - 29)
    return d.toISOString().slice(0, 10)
  }
  return null
}

// The profile itself is refreshed from GitHub on every sign-in (users.ts onGithubSignIn).
export const syncViewerProfile = mutation({
  args: {},
  handler: async (ctx) => {
    const user = await requireUser(ctx)
    return { userId: user._id }
  }
})

export const syncDailyStats = mutation({
  args: {
    days: v.array(
      v.object({
        date: v.string(),
        totalTokens: v.number(),
        totalCompletedTasks: v.number()
      })
    )
  },
  handler: async (ctx, args) => {
    const userId = (await requireUser(ctx))._id
    const now = Date.now()

    for (const day of args.days) {
      if (day.totalTokens < 0 || day.totalCompletedTasks < 0) continue

      const existing = await ctx.db
        .query('leaderboardDailyStats')
        .withIndex('by_userId_and_date', (q) => q.eq('userId', userId).eq('date', day.date))
        .first()

      if (existing) {
        await ctx.db.patch(existing._id, {
          totalTokens: day.totalTokens,
          totalCompletedTasks: day.totalCompletedTasks,
          updatedAt: now
        })
      } else {
        await ctx.db.insert('leaderboardDailyStats', {
          userId,
          date: day.date,
          totalTokens: day.totalTokens,
          totalCompletedTasks: day.totalCompletedTasks,
          updatedAt: now
        })
      }
    }

    return { synced: args.days.length }
  }
})

export const getMyTotals = query({
  args: {},
  handler: async (ctx) => {
    const user = await currentUser(ctx)

    if (!user) {
      return null
    }

    const githubNumericId = parseGithubNumericId(user.githubId ?? null)

    const stats = await ctx.db
      .query('leaderboardDailyStats')
      .withIndex('by_userId', (q) => q.eq('userId', user._id))
      .collect()

    const totalTokens = stats.reduce((sum, s) => sum + s.totalTokens, 0)
    const totalCompletedTasks = stats.reduce((sum, s) => sum + s.totalCompletedTasks, 0)
    const lastUpdated = stats.reduce((max, s) => Math.max(max, s.updatedAt), 0)

    return {
      user: {
        id: user._id,
        githubId: user.githubId ?? null,
        githubNumericId,
        githubLogin: user.githubLogin ?? null,
        name: user.name ?? null,
        image: user.image ?? null
      },
      totals: stats.length > 0 ? { totalTokens, totalCompletedTasks, updatedAt: lastUpdated } : null
    }
  }
})

export const forgetMe = mutation({
  args: {},
  handler: async (ctx) => {
    const user = await currentUser(ctx)

    if (!user) {
      return { deleted: false, reason: 'user-not-found' as const }
    }

    const stats = await ctx.db
      .query('leaderboardDailyStats')
      .withIndex('by_userId', (q) => q.eq('userId', user._id))
      .collect()
    for (const stat of stats) {
      await ctx.db.delete(stat._id)
    }

    // The user's GitHub account link (authGithub component) and sessions (auth component).
    const { deleted: deletedAccounts } = await ctx.runMutation(
      components.authGithub.provider.deleteUser,
      { userId: user._id }
    )
    const sessions = await ctx.runQuery(components.auth.public.listSessions, { userId: user._id })
    const revoked = await ctx.runMutation(components.auth.public.revokeSessions, {
      sessionIds: sessions.map((session) => session.sessionId)
    })

    await ctx.db.delete(user._id)

    return {
      deleted: true,
      deletedDailyStats: stats.length,
      deletedAccounts,
      deletedSessions: revoked.length
    }
  }
})

async function getViewerUserId(ctx: QueryCtx): Promise<Id<'users'> | null> {
  return await getAuthUserId(ctx)
}

export const topByTotalTokens = query({
  args: {
    limit: v.optional(v.number()),
    period: v.optional(PERIOD_VALUES)
  },
  handler: async (ctx, args) => {
    const limit = Math.min(Math.max(args.limit ?? 25, 1), 100)
    const cutoff = getDateCutoff(args.period ?? 'all-time')

    const stats = cutoff
      ? await ctx.db
          .query('leaderboardDailyStats')
          .withIndex('by_date', (q) => q.gte('date', cutoff))
          .collect()
      : await ctx.db.query('leaderboardDailyStats').collect()

    const userTotals = new Map<Id<'users'>, number>()
    for (const s of stats) {
      userTotals.set(s.userId, (userTotals.get(s.userId) ?? 0) + s.totalTokens)
    }

    const allEntries = (
      await Promise.all(
        Array.from(userTotals.entries()).map(async ([userId, totalTokens]) => {
          const user = await ctx.db.get(userId)
          return {
            userId,
            displayName: user ? displayNameForUser(user) : 'Unknown',
            githubLogin: user?.githubLogin ?? null,
            image: user?.image ?? null,
            totalTokens
          }
        })
      )
    ).sort((a, b) => b.totalTokens - a.totalTokens)

    const viewerUserId = await getViewerUserId(ctx)
    const viewerRank = viewerUserId ? allEntries.findIndex((e) => e.userId === viewerUserId) : -1
    const viewer = viewerRank >= limit ? { ...allEntries[viewerRank], rank: viewerRank + 1 } : null

    return { entries: allEntries.slice(0, limit), viewer }
  }
})

export const topByCompletedTasks = query({
  args: {
    limit: v.optional(v.number()),
    period: v.optional(PERIOD_VALUES)
  },
  handler: async (ctx, args) => {
    const limit = Math.min(Math.max(args.limit ?? 25, 1), 100)
    const cutoff = getDateCutoff(args.period ?? 'all-time')

    const stats = cutoff
      ? await ctx.db
          .query('leaderboardDailyStats')
          .withIndex('by_date', (q) => q.gte('date', cutoff))
          .collect()
      : await ctx.db.query('leaderboardDailyStats').collect()

    const userTotals = new Map<Id<'users'>, number>()
    for (const s of stats) {
      userTotals.set(s.userId, (userTotals.get(s.userId) ?? 0) + s.totalCompletedTasks)
    }

    const allEntries = (
      await Promise.all(
        Array.from(userTotals.entries()).map(async ([userId, totalCompletedTasks]) => {
          const user = await ctx.db.get(userId)
          return {
            userId,
            displayName: user ? displayNameForUser(user) : 'Unknown',
            githubLogin: user?.githubLogin ?? null,
            image: user?.image ?? null,
            totalCompletedTasks
          }
        })
      )
    ).sort((a, b) => b.totalCompletedTasks - a.totalCompletedTasks)

    const viewerUserId = await getViewerUserId(ctx)
    const viewerRank = viewerUserId ? allEntries.findIndex((e) => e.userId === viewerUserId) : -1
    const viewer = viewerRank >= limit ? { ...allEntries[viewerRank], rank: viewerRank + 1 } : null

    return { entries: allEntries.slice(0, limit), viewer }
  }
})

/**
 * The signed-in user's place on the all-time tokens board (the leaderboard's first
 * table), for the sidebar's once-a-day rank card: their rank, how many people are
 * ranked, and who is one place above with the token gap to pass them. Null when
 * signed out or not on the board yet. Read once a day as a one-shot query, never
 * subscribed: it scans every daily-stats row.
 */
export const getMyRankSummary = query({
  args: {},
  handler: async (ctx) => {
    const userId = await getViewerUserId(ctx)
    if (!userId) return null

    const stats = await ctx.db.query('leaderboardDailyStats').collect()
    const totals = new Map<Id<'users'>, number>()
    for (const s of stats) totals.set(s.userId, (totals.get(s.userId) ?? 0) + s.totalTokens)

    const ranked = Array.from(totals.entries()).sort((a, b) => b[1] - a[1])
    const index = ranked.findIndex(([id]) => id === userId)
    if (index === -1) return null

    const aboveEntry = index > 0 ? ranked[index - 1] : null
    const aboveUser = aboveEntry ? await ctx.db.get(aboveEntry[0]) : null
    return {
      rank: index + 1,
      rankedUsers: ranked.length,
      above: aboveEntry
        ? {
            displayName: aboveUser ? displayNameForUser(aboveUser) : 'Unknown',
            tokenGap: aboveEntry[1] - ranked[index][1]
          }
        : null
    }
  }
})
