import { v } from 'convex/values'
import { components, internal } from './_generated/api'
import { internalMutation, type MutationCtx } from './_generated/server'

/**
 * One-time move from Convex Auth v1 (0.0.x) to v2. Run once per deployment, right
 * after deploying v2:
 *
 *   npx convex run migrations:authV1ToV2 [--prod]
 *
 * 1. Every v1 GitHub account (`authAccounts`) becomes an account in the `authGithub`
 *    component for the SAME app user, so a returning user signs back in to their user
 *    and leaderboard stats instead of a new, empty one. The user's `githubId` is set to
 *    the GitHub id (v1 stored a session subject there).
 * 2. Every other v1 table is emptied. v1 sessions cannot be carried over (v2 sessions
 *    live in the `auth` component), so every user is signed out once.
 *
 * Idempotent: an account already in the component is not added twice, and a re-run
 * after a finished one finds nothing. Works in batches that schedule the next one, so a
 * large table never exceeds one mutation's limits. Progress goes to the logs.
 */

const BATCH = 100

const PHASES = [
  'authAccounts',
  'authVerificationCodes',
  'authRefreshTokens',
  'authVerifiers',
  'authSessions',
  'authRateLimits'
] as const
type Phase = (typeof PHASES)[number]

async function moveAccounts(ctx: MutationCtx): Promise<number> {
  const accounts = await ctx.db.query('authAccounts').take(BATCH)
  for (const account of accounts) {
    const user = await ctx.db.get(account.userId)
    if (account.provider === 'github' && user !== null) {
      const known = await ctx.runQuery(components.authGithub.provider.getUserIdByAccount, {
        providerAccountId: account.providerAccountId
      })
      if (known === null) {
        await ctx.runMutation(components.authGithub.provider._internal_dangerous_createAccount, {
          providerAccountId: account.providerAccountId,
          userId: account.userId
        })
      } else if (known !== account.userId) {
        console.warn(
          `authV1ToV2: GitHub account ${account.providerAccountId} already belongs to ${known}, not ${account.userId}`
        )
      }
      await ctx.db.patch(user._id, { githubId: account.providerAccountId })
    } else if (account.provider !== 'github') {
      console.warn(`authV1ToV2: dropping ${account.provider} account ${account._id}`)
    }
    const codes = await ctx.db
      .query('authVerificationCodes')
      .withIndex('accountId', (q) => q.eq('accountId', account._id))
      .collect()
    for (const code of codes) await ctx.db.delete(code._id)
    await ctx.db.delete(account._id)
  }
  return accounts.length
}

async function clearBatch(
  ctx: MutationCtx,
  table: Exclude<Phase, 'authAccounts'>
): Promise<number> {
  const rows = await ctx.db.query(table).take(BATCH)
  for (const row of rows) await ctx.db.delete(row._id)
  return rows.length
}

export const authV1ToV2 = internalMutation({
  args: { phase: v.optional(v.number()), done: v.optional(v.number()) },
  returns: v.null(),
  handler: async (ctx, args) => {
    const index = args.phase ?? 0
    const phase = PHASES[index]
    if (phase === undefined) {
      console.log('authV1ToV2: finished')
      return null
    }
    const handled =
      phase === 'authAccounts' ? await moveAccounts(ctx) : await clearBatch(ctx, phase)
    const done = (args.done ?? 0) + handled
    // A full batch may have more behind it; a short one finished the table.
    const next = handled === BATCH ? { phase: index, done } : { phase: index + 1, done: 0 }
    if (next.phase !== index) console.log(`authV1ToV2: ${phase} — ${done} rows`)
    await ctx.scheduler.runAfter(0, internal.migrations.authV1ToV2, next)
    return null
  }
})
