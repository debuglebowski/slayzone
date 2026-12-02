import type Database from 'better-sqlite3'
import { installContentErasureFences } from './content-erasure-fences'

/**
 * v235: an artifact's owner is a task OR a view (docs/plans/spaces-and-views.md, phase 2:
 * "views own artifacts like tasks do").
 *
 * A view is a per-user record in that user's `viewState` setting, not a table row, so
 * the hub gets one row per (user, view) that owns artifacts: `view_artifact_owners`.
 * Its `id` is an opaque, path-safe id in the same namespace as task ids.
 *
 * `task_artifacts.task_id` and `artifact_folders.task_id` become the OWNER id — a task
 * id, or a view owner id — and `owner_kind` says which. Every place that keys
 * artifacts by owner (working copies under `artifacts/<owner id>/`, the version
 * journal, erasure manifests, blob pins, the list queries) keeps working unchanged
 * with either. Integrity stays declarative: two generated columns carry the owner id
 * under its kind, each with its own foreign key, so a task's artifacts still cascade
 * with the task and a view's with its owner row, and an owner id that names nothing
 * of its kind is refused. A row written without `owner_kind` (every task write) is a
 * task's.
 *
 * Changing `task_id`'s foreign key needs a table rebuild (CREATE new, copy, DROP old,
 * RENAME). This migration runs with foreign keys OFF (`foreignKeysOff` in
 * migrations.ts): with them on, dropping the old tables would cascade into their
 * dependents (versions, grants, chat locations, sub-folders). Rows are copied as
 * they are, ids kept, so every dependent's reference still holds; the copy is
 * verified by count. Indexes and triggers on the two tables are recreated from their
 * stored definitions, and the content-erasure fences reinstalled.
 *
 * `erasing` fences a view's artifacts while they are being deleted with the view: no
 * new artifact or folder may join an owner that is going.
 */
