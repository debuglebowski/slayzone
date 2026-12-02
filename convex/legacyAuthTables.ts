import { defineTable } from 'convex/server'
import { v } from 'convex/values'

/**
 * Convex Auth v1's tables (`authTables` of @convex-dev/auth 0.0.x, minus `users`),
 * verbatim. v2 keeps its state in components, so these are only read and emptied by
 * the one-time `migrations:authV1ToV2` run. Remove them (and the migration) once
 * every deployment has run it and they are empty.
 */
export const legacyAuthTables = {
  authSessions: defineTable({
    userId: v.id('users'),
    expirationTime: v.number()
  }).index('userId', ['userId']),
  authAccounts: defineTable({
    userId: v.id('users'),
    provider: v.string(),
    providerAccountId: v.string(),
    secret: v.optional(v.string()),
    emailVerified: v.optional(v.string()),
    phoneVerified: v.optional(v.string())
  })
    .index('userIdAndProvider', ['userId', 'provider'])
    .index('providerAndAccountId', ['provider', 'providerAccountId']),
  authRefreshTokens: defineTable({
    sessionId: v.id('authSessions'),
    expirationTime: v.number(),
    firstUsedTime: v.optional(v.number()),
    parentRefreshTokenId: v.optional(v.id('authRefreshTokens'))
  })
    .index('sessionId', ['sessionId'])
    .index('sessionIdAndParentRefreshTokenId', ['sessionId', 'parentRefreshTokenId']),
  authVerificationCodes: defineTable({
    accountId: v.id('authAccounts'),
    provider: v.string(),
    code: v.string(),
    expirationTime: v.number(),
    verifier: v.optional(v.string()),
    emailVerified: v.optional(v.string()),
    phoneVerified: v.optional(v.string())
  })
    .index('accountId', ['accountId'])
    .index('code', ['code']),
  authVerifiers: defineTable({
    sessionId: v.optional(v.id('authSessions')),
    signature: v.optional(v.string())
  }).index('signature', ['signature']),
  authRateLimits: defineTable({
    identifier: v.string(),
    lastAttemptTime: v.number(),
    attemptsLeft: v.number()
  }).index('identifier', ['identifier'])
}
