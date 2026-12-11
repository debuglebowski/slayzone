import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import type { OAuthLoopbackResult } from '@slayzone/platform/client-host'

/**
 * OAuth for a desktop app (RFC 8252 §7.3): the sign-in opens in the person's browser,
 * which comes back to a one-shot HTTP listener on 127.0.0.1 with the code. The
 * listener answers one path, checks `state`, and closes. One sign-in at a time: a new
 * one cancels the one waiting.
 */

export const OAUTH_LOOPBACK_TIMEOUT_MS = 5 * 60_000
const CALLBACK_PATH = '/oauth/callback'

const page = (title: string, body: string): string =>
  `<!doctype html><meta charset="utf-8"><title>${title}</title>` +
  `<body style="font:16px system-ui;margin:4rem;text-align:center"><h1>${title}</h1><p>${body}</p></body>`

let waiting: { cancel: () => void } | null = null

export async function oauthLoopback(
  authorizeUrl: string,
  deps: { openExternal: (url: string) => Promise<void>; timeoutMs?: number }
): Promise<OAuthLoopbackResult> {
  const url = new URL(authorizeUrl)
  if (url.protocol !== 'https:') throw new Error('oauth.loopback: the sign-in URL must be https')
  const state = url.searchParams.get('state')
  if (!state) throw new Error('oauth.loopback: the sign-in URL has no state')
  waiting?.cancel()

  let finish: (r: OAuthLoopbackResult) => void = () => undefined
  const done = new Promise<OAuthLoopbackResult>((resolve) => {
    finish = resolve
  })
  const server: Server = createServer((req, res) => {
    const got = new URL(req.url ?? '/', 'http://127.0.0.1')
    if (got.pathname !== CALLBACK_PATH) {
      res.writeHead(404).end()
      return
    }
    if (got.searchParams.get('state') !== state) {
      res.writeHead(400, { 'content-type': 'text/html' })
      res.end(page('Sign-in failed', 'This sign-in did not come from SlayZone.'))
      return
    }
    const code = got.searchParams.get('code')
    const error = got.searchParams.get('error')
    res.writeHead(200, { 'content-type': 'text/html' })
    res.end(
      code
        ? page('Signed in', 'You can close this tab and go back to SlayZone.')
        : page('Sign-in cancelled', 'You can close this tab.')
    )
    finish(
      code ? { status: 'ok', code, redirectUri } : { status: 'denied', error: error ?? 'no code' }
    )
  })
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject)
    server.listen(0, '127.0.0.1', () => resolve())
  })
  const { port } = server.address() as AddressInfo
  const redirectUri = `http://127.0.0.1:${port}${CALLBACK_PATH}`
  url.searchParams.set('redirect_uri', redirectUri)

  const timer = setTimeout(
    () => finish({ status: 'timeout' }),
    deps.timeoutMs ?? OAUTH_LOOPBACK_TIMEOUT_MS
  )
  const me = { cancel: () => finish({ status: 'cancelled' }) }
  waiting = me
  try {
    await deps.openExternal(url.toString())
  } catch (err) {
    finish({ status: 'denied', error: err instanceof Error ? err.message : String(err) })
  }
  const result = await done
  clearTimeout(timer)
  if (waiting === me) waiting = null
  server.closeAllConnections()
  server.close()
  return result
}
