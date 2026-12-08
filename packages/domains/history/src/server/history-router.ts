import { z } from 'zod'
import { listActivityEventsForTask, listAutomationActionRuns } from './recorder'
import { router, publicProcedure } from '@slayzone/trpc-server'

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

export const historyRouter = router({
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
