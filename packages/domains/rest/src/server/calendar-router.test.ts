/**
 * rest.calendar: Google Calendar, read only, per user. Connecting exchanges the code
 * (PKCE) for a refresh token kept as a credential, reads the primary calendar's address
 * and fetches events; the rest state reads them. Tokens refresh; a revoked grant asks to
 * connect again; disconnecting forgets everything. Google is faked.
 *
 * Run with: ELECTRON_RUN_AS_NODE=1 ./node_modules/.bin/electron ./node_modules/vitest/vitest.mjs run \
 *   --config packages/shared/test-utils/vitest.harness.config.ts \
 *   packages/domains/rest/src/server/calendar-router.test.ts
 */
import crypto from 'node:crypto'
import { afterAll, beforeEach, describe, expect, it } from 'vitest'
import { createTestHarness } from '@slayzone/test-utils'
import { HUB_GOOGLE_ENV } from '@slayzone/platform/hub-switches'
import { registeredProcedurePolicy, setAuthGate, setProcedurePolicy } from '@slayzone/trpc-server'
import { calendarCredentialRef, setCalendarCredentials } from './calendar-credentials'
import { GOOGLE_APP_REF } from './google-app'
import { eventFromGoogle, setGoogleFetch } from './google-calendar'
import { restRouter } from './rest-router'

const h = await createTestHarness()
const MIN = 60_000
const TZ = { timeZone: 'UTC' }

const callerFor = (userId: string, role: 'admin' | 'user' = 'admin') =>
  restRouter.createCaller({
    db: h.slayDb,
    principal: { userId, role, scopes: ['full'] }
  } as never)
const user = () => `u-${crypto.randomUUID()}`

const creds = new Map<string, string>()
setCalendarCredentials({
  store: async (ref, token) => void creds.set(ref, token),
  read: async (ref) => creds.get(ref) ?? null,
  remove: async (ref) => void creds.delete(ref)
})

/** Fake Google: what it was asked, and what it answers. */
interface Fake {
  calls: Array<{ url: string; body: string | null; auth: string | null }>
  refreshFails: boolean
  events: Record<string, unknown[]>
  accessToken: number
}
let g: Fake
const json = (body: unknown, status = 200): Response =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })

beforeEach(() => {
  process.env[HUB_GOOGLE_ENV.clientId] = 'client-1'
  process.env[HUB_GOOGLE_ENV.clientSecret] = 'secret-1'
  g = { calls: [], refreshFails: false, events: {}, accessToken: 0 }
  setGoogleFetch(async (url, init) => {
    const headers = new Headers(init?.headers)
    g.calls.push({
      url,
      body: typeof init?.body === 'string' ? init.body : null,
      auth: headers.get('authorization')
    })
    const u = new URL(url)
    if (u.pathname === '/token') {
      const body = new URLSearchParams(String(init?.body))
      if (body.get('grant_type') === 'refresh_token' && g.refreshFails)
        return json({ error: 'invalid_grant' }, 400)
      g.accessToken++
      return json({
        access_token: `at-${g.accessToken}`,
        // Expires at once: every fetch refreshes (the test sees the refresh).
        expires_in: 30,
        ...(body.get('grant_type') === 'authorization_code' ? { refresh_token: 'rt-1' } : {})
      })
    }
    if (u.pathname === '/revoke') return json({})
    if (u.pathname.endsWith('/users/me/calendarList'))
      return json({
        items: [
          { id: 'me@example.com', summary: 'Me', primary: true },
          { id: 'team@example.com', summary: 'Team' }
        ]
      })
    const m = /\/calendars\/([^/]+)\/events$/.exec(u.pathname)
    if (m) return json({ items: g.events[decodeURIComponent(m[1])] ?? [] })
    return json({ error: 'not found' }, 404)
  })
})

afterAll(() => {
  setGoogleFetch(null)
  setCalendarCredentials(null)
  delete process.env[HUB_GOOGLE_ENV.clientId]
  delete process.env[HUB_GOOGLE_ENV.clientSecret]
})

const at = (ms: number): { dateTime: string } => ({ dateTime: new Date(ms).toISOString() })
const connectInput = {
  code: 'code-1',
  verifier: 'v'.repeat(43),
  redirectUri: 'http://127.0.0.1:53111/oauth/callback'
}

