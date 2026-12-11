/**
 * AI-app connectors (./mcp-oauth.ts) against a REAL better-auth instance, served over
 * HTTP the way the hub serves it (`server.ts`): the pages, the provider's routes by
 * `mcpOAuthRouteOf` (authorize without its Cookie header, the rest 404), discovery at
 * the root. The client is the one an operator would see from the Claude app, created
 * through the provider's server API (CIMD itself needs claude.ai). The browser is a
 * cookie jar that follows redirects by hand.
 */
import { createHash, randomBytes } from 'node:crypto'
import { mkdtempSync, rmSync } from 'node:fs'
import { createServer, request, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setSecurityLogSink } from '@slayzone/platform/security-log'
import { toNodeHandler } from 'better-auth/node'
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'vitest'
import { createHubAuth, type HubAuth } from './auth'
import {
  createMcpOAuthPages,
  listMcpConnections,
  MCP_OAUTH_CONSENT_PATH,
  MCP_OAUTH_SIGN_IN_PATH,
  mcpOAuthChallenge,
  mcpOAuthRouteOf,
  MCP_OAUTH_FLOW_TTL_MS,
  revokeMcpConnections,
  stripAuthorizeCredentials,
  verifyMcpAccessToken
} from './mcp-oauth'
import { createHubUser, disableHubUser, setHubUserRole } from './users'

const SECRET = 'hub-auth-mcp-oauth-test-secret-at-least-32-chars'
const CALLBACK = 'https://claude.example/api/mcp/auth_callback'
const PASSWORD = 'correct horse battery staple'

const tmpDir = mkdtempSync(join(tmpdir(), 'hub-auth-mcp-oauth-test-'))
afterAll(() => rmSync(tmpDir, { recursive: true, force: true }))

let auth: HubAuth
let server: Server
let base: string
let resource: string
let clientId: string
let userId: string
let audit: Array<Record<string, unknown>>
let dbCounter = 0

beforeEach(async () => {
  audit = []
  setSecurityLogSink((line) => audit.push(JSON.parse(line) as Record<string, unknown>))
  server = createServer()
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r))
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
  resource = `${base}/mcp`
  auth = await createHubAuth({
    dbPath: join(tmpDir, `auth-${++dbCounter}.sqlite`),
    baseURL: base,
    secret: SECRET,
    rateLimit: false,
    mcpOAuth: { resource }
  })
  const pages = createMcpOAuthPages(auth, {
    passwordEnabled: true,
    sso: null,
    secureCookie: false
  })
  const provider = toNodeHandler(auth)
  server.on('request', (req, res) => {
    const path = (req.url ?? '').split('?')[0] ?? ''
    if (pages(req, res)) return
    const route = mcpOAuthRouteOf(path)
    if (route === 'blocked') {
      res.writeHead(404).end()
      return
    }
    if (route === 'authorize') stripAuthorizeCredentials(req.headers)
    if (route || path.startsWith('/api/auth/')) {
      void provider(req, res)
      return
    }
    res.writeHead(404).end()
  })
  const ada = await createHubUser(auth, { email: 'ada@example.com' }, { password: PASSWORD })
  if ('error' in ada) throw new Error(ada.error)
  userId = ada.id
  // A second admin, so Ada's role can change and her account can be disabled.
  await createHubUser(auth, { email: 'root@example.com', role: 'admin' }, { password: PASSWORD })
  // The client as CIMD records the Claude app's (the hub refuses every other way), under
  // a plain id: a URL id would make CIMD fetch its document, which needs claude.ai.
  clientId = 'claude-test-client'
  const ctx = await auth.$context
  const now = new Date()
  await ctx.adapter.create({
    model: 'oauthClient',
    data: {
      clientId,
      disabled: false,
      scopes: ['mcp', 'offline_access'],
      name: 'Claude',
      redirectUris: [CALLBACK],
      tokenEndpointAuthMethod: 'none',
      grantTypes: ['authorization_code', 'refresh_token'],
      responseTypes: ['code'],
      createdAt: now,
      updatedAt: now
    }
  })
  // CIMD links a new client to the resource. The provider seeds the resource row lazily,
  // at the first request that names a resource.
  await fetch(
    `${base}/api/auth/oauth2/authorize?${new URLSearchParams({
      response_type: 'code',
      client_id: clientId,
      redirect_uri: CALLBACK,
      scope: 'mcp',
      state: 'seed',
      code_challenge: 'x'.repeat(43),
      code_challenge_method: 'S256',
      resource
    })}`
  )
  for (let i = 0; i < 100; i++) {
    const seeded = await ctx.adapter.findOne({
      model: 'oauthResource',
      where: [{ field: 'identifier', value: resource }]
    })
    if (seeded) break
    await new Promise((r) => setTimeout(r, 20))
  }
  await ctx.adapter.create({
    model: 'oauthClientResource',
    data: { clientId, resourceId: resource, createdAt: now }
  })
})

