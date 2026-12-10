/**
 * v251: a task blocked by hand may say when to look at it again (`tasks.blocked_until`);
 * existing tasks have none.
 *
 * Run with: ./node_modules/.bin/vitest run \
 *   --config packages/shared/test-utils/vitest.harness.config.ts \
 *   packages/shared/db-migrations/src/v251-blocked-until-migration.test.ts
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

test('tasks get blocked_until, null on existing rows', () => {
  const db = new Database(':memory:')
  try {
    runRange(db, 0, 250)
    db.exec(`
      INSERT INTO projects (id, name, color) VALUES ('p', 'P', '#000');
      INSERT INTO tasks (id, project_id, title, is_blocked) VALUES ('a', 'p', 'A', 1);
    `)
    runRange(db, 250, 251)
    expect(db.pragma('user_version', { simple: true })).toBe(251)
    expect(db.prepare("SELECT is_blocked, blocked_until FROM tasks WHERE id = 'a'").get()).toEqual({
      is_blocked: 1,
      blocked_until: null
    })
  } finally {
    db.close()
  }
})
