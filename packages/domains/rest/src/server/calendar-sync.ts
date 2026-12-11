import type { SlayzoneDb } from '@slayzone/platform'
import {
  getCalendarAccount,
  replaceCalendarEvents,
  setCalendarStatus,
  type CalendarAccount
} from './calendar-store'
import {
  GoogleReconnectError,
  listGoogleCalendars,
  listGoogleEvents,
  refreshGoogleToken,
  type GoogleCalendarInfo
} from './google-calendar'

/**
 * Keeps a user's calendar events fresh on the hub: what Google has for the window around
 * now replaces what was fetched before. Runs when SuperSlay opens (stale only), then
 * every `CALENDAR_SYNC_MS` while the user's rest state is watched.
 */

/** Before now: still read (the meter's look back; the Timeline's 7 days). */
export const CALENDAR_PAST_MS = 7 * 24 * 60 * 60_000 + 60 * 60_000
/** After now: what the rest model looks ahead at. */
export const CALENDAR_AHEAD_MS = 36 * 60 * 60_000
/** How often a watched user's calendar is fetched again. */
export const CALENDAR_SYNC_MS = 5 * 60_000
/** Opening SuperSlay fetches again only if the last fetch is older than this. */
export const CALENDAR_STALE_MS = 60_000

/**
 * Where the refresh token lives: the hub's encrypted integration credentials. Injected
 * by the hub's composition (`@slayzone/integrations` depends on this package's users).
 * `read`: none stored → null; stored but undecryptable → throws with
 * `code: 'CREDENTIAL_RECONNECT_REQUIRED'`.
 */
export interface CalendarCredentials {
  store(ref: string, token: string): Promise<void>
  read(ref: string): Promise<string | null>
  remove(ref: string): Promise<void>
}

let credentials: CalendarCredentials | null = null

export function setCalendarCredentials(c: CalendarCredentials | null): void {
  credentials = c
}

export const hasCalendarCredentials = (): boolean => credentials !== null

export function calendarCredentials(): CalendarCredentials {
  if (!credentials) throw new Error('This hub keeps no calendar credentials')
  return credentials
}

/** The credential ref of a user's Google refresh token (erasure deletes it by name). */
export const calendarCredentialRef = (userId: string | null): string =>
  `google-calendar:${userId ?? ''}`

const accessTokens = new Map<string, { token: string; expiresAt: number }>()

/** Forget an account's access token (disconnect). */
export function dropAccessToken(accountId: string): void {
  accessTokens.delete(accountId)
}

/** Seed an account's access token (fresh from connect: no refresh needed). */
export function keepAccessToken(accountId: string, token: string, expiresAt: number): void {
  accessTokens.set(accountId, { token, expiresAt })
}

/** An access token for the user's account, refreshed when within a minute of expiry. */
export async function accessTokenFor(
  userId: string | null,
  account: CalendarAccount
): Promise<string> {
  const cached = accessTokens.get(account.id)
  if (cached && cached.expiresAt - 60_000 > Date.now()) return cached.token
  const refresh = await calendarCredentials()
    .read(calendarCredentialRef(userId))
    .catch((err: unknown) => {
      // The hub holds it but cannot decrypt it (integrations' CREDENTIAL_RECONNECT_REQUIRED).
      if ((err as { code?: unknown })?.code === 'CREDENTIAL_RECONNECT_REQUIRED')
        throw new GoogleReconnectError(err instanceof Error ? err.message : String(err))
      throw err
    })
  if (!refresh) throw new GoogleReconnectError('No Google refresh token on this hub')
  const t = await refreshGoogleToken(refresh)
  accessTokens.set(account.id, { token: t.accessToken, expiresAt: t.expiresAt })
  return t.accessToken
}

/** The user's Google calendars (for picking which to read). */
export async function calendarsFor(
  db: SlayzoneDb,
  userId: string | null
): Promise<GoogleCalendarInfo[]> {
  const account = await getCalendarAccount(db, userId)
  if (!account) return []
  return listGoogleCalendars(await accessTokenFor(userId, account))
}

const inFlight = new Map<string, Promise<boolean>>()

/**
 * Fetch the user's events now (one fetch per user at a time: a second call joins it).
 * `ifStaleMs`: only if the last fetch is older. True: events or status changed.
 */
export function syncCalendar(
  db: SlayzoneDb,
  userId: string | null,
  opts: { ifStaleMs?: number } = {}
): Promise<boolean> {
  const key = userId ?? ''
  const running = inFlight.get(key)
  if (running) return running
  const run = doSync(db, userId, opts).finally(() => inFlight.delete(key))
  inFlight.set(key, run)
  return run
}

async function doSync(
  db: SlayzoneDb,
  userId: string | null,
  opts: { ifStaleMs?: number }
): Promise<boolean> {
  const account = await getCalendarAccount(db, userId)
  if (!account || account.status === 'reconnect') return false
  const now = Date.now()
  if (opts.ifStaleMs !== undefined && account.syncedAt && now - account.syncedAt < opts.ifStaleMs)
    return false
  try {
    const token = await accessTokenFor(userId, account)
    const calendarIds = account.calendarIds.length ? account.calendarIds : ['primary']
    const lists = await Promise.all(
      calendarIds.map((id) =>
        listGoogleEvents(token, id, now - CALENDAR_PAST_MS, now + CALENDAR_AHEAD_MS)
      )
    )
    await replaceCalendarEvents(db, account.id, lists.flat())
    await setCalendarStatus(db, account.id, { status: 'ok', error: null, syncedAt: now })
    return true
  } catch (err) {
    const reconnect = err instanceof GoogleReconnectError
    if (reconnect) dropAccessToken(account.id)
    const message = err instanceof Error ? err.message : String(err)
    await setCalendarStatus(db, account.id, {
      status: reconnect ? 'reconnect' : 'error',
      error: message
    })
    return account.status !== (reconnect ? 'reconnect' : 'error') || account.error !== message
  }
}
