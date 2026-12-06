import { typedTrpc } from '@slayzone/transport/client'
// Type-only: erased from the client bundle. The routers' runtime stays server-side.
import type { AppShellMounts, AppWindowMounts } from '@slayzone/host-capabilities/server'
import type { TaskMounts } from '@slayzone/task/server'
import type { ReviewsMounts } from '../../server/reviews-router'
import type { WorktreesMounts } from '../../server/worktrees-router'

/**
 * The review inbox's typed view of the shared tRPC client: `reviews.*`, plus
 * `worktrees.detectWorktrees` for branch → task matching, `task.*` for the Pull requests
 * panel's New task / Link / Unlink, `app.shell` (Open on GitHub) and `app.window` (a
 * review notification's click raises the window). Calls name their own scope (no git
 * panel provider here).
 */
export const { useTRPC, useTRPCClient, getClientForHub } = typedTrpc<
  ReviewsMounts & WorktreesMounts & TaskMounts & AppShellMounts & AppWindowMounts
>()

export type ReviewsClient = ReturnType<typeof useTRPCClient>
