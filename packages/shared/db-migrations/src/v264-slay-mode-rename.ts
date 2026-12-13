import type Database from 'better-sqlite3'
import { installContentErasureFences } from './content-erasure-fences'

/**
 * v264: SuperSlay is now Slay Mode, in the data too.
 *
 * - Its history tables: `superslay_sessions` / `superslay_events` become
 *   `slay_mode_sessions` / `slay_mode_events`, their indexes renamed with them. RENAME
 *   rewrites the foreign key and every trigger body that names them, but not the
 *   content-erasure fences' own names, so the old-named fences go and the fences are
 *   reinstalled (`content_erasure_slay_mode_events_*`).
 * - Settings, hub-wide (`settings`), per user (`user_settings`) and per project
 *   (`project_settings`): the `superslay` key becomes `slay-mode`, and inside every saved value the old ids become the new
 *   ones (`slayModeIds`): the footer pin, the layout's id, its panels' ids and kinds,
 *   `viewState`'s `superSlayOpen`, the shortcut ids in `custom_shortcuts`. A new key
 *   already there wins: the old row then stays, unread.
 * - Task and template panel layouts (a panel's kind and id), the sessions' settings
 *   (`meta_json`) and the entries' payloads, the same way.
 *
 * Free text is never touched: only a JSON key, or a string value that is an id
 * (starts with the old name, no spaces), changes.
 */
export function migrateSlayModeRename(db: Database.Database): void {
  db.exec(`
    ALTER TABLE superslay_sessions RENAME TO slay_mode_sessions;
    ALTER TABLE superslay_events RENAME TO slay_mode_events;
    DROP INDEX idx_superslay_sessions_user;
    DROP INDEX idx_superslay_events_session;
    DROP INDEX idx_superslay_events_task;
    CREATE INDEX idx_slay_mode_sessions_user ON slay_mode_sessions(user_id, started_at);
    CREATE INDEX idx_slay_mode_events_session ON slay_mode_events(session_id, at);
    CREATE INDEX idx_slay_mode_events_task ON slay_mode_events(task_id);
    DROP TRIGGER IF EXISTS content_erasure_superslay_events_insert;
    DROP TRIGGER IF EXISTS content_erasure_superslay_events_update;
  `)
  installContentErasureFences(db)

  // Keyed settings: hub-wide, per user, per project. `owner` scopes the key.
  for (const { table, owner } of [
    { table: 'settings', owner: null },
    { table: 'user_settings', owner: 'user_id' },
    { table: 'project_settings', owner: 'project_id' }
  ] as const) {
    const ownerCol = owner ?? 'NULL'
    const scoped = owner ? `${owner} IS ? AND ` : ''
    const rows = db
      .prepare(
        `SELECT ${ownerCol} AS owner, key, value FROM ${table}
         WHERE key LIKE '%superslay%' OR value LIKE '%superslay%' OR value LIKE '%superSlay%'`
      )
      .all() as Array<{ owner: string | null; key: string; value: string }>
    const exists = db.prepare(`SELECT 1 FROM ${table} WHERE ${scoped}key = ?`)
    const write = db.prepare(`UPDATE ${table} SET key = ?, value = ? WHERE ${scoped}key = ?`)
    const scope = (o: string | null): Array<string | null> => (owner ? [o] : [])
    for (const row of rows) {
      const key = renameId(row.key)
      if (key !== row.key && exists.get(...scope(row.owner), key)) continue
      write.run(key, rewriteJsonText(row.value), ...scope(row.owner), row.key)
    }
  }

  // JSON columns: panel layouts (a panel's kind and id) and the history's own.
  for (const [table, column] of [
    ['tasks', 'panel_layout'],
    ['task_templates', 'panel_layout'],
    ['slay_mode_sessions', 'meta_json'],
    ['slay_mode_events', 'payload_json']
  ] as const) {
    const write = db.prepare(`UPDATE ${table} SET ${column} = ? WHERE rowid = ?`)
    for (const r of db
      .prepare(
        `SELECT rowid AS rid, ${column} AS v FROM ${table}
         WHERE ${column} LIKE '%superslay%' OR ${column} LIKE '%superSlay%'`
      )
      .all() as Array<{ rid: number; v: string }>)
      write.run(rewriteJsonText(r.v), r.rid)
  }
}

/** An id named the old way, named the new way; anything else as it is. */
export function renameId(s: string): string {
  if (/^superslay(?=$|[:-])/.test(s)) return `slay-mode${s.slice(9)}`
  if (s.startsWith('superslay_')) return `slay_mode_${s.slice(10)}`
  if (/^superSlay(?=$|[A-Z])/.test(s)) return `slayMode${s.slice(9)}`
  return s
}

/** Every JSON key, and every string value that is an id, renamed (`renameId`). */
export function slayModeIds(value: unknown): unknown {
  if (typeof value === 'string') return /\s/.test(value) ? value : renameId(value)
  if (Array.isArray(value)) return value.map(slayModeIds)
  if (value && typeof value === 'object')
    return Object.fromEntries(Object.entries(value).map(([k, v]) => [renameId(k), slayModeIds(v)]))
  return value
}

/** A saved value: JSON rewritten (`slayModeIds`); not JSON, an id at most. */
function rewriteJsonText(text: string): string {
  let parsed: unknown
  try {
    parsed = JSON.parse(text)
  } catch {
    return renameId(text)
  }
  const next = slayModeIds(parsed)
  return JSON.stringify(next) === JSON.stringify(parsed) ? text : JSON.stringify(next)
}
