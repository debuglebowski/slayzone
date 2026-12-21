/**
 * Slay Mode's history: what happened in each session — the tasks you sent back to Todo,
 * snoozed, blocked, finished, the tasks shown as you moved through the queue, the tasks
 * slain — kept per user on the hub (`slay_mode_sessions`, `slay_mode_events`), every
 * session, until the retention setting drops it. The actions you took (Back to Todo,
 * Snooze, Blocked, Done) undo and redo, newest first, in the session they were taken in.
 *
 * No task content is kept: an entry holds the task's id, never its title (the panel
 * reads the title from the board, or from the hub's task row).
 */

/** What an entry records. */
export const SLAY_MODE_HISTORY_KINDS = [
  // Your actions on the task shown (the header's A H B D): these undo.
  'back-to-todo',
  // Retired with Acknowledge: older sessions' entries, still shown; no longer written.
  'acknowledge',
  'snooze',
  'unsnooze',
  'block',
  'unblock',
  'done',
  // A field set by hand (P X C # U): { field, to } — `to` as shown. Undoes.
  'edit',
  // A task in triage sorted from the queue: { action, to?, until? } — accept (`to`: the
  // column, by name), decline, duplicate, snooze. Undoes.
  'triage',
  // Session-only queue changes (N and R); the clear records how many were set aside.
  'not-now',
  'clear-not-now',
  // A task shown: you moved on (J), back (K), picked it, or Slay Mode moved on.
  'show',
  // A task you answered: it stopped waiting on you (the session's slain count).
  'slain',
  // The session got more time.
  'extend'
] as const
export type SlayModeHistoryKind = (typeof SLAY_MODE_HISTORY_KINDS)[number]

/**
 * The kinds an app from before `listSessions`' `kinds` draws (v0.48 and older): its
 * History panel throws on any other, so the hub sends such an app only these.
 */
export const LEGACY_SLAY_MODE_HISTORY_KINDS: readonly SlayModeHistoryKind[] = [
  'acknowledge',
  'snooze',
  'unsnooze',
  'block',
  'unblock',
  'done',
  'edit',
  'not-now',
  'clear-not-now',
  'show',
  'slain',
  'extend'
]

export const isSlayModeHistoryKind = (v: unknown): v is SlayModeHistoryKind =>
  typeof v === 'string' && (SLAY_MODE_HISTORY_KINDS as readonly string[]).includes(v)

/** How a task came to be shown (`show`). */
export type SlayModeShowVia = 'next' | 'prev' | 'pick' | 'auto' | 'undo'

/**
 * Where an action's undo stands; null: in effect. `undone`: undone, redo brings it back.
 * `final`: undone, and an action after it cleared redo. `stale`: the task changed since
 * (its agent's next turn, a change elsewhere), so undo left it as it is.
 */
export type SlayModeUndoState = 'undone' | 'final' | 'stale'

export const SLAY_MODE_UNDO_STATES = [
  'undone',
  'final',
  'stale'
] as const satisfies readonly SlayModeUndoState[]

export interface SlayModeHistoryEntry {
  id: string
  /** Epoch ms. */
  at: number
  kind: SlayModeHistoryKind
  taskId: string | null
  /**
   * What else the entry says, by kind: `done` { from, to } (statuses), `snooze`
   * { until } (ISO, null: until other tasks), `show` { via }, `extend` { minutes }.
   */
  payload: Record<string, unknown> | null
  undo: SlayModeUndoState | null
  /** When it was undone (epoch ms): redo brings back the last undone first. */
  undoneAt: number | null
}

/** What a session was: its settings and its counts as it ended (or as last saved). */
export interface SlayModeSessionMeta {
  /** The session's length (minutes); 0: none. */
  lengthMinutes: number
  /** Time added once it was up (ms). */
  extendedMs: number
  slain: number
  done: number
  /** The projects it took tasks from; empty: every project. */
  projectIds: string[]
}

export interface SlayModeSessionRecord {
  id: string
  /** Epoch ms. */
  startedAt: number
  /** Epoch ms; null: never ended (the app quit while it ran). */
  endedAt: number | null
  meta: SlayModeSessionMeta
  /** Oldest first. */
  events: SlayModeHistoryEntry[]
  /** Titles of the entries' tasks this hub holds (by task id): the hub's own rows. */
  titles: Record<string, string>
}

export interface SlayModeSessionsPage {
  /** Newest first. */
  sessions: SlayModeSessionRecord[]
  /** The `before` of the next older page; null: none older. */
  nextBefore: number | null
}

export const EMPTY_SESSION_META: SlayModeSessionMeta = {
  lengthMinutes: 0,
  extendedMs: 0,
  slain: 0,
  done: 0,
  projectIds: []
}