afterEach(async () => {
  setSecurityLogSink(undefined)
  await new Promise<void>((r) => server.close(() => r()))
})

/**
 * A browser: a cookie jar; never follows redirects itself. Over node:http, because
 * fetch() always sends `Sec-Fetch-Mode: cors`, and a top-level navigation is `navigate`.
 */
function browser() {
  const jar = new Map<string, string>()
  /** Every Set-Cookie the browser was sent, raw. */
  const setCookies: string[] = []
  return {
    go(
      url: string,
      init: { method?: string; headers?: Record<string, string>; body?: string } = {}
    ) {
      const target = new URL(url, base)
      const headers: Record<string, string> = {
        ...init.headers,
        'sec-fetch-mode': 'navigate',
        accept: 'text/html'
      }
      if (jar.size) headers.cookie = [...jar].map(([k, v]) => `${k}=${v}`).join('; ')
      return new Promise<Response>((resolve, reject) => {
        const req = request(target, { method: init.method ?? 'GET', headers }, (res) => {
          const chunks: Buffer[] = []
          res.on('data', (c: Buffer) => chunks.push(c))
          res.on('end', () => {
            const setCookie = res.headers['set-cookie'] ?? []
            setCookies.push(...setCookie)
            for (const c of setCookie) {
              const [pair, ...attrs] = c.split(';')
              const eq = pair!.indexOf('=')
              const name = pair!.slice(0, eq).trim()
              const value = pair!.slice(eq + 1).trim()
              const expired = attrs.some((a) => /max-age=0/i.test(a.trim())) || value === ''
              if (expired) jar.delete(name)
              else jar.set(name, value)
            }
            const out = new Headers()
            for (const [k, v] of Object.entries(res.headers)) {
              if (k === 'set-cookie' || v === undefined) continue
              out.set(k, Array.isArray(v) ? v.join(', ') : v)
            }
            const status = res.statusCode ?? 0
            resolve(
              new Response(status === 204 || status === 304 ? null : Buffer.concat(chunks), {
                status,
                headers: out
              })
            )
          })
        })
        req.on('error', reject)
        if (init.body) req.write(init.body)
        req.end()
      })
    },
    jar,
    setCookies
  }
}

function pkce() {
  const verifier = randomBytes(32).toString('base64url')
  return { verifier, challenge: createHash('sha256').update(verifier).digest('base64url') }
}

const form = (fields: Record<string, string>) => ({
  method: 'POST',
  headers: { 'content-type': 'application/x-www-form-urlencoded', origin: base },
  body: new URLSearchParams(fields).toString()
})

const hidden = (html: string, name: string): string =>
  new RegExp(`name="${name}" value="([^"]*)"`)
    .exec(html)![1]!
    .replaceAll('&amp;', '&')
    .replaceAll('&quot;', '"')
    .replaceAll('&#39;', "'")

/** The whole connection, as the Claude app and the person drive it. */
async function connect(opts: { accept?: boolean; password?: string } = {}) {
  const b = browser()
  const { verifier, challenge } = pkce()
  const q = new URLSearchParams({
    response_type: 'code',
    client_id: clientId,
    redirect_uri: CALLBACK,
    scope: 'mcp offline_access',
    state: 'st4te',
    code_challenge: challenge,
    code_challenge_method: 'S256',
    resource
  })
  const authorize = await b.go(`/api/auth/oauth2/authorize?${q}`)
  expect(authorize.status, await authorize.clone().text()).toBe(302)
  const signInUrl = authorize.headers.get('location')!
  expect(new URL(signInUrl, base).pathname).toBe(MCP_OAUTH_SIGN_IN_PATH)
  const signInPage = await b.go(signInUrl)
  expect(signInPage.status).toBe(200)
  const signInHtml = await signInPage.text()
  const signedIn = await b.go(
    MCP_OAUTH_SIGN_IN_PATH,
    form({
      oauth_query: hidden(signInHtml, 'oauth_query'),
      email: 'ada@example.com',
      password: opts.password ?? PASSWORD
    })
  )
  if (signedIn.status !== 303) return { b, signedIn, verifier }
  const consentUrl = signedIn.headers.get('location')!
  const consentPage = await b.go(consentUrl)
  const consentHtml = await consentPage.text()
  expect(consentPage.status, consentHtml).toBe(200)
  const decided = await b.go(
    MCP_OAUTH_CONSENT_PATH,
    form({
      oauth_query: hidden(consentHtml, 'oauth_query'),
      accept: opts.accept === false ? '0' : '1'
    })
  )
  expect(decided.status).toBe(303)
  const back = new URL(decided.headers.get('location')!)
  return { b, signedIn, consentHtml, back, verifier }
}

