import { z } from 'zod'
import { observable } from '@trpc/server/observable'
import { TypedEmitter } from '@slayzone/platform/events'
import { getNotifyEvents } from '@slayzone/notify/server'
import { SettingsService } from '@slayzone/settings-core/server'
import { getAuthGate, router, publicProcedure, type TrpcContext } from '@slayzone/trpc-server'
import { randomUUID } from 'node:crypto'
import {
  classifyEvents,
  computeRestState,
  GOOGLE_CLIENT_ID_RE,
  REST_LOG_KINDS,
  REST_LOOKBACK_MS,
  REST_SETTING_KEY,
  restFromSuperSlaySetting,
  type RestState
} from '../shared'
import { closeRestEntry, listRestLog, openRestEntry, touchRestEntries } from './rest-log-store'
import {
  deleteCalendarAccount,
  getCalendarAccount,
  listCalendarEvents,
  putCalendarAccount,
  setAllCalendarsReconnect,
  setCalendarIds
} from './calendar-store'
import {
  calendarCredentialRef,
  calendarCredentials,
  hasCalendarCredentials
} from './calendar-credentials'
import {
  CALENDAR_AHEAD_MS,
  CALENDAR_STALE_MS,
  CALENDAR_SYNC_MS,
  calendarsFor,
  dropAccessToken,
  dropAllAccessTokens,
  keepAccessToken,
  syncCalendar
} from './calendar-sync'
import { googleApp, removeGoogleApp, saveGoogleApp, type GoogleApp } from './google-app'
import {
  exchangeGoogleCode,
  GOOGLE_AUTHORIZE_URL,
  GOOGLE_CALENDAR_SCOPE,
  listGoogleCalendars,
  revokeGoogleToken
} from './google-calendar'

/**
 * `rest`: SuperSlay's rest log per user (`rest-log-store.ts`) and where their rest
 * stands, computed here from the log and their settings (`computeRestState`) and
 * pushed to every client of theirs (`onState`).
 */

/** How often `onState` sends the state with nothing written: the meter moves with time. */
export const REST_STATE_TICK_MS = 30_000

type RestEvents = { changed: [user: string | null] }
const restEvents = new TypedEmitter<RestEvents>()
restEvents.setMaxListeners(0)

/** The user the request is from (a hub without login: null, the one user). */
const userOf = (ctx: TrpcContext): string | null => ctx.principal?.userId ?? null

/**
 * Tell the user's `onState` listeners; `at`: when the write landed — a state computed
 * from then on includes it (the client waits for one before it shows a break again).
 */
const changed = (ctx: TrpcContext, didChange: boolean): { at: number } => {
  if (didChange) restEvents.emit('changed', userOf(ctx))
  return { at: Date.now() }
}

const id = z.string().min(1).max(100)
const time = z.number().int().nonnegative()
const reason = z.enum(['planned', 'full', 'clock', 'before-meeting']).nullable().optional()
/** An IANA zone ("Europe/Stockholm"): break hours and Lunch go by the user's clock. */
const timeZone = z.object({ timeZone: z.string().min(1).max(64) })

export interface RestStateAt {
  /** When it was computed (the countdowns count from here). */
  at: number
  state: RestState
}

async function stateFor(ctx: TrpcContext, tz: string): Promise<RestStateAt> {
  const user = userOf(ctx)
  const now = Date.now()
  const [raw, entries, events] = await Promise.all([
    SettingsService.forDatabase(ctx.db).forUser(user).get(REST_SETTING_KEY),
    listRestLog(ctx.db, user, now - REST_LOOKBACK_MS),
    listCalendarEvents(ctx.db, user, now - REST_LOOKBACK_MS, now + CALENDAR_AHEAD_MS)
  ])
  const settings = restFromSuperSlaySetting(raw)
  return {
    at: now,
    state: computeRestState({
      settings,
      entries,
      events: classifyEvents(events, settings.calendarRules, settings.breaks),
      now,
      timeZone: tz
    })
  }
}

/** The notify bus, where the host has one (unit harnesses have none). */
function notifyBus(): ReturnType<typeof getNotifyEvents> | null {
  try {
    return getNotifyEvents()
  } catch {
    return null
  }
}

const logRouter = router({
  /** An entry starts (with `end`: logged whole). */
  open: publicProcedure
    .input(
      z.object({
        id,
        kind: z.enum(REST_LOG_KINDS as ['slaying', 'break', 'away', 'skipped']),
        start: time,
        end: time.nullable().optional(),
        seenAt: time.optional(),
        breakId: z.string().max(100).nullable().optional(),
        reason
      })
    )
    .mutation(async ({ ctx, input }) =>
      changed(ctx, await openRestEntry(ctx.db, userOf(ctx), input))
    ),

  close: publicProcedure
    .input(z.object({ id, end: time }))
    .mutation(async ({ ctx, input }) =>
      changed(ctx, await closeRestEntry(ctx.db, userOf(ctx), input))
    ),

  /** The heartbeat of the caller's entries still going. */
  touch: publicProcedure
    .input(z.object({ ids: z.array(id).max(20), at: time }))
    .mutation(({ ctx, input }) => touchRestEntries(ctx.db, userOf(ctx), input.ids, input.at)),

  list: publicProcedure
    .input(z.object({ since: time }))
    .query(({ ctx, input }) => listRestLog(ctx.db, userOf(ctx), input.since))
})

