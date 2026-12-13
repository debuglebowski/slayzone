import { hubGoogleClient } from '@slayzone/platform/hub-switches'
import { calendarCredentials, hasCalendarCredentials } from './calendar-credentials'

/**
 * The Google app the hub signs users in with: SlayZone as registered in a company's
 * Google Cloud (Internal: its Workspace accounts only, no Google review). The hub's own
 * `SLAYZONE_HUB_GOOGLE_CLIENT_ID` / `_SECRET` win; else the one an admin saved in
 * Settings › Rest › Calendar, kept as an encrypted hub credential (one per hub).
 */

export interface GoogleApp {
  clientId: string
  clientSecret: string
}

/** Where the app comes from: the hub's environment, or Settings. */
export type GoogleAppSource = 'hub' | 'settings'

/** Its credential ref (not a user's: `google-calendar:<user>` are refresh tokens). */
export const GOOGLE_APP_REF = 'google-calendar-app'

/** The saved app, once read (undefined: not read yet). */
let saved: GoogleApp | null | undefined

function parse(raw: string | null): GoogleApp | null {
  if (!raw) return null
  try {
    const v = JSON.parse(raw) as Partial<GoogleApp>
    return typeof v.clientId === 'string' && typeof v.clientSecret === 'string'
      ? { clientId: v.clientId, clientSecret: v.clientSecret }
      : null
  } catch {
    return null
  }
}

async function savedApp(): Promise<GoogleApp | null> {
  if (saved !== undefined) return saved
  if (!hasCalendarCredentials()) return null
  // Unreadable (the hub's key is not unlocked yet): none for now, read again next time.
  const raw = await calendarCredentials()
    .read(GOOGLE_APP_REF)
    .catch(() => undefined)
  if (raw === undefined) return null
  saved = parse(raw)
  return saved
}

/** The app in use, and where it comes from; null: none, Google Calendar is off. */
export async function googleApp(): Promise<{ app: GoogleApp; source: GoogleAppSource } | null> {
  const env = hubGoogleClient()
  if (env) return { app: env, source: 'hub' }
  const app = await savedApp()
  return app ? { app, source: 'settings' } : null
}

/** The app in use; throws when there is none. */
export async function requireGoogleApp(): Promise<GoogleApp> {
  const a = await googleApp()
  if (!a) throw new Error('This hub has no Google app: Google Calendar is not available')
  return a.app
}

/** Save the app (replaces one saved). Returns the one it replaced. */
export async function saveGoogleApp(app: GoogleApp): Promise<GoogleApp | null> {
  const before = await savedApp()
  await calendarCredentials().store(GOOGLE_APP_REF, JSON.stringify(app))
  saved = app
  return before
}

/** Forget the saved app. Returns the one it was. */
export async function removeGoogleApp(): Promise<GoogleApp | null> {
  const before = await savedApp()
  await calendarCredentials().remove(GOOGLE_APP_REF)
  saved = null
  return before
}

/** Tests: read the stored app again. */
export function forgetSavedGoogleApp(): void {
  saved = undefined
}
