/**
 * SuperSlay's history: what happened in each session — the tasks you acknowledged,
 * snoozed, blocked, finished, the tasks shown as you moved through the queue, the tasks
 * slain — kept per user on the hub (`superslay_sessions`, `superslay_events`), every
 * session, until the retention setting drops it. The actions you took (Acknowledge,
 * Snooze, Blocked, Done) undo and redo, newest first, in the session they were taken in.
 *
 * No task content is kept: an entry holds the task's id, never its title (the panel
 * reads the title from the board, or from the hub's task row).
 */

/** What an entry records. */
export const SUPERSLAY_HISTORY_KINDS = [
  // Your actions on the task shown (the header's A H B D): these undo.
  'acknowledge',
  'snooze',
  'unsnooze',
  'block',
  'unblock',
  'done',
  // A task shown: you moved on (J), back (K), picked it, or SuperSlay moved on.
  'show',
  // A task you answered: it stopped waiting on you (the session's slain count).
  'slain',
  // The session got more time.
  'extend'
] as const
export type SuperSlayHistoryKind = (typeof SUPERSLAY_HISTORY_KINDS)[number]

/** The kinds that undo: the actions you took on a task. */
export const SUPERSLAY_UNDOABLE_KINDS: readonly SuperSlayHistoryKind[] = [
  'acknowledge',
  'snooze',
  'unsnooze',
  'block',
  'unblock',
  'done'
]

export const isSuperSlayUndoable = (kind: SuperSlayHistoryKind): boolean =>
  SUPERSLAY_UNDOABLE_KINDS.includes(kind)

export const isSuperSlayHistoryKind = (v: unknown): v is SuperSlayHistoryKind =>
  typeof v === 'string' && (SUPERSLAY_HISTORY_KINDS as readonly string[]).includes(v)

/** How a task came to be shown (`show`). */
export type SuperSlayShowVia = 'next' | 'prev' | 'pick' | 'auto' | 'undo'

/**
 * Where an action's undo stands; null: in effect. `undone`: undone, redo brings it back.
 * `final`: undone, and an action after it cleared redo. `stale`: the task changed since
 * (its agent's next turn, a change elsewhere), so undo left it as it is.
 */
export type SuperSlayUndoState = 'undone' | 'final' | 'stale'

export const SUPERSLAY_UNDO_STATES = [
  'undone',
  'final',
  'stale'
] as const satisfies readonly SuperSlayUndoState[]

export interface SuperSlayHistoryEntry {
  id: string
  /** Epoch ms. */
  at: number
  kind: SuperSlayHistoryKind
  taskId: string | null
  /**
   * What else the entry says, by kind: `done` { from, to } (statuses), `snooze`
   * { until } (ISO, null: until other tasks), `show` { via }, `extend` { minutes }.
   */
  payload: Record<string, unknown> | null
  undo: SuperSlayUndoState | null
  /** When it was undone (epoch ms): redo brings back the last undone first. */
  undoneAt: number | null
}

/** What a session was: its settings and its counts as it ended (or as last saved). */
export interface SuperSlaySessionMeta {
  /** The session's length (minutes); 0: none. */
  lengthMinutes: number
  /** Time added once it was up (ms). */
  extendedMs: number
  slain: number
  done: number
  /** The projects it took tasks from; empty: every project. */
  projectIds: string[]
}

export interface SuperSlaySessionRecord {
  id: string
  /** Epoch ms. */
  startedAt: number
  /** Epoch ms; null: never ended (the app quit while it ran). */
  endedAt: number | null
  meta: SuperSlaySessionMeta
  /** Oldest first. */
  events: SuperSlayHistoryEntry[]
  /** Titles of the entries' tasks this hub holds (by task id): the hub's own rows. */
  titles: Record<string, string>
}

export interface SuperSlaySessionsPage {
  /** Newest first. */
  sessions: SuperSlaySessionRecord[]
  /** The `before` of the next older page; null: none older. */
  nextBefore: number | null
}

export const EMPTY_SESSION_META: SuperSlaySessionMeta = {
  lengthMinutes: 0,
  extendedMs: 0,
  slain: 0,
  done: 0,
  projectIds: []
}

/** The action undo takes back: the newest still in effect. */
export function superSlayUndoTarget(
  entries: readonly SuperSlayHistoryEntry[]
): SuperSlayHistoryEntry | null {
  for (let i = entries.length - 1; i >= 0; i--) {
    const e = entries[i]
    if (isSuperSlayUndoable(e.kind) && e.undo === null) return e
  }
  return null
}

/** The action redo brings back: the one undone last. */
export function superSlayRedoTarget(
  entries: readonly SuperSlayHistoryEntry[]
): SuperSlayHistoryEntry | null {
  let best: SuperSlayHistoryEntry | null = null
  for (const e of entries)
    if (e.undo === 'undone' && (!best || (e.undoneAt ?? 0) > (best.undoneAt ?? 0))) best = e
  return best
}

/**
 * The entries with `entry` added. An action clears redo: what was undone stays undone
 * (`final`). Returns the entries whose undo state changed, to save.
 */
export function withSuperSlayEntry(
  entries: readonly SuperSlayHistoryEntry[],
  entry: SuperSlayHistoryEntry
): { entries: SuperSlayHistoryEntry[]; finalized: SuperSlayHistoryEntry[] } {
  if (!isSuperSlayUndoable(entry.kind)) return { entries: [...entries, entry], finalized: [] }
  const finalized: SuperSlayHistoryEntry[] = []
  const next = entries.map((e) => {
    if (e.undo !== 'undone') return e
    const f = { ...e, undo: 'final' as const }
    finalized.push(f)
    return f
  })
  return { entries: [...next, entry], finalized }
}

/** The entries with `id`'s undo state set (`at`: when it was undone). */
export function withSuperSlayUndo(
  entries: readonly SuperSlayHistoryEntry[],
  id: string,
  undo: SuperSlayUndoState | null,
  at: number
): SuperSlayHistoryEntry[] {
  return entries.map((e) =>
    e.id === id ? { ...e, undo, undoneAt: undo === 'undone' ? at : null } : e
  )
}
