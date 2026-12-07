/**
 * v242: `tasks.duplicate_of_id` — the task a triaged duplicate duplicates (triage
 * "Mark duplicate"). Null on existing rows; cleared when the original is purged.
 *
 * Run with: ./node_modules/.bin/vitest run \
 *   --config packages/shared/test-utils/vitest.harness.config.ts \
 *   packages/shared/db-migrations/src/v242-task-duplicate-of-migration.test.ts
 */
import Database from 'better-sqlite3'
import { expect, test } from 'vitest'
import { migrations } from './index'

function runRange(db: Database.Database, from: number, to: number): void {
  for (const m of migrations)
    if (m.version > from && m.version <= to)
      db.transaction(() => {
        m.up(db)
        db.pragma(`user_version = ${m.version}`)
      })()
}

test('adds duplicate_of_id as NULL on existing rows; a purged original clears it', () => {
  const db = new Database(':memory:')
  try {
    runRange(db, 0, 241)
    db.exec(`
      INSERT INTO projects (id, name, color) VALUES ('p', 'P', '#000');
      INSERT INTO tasks (id, project_id, title) VALUES ('a', 'p', 'A'), ('b', 'p', 'B');
    `)
    runRange(db, 241, 242)
    expect(db.pragma('user_version', { simple: true })).toBe(242)
    expect(db.prepare("SELECT duplicate_of_id FROM tasks WHERE id = 'b'").get()).toEqual({
      duplicate_of_id: null
    })
    db.pragma('foreign_keys = ON')
    db.exec("UPDATE tasks SET duplicate_of_id = 'a' WHERE id = 'b'")
    expect(db.prepare("SELECT duplicate_of_id FROM tasks WHERE id = 'b'").get()).toEqual({
      duplicate_of_id: 'a'
    })
    db.exec("DELETE FROM tasks WHERE id = 'a'")
    expect(db.prepare("SELECT duplicate_of_id FROM tasks WHERE id = 'b'").get()).toEqual({
      duplicate_of_id: null
    })
  } finally {
    db.close()
  }
})
