/**
 * The SlayZone Slack app (`./server`): `/slay`, `@SlayZone` mentions and DMs create
 * tasks and start agents on the hub, over Slack Socket Mode. These are the shapes the
 * hub's settings page reads.
 *
 * @module slack
 */

/** Where the hub's connection to Slack stands. */
export type SlackConnectionState =
  /** No tokens stored. */
  | { kind: 'unconfigured' }
  /** Tokens stored, but this hub cannot run the app (`reason` says why). */
  | { kind: 'unavailable'; reason: string }
  | { kind: 'connecting'; lastError?: string }
  | { kind: 'connected'; since: number; team?: string; botUserId?: string }

export interface SlackStatus {
  state: SlackConnectionState
  /** The project tasks go to when neither the command nor the channel names one. */
  mainProjectId: string | null
}

export interface SlackChannelLink {
  channelId: string
  /** As it was when linked; null for a channel the bot could not read. */
  channelName: string | null
  projectId: string
  projectName: string | null
  linkedAt: string
}

/** Tokens look like this; anything else is refused before it is stored. */
export const SLACK_BOT_TOKEN = /^xoxb-[A-Za-z0-9-]+$/
export const SLACK_APP_TOKEN = /^xapp-[A-Za-z0-9-]+$/

export { SLACK_APP_MANIFEST, SLACK_SHORTCUT_CALLBACK_ID } from './manifest'
