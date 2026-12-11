/**
 * v252: `tasks.untouched` — a new task nobody touched yet (neither acknowledged nor a
 * real turn of its agent). Existing rows: 0, so nothing changes on upgrade; the task
 * insert sets it (a new task starts in Needs you, `@slayzone/task-contracts` agent-group.ts).
 *
 * Run with: ./node_modules/.bin/vitest run \
 *   --config packages/shared/test-utils/vitest.harness.config.ts \
 *   packages/shared/db-migrations/src/v252-task-untouched-migration.test.ts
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

test('existing rows are not untouched; the column defaults to 0', () => {
  const db = new Database(':memory:')
  try {
    runRange(db, 0, 251)
    db.exec(`
      INSERT INTO projects (id, name, color) VALUES ('p', 'P', '#000');
      INSERT INTO tasks (id, project_id, title, acknowledged) VALUES ('old', 'p', 'A', 0);
    `)
    runRange(db, 251, 252)
    expect(db.pragma('user_version', { simple: true })).toBe(252)
    const untouched = (id: string) =>
      (db.prepare('SELECT untouched FROM tasks WHERE id = ?').get(id) as { untouched: number })
        .untouched
    expect(untouched('old')).toBe(0)
    db.exec(`INSERT INTO tasks (id, project_id, title) VALUES ('raw', 'p', 'B')`)
    expect(untouched('raw')).toBe(0)
  } finally {
    db.close()
  }
})