export function migrateArtifactOwners(db: Database.Database): void {
  // With foreign keys on, dropping a table that has rows cascades into its dependents.
  // `runMigrations` turns them off for this migration; a caller that did not may only
  // run it over empty tables (a test building a fresh schema).
  const count = (table: string): number =>
    (db.prepare(`SELECT count(*) AS n FROM ${table}`).get() as { n: number }).n
  if (
    db.pragma('foreign_keys', { simple: true }) !== 0 &&
    count('task_artifacts') + count('artifact_folders') > 0
  )
    throw new Error('v235 rebuilds the artifact tables: run it with foreign keys off')
  db.exec(`
    CREATE TABLE view_artifact_owners (
      id         TEXT PRIMARY KEY,
      user_id    TEXT,
      view_id    TEXT NOT NULL,
      erasing    INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
    );
    CREATE UNIQUE INDEX idx_view_artifact_owners_view
      ON view_artifact_owners(ifnull(user_id, ''), view_id);
    CREATE INDEX idx_view_artifact_owners_user ON view_artifact_owners(user_id);
  `)

  const ownerColumns = `
      owner_kind TEXT NOT NULL DEFAULT 'task' CHECK (owner_kind IN ('task', 'view')),
      owner_task_id TEXT GENERATED ALWAYS AS (CASE WHEN owner_kind = 'task' THEN task_id END)
        VIRTUAL REFERENCES tasks(id) ON DELETE CASCADE,
      owner_view_id TEXT GENERATED ALWAYS AS (CASE WHEN owner_kind = 'view' THEN task_id END)
        VIRTUAL REFERENCES view_artifact_owners(id) ON DELETE CASCADE`

  rebuild(db, {
    table: 'artifact_folders',
    columns: ['id', 'task_id', 'parent_id', 'name', '"order"', 'created_at'],
    create: `CREATE TABLE artifact_folders_v235 (
      id TEXT PRIMARY KEY,
      task_id TEXT NOT NULL,
      parent_id TEXT REFERENCES "artifact_folders"(id) ON DELETE CASCADE,
      name TEXT NOT NULL,
      "order" INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      ${ownerColumns}
    )`
  })
  rebuild(db, {
    table: 'task_artifacts',
    columns: [
      'id',
      'task_id',
      'title',
      'type',
      'language',
      '"order"',
      'created_at',
      'updated_at',
      'render_mode',
      'folder_id',
      'view_mode',
      'readability_override',
      'width_override',
      'current_version_id',
      'zoom_pct',
      'html_theme_override'
    ],
    create: `CREATE TABLE task_artifacts_v235 (
      id TEXT PRIMARY KEY,
      task_id TEXT NOT NULL,
      title TEXT NOT NULL,
      type TEXT NOT NULL DEFAULT 'markdown',
      language TEXT,
      "order" INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now')),
      render_mode TEXT DEFAULT NULL,
      folder_id TEXT DEFAULT NULL REFERENCES "artifact_folders"(id) ON DELETE SET NULL,
      view_mode TEXT DEFAULT NULL,
      readability_override TEXT DEFAULT NULL,
      width_override TEXT DEFAULT NULL,
      current_version_id TEXT REFERENCES "artifact_versions"(id) ON DELETE SET NULL,
      zoom_pct INTEGER DEFAULT NULL,
      html_theme_override TEXT DEFAULT NULL,
      ${ownerColumns}
    )`
  })

  db.exec(`
    CREATE INDEX idx_task_artifacts_owner_task ON task_artifacts(owner_task_id);
    CREATE INDEX idx_task_artifacts_owner_view ON task_artifacts(owner_view_id);
    CREATE INDEX idx_artifact_folders_owner_task ON artifact_folders(owner_task_id);
    CREATE INDEX idx_artifact_folders_owner_view ON artifact_folders(owner_view_id);
  `)
  for (const table of ['task_artifacts', 'artifact_folders']) {
    for (const action of ['INSERT', 'UPDATE OF task_id, owner_kind']) {
      db.exec(`CREATE TRIGGER ${table}_view_owner_erasing_${action.split(' ')[0].toLowerCase()}
        BEFORE ${action} ON ${table}
        WHEN NEW.owner_kind = 'view'
          AND EXISTS(SELECT 1 FROM view_artifact_owners WHERE id = NEW.task_id AND erasing = 1)
        BEGIN SELECT RAISE(ABORT, 'The view is being deleted'); END`)
    }
  }
  // Both tables carry a task_id: fenced like every such table (rebuilt tables lost them).
  installContentErasureFences(db)
}

function rebuild(
  db: Database.Database,
  spec: { table: string; columns: string[]; create: string }
): void {
  const { table } = spec
  const kept = db
    .prepare(
      "SELECT sql FROM sqlite_master WHERE tbl_name = ? AND type IN ('index', 'trigger') AND sql IS NOT NULL ORDER BY type, name"
    )
    .all(table) as Array<{ sql: string }>
  const before = (db.prepare(`SELECT count(*) AS n FROM "${table}"`).get() as { n: number }).n
  const cols = spec.columns.join(', ')
  db.exec(spec.create)
  db.exec(`INSERT INTO ${table}_v235 (${cols}) SELECT ${cols} FROM "${table}"`)
  const after = (db.prepare(`SELECT count(*) AS n FROM ${table}_v235`).get() as { n: number }).n
  if (after !== before) throw new Error(`v235: ${table} copy kept ${after} of ${before} rows`)
  db.exec(`DROP TABLE "${table}"`)
  // Legacy rename: nothing refers to the new name, and with the old table gone a
  // full-schema re-check could trip over unrelated definitions.
  db.pragma('legacy_alter_table = ON')
  try {
    db.exec(`ALTER TABLE ${table}_v235 RENAME TO ${table}`)
  } finally {
    db.pragma('legacy_alter_table = OFF')
  }
  for (const { sql } of kept) db.exec(sql)
}
