// Convex GitHub OAuth "sign-in start" — shared by the Electron-main host
// (`packages/apps/app/src/main/index.ts` githubSystemSignIn) and the
// chromium-fork sidecar (`packages/apps/hub/src/composition.ts`
// authGithubSystemSignIn). Both shells drive the SAME handshake: ask the
// deployment where its desktop hop is (`auth:desktopSignInRedirectTo`), start
// Convex Auth's GitHub flow returning there (`auth:startSignInWithGithub` → the
// GitHub authorize URL + the flow's `state`), then open that URL in the user's
// browser. GitHub returns to the deployment, whose hop forwards the one-time code
// to `slayzone://auth/callback` (convex/desktopAuth.ts). The two shells diverge
// only in HOW that deep link gets back to the renderer (Electron: the main process
// waits for `open-url` and returns the code inline; fork: the chromium shell
// forwards the deep-link to the sidecar socket, which pushes it over the
// `app.auth.onCallback` tRPC subscription). The start is identical, so it lives
// here — never reimplement it per shell.

// The hub's own sign-in Convex URL resolution lives with the `app.auth` router that
// calls it (`@slayzone/host-capabilities`); re-exported for this module's callers.
export { hubGithubSignInConvexUrl } from '@slayzone/host-capabilities/server'

/** The only deep link the flow may end on (the deployment's hop forwards to it). */
export const GITHUB_SIGN_IN_DEEP_LINK = 'slayzone://auth/callback'

export interface GithubSignInStart {
  /** The GitHub OAuth authorize URL to open in the user's browser. */
  redirect: string
  /**
   * The flow's `state`, which the renderer keeps (localStorage) and presents with the
   * callback's code to `auth:completeSignInWithGithub`: the code redeems only with it.
   */
  state: string
}

/** POST one Convex function over its HTTP API; the function's value, or a thrown error. */
async function callConvex(
  origin: string,
  kind: 'query' | 'mutation',
  path: string,
  args: Record<string, unknown>
): Promise<unknown> {
  const response = await fetch(`${origin}/api/${kind}`, {
    method: 'POST',
    // No `Convex-Client` header: the backend refuses (400) any value that is not
    // `<name>-<semver>`, and it only labels the caller.
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ path, format: 'json', args })
  })
  if (!response.ok) {
    throw new Error(`Auth bootstrap failed (${response.status})`)
  }
  const body = (await response.json()) as {
    status?: string
    value?: unknown
    errorMessage?: string
  }
  if (body.status === 'error') {
    throw new Error(body.errorMessage ?? 'Auth bootstrap failed')
  }
  if (body.status !== 'success') {
    throw new Error('Auth bootstrap returned an unexpected response')
  }
  return body.value
}

/**
 * Kick off a Convex GitHub OAuth flow. Returns the authorize URL + the flow's
 * `state`. Throws on any validation/bootstrap failure (callers map it to a
 * `{ ok: false, error }` result).
 *
 * @param redirectTo the deep link the flow ends on — only {@link GITHUB_SIGN_IN_DEEP_LINK}.
 */
export async function requestGithubSignInStart(
  convexUrl: string,
  redirectTo: string
): Promise<GithubSignInStart> {
  let convexSite: URL
  try {
    convexSite = new URL(convexUrl)
  } catch {
    throw new Error('Convex URL is invalid')
  }
  if (convexSite.protocol !== 'https:' && convexSite.protocol !== 'http:') {
    throw new Error('Convex URL must use http or https')
  }
  if (redirectTo !== GITHUB_SIGN_IN_DEEP_LINK) {
    throw new Error(`Unsupported redirect URI: ${redirectTo}`)
  }

  const hop = await callConvex(convexSite.origin, 'query', 'auth:desktopSignInRedirectTo', {})
  if (typeof hop !== 'string' || !hop) {
    throw new Error('Auth bootstrap returned no desktop redirect')
  }
  const start = (await callConvex(convexSite.origin, 'mutation', 'auth:startSignInWithGithub', {
    redirectTo: hop
  })) as { redirect?: unknown; state?: unknown } | null

  const redirect = start?.redirect
  const state = start?.state
  if (typeof redirect !== 'string' || !redirect || typeof state !== 'string' || !state) {
    throw new Error('Auth bootstrap response missing redirect or state')
  }

  let redirectUrl: URL
  try {
    redirectUrl = new URL(redirect)
  } catch {
    throw new Error('Auth bootstrap returned an invalid redirect URL')
  }
  if (redirectUrl.protocol !== 'https:') {
    throw new Error('GitHub sign-in URL must use https')
  }

  return { redirect: redirectUrl.toString(), state }
}

/**
 * Parse a `slayzone://auth/callback?code=…` deep-link URL into its OAuth
 * callback payload. Mirrors the Electron-main `handleOAuthDeepLink` extraction
 * (query OR hash params; `error_description` preferred over `error`). Returns
 * `null` when the URL is unparseable or is not an auth callback.
 */
export function parseAuthCallbackUrl(url: string): { code?: string; error?: string } | null {
  let parsed: URL
  try {
    parsed = new URL(url)
  } catch {
    return null
  }
  const normalizedPath = parsed.pathname.replace(/\/+$/, '')
  const isAuthCallback =
    (parsed.hostname === 'auth' && normalizedPath === '/callback') ||
    // Some platforms normalize custom URLs as slayzone:///auth/callback
    (parsed.hostname === '' && normalizedPath === '/auth/callback')
  if (!isAuthCallback) return null

  const hashParams = new URLSearchParams(
    parsed.hash.startsWith('#') ? parsed.hash.slice(1) : parsed.hash
  )
  const code = parsed.searchParams.get('code') ?? hashParams.get('code') ?? undefined
  const error =
    parsed.searchParams.get('error_description') ??
    parsed.searchParams.get('error') ??
    hashParams.get('error_description') ??
    hashParams.get('error') ??
    undefined
  return { code, error }
}
