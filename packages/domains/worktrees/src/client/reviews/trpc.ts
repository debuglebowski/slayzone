import { typedTrpc } from '@slayzone/transport/client'
// Type-only: erased from the client bundle. The routers' runtime stays server-side.
import type { ReviewsMounts } from '../../server/reviews-router'
import type { WorktreesMounts } from '../../server/worktrees-router'

/**
 * The review inbox's typed view of the shared tRPC client: `reviews.*`, plus
 * `worktrees.detectWorktrees` for branch → task matching. Calls name their own scope
 * (no git panel provider here).
 */
export const { useTRPC, useTRPCClient, getClientForHub } = typedTrpc<
  ReviewsMounts & WorktreesMounts
>()

export type ReviewsClient = ReturnType<typeof useTRPCClient>
