import { hubGoogleClient } from '@slayzone/platform/hub-switches'
import type { CalendarEvent, CalendarEventType, CalendarResponse } from '../shared'

/**
 * Google Calendar, read only, as the hub talks to it: the OAuth code exchange (the user
 * signed in through their browser, the code came back to a loopback on their computer),
 * access tokens from the refresh token, the user's calendars, and their events as the
 * rest model reads them (`CalendarEvent`).
 */

/** The one scope asked for: read the calendars, nothing else. */
export const GOOGLE_CALENDAR_SCOPE = 'https://www.googleapis.com/auth/calendar.readonly'
export const GOOGLE_AUTHORIZE_URL = 'https://accounts.google.com/o/oauth2/v2/auth'
const TOKEN_URL = 'https://oauth2.googleapis.com/token'
const REVOKE_URL = 'https://oauth2.googleapis.com/revoke'
const API = 'https://www.googleapis.com/calendar/v3'

type Fetch = (input: string, init?: RequestInit) => Promise<Response>
const realFetch: Fetch = (input, init) => fetch(input, init)
let http: Fetch = realFetch

/** Tests: Google, faked. null: the real one. */
export function setGoogleFetch(f: Fetch | null): void {
  http = f ?? realFetch
}

/** Google refused the refresh token (revoked, expired): the user connects again. */
export class GoogleReconnectError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'GoogleReconnectError'
  }
}

/** The hub's Google client; throws when the hub has none. */
function client(): { clientId: string; clientSecret: string } {
  const c = hubGoogleClient()
  if (!c) throw new Error('This hub has no Google client: Google Calendar is not available')
  return c
}

async function tokenRequest(body: Record<string, string>): Promise<{
  access_token: string
  expires_in: number
  refresh_token?: string
}> {
  const res = await http(TOKEN_URL, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams(body).toString()
  })
  const json = (await res.json().catch(() => ({}))) as Record<string, unknown>
  if (!res.ok) {
    const code = typeof json.error === 'string' ? json.error : `HTTP ${res.status}`
    if (code === 'invalid_grant')
      throw new GoogleReconnectError('Google access was revoked or expired')
    throw new Error(`Google sign-in failed: ${code}`)
  }
  if (typeof json.access_token !== 'string') throw new Error('Google sent no access token')
  return json as { access_token: string; expires_in: number; refresh_token?: string }
}

export interface GoogleTokens {
  accessToken: string
  expiresAt: number
  refreshToken: string
}

/** The code from the loopback, for tokens (PKCE: the verifier the client made). */
export async function exchangeGoogleCode(input: {
  code: string
  verifier: string
  redirectUri: string
}): Promise<GoogleTokens> {
  const c = client()
  const t = await tokenRequest({
    grant_type: 'authorization_code',
    code: input.code,
    code_verifier: input.verifier,
    redirect_uri: input.redirectUri,
    client_id: c.clientId,
    client_secret: c.clientSecret
  })
  if (!t.refresh_token) throw new Error('Google sent no refresh token: connect again')
  return {
    accessToken: t.access_token,
    expiresAt: Date.now() + t.expires_in * 1000,
    refreshToken: t.refresh_token
  }
}

/** A fresh access token from the refresh token. */
export async function refreshGoogleToken(
  refreshToken: string
): Promise<{ accessToken: string; expiresAt: number }> {
  const c = client()
  const t = await tokenRequest({
    grant_type: 'refresh_token',
    refresh_token: refreshToken,
    client_id: c.clientId,
    client_secret: c.clientSecret
  })
  return { accessToken: t.access_token, expiresAt: Date.now() + t.expires_in * 1000 }
}

/** Disconnect: Google forgets the grant too. Best effort. */
export async function revokeGoogleToken(token: string): Promise<void> {
  await http(`${REVOKE_URL}?token=${encodeURIComponent(token)}`, { method: 'POST' }).catch(
    () => undefined
  )
}

