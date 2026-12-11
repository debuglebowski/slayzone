/**
 * oauth.loopback: the browser comes back to a one-shot listener on 127.0.0.1 with the
 * code. `state` must match; the redirect is set on the sign-in URL; a new sign-in
 * cancels the one waiting; no answer in time is a timeout.
 */
import { describe, expect, it } from 'vitest'
import { oauthLoopback } from './oauth-loopback'

const AUTH = 'https://accounts.example/auth?client_id=c&state=s1'

/** A browser: opens the sign-in URL, and goes to `back(redirect)` after it. */
const browser = (back: (redirect: URL) => string) => {
  const opened: string[] = []
  return {
    opened,
    openExternal: async (url: string) => {
      opened.push(url)
      const redirect = new URL(new URL(url).searchParams.get('redirect_uri') ?? '')
      setTimeout(() => void fetch(back(redirect)).catch(() => undefined), 10)
    }
  }
}

describe('oauthLoopback', () => {
  it('returns the code from the loopback, the redirect it set', async () => {
    const b = browser((r) => `${r}?state=s1&code=abc`)
    const r = await oauthLoopback(AUTH, b)
    expect(r).toMatchObject({ status: 'ok', code: 'abc' })
    const redirect = new URL(b.opened[0]).searchParams.get('redirect_uri')
    expect(redirect).toMatch(/^http:\/\/127\.0\.0\.1:\d+\/oauth\/callback$/)
    expect(r.status === 'ok' && r.redirectUri).toBe(redirect)
  })

  it('ignores a callback with another state; the denial comes through', async () => {
    const b = browser((r) => `${r}?state=wrong&code=evil`)
    const pending = oauthLoopback(AUTH, { ...b, timeoutMs: 300 })
    expect(await pending).toEqual({ status: 'timeout' })

    const denied = browser((r) => `${r}?state=s1&error=access_denied`)
    expect(await oauthLoopback(AUTH, denied)).toEqual({ status: 'denied', error: 'access_denied' })
  })

  it('a new sign-in cancels the one waiting', async () => {
    const first = oauthLoopback(AUTH, { openExternal: async () => undefined, timeoutMs: 5000 })
    await new Promise((r) => setTimeout(r, 20))
    const second = oauthLoopback(
      AUTH,
      browser((r) => `${r}?state=s1&code=two`)
    )
    expect(await first).toEqual({ status: 'cancelled' })
    expect(await second).toMatchObject({ status: 'ok', code: 'two' })
  })

  it('refuses a sign-in URL that is not https or has no state', async () => {
    const open = { openExternal: async () => undefined }
    await expect(oauthLoopback('http://accounts.example/auth?state=s', open)).rejects.toThrow(
      /https/
    )
    await expect(oauthLoopback('https://accounts.example/auth', open)).rejects.toThrow(/state/)
  })
})