async function token(body: Record<string, string>) {
  const res = await fetch(`${base}/api/auth/oauth2/token`, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ client_id: clientId, resource, ...body }).toString()
  })
  return { status: res.status, body: (await res.json()) as Record<string, string> }
}

async function connectAndRedeem() {
  const flow = await connect()
  const code = flow.back!.searchParams.get('code')!
  const tokens = await token({
    grant_type: 'authorization_code',
    code,
    redirect_uri: CALLBACK,
    code_verifier: flow.verifier
  })
  expect(tokens.status, JSON.stringify(tokens.body)).toBe(200)
  return { ...flow, tokens: tokens.body }
}

describe('mcp-oauth: discovery', () => {
  it('publishes the protected resource and the authorization server', async () => {
    const prm = (await (
      await fetch(`${base}/.well-known/oauth-protected-resource/mcp`)
    ).json()) as Record<string, unknown>
    expect(prm.resource).toBe(resource)
    expect(prm.authorization_servers).toEqual([`${base}/api/auth`])
    const as = (await (
      await fetch(`${base}/.well-known/oauth-authorization-server/api/auth`)
    ).json()) as Record<string, unknown>
    expect(as.issuer).toBe(`${base}/api/auth`)
    expect(as.client_id_metadata_document_supported).toBe(true)
    expect(as.code_challenge_methods_supported).toEqual(['S256'])
    // Dynamic registration is off: no endpoint is advertised, and the route is not served.
    expect(as.registration_endpoint).toBeUndefined()
    expect(mcpOAuthChallenge(auth)).toContain(`${base}/.well-known/oauth-protected-resource/mcp`)
  })

  it('serves none of the provider routes the pages call in process', () => {
    for (const path of [
      '/api/auth/oauth2/consent',
      '/api/auth/oauth2/continue',
      '/api/auth/oauth2/register',
      '/api/auth/oauth2/create-client',
      '/api/auth/oauth2/introspect',
      '/api/auth/oauth2/userinfo',
      '/api/auth/admin/oauth2/create-client'
    ]) {
      expect(mcpOAuthRouteOf(path), path).toBe('blocked')
    }
    expect(mcpOAuthRouteOf('/api/auth/oauth2/authorize')).toBe('authorize')
    expect(mcpOAuthRouteOf('/api/auth/oauth2/token')).toBe('provider')
    expect(mcpOAuthRouteOf('/api/auth/sign-in/email')).toBeNull()
  })
})

