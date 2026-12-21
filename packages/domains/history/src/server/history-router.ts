import { z } from 'zod'
import { listActivityEventsForTask, listAutomationActionRuns } from './recorder'
import { router, publicProcedure, type TrpcContext } from '@slayzone/trpc-server'
import { SLAY_MODE_HISTORY_KINDS, SLAY_MODE_UNDO_STATES } from '../shared/slay-mode'
import {
  addSlayModeEvents,
  listSlayModeSessions,
  pruneSlayModeHistory,
  setSlayModeUndo,
  startSlayModeSession,
  updateSlayModeSession
} from './slay-mode-store'

const cursorInput = z.object({ createdAt: z.string(), id: z.string() })

const listForTaskInput = z.object({
  taskId: z.string(),
  options: z
    .object({
      limit: z.number().optional(),
      before: cursorInput.nullish(),
      // Plain strings: an app newer than this hub may name kinds it does not know.
      kinds: z.array(z.string()).max(200).optional()
    })
    .optional()
})

const sessionMeta = z.object({
  lengthMinutes: z.number().min(0),
  extendedMs: z.number().min(0),
  slain: z.number().min(0),
  done: z.number().min(0),
  projectIds: z.array(z.string()).max(500)
})

const undoState = z.enum(SLAY_MODE_UNDO_STATES).nullable()

const entry = z.object({
  id: z.string().min(1).max(100),
  at: z.number(),
  kind: z.enum(SLAY_MODE_HISTORY_KINDS),
  taskId: z.string().max(100).nullable(),
  payload: z.record(z.string(), z.unknown()).nullable(),
  undo: undoState,
  undoneAt: z.number().nullable()
})

/** The user the request is from (a hub without login: null, the one user). */
const userOf = (ctx: TrpcContext): string | null => ctx.principal?.userId ?? null

/** Slay Mode's history, per user (`@slayzone/history` shared/slay-mode.ts). */
const slayModeRouter = router({
  startSession: publicProcedure
    .input(z.object({ id: z.string().min(1).max(100), startedAt: z.number(), meta: sessionMeta }))
    .mutation(({ ctx, input }) => startSlayModeSession(ctx.db, userOf(ctx), input)),

  updateSession: publicProcedure
    .input(
      z.object({
        id: z.string().min(1).max(100),
        meta: sessionMeta,
        endedAt: z.number().nullable().optional()
      })
    )
    .mutation(({ ctx, input }) => updateSlayModeSession(ctx.db, userOf(ctx), input)),

  addEvents: publicProcedure
    .input(z.object({ sessionId: z.string(), events: z.array(entry).max(200) }))
    .mutation(({ ctx, input }) =>
      addSlayModeEvents(ctx.db, userOf(ctx), input.sessionId, input.events)
    ),

  setUndo: publicProcedure
    .input(
      z.object({
        updates: z
          .array(z.object({ id: z.string(), undo: undoState, undoneAt: z.number().nullable() }))
          .max(200)
      })
    )
    .mutation(({ ctx, input }) => setSlayModeUndo(ctx.db, userOf(ctx), input.updates)),

  listSessions: publicProcedure
    .input(
      z
        .object({
          before: z.number().nullish(),
          limit: z.number().min(1).max(100).optional(),
          // The kinds the app draws; none: an older app's (LEGACY_SLAY_MODE_HISTORY_KINDS).
          // Plain strings: an app newer than this hub may name kinds it does not know.
          kinds: z.array(z.string()).max(100).optional()
        })
        .optional()
    )
    .query(({ ctx, input }) => listSlayModeSessions(ctx.db, userOf(ctx), input ?? {})),

  /** Drops sessions older than `keepDays` days (0: keeps all); how many went. */
  prune: publicProcedure
    .input(z.object({ keepDays: z.number().min(0) }))
    .mutation(({ ctx, input }) => pruneSlayModeHistory(ctx.db, userOf(ctx), input.keepDays))
})

export const historyRouter = router({
  slayMode: slayModeRouter,

  listForTask: publicProcedure
    .input(listForTaskInput)
    .query(({ ctx, input }) => listActivityEventsForTask(ctx.db, input.taskId, input.options)),

  getAutomationActionRuns: publicProcedure
    .input(z.object({ runId: z.string() }))
    .query(({ ctx, input }) => listAutomationActionRuns(ctx.db, input.runId))
})

export type HistoryRouter = typeof historyRouter

/**
 * Where this router sits in the app router. `@slayzone/api` mounts `historyRouter` at
 * `history` and asserts the slice in its `router.ts`.
 */
export type HistoryMounts = { history: HistoryRouter }
