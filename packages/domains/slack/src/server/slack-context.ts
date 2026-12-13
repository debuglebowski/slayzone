/**
 * The hub's Slack service on the tRPC context, added by module augmentation of
 * `TrpcServerDeps` (as `automation-engine-context.ts` does): only a hub wires one.
 *
 * @module slack/server/slack-context
 */
import type { SlackService } from './service'

export type SlackServiceLike = Pick<
  SlackService,
  'status' | 'setTokens' | 'clearTokens' | 'setMainProject' | 'channelLinks' | 'unlinkChannel'
>

declare module '@slayzone/trpc-server' {
  interface TrpcServerDeps {
    slack?: SlackServiceLike
  }
}
