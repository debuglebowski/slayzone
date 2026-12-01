/**
 * v235: an artifact's (and a folder's) owner is a task or a view. `task_artifacts` and
 * `artifact_folders` are rebuilt — `task_id` becomes the owner id, `owner_kind` says
 * which, and generated columns carry the two foreign keys — with every row, every
 * dependent and every trigger kept. `view_artifact_owners` is one row per (user, view).
 *
 * Run with: ELECTRON_RUN_AS_NODE=1 ./node_modules/.bin/electron node_modules/vitest/vitest.mjs run \
 *   --config packages/shared/test-utils/vitest.harness.config.ts \
 *   packages/shared/db-migrations/src/v235-artifact-owners-migration.test.ts
 */
import Database from 'better-sqlite3'
import { afterEach, describe, expect, test } from 'vitest'
import { DB_PRAGMAS } from '@slayzone/platform'
import { migrations, runMigrations, staleContentErasureFences } from './index'

const open: Database.Database[] = []
afterEach(() => {
  for (const db of open.splice(0)) db.close()
})

/** A database at `to`, opened the way the hub opens one (foreign keys on). */
function dbAt(to: number): Database.Database {
  const db = new Database(':memory:')
  open.push(db)
  for (const pragma of DB_PRAGMAS) db.pragma(pragma)
  for (const m of migrations)
    if (m.version <= to)
      db.transaction(() => {
        m.up(db)
        db.pragma(`user_version = ${m.version}`)
      })()
  return db
}

const BEFORE = 232

function seeded(): Database.Database {
  const db = dbAt(BEFORE)
  db.exec(`
    INSERT INTO projects (id, name, color) VALUES ('p', 'P', '#000');
    INSERT INTO tasks (id, project_id, title) VALUES ('t', 'p', 'T'), ('u', 'p', 'U');
    INSERT INTO artifact_folders (id, task_id, parent_id, name, "order") VALUES
      ('f1', 't', NULL, 'docs', 0), ('f2', 't', 'f1', 'deep', 1);
    INSERT INTO task_artifacts (id, task_id, title, folder_id, render_mode, zoom_pct, "order")
      VALUES ('a1', 't', 'brief.md', 'f2', 'markdown', 120, 3), ('a2', 'u', 'x.html', NULL, NULL, NULL, 0);
    INSERT INTO artifact_versions (id, artifact_id, version_num, content_hash, size) VALUES
      ('v1', 'a1', 1, '${'a'.repeat(64)}', 3), ('v2', 'a1', 2, '${'b'.repeat(64)}', 4);
    UPDATE task_artifacts SET current_version_id = 'v2' WHERE id = 'a1';
    INSERT INTO artifact_grants (artifact_id, user_id, role) VALUES ('a1', 'someone', 'view');
  `)
  return db
}

const triggersOn = (db: Database.Database, table: string): string[] =>
  (
    db
      .prepare("SELECT name FROM sqlite_master WHERE type='trigger' AND tbl_name=? ORDER BY name")
      .all(table) as { name: string }[]
  ).map((r) => r.name)

