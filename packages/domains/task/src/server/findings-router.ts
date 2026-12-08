import { z } from 'zod'
import { router, publicProcedure } from '@slayzone/trpc-server'
import { TRPCError } from '@trpc/server'
import { findingInput, findingsAgentPrompt, isPendingFinding } from '@slayzone/task-contracts'
import { FindingError, listFindings, recordFindings, setFindingsState } from './findings'

/**
 * `findings.*`: the app's side of task findings (findings.ts). Read a task's pending
 * findings, record one the app found itself (the PR of the task's branch), dismiss,
 * mark one done after acting on it, or hand them to the task's agent.
 */
export interface FindingsRouterDeps {
  /** Deliver text into a task's main agent (`POST /api/agent/:id/send`'s path). */
  deliver: (taskId: string, text: string) => Promise<void>
  /** The board/task refresh signal after a write. */
  changed: (taskId: string) => void
}

let deps: FindingsRouterDeps | null = null
export function setFindingsRouterDeps(next: FindingsRouterDeps): void {
  deps = next
}

function toTrpc(err: unknown): never {
  if (err instanceof FindingError)
    throw new TRPCError({
      code: err.status === 404 ? 'NOT_FOUND' : 'BAD_REQUEST',
      message: err.message
    })
  throw err
}

const ids = z.array(z.string()).min(1).max(100)

export const findingsRouter = router({
  /** What the task's badge and card show: open findings and those its agent is deciding. */
  listForTask: publicProcedure
    .input(z.object({ taskId: z.string() }))
    .query(({ ctx, input }) => listFindings(ctx.db, input.taskId, { pendingOnly: true })),

  /** A finding the app made itself (the PR it sees for the task's branch). */
  record: publicProcedure
    .input(z.object({ taskId: z.string(), finding: findingInput }))
    .mutation(async ({ ctx, input }) => {
      const added = await recordFindings(ctx.db, input.taskId, [input.finding])
      if (added) deps?.changed(input.taskId)
      return { added }
    }),

  /** ✕: never suggested again. */
  dismiss: publicProcedure
    .input(z.object({ taskId: z.string(), ids }))
    .mutation(async ({ ctx, input }) => {
      await setFindingsState(ctx.db, input.taskId, input.ids, 'dismissed').catch(toTrpc)
      deps?.changed(input.taskId)
    }),

  /** Acted on outside the task's fields (a URL opened in the task's browser). */
  resolve: publicProcedure
    .input(z.object({ taskId: z.string(), ids }))
    .mutation(async ({ ctx, input }) => {
      await setFindingsState(ctx.db, input.taskId, input.ids, 'resolved').catch(toTrpc)
      deps?.changed(input.taskId)
    }),

  /**
   * Let agent decide: the task's agent gets the findings with how to link each, and they
   * show as deciding until it links or dismisses them. Omit `ids` for every pending one.
   * A delivery failure leaves them open and says why.
   */
  delegate: publicProcedure
    .input(z.object({ taskId: z.string(), ids: ids.optional() }))
    .mutation(async ({ ctx, input }) => {
      const pending = (await listFindings(ctx.db, input.taskId)).filter(
        (f) => isPendingFinding(f) && (!input.ids || input.ids.includes(f.id))
      )
      if (!pending.length) return { delivered: false, deliveryError: 'Nothing to decide' }
      if (!deps) return { delivered: false, deliveryError: 'The agent cannot be reached' }
      try {
        await deps.deliver(input.taskId, findingsAgentPrompt(pending))
      } catch (err) {
        return { delivered: false, deliveryError: err instanceof Error ? err.message : String(err) }
      }
      await setFindingsState(
        ctx.db,
        input.taskId,
        pending.map((f) => f.id),
        'delegated'
      )
      deps.changed(input.taskId)
      return { delivered: true, deliveryError: null }
    })
})

export type FindingsRouter = typeof findingsRouter

/** Where this router sits in the app router (`@slayzone/api` mounts it at `findings`). */
export type FindingsMounts = { findings: FindingsRouter }
