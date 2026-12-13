import { TRPCError } from '@trpc/server'
import { z } from 'zod'
import { publicProcedure, router, type TrpcContext } from '@slayzone/trpc-server'
import type { SlackChannelLink, SlackStatus } from '../index'
import type { SlackServiceLike } from './slack-context'
import './slack-context'

/**
 * `slack`: the hub's Slack app settings (Hub settings → Slack). Hub-wide config, so
 * admin only (`admin-policy.ts`). The tokens go in and never come out; channel links
 * are made from Slack (`/slay link`), and listed and removed here.
 */

function slackOf(ctx: TrpcContext): SlackServiceLike {
  if (!ctx.slack) {
    throw new TRPCError({ code: 'PRECONDITION_FAILED', message: 'This hub has no Slack app.' })
  }
  return ctx.slack
}

/** A settings error the page shows as is (a refused token, an unknown project). */
async function asBadRequest<T>(fn: () => Promise<T>): Promise<T> {
  try {
    return await fn()
  } catch (err) {
    if (err instanceof TRPCError) throw err
    throw new TRPCError({ code: 'BAD_REQUEST', message: (err as Error).message })
  }
}

export const slackRouter = router({
  status: publicProcedure.query(({ ctx }): Promise<SlackStatus> => slackOf(ctx).status()),

  setTokens: publicProcedure
    .input(z.object({ botToken: z.string().min(1).max(500), appToken: z.string().min(1).max(500) }))
    .mutation(
      ({ ctx, input }): Promise<SlackStatus> => asBadRequest(() => slackOf(ctx).setTokens(input))
    ),

  clearTokens: publicProcedure.mutation(
    ({ ctx }): Promise<SlackStatus> => slackOf(ctx).clearTokens()
  ),

  setMainProject: publicProcedure
    .input(z.object({ projectId: z.string().min(1).max(200).nullable() }))
    .mutation(({ ctx, input }) => asBadRequest(() => slackOf(ctx).setMainProject(input.projectId))),

  channelLinks: publicProcedure.query(
    ({ ctx }): Promise<SlackChannelLink[]> => slackOf(ctx).channelLinks()
  ),

  unlinkChannel: publicProcedure
    .input(z.object({ channelId: z.string().min(1).max(64) }))
    .mutation(({ ctx, input }) => slackOf(ctx).unlinkChannel(input.channelId))
})

export type SlackRouter = typeof slackRouter
export type SlackMounts = { slack: SlackRouter }