describe('rest.calendar', () => {
  it('is not available without a Google client on the hub', async () => {
    delete process.env[HUB_GOOGLE_ENV.clientId]
    expect(await callerFor(user()).calendar.config()).toEqual({ available: false })
    process.env[HUB_GOOGLE_ENV.clientId] = 'client-1'
    expect(await callerFor(user()).calendar.config()).toMatchObject({
      available: true,
      clientId: 'client-1',
      scope: 'https://www.googleapis.com/auth/calendar.readonly'
    })
  })

  it('connects: the code for a kept refresh token, the primary calendar, its events in the state', async () => {
    const id = user()
    const alice = callerFor(id)
    const now = Date.now()
    g.events['me@example.com'] = [
      { id: 'm1', summary: 'Standup', start: at(now + 10 * MIN), end: at(now + 25 * MIN) }
    ]
    const account = await alice.calendar.connect(connectInput)
    expect(account).toMatchObject({
      email: 'me@example.com',
      calendarIds: ['me@example.com'],
      status: 'ok'
    })
    expect(account?.syncedAt).toBeGreaterThan(0)
    const exchange = new URLSearchParams(g.calls[0].body ?? '')
    expect(Object.fromEntries(exchange)).toMatchObject({
      grant_type: 'authorization_code',
      code: 'code-1',
      code_verifier: connectInput.verifier,
      redirect_uri: connectInput.redirectUri,
      client_id: 'client-1',
      client_secret: 'secret-1'
    })
    expect(creds.get(calendarCredentialRef(id))).toBe('rt-1')

    const { state } = await alice.state(TZ)
    expect(state.next).toMatchObject({ id: 'm1', title: 'Standup', kind: 'meeting' })
    expect(
      (await alice.calendar.events({ from: now, to: now + 60 * MIN })).map((e) => e.title)
    ).toEqual(['Standup'])
    expect(await alice.calendar.events({ from: now + 30 * MIN, to: now + 60 * MIN })).toEqual([])

    // Another user: no account, no events.
    const bob = callerFor(user())
    expect(await bob.calendar.status()).toBeNull()
    expect((await bob.state(TZ)).state.next).toBeNull()
  })

  it('refused redirect: only a loopback', async () => {
    await expect(
      callerFor(user()).calendar.connect({
        ...connectInput,
        redirectUri: 'https://evil.example/cb'
      })
    ).rejects.toThrow()
  })

  it('reads the calendars picked; fetching again replaces the events', async () => {
    const alice = callerFor(user())
    const now = Date.now()
    await alice.calendar.connect(connectInput)
    expect((await alice.calendar.calendars()).map((c) => [c.id, c.read])).toEqual([
      ['me@example.com', true],
      ['team@example.com', false]
    ])
    g.events['team@example.com'] = [
      { id: 't1', summary: 'Planning', start: at(now + 60 * MIN), end: at(now + 90 * MIN) }
    ]
    await alice.calendar.select({ ids: ['team@example.com'] })
    expect((await alice.state(TZ)).state.next).toMatchObject({
      id: 't1',
      calendarId: 'team@example.com'
    })

    g.events['team@example.com'] = []
    await alice.calendar.sync()
    expect((await alice.state(TZ)).state.next).toBeNull()
  })

  it('refreshes the access token; a revoked grant asks to connect again', async () => {
    const alice = callerFor(user())
    await alice.calendar.connect(connectInput)
    g.calls = []
    await alice.calendar.sync()
    const refresh = g.calls.find((c) => c.url.endsWith('/token'))
    expect(Object.fromEntries(new URLSearchParams(refresh?.body ?? ''))).toMatchObject({
      grant_type: 'refresh_token',
      refresh_token: 'rt-1'
    })
    const events = g.calls.find((c) => c.url.includes('/events'))
    expect(events?.auth).toBe(`Bearer at-${g.accessToken}`)

    g.refreshFails = true
    const after = await alice.calendar.sync()
    expect(after).toMatchObject({ status: 'reconnect' })
    // Waits for a reconnect: no more fetching.
    g.calls = []
    await alice.calendar.sync()
    expect(g.calls).toEqual([])
  })

  it('disconnects: Google revokes, the token, account and events go', async () => {
    const id = user()
    const alice = callerFor(id)
    const now = Date.now()
    g.events['me@example.com'] = [
      { id: 'm1', summary: 'Standup', start: at(now + 10 * MIN), end: at(now + 25 * MIN) }
    ]
    await alice.calendar.connect(connectInput)
    await alice.calendar.disconnect()
    expect(g.calls.some((c) => c.url.includes('/revoke?token=rt-1'))).toBe(true)
    expect(creds.has(calendarCredentialRef(id))).toBe(false)
    expect(await alice.calendar.status()).toBeNull()
    expect((await alice.state(TZ)).state.next).toBeNull()
    const left = await h.slayDb.all<{ n: number }>(
      'SELECT COUNT(*) AS n FROM calendar_events e LEFT JOIN calendar_accounts a ON a.id = e.account_id WHERE a.id IS NULL'
    )
    expect(left[0].n).toBe(0)
  })
})

