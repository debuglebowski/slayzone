import { z } from 'zod'
import { observable } from '@trpc/server/observable'
import { TypedEmitter } from '@slayzone/platform/events'
import { getNotifyEvents } from '@slayzone/notify/server'
import { SettingsService } from '@slayzone/settings-core/server'
import { router, publicProcedure, type TrpcContext } from '@slayzone/trpc-server'
import {
  computeRestState,
  REST_LOG_KINDS,
  REST_LOOKBACK_MS,
  REST_SETTING_KEY,
  restFromSuperSlaySetting,
  type RestState
} from '../shared'
import { closeRestEntry, listRestLog, openRestEntry, touchRestEntries } from './rest-log-store'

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
  const [raw, entries] = await Promise.all([
    SettingsService.forDatabase(ctx.db).forUser(user).get(REST_SETTING_KEY),
    listRestLog(ctx.db, user, now - REST_LOOKBACK_MS)
  ])
  return {
    at: now,
    // The calendar comes with Google Calendar (phase 5).
    state: computeRestState({
      settings: restFromSuperSlaySetting(raw),
      entries,
      events: [],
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

export const restRouter = router({
  log: logRouter,

  state: publicProcedure.input(timeZone).query(({ ctx, input }) => stateFor(ctx, input.timeZone)),

  /**
   * The caller's rest state now, then again whenever their log or SuperSlay's
   * setting changes, and every `REST_STATE_TICK_MS`.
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
      send()
      return () => {
        stopped = true
        clearInterval(tick)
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
