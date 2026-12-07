/**
 * v241: task estimates (projects-contracts `estimates.ts`) — `projects.estimate_scale`
 * (null = off, the default) and `tasks.estimate` (points, null = none). No backfill.
 *
 * Run with: ./node_modules/.bin/vitest run \
 *   --config packages/shared/test-utils/vitest.harness.config.ts \
 *   packages/shared/db-migrations/src/v241-task-estimates-migration.test.ts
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

test('adds estimate_scale and estimate as NULL on existing rows', () => {
  const db = new Database(':memory:')
  try {
    runRange(db, 0, 240)
    db.exec(`
      INSERT INTO projects (id, name, color) VALUES ('p', 'P', '#000');
      INSERT INTO tasks (id, project_id, title) VALUES ('t', 'p', 'A');
    `)
    runRange(db, 240, 241)
    expect(db.pragma('user_version', { simple: true })).toBe(241)
    expect(db.prepare("SELECT estimate_scale FROM projects WHERE id = 'p'").get()).toEqual({
      estimate_scale: null
    })
    expect(db.prepare("SELECT estimate FROM tasks WHERE id = 't'").get()).toEqual({
      estimate: null
    })
    db.exec("UPDATE tasks SET estimate = 5 WHERE id = 't'")
    expect(db.prepare("SELECT estimate FROM tasks WHERE id = 't'").get()).toEqual({ estimate: 5 })
  } finally {
    db.close()
  }
})