describe('rest.calendar: the Google app saved in Settings', () => {
  const SAVED = { clientId: '42-saved.apps.googleusercontent.com', clientSecret: 'secret-2' }
  const noHubClient = (): void => {
    delete process.env[HUB_GOOGLE_ENV.clientId]
    delete process.env[HUB_GOOGLE_ENV.clientSecret]
  }

  it('none saved: not available; one saved: the sign-in uses it, its secret kept encrypted', async () => {
    noHubClient()
    const admin = callerFor(user())
    expect(await admin.calendar.app()).toEqual({ source: null, clientId: null, canEdit: true })
    expect(await admin.calendar.config()).toEqual({ available: false })

    await admin.calendar.setApp(SAVED)
    expect(JSON.parse(creds.get(GOOGLE_APP_REF) ?? '{}')).toEqual(SAVED)
    expect(await admin.calendar.app()).toEqual({
      source: 'settings',
      clientId: SAVED.clientId,
      canEdit: true
    })
    expect(await admin.calendar.config()).toMatchObject({
      available: true,
      clientId: SAVED.clientId
    })

    const alice = callerFor(user())
    await alice.calendar.connect(connectInput)
    expect(Object.fromEntries(new URLSearchParams(g.calls[0].body ?? ''))).toMatchObject({
      client_id: SAVED.clientId,
      client_secret: SAVED.clientSecret
    })
    await alice.calendar.disconnect()
    await admin.calendar.clearApp()
    expect(creds.has(GOOGLE_APP_REF)).toBe(false)
    expect(await admin.calendar.config()).toEqual({ available: false })
  })

  it("the hub's own Google client wins and cannot be changed here", async () => {
    noHubClient()
    const admin = callerFor(user())
    await admin.calendar.setApp(SAVED)
    process.env[HUB_GOOGLE_ENV.clientId] = 'client-1'
    process.env[HUB_GOOGLE_ENV.clientSecret] = 'secret-1'
    expect(await admin.calendar.app()).toEqual({
      source: 'hub',
      clientId: 'client-1',
      canEdit: false
    })
    expect(await admin.calendar.config()).toMatchObject({ clientId: 'client-1' })
    await expect(admin.calendar.setApp(SAVED)).rejects.toThrow(/hub/)
    await expect(admin.calendar.clearApp()).rejects.toThrow(/hub/)
    noHubClient()
    await admin.calendar.clearApp()
  })

  it('refuses what is not a Google client ID', async () => {
    noHubClient()
    await expect(
      callerFor(user()).calendar.setApp({ clientId: 'nope', clientSecret: 's' })
    ).rejects.toThrow()
  })

  it('another app: every connected calendar asks to connect again; a new secret alone does not', async () => {
    noHubClient()
    const admin = callerFor(user())
    await admin.calendar.setApp(SAVED)
    const alice = callerFor(user())
    await alice.calendar.connect(connectInput)

    await admin.calendar.setApp({ ...SAVED, clientSecret: 'secret-3' })
    expect(await alice.calendar.sync()).toMatchObject({ status: 'ok' })

    await admin.calendar.setApp({ ...SAVED, clientId: '43-other.apps.googleusercontent.com' })
    expect(await alice.calendar.status()).toMatchObject({ status: 'reconnect' })
    g.calls = []
    await alice.calendar.sync()
    expect(g.calls).toEqual([])

    await alice.calendar.disconnect()
    await alice.calendar.connect(connectInput)
    await admin.calendar.clearApp()
    expect(await alice.calendar.status()).toMatchObject({ status: 'reconnect' })
    await alice.calendar.disconnect()
  })

  it('on a hub with login only an admin may edit it', async () => {
    noHubClient()
    // The gates' tables are the composition's (`@slayzone/api`): every path open here,
    // the answer alone is under test.
    const before = registeredProcedurePolicy()
    setProcedurePolicy({
      scopeAllows: () => true,
      adminClassOf: () => 'user',
      ownerCheck: async () => null
    })
    setAuthGate(() => true)
    try {
      expect(await callerFor(user(), 'user').calendar.app()).toMatchObject({ canEdit: false })
      expect(await callerFor(user(), 'admin').calendar.app()).toMatchObject({ canEdit: true })
    } finally {
      setAuthGate(() => false)
      if (before) setProcedurePolicy(before)
    }
  })
})

describe('eventFromGoogle', () => {
  it('reads what the rules look at; leaves out cancelled events', () => {
    const e = eventFromGoogle(
      {
        id: 'x',
        summary: 'Sync',
        eventType: 'focusTime',
        colorId: '5',
        transparency: 'transparent',
        start: { dateTime: '2026-12-11T10:00:00Z' },
        end: { dateTime: '2026-12-11T11:00:00Z' },
        attendees: [
          { self: true, responseStatus: 'tentative' },
          { responseStatus: 'accepted' },
          { resource: true },
          {}
        ]
      },
      'cal'
    )
    expect(e).toEqual({
      id: 'x',
      title: 'Sync',
      start: Date.parse('2026-12-11T10:00:00Z'),
      end: Date.parse('2026-12-11T11:00:00Z'),
      type: 'focusTime',
      calendarId: 'cal',
      color: '5',
      attendees: 2,
      response: 'tentative',
      free: true,
      allDay: false
    })
    expect(
      eventFromGoogle(
        {
          id: 'd',
          start: { date: '2026-12-11' },
          end: { date: '2026-12-12' },
          eventType: 'birthday'
        },
        'cal'
      )
    ).toMatchObject({ allDay: true, type: 'default', response: null, attendees: 0, title: '' })
    expect(eventFromGoogle({ id: 'c', status: 'cancelled' }, 'cal')).toBeNull()
  })
})
