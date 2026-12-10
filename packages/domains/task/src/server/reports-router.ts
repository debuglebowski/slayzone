import { z } from 'zod'
import { router, publicProcedure } from '@slayzone/trpc-server'
import { handoffMessage, reportInput } from '@slayzone/task-contracts'
import { TRPCError } from '@trpc/server'
import {
  addReport,
  listAsks,
  listRecentReports,
  listReportDigests,
  readTaskReports,
  ReportError
} from './reports'

/**
 * `reports.*`: the app's side of agent reports (`slay report` is the agents' side, over
 * REST). Read a task's reports and what they imply; answer an ask, which also delivers
 * the answer into the asking agent's live session.
 */
export interface ReportsRouterDeps {
  /** Deliver text into a task's main agent (`POST /api/agent/:id/send`'s path). */
  deliver: (taskId: string, text: string) => Promise<void>
  /** The board/task refresh signal after a write. */
  changed: (taskId: string) => void
}

let deps: ReportsRouterDeps | null = null
export function setReportsRouterDeps(next: ReportsRouterDeps): void {
  deps = next
}

function toTrpc(err: unknown): never {
  if (err instanceof ReportError)
    throw new TRPCError({
      code: err.status === 404 ? 'NOT_FOUND' : err.status === 409 ? 'CONFLICT' : 'BAD_REQUEST',
      message: err.message
    })
  throw err
}

export const reportsRouter = router({
  listForTask: publicProcedure
    .input(z.object({ taskId: z.string() }))
    .query(({ ctx, input }) => readTaskReports(ctx.db, input.taskId)),

  /** Asks across tasks (the Inbox): open ones oldest first, or answered newest first. */
  asks: publicProcedure
    .input(z.object({ state: z.enum(['open', 'answered']), limit: z.number().int().optional() }))
    .query(({ ctx, input }) => listAsks(ctx.db, input)),

  /** The newest reports across tasks (the Activity view). */
  recent: publicProcedure
    .input(z.object({ limit: z.number().int().optional(), before: z.string().optional() }))
    .query(({ ctx, input }) => listRecentReports(ctx.db, input)),

  /**
   * Each task's newest note, open asks and todos done of total, for every task at once
   * (the view's Tasks panel cards and Map): one read for the whole board.
   */
  digest: publicProcedure.query(({ ctx }) => listReportDigests(ctx.db)),

  /**
   * ✦ Send to agent: hand one ask to an agent (`toTaskId`'s), which gets it in its
   * session with how to answer it or pass it back. The Inbox shows who has it.
   */
  handoff: publicProcedure
    .input(z.object({ taskId: z.string(), askId: z.string(), toTaskId: z.string() }))
    .mutation(async ({ ctx, input }) => {
      const added = await addReport(
        ctx.db,
        input.taskId,
        { type: 'handoff', ref: input.askId, payload: { to: input.toTaskId } },
        { type: 'user', id: ctx.principal?.userId ?? null }
      ).catch(toTrpc)
      deps?.changed(input.taskId)
      const data = await readTaskReports(ctx.db, input.taskId)
      const ask = data.asks.find((a) => a.id === added.report.ref)
      const from = await ctx.db.get<{ title: string }>('SELECT title FROM tasks WHERE id = ?', [
        input.taskId
      ])
      let delivered = false
      let deliveryError: string | null = null
      if (ask && deps) {
        try {
          await deps.deliver(
            input.toTaskId,
            handoffMessage(ask, { taskId: input.taskId, title: from?.title ?? '' })
          )
          delivered = true
        } catch (err) {
          deliveryError = err instanceof Error ? err.message : String(err)
        }
      }
      return { report: added.report, delivered, deliveryError }
    }),

  /** The user writes a report on a task: in practice an answer to one of its asks. */
  add: publicProcedure
    .input(z.object({ taskId: z.string(), report: reportInput }))
    .mutation(async ({ ctx, input }) => {
      const added = await addReport(ctx.db, input.taskId, input.report, {
        type: 'user',
        id: ctx.principal?.userId ?? null
      }).catch(toTrpc)
      deps?.changed(input.taskId)
      let delivered = false
      let deliveryError: string | null = null
      if (added.answered && deps) {
        try {
          await deps.deliver(input.taskId, added.answered.message)
          delivered = true
        } catch (err) {
          deliveryError = err instanceof Error ? err.message : String(err)
        }
      }
      return { report: added.report, delivered, deliveryError }
    }),

  /**
   * A message you type to a task's agent without its page (SuperSlay's message bar), as
   * typed: queued like the chat composer, or submitted to the terminal. An agent that
   * is not running is left alone (CONFLICT with why): starting one would open its task.
   */
  message: publicProcedure
    .input(
      z.object({
        taskId: z.string(),
        text: z.string().refine((t) => t.trim() !== '', 'The message is empty')
      })
    )
    .mutation(async ({ ctx, input }) => {
      const task = await ctx.db.get<{ id: string }>('SELECT id FROM tasks WHERE id = ?', [
        input.taskId
      ])
      if (!task) throw new TRPCError({ code: 'NOT_FOUND', message: 'Task not found' })
      if (!deps)
        throw new TRPCError({
          code: 'PRECONDITION_FAILED',
          message: 'This hub cannot reach agents'
        })
      try {
        await deps.deliver(input.taskId, input.text)
      } catch (err) {
        const status = (err as { status?: unknown }).status
        throw new TRPCError({
          code: status === 404 ? 'NOT_FOUND' : status === 400 ? 'BAD_REQUEST' : 'CONFLICT',
          message: err instanceof Error ? err.message : String(err)
        })
      }
      return { delivered: true as const }
    })
})

export type ReportsRouter = typeof reportsRouter

/** Where this router sits in the app router (`@slayzone/api` mounts it at `reports`). */
export type ReportsMounts = { reports: ReportsRouter }
