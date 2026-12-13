import type { SlayzoneDb } from '@slayzone/platform'
import type { CalendarEvent, CalendarEventType, CalendarResponse } from '../shared'

/**
 * A user's connected calendar on the hub (`calendar_accounts`, one per user; null user
 * on a hub without login) and its events as last fetched (`calendar_events`). The
 * refresh token is not here: it is an integration credential (`calendar-credentials.ts`).
 */

export type CalendarAccountStatus = 'ok' | 'error' | 'reconnect'

export interface CalendarAccount {
  id: string
  provider: 'google'
  email: string
  /** The calendars read; empty: the primary one. */
  calendarIds: string[]
  status: CalendarAccountStatus
  error: string | null
  syncedAt: number | null
  connectedAt: number
}

interface AccountRow {
  id: string
  provider: string
  email: string
  calendar_ids: string
  status: string
  error: string | null
  synced_at: number | null
  connected_at: number
}

function ids(json: string): string[] {
  try {
    const v: unknown = JSON.parse(json)
    return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : []
  } catch {
    return []
  }
}

const STATUSES: readonly CalendarAccountStatus[] = ['ok', 'error', 'reconnect']

function accountOf(r: AccountRow): CalendarAccount {
  return {
    id: r.id,
    provider: 'google',
    email: r.email,
    calendarIds: ids(r.calendar_ids),
    status: (STATUSES as readonly string[]).includes(r.status)
      ? (r.status as CalendarAccountStatus)
      : 'error',
    error: r.error,
    syncedAt: r.synced_at,
    connectedAt: r.connected_at
  }
}

export async function getCalendarAccount(
  db: SlayzoneDb,
  userId: string | null
): Promise<CalendarAccount | null> {
  const rows = await db.all<AccountRow>(
    `SELECT id, provider, email, calendar_ids, status, error, synced_at, connected_at
       FROM calendar_accounts WHERE user_id IS ?`,
    [userId]
  )
  return rows[0] ? accountOf(rows[0]) : null
}

/** Connect (again): the user's account, replaced; its events go with the old one. */
export async function putCalendarAccount(
  db: SlayzoneDb,
  userId: string | null,
  a: { id: string; email: string; calendarIds: string[]; connectedAt: number }
): Promise<void> {
  await deleteCalendarAccount(db, userId)
  await db.run(
    `INSERT INTO calendar_accounts (id, user_id, provider, email, calendar_ids, status, connected_at)
     VALUES (?, ?, 'google', ?, ?, 'ok', ?)`,
    [a.id, userId, a.email, JSON.stringify(a.calendarIds), a.connectedAt]
  )
}

export async function deleteCalendarAccount(db: SlayzoneDb, userId: string | null): Promise<void> {
  const accounts = await db.all<{ id: string }>(
    'SELECT id FROM calendar_accounts WHERE user_id IS ?',
    [userId]
  )
  for (const a of accounts) {
    await db.run('DELETE FROM calendar_events WHERE account_id = ?', [a.id])
    await db.run('DELETE FROM calendar_accounts WHERE id = ?', [a.id])
  }
}

export async function setCalendarIds(
  db: SlayzoneDb,
  accountId: string,
  calendarIds: string[]
): Promise<void> {
  await db.run('UPDATE calendar_accounts SET calendar_ids = ? WHERE id = ?', [
    JSON.stringify(calendarIds),
    accountId
  ])
}

export async function setCalendarStatus(
  db: SlayzoneDb,
  accountId: string,
  s: { status: CalendarAccountStatus; error: string | null; syncedAt?: number }
): Promise<void> {
  if (s.syncedAt === undefined) {
    await db.run('UPDATE calendar_accounts SET status = ?, error = ? WHERE id = ?', [
      s.status,
      s.error,
      accountId
    ])
    return
  }
  await db.run('UPDATE calendar_accounts SET status = ?, error = ?, synced_at = ? WHERE id = ?', [
    s.status,
    s.error,
    s.syncedAt,
    accountId
  ])
}

/** Every account waits for its user to connect again (the hub's Google app changed). */
export async function setAllCalendarsReconnect(db: SlayzoneDb, error: string): Promise<void> {
  await db.run("UPDATE calendar_accounts SET status = 'reconnect', error = ?", [error])
}

/** The account's events: what Google has now for the window, in place of what was there. */
export async function replaceCalendarEvents(
  db: SlayzoneDb,
  accountId: string,
  events: readonly CalendarEvent[]
): Promise<void> {
  await db.run('DELETE FROM calendar_events WHERE account_id = ?', [accountId])
  for (const e of events)
    await db.run(
      `INSERT OR REPLACE INTO calendar_events
         (account_id, calendar_id, id, title, start_at, end_at, type, color, attendees, response, free, all_day)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        accountId,
        e.calendarId,
        e.id,
        e.title,
        e.start,
        e.end,
        e.type,
        e.color,
        e.attendees,
        e.response,
        e.free ? 1 : 0,
        e.allDay ? 1 : 0
      ]
    )
}

interface EventRow {
  calendar_id: string
  id: string
  title: string
  start_at: number
  end_at: number
  type: string
  color: string | null
  attendees: number
  response: string | null
  free: number
  all_day: number
}

/** The user's events overlapping [from, to), in start order. */
export async function listCalendarEvents(
  db: SlayzoneDb,
  userId: string | null,
  from: number,
  to: number
): Promise<CalendarEvent[]> {
  const rows = await db.all<EventRow>(
    `SELECT e.calendar_id, e.id, e.title, e.start_at, e.end_at, e.type, e.color,
            e.attendees, e.response, e.free, e.all_day
       FROM calendar_events e JOIN calendar_accounts a ON a.id = e.account_id
      WHERE a.user_id IS ? AND e.end_at > ? AND e.start_at < ?
      ORDER BY e.start_at, e.end_at`,
    [userId, from, to]
  )
  return rows.map((r) => ({
    id: r.id,
    title: r.title,
    start: r.start_at,
    end: r.end_at,
    type: r.type as CalendarEventType,
    calendarId: r.calendar_id,
    color: r.color,
    attendees: r.attendees,
    response: r.response as CalendarResponse,
    free: r.free === 1,
    allDay: r.all_day === 1
  }))
}
