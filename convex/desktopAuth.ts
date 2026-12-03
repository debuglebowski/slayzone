/**
 * The desktop app's GitHub sign-in hop.
 *
 * Convex Auth v2 only returns to http(s) origins it is told to allow, and the
 * desktop app receives the result on its `slayzone://auth/callback` deep link.
 * So the OAuth flow returns to {@link DESKTOP_CALLBACK_PATH} on this deployment's
 * own site, which forwards the outcome to the deep link:
 *
 *   GitHub → <site>/oauth/github/callback (authGithub component, mints the ticket)
 *          → <site>/auth/desktop-callback?convexAuthCode=… | ?convexAuthError=…
 *          → slayzone://auth/callback?code=… | ?error=…
 *
 * The deep link keeps its `code` / `error` shape, so the hosts that catch it
 * (Electron main, the chromium-fork sidecar) parse it as before. The code alone
 * is useless: it redeems only together with the `state` the starting client holds.
 *
 * No Convex functions here (pure helpers), so it is safe to import anywhere.
 */

/** Path of the hop on this deployment's site (`CONVEX_SITE_URL`). */
export const DESKTOP_CALLBACK_PATH = '/auth/desktop-callback'

/** The desktop app's OAuth deep link. */
export const DESKTOP_DEEP_LINK = 'slayzone://auth/callback'

/** Query params Convex Auth's OAuth callback redirects back with. */
const CODE_PARAM = 'convexAuthCode'
const ERROR_PARAM = 'convexAuthError'

/** This deployment's site origin (`CONVEX_SITE_URL`), the one allowed return origin. */
export function siteOrigin(): string {
  const site = process.env.CONVEX_SITE_URL
  if (!site) throw new Error('CONVEX_SITE_URL is not set')
  return new URL(site).origin
}

/** Where the GitHub flow returns to: this deployment's hop. */
export function desktopRedirectTo(): string {
  return `${siteOrigin()}${DESKTOP_CALLBACK_PATH}`
}

/** The deep link for a hop request: its code, or its error (`oauth_error` when neither). */
export function desktopDeepLinkFor(requestUrl: string): string {
  const incoming = new URL(requestUrl)
  const target = new URL(DESKTOP_DEEP_LINK)
  const code = incoming.searchParams.get(CODE_PARAM)
  if (code) target.searchParams.set('code', code)
  else target.searchParams.set('error', incoming.searchParams.get(ERROR_PARAM) || 'oauth_error')
  return target.toString()
}