/** Fetch the user's calendar; their state listeners hear of it when anything changed. */
function syncFor(ctx: TrpcContext, opts: { ifStaleMs?: number } = {}): Promise<boolean> {
  const user = userOf(ctx)
  return syncCalendar(ctx.db, user, opts).then((did) => {
    if (did) restEvents.emit('changed', user)
    return did
  })
}

/** The longest window `calendar.events` answers for. */
const CALENDAR_EVENTS_MAX_MS = 8 * 24 * 60 * 60_000

/** The browser came back to the loopback on the user's computer (the desktop app). */
const loopbackRedirect = z
  .string()
  .max(200)
  .regex(/^http:\/\/127\.0\.0\.1:\d{1,5}\/[\w/-]*$/)

/** Settings may change the hub's Google app: no hub env app, and an admin (or no login). */
function refuseHubApp(source: string | undefined): void {
  if (source === 'hub')
    throw new Error(
      "This hub's own Google app is set where the hub runs: it cannot be changed here"
    )
}

/**
 * The hub's Google app changed (`before` → `after`): the refresh tokens of another app no
 * longer work, so every connected calendar waits for its user to connect again.
 */
async function appChanged(
  ctx: TrpcContext,
  before: GoogleApp | null,
  after: GoogleApp | null
): Promise<void> {
  if (!before || before.clientId === after?.clientId) return
  dropAllAccessTokens()
  await setAllCalendarsReconnect(
    ctx.db,
    after ? 'The Google app changed: connect again' : 'The Google app was removed'
  )
  restEvents.emit('changed', userOf(ctx))
}

const calendarRouter = router({
  /** Whether this hub can connect Google Calendar, and how the client signs in. */
  config: publicProcedure.query(async () => {
    const google = hasCalendarCredentials() ? await googleApp() : null
    return google
      ? {
          available: true as const,
          clientId: google.app.clientId,
          authorizeUrl: GOOGLE_AUTHORIZE_URL,
          scope: GOOGLE_CALENDAR_SCOPE
        }
      : { available: false as const }
  }),

  /**
   * The Google app the hub signs in with: from the hub's environment (`hub`), saved in
   * Settings (`settings`) or none; `canEdit`: the caller may save or remove it here.
   */
  app: publicProcedure.query(async ({ ctx }) => {
    const google = hasCalendarCredentials() ? await googleApp() : null
    return {
      source: google?.source ?? null,
      clientId: google?.app.clientId ?? null,
      canEdit:
        hasCalendarCredentials() &&
        google?.source !== 'hub' &&
        (!getAuthGate() || ctx.principal?.role === 'admin')
    }
  }),

  /** Save the Google app (a company's registration of SlayZone). Admin only. */
  setApp: publicProcedure
    .input(
      z.object({
        clientId: z.string().trim().max(200).regex(GOOGLE_CLIENT_ID_RE),
        clientSecret: z.string().trim().min(1).max(200)
      })
    )
    .mutation(async ({ ctx, input }) => {
      refuseHubApp((await googleApp())?.source)
      const before = await saveGoogleApp(input)
      await appChanged(ctx, before, input)
      return null
    }),

  /** Forget the saved Google app: Google Calendar is off on this hub. Admin only. */
  clearApp: publicProcedure.mutation(async ({ ctx }) => {
    refuseHubApp((await googleApp())?.source)
    await appChanged(ctx, await removeGoogleApp(), null)
    return null
  }),

  /** The caller's connected calendar; null: none. */
  status: publicProcedure.query(({ ctx }) => getCalendarAccount(ctx.db, userOf(ctx))),

  /** The code from the sign-in, for a refresh token kept on the hub; then a first fetch. */
  connect: publicProcedure
    .input(
      z.object({
        code: z.string().min(1).max(2000),
        verifier: z.string().min(43).max(128),
        redirectUri: loopbackRedirect
      })
    )
    .mutation(async ({ ctx, input }) => {
      const user = userOf(ctx)
      const tokens = await exchangeGoogleCode(input)
      const primary = (await listGoogleCalendars(tokens.accessToken)).find((c) => c.primary)
      if (!primary) throw new Error('Google Calendar has no primary calendar for this account')
      await calendarCredentials().store(calendarCredentialRef(user), tokens.refreshToken)
      const id = randomUUID()
      await putCalendarAccount(ctx.db, user, {
        id,
        email: primary.id,
        calendarIds: [primary.id],
        connectedAt: Date.now()
      })
      keepAccessToken(id, tokens.accessToken, tokens.expiresAt)
      await syncFor(ctx)
      return getCalendarAccount(ctx.db, user)
    }),

  /** Forget the calendar: the token (Google revokes it too), the account, its events. */
  disconnect: publicProcedure.mutation(async ({ ctx }) => {
    const user = userOf(ctx)
    const account = await getCalendarAccount(ctx.db, user)
    const creds = hasCalendarCredentials() ? calendarCredentials() : null
    const ref = calendarCredentialRef(user)
    const token = await creds?.read(ref).catch(() => null)
    if (token) await revokeGoogleToken(token)
    await creds?.remove(ref)
    if (account) dropAccessToken(account.id)
    await deleteCalendarAccount(ctx.db, user)
    restEvents.emit('changed', user)
    return null
  }),

  /** The caller's Google calendars, and which are read. */
  calendars: publicProcedure.query(async ({ ctx }) => {
    const user = userOf(ctx)
    const account = await getCalendarAccount(ctx.db, user)
    if (!account) return []
    const read = new Set(account.calendarIds)
    return (await calendarsFor(ctx.db, user)).map((c) => ({ ...c, read: read.has(c.id) }))
  }),

  /** Which calendars to read; then a fetch. */
  select: publicProcedure
    .input(z.object({ ids: z.array(z.string().min(1).max(300)).min(1).max(50) }))
    .mutation(async ({ ctx, input }) => {
      const account = await getCalendarAccount(ctx.db, userOf(ctx))
      if (!account) throw new Error('No calendar connected')
      await setCalendarIds(ctx.db, account.id, [...new Set(input.ids)])
      await syncFor(ctx)
      return getCalendarAccount(ctx.db, userOf(ctx))
    }),

  /**
   * The caller's events overlapping [from, to) as last fetched, unclassified: the client
   * classifies them by the rules it shows (Settings' preview follows an edit at once).
   */
  events: publicProcedure
    .input(
      z
        .object({ from: time, to: time })
        .refine((w) => w.to > w.from && w.to - w.from <= CALENDAR_EVENTS_MAX_MS, {
          message: 'A window of at most 8 days'
        })
    )
    .query(({ ctx, input }) => listCalendarEvents(ctx.db, userOf(ctx), input.from, input.to)),

  /** Fetch now. */
  sync: publicProcedure.mutation(async ({ ctx }) => {
    await syncFor(ctx)
    return getCalendarAccount(ctx.db, userOf(ctx))
  })
})

