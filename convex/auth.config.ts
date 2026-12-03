import type { AuthConfig } from 'convex/server'
import { convexAuthProvider } from '@convex-dev/auth/server'

// The deployment signs Convex Auth's access tokens itself (`ctx.auth.signJwt`):
// no JWT_PRIVATE_KEY / JWKS env vars.
export default {
  providers: [convexAuthProvider()]
} satisfies AuthConfig
