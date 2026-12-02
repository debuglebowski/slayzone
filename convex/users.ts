import { vGithubProfile, type GithubProfile } from '@convex-dev/auth/methods/github/server'
import { v } from 'convex/values'
import { internalMutation } from './_generated/server'

// Convex Auth's user callbacks for GitHub (auth.ts). The app owns the `users` table;
// the `authGithub` component maps a GitHub account id to the user these create.

const githubMethod = v.object({ name: v.literal('github'), profile: vGithubProfile })

/** The `users` fields a GitHub profile sets. */
function githubFields(profile: GithubProfile) {
  return {
    githubId: profile.id,
    githubLogin: profile.login,
    name: profile.name,
    image: profile.avatarUrl,
    email: profile.email
  }
}

/** First GitHub sign-in: the app user. */
export const createGithubUser = internalMutation({
  args: { method: githubMethod },
  returns: v.id('users'),
  handler: async (ctx, { method }) => {
    const now = Date.now()
    return await ctx.db.insert('users', {
      ...githubFields(method.profile),
      createdAt: now,
      updatedAt: now
    })
  }
})

/** Every GitHub sign-in: keep the profile (login, name, avatar) current. */
export const onGithubSignIn = internalMutation({
  args: { method: githubMethod, userId: v.id('users') },
  returns: v.null(),
  handler: async (ctx, { method, userId }) => {
    await ctx.db.patch(userId, { ...githubFields(method.profile), updatedAt: Date.now() })
    return null
  }
})