export const restRouter = router({
  log: logRouter,
  calendar: calendarRouter,

  state: publicProcedure.input(timeZone).query(({ ctx, input }) => stateFor(ctx, input.timeZone)),

  /**
   * The caller's rest state now, then again whenever their log, calendar or SuperSlay's
   * setting changes, and every `REST_STATE_TICK_MS`. While watched, their calendar is
   * fetched (now if stale, then every `CALENDAR_SYNC_MS`).
   */
  onState: publicProcedure.input(timeZone).subscription(({ ctx, input }) =>
    observable<RestStateAt>((emit) => {
      const me = userOf(ctx)
      let stopped = false
      let running = false
      let again = false
      const send = (): void => {
        if (stopped) return
        if (running) {
          again = true
          return
        }
        running = true
        stateFor(ctx, input.timeZone)
          .then((s) => {
            if (!stopped) emit.next(s)
          })
          .catch((err: unknown) => {
            if (!stopped) emit.error(err)
          })
          .finally(() => {
            running = false
            if (again) {
              again = false
              send()
            }
          })
      }
      const onChanged = (user: string | null): void => {
        if (user === me) send()
      }
      const onSettings = (change?: { keys: readonly string[] }): void => {
        if (!change || change.keys.includes(REST_SETTING_KEY)) send()
      }
      restEvents.on('changed', onChanged)
      const bus = notifyBus()
      bus?.on('settings-changed', onSettings)
      const tick = setInterval(send, REST_STATE_TICK_MS)
      const fetchCalendar = (ifStaleMs: number): void => {
        if (!stopped) void syncFor(ctx, { ifStaleMs }).catch(() => undefined)
      }
      const calendarTick = setInterval(() => fetchCalendar(CALENDAR_SYNC_MS / 2), CALENDAR_SYNC_MS)
      send()
      fetchCalendar(CALENDAR_STALE_MS)
      return () => {
        stopped = true
        clearInterval(tick)
        clearInterval(calendarTick)
        restEvents.off('changed', onChanged)
        bus?.off('settings-changed', onSettings)
      }
    })
  )
})

export type RestRouter = typeof restRouter

/**
 * Where this router sits in the app router. `@slayzone/api` mounts `restRouter` at
 * `rest` and asserts the slice in its `router.ts`.
 */
export type RestMounts = { rest: RestRouter }
