/**
 * v247: `tasks.acknowledged` — the user acknowledged the task's stopped agent (it
 * moves from "Needs you" to "Idle"). Existing rows: acknowledged = NOT needs_attention,
 * so nothing changes group on upgrade. New rows default to acknowledged (a fresh
 * task's agent idle at its prompt has done nothing that needs you).
 *
 * Run with: ./node_modules/.bin/vitest run \
 *   --config packages/shared/test-utils/vitest.harness.config.ts \
 *   packages/shared/db-migrations/src/v247-task-acknowledged-migration.test.ts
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

test('backfills acknowledged = NOT needs_attention; new rows default to acknowledged', () => {
  const db = new Database(':memory:')
  try {
    runRange(db, 0, 246)
    db.exec(`
      INSERT INTO projects (id, name, color) VALUES ('p', 'P', '#000');
      INSERT INTO tasks (id, project_id, title, needs_attention)
      VALUES ('unread', 'p', 'A', 1), ('read', 'p', 'B', 0);
    `)
    runRange(db, 246, 247)
    expect(db.pragma('user_version', { simple: true })).toBe(247)
    const ack = (id: string) =>
      (
        db.prepare('SELECT acknowledged FROM tasks WHERE id = ?').get(id) as {
          acknowledged: number
        }
      ).acknowledged
    expect(ack('unread')).toBe(0)
    expect(ack('read')).toBe(1)
    db.exec(`INSERT INTO tasks (id, project_id, title) VALUES ('fresh', 'p', 'C')`)
    expect(ack('fresh')).toBe(1)
  } finally {
    db.close()
  }
})