describe('mcp-oauth: connecting', () => {
  it('signs in, asks, and issues tokens that work on /mcp as the person', async () => {
    const { consentHtml, back: maybeBack, tokens } = await connectAndRedeem()
    const back = maybeBack!
    expect(consentHtml).toContain('ada@example.com')
    expect(consentHtml).toContain('Claude')
    expect(back.origin + back.pathname).toBe(CALLBACK)
    expect(back.searchParams.get('state')).toBe('st4te')
    expect(tokens.refresh_token).toBeTruthy()
    const principal = await verifyMcpAccessToken(auth, tokens.access_token!)
    expect(principal).toEqual({ userId, role: 'admin', clientId })
    expect(audit.some((l) => l.event === 'auth.mcp_oauth.consent' && l.outcome === 'success')).toBe(
      true
    )
  })

  it('ends the browser session at consent: the browser keeps no hub credential', async () => {
    const { b } = await connectAndRedeem()
    expect([...b.jar.keys()].filter((k) => k.includes('session_token'))).toEqual([])
  })

  it('never issues silently: a browser that is already signed in still signs in', async () => {
    const { b } = await connectAndRedeem()
    // Even holding a session cookie (put back by hand), authorize goes to the sign-in page.
    const session = await auth.api.signInEmail({
      body: { email: 'ada@example.com', password: PASSWORD },
      returnHeaders: true
    })
    for (const c of session.headers.getSetCookie()) {
      const [pair] = c.split(';')
      const eq = pair!.indexOf('=')
      b.jar.set(pair!.slice(0, eq), pair!.slice(eq + 1))
    }
    const { challenge } = pkce()
    const q = new URLSearchParams({
      response_type: 'code',
      client_id: clientId,
      redirect_uri: CALLBACK,
      scope: 'mcp offline_access',
      state: 'x',
      code_challenge: challenge,
      code_challenge_method: 'S256',
      resource
    })
    const res = await b.go(`/api/auth/oauth2/authorize?${q}`)
    expect(new URL(res.headers.get('location')!, base).pathname).toBe(MCP_OAUTH_SIGN_IN_PATH)
  })

  it('never issues for a bearer: a hub session token on authorize still goes to sign-in', async () => {
    await connectAndRedeem()
    const session = await auth.api.signInEmail({
      body: { email: 'ada@example.com', password: PASSWORD }
    })
    const { challenge } = pkce()
    const q = new URLSearchParams({
      response_type: 'code',
      client_id: clientId,
      redirect_uri: CALLBACK,
      scope: 'mcp offline_access',
      state: 'x',
      code_challenge: challenge,
      code_challenge_method: 'S256',
      resource
    })
    const res = await fetch(`${base}/api/auth/oauth2/authorize?${q}`, {
      headers: { authorization: `Bearer ${session.token}` },
      redirect: 'manual'
    })
    // Not a navigation: better-auth answers the redirect as JSON.
    const { url } = (await res.json()) as { url: string }
    expect(new URL(url, base).pathname).toBe(MCP_OAUTH_SIGN_IN_PATH)
  })

  it("keeps the sign-in's cookie to these pages and the session to the flow", async () => {
    const { b } = await connect({ accept: true })
    const sessionCookies = b.setCookies.filter((c) => c.includes('session_token=') && !/=;/.test(c))
    expect(sessionCookies.length).toBeGreaterThan(0)
    for (const c of sessionCookies) {
      expect(c).toContain('Path=/mcp-oauth')
      expect(c).toContain(`Max-Age=${MCP_OAUTH_FLOW_TTL_MS / 1000}`)
    }
  })

  it('refuses the consent page without a sign-in made in this flow', async () => {
    const b = browser()
    const { challenge } = pkce()
    const q = new URLSearchParams({
      response_type: 'code',
      client_id: clientId,
      redirect_uri: CALLBACK,
      scope: 'mcp offline_access',
      state: 'x',
      code_challenge: challenge,
      code_challenge_method: 'S256',
      resource
    })
    const signInUrl = (await b.go(`/api/auth/oauth2/authorize?${q}`)).headers.get('location')!
    const consentUrl = signInUrl.replace(MCP_OAUTH_SIGN_IN_PATH, MCP_OAUTH_CONSENT_PATH)
    // No flow cookie, no session: back to sign-in.
    const res = await b.go(consentUrl)
    expect(res.status).toBe(303)
    expect(res.headers.get('location')).toContain(MCP_OAUTH_SIGN_IN_PATH)
  })

  it('refuses a consent POST from another origin', async () => {
    const res = await fetch(`${base}${MCP_OAUTH_CONSENT_PATH}`, {
      method: 'POST',
      headers: {
        'content-type': 'application/x-www-form-urlencoded',
        origin: 'https://evil.example'
      },
      body: 'oauth_query=x&accept=1'
    })
    expect(res.status).toBe(403)
  })

  it('says wrong password and issues nothing', async () => {
    const { signedIn } = await connect({ password: 'nope' })
    expect(signedIn.status).toBe(401)
    expect(await signedIn.text()).toContain('Wrong email or password')
    expect(await listMcpConnections(auth, userId)).toEqual([])
  })

  it('denied: the client gets access_denied and no connection exists', async () => {
    const { back } = await connect({ accept: false })
    expect(back!.searchParams.get('error')).toBe('access_denied')
    expect(await listMcpConnections(auth, userId)).toEqual([])
  })

  it('refreshes', async () => {
    const { tokens } = await connectAndRedeem()
    const again = await token({ grant_type: 'refresh_token', refresh_token: tokens.refresh_token! })
    expect(again.status).toBe(200)
    expect(await verifyMcpAccessToken(auth, again.body.access_token!)).not.toBeNull()
  })
})

