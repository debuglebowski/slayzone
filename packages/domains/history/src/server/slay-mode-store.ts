import type { SlayzoneDb } from '@slayzone/platform'
import {
  EMPTY_SESSION_META,
  isSlayModeHistoryKind,
  LEGACY_SLAY_MODE_HISTORY_KINDS,
  SLAY_MODE_UNDO_STATES,
  type SlayModeHistoryEntry,
  type SlayModeSessionMeta,
  type SlayModeSessionRecord,
  type SlayModeSessionsPage,
  type SlayModeUndoState
} from '../shared/slay-mode'

/**
 * Slay Mode's history on the hub (`slay_mode_sessions`, `slay_mode_events`): each user
 * reads and writes only their own sessions (`userId`; null on a hub without login).
 */

export const SLAY_MODE_PAYLOAD_MAX_BYTES = 4_000
const DEFAULT_PAGE = 20
const MAX_PAGE = 100
const DAY_MS = 86_400_000

interface SessionRow {
  id: string
  started_at: number
  ended_at: number | null
  meta_json: string
}

interface EventRow {
  id: string
  session_id: string
  at: number
  kind: string
  task_id: string | null
  payload_json: string | null
  undo: string | null
  undone_at: number | null
}

const parseJson = (raw: string | null): unknown => {
  if (!raw) return null
  try {
    return JSON.parse(raw)
  } catch {
    return null
  }
}

const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v)

const count = (v: unknown): number =>
  typeof v === 'number' && Number.isFinite(v) && v >= 0 ? Math.round(v) : 0

/** A session's stored meta, checked: anything unusable reads as nothing counted. */
export function parseSessionMeta(raw: unknown): SlayModeSessionMeta {
  if (!isRecord(raw)) return { ...EMPTY_SESSION_META }
  return {
    lengthMinutes: count(raw.lengthMinutes),
    extendedMs: count(raw.extendedMs),
    slain: count(raw.slain),
    done: count(raw.done),
    projectIds: Array.isArray(raw.projectIds)
      ? raw.projectIds.filter((p): p is string => typeof p === 'string')
      : []
  }
}

const undoOf = (v: string | null): SlayModeUndoState | null =>
  (SLAY_MODE_UNDO_STATES as readonly string[]).includes(v ?? '') ? (v as SlayModeUndoState) : null

function entryOf(row: EventRow): SlayModeHistoryEntry | null {
  if (!isSlayModeHistoryKind(row.kind)) return null
  const payload = parseJson(row.payload_json)
  return {
    id: row.id,
    at: row.at,
    kind: row.kind,
    taskId: row.task_id,
    payload: isRecord(payload) ? payload : null,
    undo: undoOf(row.undo),
    undoneAt: row.undone_at
  }
}

function payloadJson(payload: Record<string, unknown> | null): string | null {
  if (!payload) return null
  const json = JSON.stringify(payload)
  return Buffer.byteLength(json) > SLAY_MODE_PAYLOAD_MAX_BYTES ? null : json
}

/** Whether `sessionId` is `userId`'s. */
async function owns(db: SlayzoneDb, userId: string | null, sessionId: string): Promise<boolean> {
  const row = await db.get<{ id: string }>(
    'SELECT id FROM slay_mode_sessions WHERE id = ? AND user_id IS ?',
    [sessionId, userId]
  )
  return !!row
}

/** A session starts. Again with the same id: nothing. */
export async function startSlayModeSession(
  db: SlayzoneDb,
  userId: string | null,
  input: { id: string; startedAt: number; meta: SlayModeSessionMeta }
): Promise<void> {
  await db.run(
    'INSERT OR IGNORE INTO slay_mode_sessions (id, user_id, started_at, meta_json) VALUES (?, ?, ?, ?)',
    [input.id, userId, input.startedAt, JSON.stringify(input.meta)]
  )
}

/** A session's counts as they are now; `endedAt`: it ended. */
export async function updateSlayModeSession(
  db: SlayzoneDb,
  userId: string | null,
  input: { id: string; meta: SlayModeSessionMeta; endedAt?: number | null }
): Promise<void> {
  if (input.endedAt !== undefined)
    await db.run(
      'UPDATE slay_mode_sessions SET meta_json = ?, ended_at = ? WHERE id = ? AND user_id IS ?',
      [JSON.stringify(input.meta), input.endedAt, input.id, userId]
    )
  else
    await db.run('UPDATE slay_mode_sessions SET meta_json = ? WHERE id = ? AND user_id IS ?', [
      JSON.stringify(input.meta),
      input.id,
      userId
    ])
}

