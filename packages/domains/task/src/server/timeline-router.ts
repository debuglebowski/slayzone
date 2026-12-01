import { z } from 'zod'
import { router, publicProcedure } from '@slayzone/trpc-server'
import { readTimeline } from './timeline'

/**
 * `timeline.*`: the Timeline view panel's data (docs/plans/spaces-and-views.md) — each
 * task with agent activity since `since` (an ISO time; at most 31 days back), with its
 * agents' state spans, its asks' open stretches and its reports as marks.
 */
export const timelineRouter = router({
  lanes: publicProcedure
    .input(z.object({ since: z.string().min(1), projectId: z.string().nullable().optional() }))
    .query(({ ctx, input }) => readTimeline(ctx.db, input))
})

export type TimelineRouter = typeof timelineRouter

/** Where this router sits in the app router (`@slayzone/api` mounts it at `timeline`). */
export type TimelineMounts = { timeline: TimelineRouter }
