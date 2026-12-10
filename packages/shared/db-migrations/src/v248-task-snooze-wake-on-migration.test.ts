/**
 * v248: `tasks.snooze_wake_on` (snooze until other tasks reach a state) and
 * `tasks.snooze_woke_by` (why the hub woke it). Both start null: no existing snooze
 * changes.
 *
 * Run with: ./node_modules/.bin/vitest run \
 *   --config packages/shared/test-utils/vitest.harness.config.ts \
 *   packages/shared/db-migrations/src/v248-task-snooze-wake-on-migration.test.ts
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

test('adds the snooze condition and wake reason, null on existing rows', () => {
  const db = new Database(':memory:')
  try {
    runRange(db, 0, 247)
    db.exec(`
      INSERT INTO projects (id, name, color) VALUES ('p', 'P', '#000');
      INSERT INTO tasks (id, project_id, title, snoozed_until)
      VALUES ('t', 'p', 'A', '2030-01-01T08:00:00.000Z');
    `)
    runRange(db, 247, 248)
    expect(db.pragma('user_version', { simple: true })).toBe(248)
    expect(
      db.prepare('SELECT snoozed_until, snooze_wake_on, snooze_woke_by FROM tasks').get()
    ).toEqual({
      snoozed_until: '2030-01-01T08:00:00.000Z',
      snooze_wake_on: null,
      snooze_woke_by: null
    })
  } finally {
    db.close()
  }
})