describe('v235 artifact owners', () => {
  test('keeps every row, every dependent and every trigger; foreign keys back on', () => {
    const db = seeded()
    const artifactTriggers = triggersOn(db, 'task_artifacts')
    const folderTriggers = triggersOn(db, 'artifact_folders')
    runMigrations(db)
    expect(db.pragma('user_version', { simple: true })).toBeGreaterThanOrEqual(234)
    expect(db.pragma('foreign_keys', { simple: true })).toBe(1)

    expect(
      db
        .prepare(
          'SELECT id, task_id, owner_kind, owner_task_id, owner_view_id, folder_id, current_version_id, zoom_pct, "order" FROM task_artifacts ORDER BY id'
        )
        .all()
    ).toEqual([
      {
        id: 'a1',
        task_id: 't',
        owner_kind: 'task',
        owner_task_id: 't',
        owner_view_id: null,
        folder_id: 'f2',
        current_version_id: 'v2',
        zoom_pct: 120,
        order: 3
      },
      {
        id: 'a2',
        task_id: 'u',
        owner_kind: 'task',
        owner_task_id: 'u',
        owner_view_id: null,
        folder_id: null,
        current_version_id: null,
        zoom_pct: null,
        order: 0
      }
    ])
    expect(
      db
        .prepare('SELECT id, task_id, parent_id, owner_kind FROM artifact_folders ORDER BY id')
        .all()
    ).toEqual([
      { id: 'f1', task_id: 't', parent_id: null, owner_kind: 'task' },
      { id: 'f2', task_id: 't', parent_id: 'f1', owner_kind: 'task' }
    ])
    expect(db.prepare('SELECT count(*) AS n FROM artifact_versions').get()).toEqual({ n: 2 })
    expect(db.prepare('SELECT count(*) AS n FROM artifact_grants').get()).toEqual({ n: 1 })

    // Every trigger the tables had is back, plus the view-owner fences.
    expect(triggersOn(db, 'task_artifacts')).toEqual(
      expect.arrayContaining([
        ...artifactTriggers,
        'task_artifacts_view_owner_erasing_insert',
        'task_artifacts_view_owner_erasing_update'
      ])
    )
    expect(triggersOn(db, 'artifact_folders')).toEqual(
      expect.arrayContaining([
        ...folderTriggers,
        'artifact_folders_view_owner_erasing_insert',
        'artifact_folders_view_owner_erasing_update'
      ])
    )
    expect(staleContentErasureFences(db)).toEqual([])
    expect(db.pragma('foreign_key_check')).toEqual([])
    expect(db.pragma('integrity_check', { simple: true })).toBe('ok')
  })

  test("a task's artifacts still cascade with it, dependents included", () => {
    const db = seeded()
    runMigrations(db)
    db.prepare("DELETE FROM tasks WHERE id = 't'").run()
    expect(db.prepare('SELECT id FROM task_artifacts ORDER BY id').all()).toEqual([{ id: 'a2' }])
    expect(db.prepare('SELECT count(*) AS n FROM artifact_folders').get()).toEqual({ n: 0 })
    expect(db.prepare('SELECT count(*) AS n FROM artifact_versions').get()).toEqual({ n: 0 })
    expect(db.prepare('SELECT count(*) AS n FROM artifact_grants').get()).toEqual({ n: 0 })
  })

  test("a view's artifacts need their owner row and cascade with it", () => {
    const db = seeded()
    runMigrations(db)
    // Owner ids are checked against their kind's table.
    expect(() =>
      db
        .prepare(
          "INSERT INTO task_artifacts (id, task_id, title, owner_kind) VALUES ('v', 'nobody', 'a.md', 'view')"
        )
        .run()
    ).toThrow(/FOREIGN KEY/)
    expect(() =>
      db.prepare("INSERT INTO task_artifacts (id, task_id, title) VALUES ('w', 'o1', 'a.md')").run()
    ).toThrow(/FOREIGN KEY/)
    expect(() =>
      db
        .prepare(
          "INSERT INTO task_artifacts (id, task_id, title, owner_kind) VALUES ('x', 't', 'a.md', 'other')"
        )
        .run()
    ).toThrow(/CHECK/)

    db.exec(`
      INSERT INTO view_artifact_owners (id, user_id, view_id) VALUES ('o1', NULL, 'view-a');
      INSERT INTO artifact_folders (id, task_id, name, owner_kind) VALUES ('vf', 'o1', 'notes', 'view');
      INSERT INTO task_artifacts (id, task_id, title, folder_id, owner_kind)
        VALUES ('va', 'o1', 'daily-brief.md', 'vf', 'view');
      INSERT INTO artifact_versions (id, artifact_id, version_num, content_hash, size)
        VALUES ('vv', 'va', 1, '${'c'.repeat(64)}', 5);
    `)
    expect(
      db.prepare("SELECT owner_task_id, owner_view_id FROM task_artifacts WHERE id = 'va'").get()
    ).toEqual({ owner_task_id: null, owner_view_id: 'o1' })
    // One owner per (user, view); NULL (a hub without login) counts as one user.
    expect(() =>
      db
        .prepare(
          "INSERT INTO view_artifact_owners (id, user_id, view_id) VALUES ('o2', NULL, 'view-a')"
        )
        .run()
    ).toThrow(/UNIQUE/)
    db.prepare(
      "INSERT INTO view_artifact_owners (id, user_id, view_id) VALUES ('o3', 'u1', 'view-a')"
    ).run()

    db.prepare("DELETE FROM view_artifact_owners WHERE id = 'o1'").run()
    expect(db.prepare("SELECT count(*) AS n FROM task_artifacts WHERE id = 'va'").get()).toEqual({
      n: 0
    })
    expect(db.prepare("SELECT count(*) AS n FROM artifact_folders WHERE id = 'vf'").get()).toEqual({
      n: 0
    })
    expect(db.prepare("SELECT count(*) AS n FROM artifact_versions WHERE id = 'vv'").get()).toEqual(
      {
        n: 0
      }
    )
    // Task artifacts are untouched.
    expect(db.prepare('SELECT count(*) AS n FROM task_artifacts').get()).toEqual({ n: 2 })
  })

  test('nothing joins a view whose artifacts are being erased', () => {
    const db = seeded()
    runMigrations(db)
    db.exec(`
      INSERT INTO view_artifact_owners (id, user_id, view_id, erasing) VALUES ('o1', 'u1', 'v', 1);
      INSERT INTO view_artifact_owners (id, user_id, view_id) VALUES ('o2', 'u1', 'w');
      INSERT INTO task_artifacts (id, task_id, title, owner_kind) VALUES ('b', 'o2', 'b.md', 'view');
    `)
    expect(() =>
      db
        .prepare(
          "INSERT INTO task_artifacts (id, task_id, title, owner_kind) VALUES ('c', 'o1', 'c.md', 'view')"
        )
        .run()
    ).toThrow(/being deleted/)
    expect(() =>
      db
        .prepare(
          "INSERT INTO artifact_folders (id, task_id, name, owner_kind) VALUES ('d', 'o1', 'd', 'view')"
        )
        .run()
    ).toThrow(/being deleted/)
    expect(() =>
      db.prepare("UPDATE task_artifacts SET task_id = 'o1' WHERE id = 'b'").run()
    ).toThrow(/being deleted/)
    // Other writes to the erasing owner's rows are not this fence's business.
    db.prepare("UPDATE task_artifacts SET title = 'b2.md' WHERE id = 'b'").run()
  })

  test('refuses to rebuild non-empty tables with foreign keys on', () => {
    const db = seeded()
    const v235 = migrations.find((m) => m.version === 235)!
    expect(() => db.transaction(() => v235.up(db))()).toThrow(/foreign keys off/)
    expect(db.prepare('SELECT count(*) AS n FROM artifact_versions').get()).toEqual({ n: 2 })
  })

  test('refuses to run inside a caller transaction', () => {
    const db = seeded()
    db.exec('BEGIN')
    expect(() => runMigrations(db)).toThrow(/foreign keys off/)
    db.exec('ROLLBACK')
    expect(db.pragma('foreign_keys', { simple: true })).toBe(1)
  })
})