async function api<T>(accessToken: string, path: string): Promise<T> {
  const res = await http(`${API}${path}`, { headers: { authorization: `Bearer ${accessToken}` } })
  if (res.status === 401) throw new GoogleReconnectError('Google refused the access token')
  if (!res.ok) throw new Error(`Google Calendar: HTTP ${res.status}`)
  return (await res.json()) as T
}

export interface GoogleCalendarInfo {
  id: string
  name: string
  primary: boolean
  color: string | null
}

/** The calendars the user can read; the primary one's id is their address. */
export async function listGoogleCalendars(accessToken: string): Promise<GoogleCalendarInfo[]> {
  const out: GoogleCalendarInfo[] = []
  let page: string | undefined
  do {
    const q = new URLSearchParams({ minAccessRole: 'reader', maxResults: '250' })
    if (page) q.set('pageToken', page)
    const res = await api<{
      items?: Array<{
        id: string
        summary?: string
        summaryOverride?: string
        primary?: boolean
        backgroundColor?: string
      }>
      nextPageToken?: string
    }>(accessToken, `/users/me/calendarList?${q}`)
    for (const c of res.items ?? [])
      out.push({
        id: c.id,
        name: c.summaryOverride ?? c.summary ?? c.id,
        primary: !!c.primary,
        color: c.backgroundColor ?? null
      })
    page = res.nextPageToken
  } while (page)
  return out
}

interface GoogleEvent {
  id: string
  status?: string
  summary?: string
  eventType?: string
  colorId?: string
  transparency?: string
  start?: { dateTime?: string; date?: string }
  end?: { dateTime?: string; date?: string }
  attendees?: Array<{ self?: boolean; resource?: boolean; responseStatus?: string }>
}

const TYPES: readonly CalendarEventType[] = [
  'default',
  'focusTime',
  'outOfOffice',
  'workingLocation'
]
const RESPONSES: readonly string[] = ['accepted', 'tentative', 'declined', 'needsAction']

/** A Google event as the model reads it; null: cancelled, or no times. */
export function eventFromGoogle(e: GoogleEvent, calendarId: string): CalendarEvent | null {
  if (e.status === 'cancelled') return null
  const allDay = !e.start?.dateTime
  const start = Date.parse(e.start?.dateTime ?? e.start?.date ?? '')
  const end = Date.parse(e.end?.dateTime ?? e.end?.date ?? '')
  if (!Number.isFinite(start) || !Number.isFinite(end)) return null
  const me = e.attendees?.find((a) => a.self)
  return {
    id: e.id,
    title: e.summary ?? '',
    start,
    end: Math.max(start, end),
    type: (TYPES as readonly string[]).includes(e.eventType ?? '')
      ? (e.eventType as CalendarEventType)
      : 'default',
    calendarId,
    color: e.colorId ?? null,
    attendees: (e.attendees ?? []).filter((a) => !a.self && !a.resource).length,
    response:
      me && RESPONSES.includes(me.responseStatus ?? '')
        ? (me.responseStatus as CalendarResponse)
        : null,
    free: e.transparency === 'transparent',
    allDay
  }
}

/** One calendar's events overlapping [from, to), recurring ones as their occurrences. */
export async function listGoogleEvents(
  accessToken: string,
  calendarId: string,
  from: number,
  to: number
): Promise<CalendarEvent[]> {
  const out: CalendarEvent[] = []
  let page: string | undefined
  do {
    const q = new URLSearchParams({
      timeMin: new Date(from).toISOString(),
      timeMax: new Date(to).toISOString(),
      singleEvents: 'true',
      orderBy: 'startTime',
      maxResults: '250'
    })
    if (page) q.set('pageToken', page)
    const res = await api<{ items?: GoogleEvent[]; nextPageToken?: string }>(
      accessToken,
      `/calendars/${encodeURIComponent(calendarId)}/events?${q}`
    )
    for (const e of res.items ?? []) {
      const ev = eventFromGoogle(e, calendarId)
      if (ev) out.push(ev)
    }
    page = res.nextPageToken
  } while (page)
  return out
}
