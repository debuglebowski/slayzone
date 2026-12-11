import type { SlayzoneDb } from '@slayzone/platform'
import {
  REST_LOG_KINDS,
  REST_STALE_MS,
  type DueReason,
  type RestLogEntry,
  type RestLogKind
} from '../shared'

/**
 * The rest log on the hub (`rest_log`): each user reads and writes only their own
 * entries (`userId`; null on a hub without login).
 */

interface Row {
  id: string
  kind: string
  start_at: number
  end_at: number | null
  seen_at: number
  break_id: string | null
  reason: string | null
}

const REASONS: readonly DueReason[] = ['planned', 'full', 'clock', 'before-meeting']

function entryOf(row: Row): RestLogEntry | null {
  if (!(REST_LOG_KINDS as readonly string[]).includes(row.kind)) return null
  return {
    id: row.id,
    kind: row.kind as RestLogKind,
    start: row.start_at,
    end: row.end_at,
    seenAt: row.seen_at,
    breakId: row.break_id,
    reason: (REASONS as readonly string[]).includes(row.reason ?? '')
      ? (row.reason as DueReason)
      : null
  }
}

export interface OpenRestEntry {
  id: string
  kind: RestLogKind
  start: number
  /** Known already (a skip: until when; a break logged once it ended); else it goes on. */
  end?: number | null
  /** Going on: when the client opened it (away starts in the past, when last used). */
  seenAt?: number
  breakId?: string | null
  reason?: DueReason | null
}

/** An entry starts (or, with `end`, is logged whole). Again with the same id: nothing. */
export async function openRestEntry(
  db: SlayzoneDb,
  userId: string | null,
  e: OpenRestEntry
): Promise<boolean> {
  const end = e.end ?? null
  const result = await db.run(
    `INSERT OR IGNORE INTO rest_log (id, user_id, kind, start_at, end_at, seen_at, break_id, reason)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      e.id,
      userId,
      e.kind,
      e.start,
      end,
      end ?? Math.max(e.start, e.seenAt ?? e.start),
      e.breakId ?? null,
      e.reason ?? null
    ]
  )
  return result.changes > 0
}

/**
 * An entry of the user's still going ends at `end` — or, not heard from for longer than
 * `REST_STALE_MS` before it, when it was last heard from (as `intervalsOf` reads it): a
 * late close never counts the silence. Already ended, or not theirs: nothing.
 */
export async function closeRestEntry(
  db: SlayzoneDb,
  userId: string | null,
  input: { id: string; end: number }
): Promise<boolean> {
  const result = await db.run(
    `UPDATE rest_log
     SET end_at = CASE WHEN ? - seen_at > ? THEN seen_at ELSE MAX(start_at, ?) END,
         seen_at = CASE WHEN ? - seen_at > ? THEN seen_at ELSE MAX(start_at, ?) END
     WHERE id = ? AND user_id IS ? AND end_at IS NULL`,
    [input.end, REST_STALE_MS, input.end, input.end, REST_STALE_MS, input.end, input.id, userId]
  )
  return result.changes > 0
}

/**
 * The heartbeat: the user's entries still going were seen at `at`. One not heard from
 * for longer than `REST_STALE_MS` has ended (`intervalsOf`) and stays so.
 */
export async function touchRestEntries(
  db: SlayzoneDb,
  userId: string | null,
  ids: readonly string[],
  at: number
): Promise<void> {
  for (const id of ids)
    await db.run(
      `UPDATE rest_log SET seen_at = MAX(seen_at, ?)
       WHERE id = ? AND user_id IS ? AND end_at IS NULL AND ? - seen_at <= ?`,
      [at, id, userId, at, REST_STALE_MS]
    )
}

/** The user's entries going on at or after `since`, oldest first. */
export async function listRestLog(
  db: SlayzoneDb,
  userId: string | null,
  since: number
): Promise<RestLogEntry[]> {
  const rows = await db.all<Row>(
    `SELECT id, kind, start_at, end_at, seen_at, break_id, reason FROM rest_log
     WHERE user_id IS ? AND (end_at IS NULL OR end_at >= ? OR start_at >= ?)
     ORDER BY start_at, id`,
    [userId, since, since]
  )
  return rows.flatMap((r) => entryOf(r) ?? [])
}
