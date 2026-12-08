/**
 * v243: `tasks.needs_attention_at` — when the task started needing you (the sidebar's
 * Needs-you order and age). Tasks flagged before it existed get their last interaction,
 * else their last update; unflagged ones stay null.
 *
 * Run with: ./node_modules/.bin/vitest run \
 *   --config packages/shared/test-utils/vitest.harness.config.ts \
 *   packages/shared/db-migrations/src/v243-task-needs-attention-at-migration.test.ts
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

test('backfills flagged tasks from their last interaction, else their last update', () => {
  const db = new Database(':memory:')
  try {
    runRange(db, 0, 242)
    db.exec(`
      INSERT INTO projects (id, name, color) VALUES ('p', 'P', '#000');
      INSERT INTO tasks (id, project_id, title, needs_attention, last_interaction_at, updated_at)
      VALUES
        ('touched', 'p', 'A', 1, 1700000000000, '2026-01-02 03:04:05'),
        ('untouched', 'p', 'B', 1, NULL, '2026-01-02 03:04:05'),
        ('read', 'p', 'C', 0, 1700000000000, '2026-01-02 03:04:05');
    `)
    runRange(db, 242, 243)
    expect(db.pragma('user_version', { simple: true })).toBe(243)
    const since = (id: string) =>
      (
        db.prepare('SELECT needs_attention_at FROM tasks WHERE id = ?').get(id) as {
          needs_attention_at: number | null
        }
      ).needs_attention_at
    expect(since('touched')).toBe(1700000000000)
    expect(since('untouched')).toBe(Date.parse('2026-01-02T03:04:05Z'))
    expect(since('read')).toBeNull()
  } finally {
    db.close()
  }
})
