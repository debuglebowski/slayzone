import { setupConvexAuth } from '@convex-dev/auth/server'
import { setupGithub } from '@convex-dev/auth/methods/github/server'
import { v } from 'convex/values'
import { components, internal } from './_generated/api'
import { query } from './_generated/server'
import { desktopRedirectTo, siteOrigin } from './desktopAuth'

const core = setupConvexAuth({ component: components.auth })

/** Session functions the client's `ConvexAuthProvider` calls (its `api` prop). */
export const { signOut, refreshSession, isAuthenticated } = core

/**
 * GitHub sign-in. The flow may only return to this deployment's own site: the desktop
 * hop there forwards it to `slayzone://auth/callback` (desktopAuth.ts).
 */
export const { startSignInWithGithub, completeSignInWithGithub } = setupGithub(core, {
  component: components.authGithub,
  allowedRedirectOrigins: [siteOrigin()]
}).attachUserCallbacks({
  createUser: internal.users.createGithubUser,
  onSignIn: internal.users.onGithubSignIn
})

/**
 * The `redirectTo` a desktop host passes to `startSignInWithGithub`: this deployment's
 * hop to the deep link. Asked of the server so no client derives a site URL.
 */
export const desktopSignInRedirectTo = query({
  args: {},
  returns: v.string(),
  handler: async () => desktopRedirectTo()
})