/** Entries of one of the user's sessions; one already kept (its id): nothing. */
export async function addSlayModeEvents(
  db: SlayzoneDb,
  userId: string | null,
  sessionId: string,
  events: readonly SlayModeHistoryEntry[]
): Promise<void> {
  if (events.length === 0 || !(await owns(db, userId, sessionId))) return
  for (const e of events)
    await db.run(
      `INSERT OR IGNORE INTO slay_mode_events
         (id, session_id, at, kind, task_id, payload_json, undo, undone_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      [e.id, sessionId, e.at, e.kind, e.taskId, payloadJson(e.payload), e.undo, e.undoneAt]
    )
}

/** Where entries' undo stands now (the user's own entries only). */
export async function setSlayModeUndo(
  db: SlayzoneDb,
  userId: string | null,
  updates: ReadonlyArray<{ id: string; undo: SlayModeUndoState | null; undoneAt: number | null }>
): Promise<void> {
  for (const u of updates)
    await db.run(
      `UPDATE slay_mode_events SET undo = ?, undone_at = ?
       WHERE id = ? AND session_id IN (SELECT id FROM slay_mode_sessions WHERE user_id IS ?)`,
      [u.undo, u.undoneAt, u.id, userId]
    )
}

/**
 * The user's sessions, newest first: those started before `before` (epoch ms; absent:
 * the newest), with their entries and the titles of the hub's tasks they name. Only
 * entries of the `kinds` the app draws (absent: an older app's,
 * `LEGACY_SLAY_MODE_HISTORY_KINDS`).
 */
export async function listSlayModeSessions(
  db: SlayzoneDb,
  userId: string | null,
  opts: { before?: number | null; limit?: number; kinds?: readonly string[] } = {}
): Promise<SlayModeSessionsPage> {
  const kinds = new Set<string>(opts.kinds ?? LEGACY_SLAY_MODE_HISTORY_KINDS)
  const limit = Math.min(Math.max(1, Math.round(opts.limit ?? DEFAULT_PAGE)), MAX_PAGE)
  const before = opts.before ?? Number.MAX_SAFE_INTEGER
  const rows = await db.all<SessionRow>(
    `SELECT id, started_at, ended_at, meta_json FROM slay_mode_sessions
     WHERE user_id IS ? AND started_at < ?
     ORDER BY started_at DESC, id DESC LIMIT ?`,
    [userId, before, limit + 1]
  )
  const page = rows.slice(0, limit)
  if (page.length === 0) return { sessions: [], nextBefore: null }
  const ids = JSON.stringify(page.map((r) => r.id))
  const events = await db.all<EventRow>(
    `SELECT id, session_id, at, kind, task_id, payload_json, undo, undone_at
     FROM slay_mode_events WHERE session_id IN (SELECT value FROM json_each(?))
     ORDER BY at, rowid`,
    [ids]
  )
  const titleRows = await db.all<{ id: string; title: string }>(
    `SELECT id, title FROM tasks WHERE id IN (
       SELECT DISTINCT task_id FROM slay_mode_events
       WHERE session_id IN (SELECT value FROM json_each(?)) AND task_id IS NOT NULL)`,
    [ids]
  )
  const titles = new Map(titleRows.map((r) => [r.id, r.title]))
  const bySession = new Map<string, SlayModeHistoryEntry[]>()
  for (const row of events) {
    const entry = entryOf(row)
    if (!entry || !kinds.has(entry.kind)) continue
    const list = bySession.get(row.session_id) ?? []
    list.push(entry)
    bySession.set(row.session_id, list)
  }
  const sessions: SlayModeSessionRecord[] = page.map((r) => {
    const list = bySession.get(r.id) ?? []
    const own: Record<string, string> = {}
    for (const e of list)
      if (e.taskId && titles.has(e.taskId)) own[e.taskId] = titles.get(e.taskId)!
    return {
      id: r.id,
      startedAt: r.started_at,
      endedAt: r.ended_at,
      meta: parseSessionMeta(parseJson(r.meta_json)),
      events: list,
      titles: own
    }
  })
  return {
    sessions,
    nextBefore: rows.length > limit ? page[page.length - 1].started_at : null
  }
}

/**
 * Drops the user's sessions started more than `keepDays` days before `now`, with their
 * entries; 0: keeps everything. Returns how many sessions went.
 */
export async function pruneSlayModeHistory(
  db: SlayzoneDb,
  userId: string | null,
  keepDays: number,
  now: number = Date.now()
): Promise<number> {
  if (!(keepDays > 0)) return 0
  const cutoff = now - keepDays * DAY_MS
  await db.run(
    `DELETE FROM slay_mode_events WHERE session_id IN
       (SELECT id FROM slay_mode_sessions WHERE user_id IS ? AND started_at < ?)`,
    [userId, cutoff]
  )
  const result = await db.run(
    'DELETE FROM slay_mode_sessions WHERE user_id IS ? AND started_at < ?',
    [userId, cutoff]
  )
  return result.changes
}
