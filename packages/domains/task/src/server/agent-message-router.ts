import { z } from 'zod'
import { TRPCError } from '@trpc/server'
import { router, publicProcedure } from '@slayzone/trpc-server'

/**
 * Where a message went: a chat agent's queue (`chat_queue`, on tab `tabId`, as
 * `messageId` — it waits there until the agent takes it), or a terminal, which took it.
 */
export type AgentMessageDelivery =
  | { kind: 'chat'; tabId: string; messageId: string }
  | { kind: 'pty' }

export interface AgentMessageRouterDeps {
  /**
   * Deliver text into a task's main agent as typed (`POST /api/agent/:id/send`'s
   * path), never starting a stopped one. Throws with `status` (404, 400, 409) and why.
   */
  send: (taskId: string, text: string, messageId: string) => Promise<AgentMessageDelivery>
}

let deps: AgentMessageRouterDeps | null = null
export function setAgentMessageRouterDeps(next: AgentMessageRouterDeps): void {
  deps = next
}

/**
 * `agentMessage.*`: type to a task's agent without its page (SuperSlay's message
 * window). The client names the message (`messageId`) so it can follow it: a chat
 * agent's message waits in its queue until taken.
 */
export const agentMessageRouter = router({
  send: publicProcedure
    .input(
      z.object({
        taskId: z.string(),
        text: z.string().refine((t) => t.trim() !== '', 'The message is empty'),
        messageId: z.string().min(1)
      })
    )
    .mutation(async ({ ctx, input }): Promise<AgentMessageDelivery> => {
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
        return await deps.send(input.taskId, input.text, input.messageId)
      } catch (err) {
        const status = (err as { status?: unknown }).status
        throw new TRPCError({
          code: status === 404 ? 'NOT_FOUND' : status === 400 ? 'BAD_REQUEST' : 'CONFLICT',
          message: err instanceof Error ? err.message : String(err)
        })
      }
    })
})

export type AgentMessageRouter = typeof agentMessageRouter
/** Where the hub mounts it (`agentMessage`): the app's router and task's client agree. */
export type AgentMessageMounts = { agentMessage: AgentMessageRouter }
