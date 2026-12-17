import { z } from 'zod'
import { router, publicProcedure } from '@slayzone/trpc-server'
import { reportInput } from '@slayzone/task-contracts'
import { TRPCError } from '@trpc/server'
import {
  addReport,
  listRecentReports,
  listRecentReportsSince,
  listReportDigests,
  readTaskReports,
  ReportError
} from './reports'

/**
 * `reports.*`: the app's side of agent reports (`slay report note` and an agent's hooks
 * are the agents' side). Read a task's reports and what they imply, and add a note.
 */
export interface ReportsRouterDeps {
  /** The board/task refresh signal after a write. */
  changed: (taskId: string) => void
}

let deps: ReportsRouterDeps | null = null
export function setReportsRouterDeps(next: ReportsRouterDeps): void {
  deps = next
}

/** Asks were removed in v0.47: `reports.handoff` refuses with this. */
const ASKS_REMOVED =
  'Asks were removed: answer an agent in its own session, or send it a message (slay agent send)'

export const reportsRouter = router({
  listForTask: publicProcedure
    .input(z.object({ taskId: z.string() }))
    .query(async ({ ctx, input }) => ({
      ...(await readTaskReports(ctx.db, input.taskId)),
      // An app older than v0.47 reads `asks` unguarded (its Activity panel): always none.
      asks: [] as never[]
    })),

  /**
   * Kept for apps older than v0.47 (their Inbox and badges call it): asks were removed,
   * so there are none.
   */
  asks: publicProcedure
    .input(z.object({ state: z.enum(['open', 'answered']), limit: z.number().int().optional() }))
    .query((): never[] => []),

  /** The newest reports across tasks (the Activity view). */
  recent: publicProcedure
    .input(z.object({ limit: z.number().int().optional(), before: z.string().optional() }))
    .query(({ ctx, input }) => listRecentReports(ctx.db, input)),

  /**
   * The newest reports across tasks as a delta (`reports-recent-delta`): without
   * `after` the newest page; with it only the reports since, plus the current refs of
   * `refsFor` (held reports whose task changed). See `listRecentReportsSince`.
   */
  recentSince: publicProcedure
    .input(
      z.object({
        limit: z.number().int().optional(),
        after: z.number().int().nonnegative().optional(),
        refsFor: z.array(z.string()).max(500).optional()
      })
    )
    .query(({ ctx, input }) => listRecentReportsSince(ctx.db, input)),

  /**
   * Each task's headline and todos done of total, for every task at once (the view's
   * Tasks panel cards and Map): one read for the whole board.
   */
  digest: publicProcedure.query(({ ctx }) => listReportDigests(ctx.db)),

  /** Kept for apps older than v0.47 (the Inbox's ✦ Send to agent): asks were removed. */
  handoff: publicProcedure
    .input(z.object({ taskId: z.string(), askId: z.string(), toTaskId: z.string() }))
    .mutation((): never => {
      throw new TRPCError({ code: 'BAD_REQUEST', message: ASKS_REMOVED })
    }),

  /** The user adds a note to a task (the only report a user writes). */
  add: publicProcedure
    .input(z.object({ taskId: z.string(), report: reportInput }))
    .mutation(async ({ ctx, input }) => {
      let report
      try {
        report = await addReport(ctx.db, input.taskId, input.report, {
          type: 'user',
          id: ctx.principal?.userId ?? null
        })
      } catch (err) {
        if (err instanceof ReportError)
          throw new TRPCError({
            code: err.status === 404 ? 'NOT_FOUND' : 'BAD_REQUEST',
            message: err.message
          })
        throw err
      }
      deps?.changed(input.taskId)
      // `delivered` / `deliveryError` stay in the shape older apps read (an answer was delivered).
      return { report, delivered: false, deliveryError: null as string | null }
    })
})

export type ReportsRouter = typeof reportsRouter

/** Where this router sits in the app router (`@slayzone/api` mounts it at `reports`). */
export type ReportsMounts = { reports: ReportsRouter }
