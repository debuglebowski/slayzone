import { z } from 'zod'
import { TRPCError } from '@trpc/server'
import { router, publicProcedure } from '@slayzone/trpc-server'
import { ControlError, listControls, setController } from './controls'

/** `controls.*`: who controls which task (docs/plans/spaces-and-views.md, phase 4). */
let changed: ((taskIds: string[]) => void) | null = null
export function setControlsRouterDeps(deps: { changed: (taskIds: string[]) => void }): void {
  changed = deps.changed
}

export const controlsRouter = router({
  list: publicProcedure.query(({ ctx }) => listControls(ctx.db)),
  set: publicProcedure
    .input(z.object({ taskId: z.string(), controllerId: z.string().nullable() }))
    .mutation(async ({ ctx, input }) => {
      try {
        const link = await setController(ctx.db, input.taskId, input.controllerId)
        changed?.([input.taskId])
        return link
      } catch (err) {
        if (err instanceof ControlError)
          throw new TRPCError({
            code: err.status === 404 ? 'NOT_FOUND' : 'CONFLICT',
            message: err.message
          })
        throw err
      }
    })
})

export type ControlsRouter = typeof controlsRouter
export type ControlsMounts = { controls: ControlsRouter }
