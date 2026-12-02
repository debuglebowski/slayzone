import { httpRouter } from 'convex/server'
import { httpAction } from './_generated/server'
import { DESKTOP_CALLBACK_PATH, desktopDeepLinkFor } from './desktopAuth'

// Convex Auth's own routes (GitHub's OAuth callback) are served by the `authGithub`
// component under its `httpPrefix` (convex.config.ts), not registered here.
const http = httpRouter()

http.route({
  path: DESKTOP_CALLBACK_PATH,
  method: 'GET',
  handler: httpAction(async (_ctx, request) => {
    return new Response(null, {
      status: 302,
      headers: { Location: desktopDeepLinkFor(request.url), 'Cache-Control': 'no-store' }
    })
  })
})

export default http
