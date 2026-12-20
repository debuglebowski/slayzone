/**
 * Push notifications to phones (`plans/mobile-push-notifications.md`), the parts a
 * client shares with the hub: what a notification is about and what it carries.
 *
 * @module push
 */

/**
 * What a phone can be told about. Each is a toggle on the phone (`push.setPrefs`): a
 * task in Needs you whose agent finished (`ready`, which also carries "needs your
 * input" — a question, a permission prompt, an open ask) or stopped on an error.
 */
export type PushKind = 'ready' | 'error'

/**
 * How the phone shows them: one notification per agent, or one summary its
 * notification service extension keeps up to date ("3 agents waiting").
 */
export type PushStyle = 'each' | 'summary'

export const PUSH_STYLES: readonly PushStyle[] = ['each', 'summary']

/** A phone's choices for one hub. */
export interface PushPrefs {
  ready: boolean
  errors: boolean
  style: PushStyle
}

/**
 * The `data` of every attention notification. `hubRef` is the phone's own name for
 * the hub, given at registration and echoed back, so a tap opens the task on the
 * right hub (`slayzone://task/<hubRef>/<taskId>`).
 */
export interface AttentionPushData {
  kind: 'attention'
  state: PushKind
  taskId: string
  projectId: string
  hubRef: string
  /** The phone's style: its notification service extension reads it. */
  style: PushStyle
  /** The task's title, for the summary's list; absent when redacted. */
  title?: string
  /** A blocker (question, permission, MCP input, open ask), not a stop: the phone's
   *  extension says "Needs your input" when it rewrites a summary. Absent = a stop. */
  asks?: true
  /** The hub sends no task or project name (`SLAYZONE_HUB_REQUIRE_PUSH_REDACTED=1`). */
  redacted: boolean
}

/**
 * A background push (no alert): the task left Needs you (moved out of the Needs you
 * rules, its agent working again, the blocker answered, snoozed, archived, deleted — not merely opened).
 * The phone drops its notification and updates its badge.
 */
export interface AttentionClearedPushData {
  kind: 'attention-cleared'
  taskId: string
  hubRef: string
}

/** An Expo push token, as `expo-notifications` hands it out. */
export const EXPO_PUSH_TOKEN = /^Expo(nent)?PushToken\[[^\]\s]+\]$/
