import { z } from 'zod'
import { TRPCError } from '@trpc/server'
import { router, publicProcedure } from '@slayzone/trpc-server'
import { chatAttachmentSchema, type ChatAttachment } from '@slayzone/terminal-contracts'
import type { SlayzoneDb } from '@slayzone/platform'

/**
 * Where a message went: a chat agent's queue (`chat_queue`, on tab `tabId`, as
 * `messageId` — it waits there until the agent takes it), or a terminal, which took it.
 */
export type AgentMessageDelivery =
  | { kind: 'chat'; tabId: string; messageId: string }
  | { kind: 'pty' }

/**
 * Where a message to a task's main agent goes, and so how its files travel: a chat
 * agent's tab (files are uploaded to it, then sent as blocks when its `mode`'s chat
 * takes them, else as image paths in the text), or a terminal (`mode`; images as paths).
 */
export type AgentMessageTarget =
  | { kind: 'chat'; tabId: string; mode: string }
  | { kind: 'pty'; mode: string }

export interface AgentMessageRouterDeps {
  /**
   * Deliver text into a task's main agent as typed (`POST /api/agent/:id/send`'s
   * path), never starting a stopped one; `attachments` before the text (a chat agent
   * that takes files only). Throws with `status` (404, 400, 409) and why.
   */
  send: (
    taskId: string,
    text: string,
    messageId: string,
    attachments?: ChatAttachment[]
  ) => Promise<AgentMessageDelivery>
  /** The task's main agent, resolved as `send` resolves it. */
  target: (taskId: string) => Promise<AgentMessageTarget>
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
      z
        .object({
          taskId: z.string(),
          text: z.string(),
          messageId: z.string().min(1),
          /** Files before the text (`agent-message-files`): uploaded to the agent's tab. */
          attachments: z.array(chatAttachmentSchema).max(100).optional()
        })
        .refine((m) => m.text.trim() !== '' || (m.attachments?.length ?? 0) > 0, {
          message: 'The message is empty',
          path: ['text']
        })
    )
    .mutation(async ({ ctx, input }): Promise<AgentMessageDelivery> => {
      const reach = await agentDeps(ctx.db, input.taskId)
      try {
        return await reach.send(
          input.taskId,
          input.text,
          input.messageId,
          ...(input.attachments?.length ? [input.attachments] : [])
        )
      } catch (err) {
        throw agentError(err)
      }
    }),
  /** Where a message would go: the window uploads files there and builds the message. */
  target: publicProcedure
    .input(z.object({ taskId: z.string() }))
    .query(async ({ ctx, input }): Promise<AgentMessageTarget> => {
      const reach = await agentDeps(ctx.db, input.taskId)
      try {
        return await reach.target(input.taskId)
      } catch (err) {
        throw agentError(err)
      }
    })
})

/** The deps, once the task is known to exist. */
async function agentDeps(db: SlayzoneDb, taskId: string): Promise<AgentMessageRouterDeps> {
  const task = await db.get<{ id: string }>('SELECT id FROM tasks WHERE id = ?', [taskId])
  if (!task) throw new TRPCError({ code: 'NOT_FOUND', message: 'Task not found' })
  if (!deps)
    throw new TRPCError({
      code: 'PRECONDITION_FAILED',
      message: 'This hub cannot reach agents'
    })
  return deps
}

/** An agent's refusal (`status` 404, 400, 409) as the tRPC error saying why. */
function agentError(err: unknown): TRPCError {
  if (err instanceof TRPCError) return err
  const status = (err as { status?: unknown }).status
  return new TRPCError({
    code: status === 404 ? 'NOT_FOUND' : status === 400 ? 'BAD_REQUEST' : 'CONFLICT',
    message: err instanceof Error ? err.message : String(err)
  })
}

export type AgentMessageRouter = typeof agentMessageRouter
/** Where the hub mounts it (`agentMessage`): the app's router and task's client agree. */
export type AgentMessageMounts = { agentMessage: AgentMessageRouter }
