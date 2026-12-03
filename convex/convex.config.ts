import { defineApp } from 'convex/server'
import { v } from 'convex/values'
import auth from '@convex-dev/auth/convex.config'
import authGithub from '@convex-dev/auth/components/github/convex.config'

// Convex Auth v2 runs as components. The core (`auth`, the default name
// `getAuthUserId` and `convexAuthProvider()` expect) owns sessions; `authGithub`
// owns the GitHub accounts and serves GitHub's OAuth callback at
// `<site>/oauth/github/callback` — the URL registered on the GitHub OAuth app.
const app = defineApp({
  env: {
    AUTH_GITHUB_ID: v.string(),
    AUTH_GITHUB_SECRET: v.string()
  }
})

app.use(auth)
app.use(authGithub, {
  httpPrefix: '/oauth/github',
  env: {
    CLIENT_ID: app.env.AUTH_GITHUB_ID,
    CLIENT_SECRET: app.env.AUTH_GITHUB_SECRET
  }
})

export default app
