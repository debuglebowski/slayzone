import { typedTrpc } from '@slayzone/transport/client'
// Type-only: erased from the client bundle. The routers' runtime stays server-side.
import type { AppShellMounts } from '@slayzone/host-capabilities/server'
import type { TaskMounts } from '@slayzone/task/server'
import type { ReviewsMounts } from '../../server/reviews-router'
import type { WorktreesMounts } from '../../server/worktrees-router'

/**
 * The review inbox's typed view of the shared tRPC client: `reviews.*`, plus
 * `worktrees.detectWorktrees` for branch → task matching, `task.*` for the Pull requests
 * panel's New task / Link / Unlink, and `app.shell` (Open on GitHub). Calls name their
 * own scope (no git panel provider here).
 */
export const { useTRPC, useTRPCClient, getClientForHub } = typedTrpc<
  ReviewsMounts & WorktreesMounts & TaskMounts & AppShellMounts
>()

export type ReviewsClient = ReturnType<typeof useTRPCClient>