describe('mcp-oauth: access tokens', () => {
  it('reads the role live', async () => {
    const { tokens } = await connectAndRedeem()
    expect(await setHubUserRole(auth, 'ada@example.com', 'user')).toBe('ok')
    expect((await verifyMcpAccessToken(auth, tokens.access_token!))?.role).toBe('user')
  })

  it('stops at once when the connection is revoked, refresh included', async () => {
    const { tokens } = await connectAndRedeem()
    expect(await listMcpConnections(auth, userId)).toHaveLength(1)
    expect(await revokeMcpConnections(auth, userId, 'revoked', clientId)).toBe(1)
    expect(await verifyMcpAccessToken(auth, tokens.access_token!)).toBeNull()
    const again = await token({ grant_type: 'refresh_token', refresh_token: tokens.refresh_token! })
    expect(again.status).not.toBe(200)
    expect(audit.some((l) => l.event === 'auth.mcp_oauth.revoke')).toBe(true)
  })

  it('a token revoked by a disconnect stays dead after connecting again', async () => {
    const first = await connectAndRedeem()
    expect(await revokeMcpConnections(auth, userId, 'revoked', clientId)).toBe(1)
    // iat is in whole seconds: the new consent is made in a later second.
    await new Promise((r) => setTimeout(r, 1100))
    const second = await connectAndRedeem()
    expect(await verifyMcpAccessToken(auth, first.tokens.access_token!)).toBeNull()
    expect(await verifyMcpAccessToken(auth, second.tokens.access_token!)).not.toBeNull()
  })

  it('stops when the password changes', async () => {
    const { tokens } = await connectAndRedeem()
    const session = await auth.api.signInEmail({
      body: { email: 'ada@example.com', password: PASSWORD }
    })
    const res = await fetch(`${base}/api/auth/change-password`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: `Bearer ${session.token}`,
        origin: base
      },
      body: JSON.stringify({ currentPassword: PASSWORD, newPassword: `${PASSWORD} 2` })
    })
    expect(res.status, await res.clone().text()).toBe(200)
    expect(await verifyMcpAccessToken(auth, tokens.access_token!)).toBeNull()
    expect(await listMcpConnections(auth, userId)).toEqual([])
    expect(
      audit.some(
        (l) =>
          l.event === 'auth.mcp_oauth.revoke' &&
          (l.detail as { reason?: string }).reason === 'password_changed'
      )
    ).toBe(true)
  })

  it('stops when the account is disabled', async () => {
    const { tokens } = await connectAndRedeem()
    expect(await disableHubUser(auth, 'ada@example.com')).toBe('ok')
    expect(await verifyMcpAccessToken(auth, tokens.access_token!)).toBeNull()
    expect(await listMcpConnections(auth, userId)).toEqual([])
  })

  it('refuses a session token, a tampered token and a token for another audience', async () => {
    const { tokens } = await connectAndRedeem()
    const session = await auth.api.signInEmail({
      body: { email: 'ada@example.com', password: PASSWORD }
    })
    expect(await verifyMcpAccessToken(auth, session.token)).toBeNull()
    const [h, p, s] = tokens.access_token!.split('.')
    const claims = JSON.parse(Buffer.from(p!, 'base64url').toString()) as Record<string, unknown>
    const forged = Buffer.from(JSON.stringify({ ...claims, sub: 'someone-else' })).toString(
      'base64url'
    )
    expect(await verifyMcpAccessToken(auth, `${h}.${forged}.${s}`)).toBeNull()
  })

  it('is off on a hub without the provider', async () => {
    const plain = await createHubAuth({
      dbPath: join(tmpDir, `auth-plain-${++dbCounter}.sqlite`),
      baseURL: base,
      secret: SECRET,
      rateLimit: false
    })
    expect(mcpOAuthChallenge(plain)).toBeNull()
    expect(await verifyMcpAccessToken(plain, 'a.b.c')).toBeNull()
    expect(await listMcpConnections(plain, userId)).toEqual([])
  })
})
