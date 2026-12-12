import { typedTrpc } from '@slayzone/transport/client'
// Type-only: erased from the client bundle. The router's runtime stays server-side.
import type { AppMetaMounts, AppWindowMounts, MenuMounts } from '@slayzone/host-capabilities/server'
import type { ProcessesMounts } from '@slayzone/processes/server'

/**
 * This domain's typed view of the shared tRPC client (one runtime, one socket per hub),
 * typed against only the routers app-shell calls: `app.meta`, `app.window`, `menu`
 * (a hub's task open/close requests) and `processes`.
 */
export const { useTRPC, useTRPCClient } = typedTrpc<
  AppMetaMounts & AppWindowMounts & MenuMounts & ProcessesMounts
>()
