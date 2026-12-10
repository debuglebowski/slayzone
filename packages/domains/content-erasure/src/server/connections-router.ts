import { TRPCError } from '@trpc/server'
import { z } from 'zod'
import { publicProcedure, router, type TrpcContext } from '@slayzone/trpc-server'

/**
 * AI-app connectors (docs/plans/claude-app-connector.md): the apps (the Claude app)
 * a hub account has connected over MCP OAuth (hub-auth `mcp-oauth.ts`, mirrored:
 * this package must not depend on hub-auth). Wired by the hub only when the provider
 * is on; unwired, `hub.connections.list` answers `available: false`.
 */
export interface McpConnectionsDeps {
  list: (
    userId: string
  ) => Promise<
    { clientId: string; clientName: string | null; scopes: string[]; connectedAt: string }[]
  >
  /** Disconnect `clientId`, or every app; answers how many were disconnected. */
  revoke: (userId: string, clientId?: string) => Promise<number>
}

let mcpConnectionsDeps: McpConnectionsDeps | null = null

export function setMcpConnectionsDeps(deps: McpConnectionsDeps | null): void {
  mcpConnectionsDeps = deps
}

export function getMcpConnectionsDepsOrNull(): McpConnectionsDeps | null {
  return mcpConnectionsDeps
}

/**
 * The caller's own AI-app connections (the Claude app over MCP OAuth): list and
 * disconnect. Only ever the signed-in account's own; a scoped token cannot reach
 * them (`never` in the scope policy, re-checked here).
 */
function callerOf(ctx: TrpcContext): string {
  const principal = ctx.principal
  if (!principal) {
    throw new TRPCError({ code: 'UNAUTHORIZED', message: 'Sign in to manage connected apps.' })
  }
  if (!principal.scopes.includes('full')) {
    throw new TRPCError({ code: 'FORBIDDEN', message: 'Connected apps need a full sign-in.' })
  }
  return principal.userId
}

export const hubConnectionsRouter = router({
  /** `available` is false when this hub does not offer AI-app connectors. */
  list: publicProcedure.query(async ({ ctx }) => {
    const deps = getMcpConnectionsDepsOrNull()
    if (!deps || !ctx.principal) return { available: false, connections: [] }
    return { available: true, connections: await deps.list(callerOf(ctx)) }
  }),
  revoke: publicProcedure
    .input(z.object({ clientId: z.string().min(1).max(2048).optional() }))
    .mutation(async ({ ctx, input }) => {
      const deps = getMcpConnectionsDepsOrNull()
      if (!deps) {
        throw new TRPCError({ code: 'NOT_FOUND', message: 'This hub has no connected apps.' })
      }
      return { disconnected: await deps.revoke(callerOf(ctx), input.clientId) }
    })
})
