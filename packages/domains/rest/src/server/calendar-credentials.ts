/**
 * Where the hub keeps calendar secrets: its encrypted integration credentials (users'
 * Google refresh tokens, and the Google app saved in Settings). Injected by the hub's
 * composition (`@slayzone/integrations` depends on this package's users).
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
