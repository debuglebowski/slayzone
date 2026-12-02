import { defineSchema, defineTable } from 'convex/server'
import { v } from 'convex/values'
import { legacyAuthTables } from './legacyAuthTables'

export default defineSchema({
  // Convex Auth v1's tables, kept until `migrations:authV1ToV2` has emptied them.
  ...legacyAuthTables,

  users: defineTable({
    // Profile fields (Convex Auth v1 required them; v2 leaves the users table to the app)
    name: v.optional(v.string()),
    image: v.optional(v.string()),
    email: v.optional(v.string()),
    emailVerificationTime: v.optional(v.number()),
    phone: v.optional(v.string()),
    phoneVerificationTime: v.optional(v.number()),
    isAnonymous: v.optional(v.boolean()),

    // App-specific identity/profile fields
    tokenIdentifier: v.optional(v.string()), // pre-Convex-Auth rows only
    githubId: v.optional(v.string()), // GitHub's numeric user id
    githubLogin: v.optional(v.string()),
    createdAt: v.optional(v.number()),
    updatedAt: v.optional(v.number())
  })
    .index('email', ['email'])
    .index('phone', ['phone'])
    .index('by_tokenIdentifier', ['tokenIdentifier'])
    .index('by_githubId', ['githubId']),

  leaderboardDailyStats: defineTable({
    userId: v.id('users'),
    date: v.string(), // YYYY-MM-DD
    totalTokens: v.number(),
    totalCompletedTasks: v.number(),
    updatedAt: v.number()
  })
    .index('by_userId', ['userId'])
    .index('by_date', ['date'])
    .index('by_userId_and_date', ['userId', 'date'])
})
