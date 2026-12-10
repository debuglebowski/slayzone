/**
 * v249: a "blocked by" link waits for a state of its blocker and clears itself
 * (`task_dependencies.wait_state`, `.met_at`, `.added_at`), and a task records why its
 * last blocker cleared (`tasks.unblocked_by`). Existing links keep blocking (met_at
 * null, waiting for the blocker to be done) and have no `added_at`: the hub clears them
 * quietly, without making the task unread.
 *
 * Run with: ./node_modules/.bin/vitest run \
 *   --config packages/shared/test-utils/vitest.harness.config.ts \
 *   packages/shared/db-migrations/src/v249-blocker-waits-migration.test.ts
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

test('blocker links get a state, a met time and an added time; tasks why they cleared', () => {
  const db = new Database(':memory:')
  try {
    runRange(db, 0, 248)
    db.exec(`
      INSERT INTO projects (id, name, color) VALUES ('p', 'P', '#000');
      INSERT INTO tasks (id, project_id, title) VALUES ('a', 'p', 'A'), ('b', 'p', 'B');
      INSERT INTO task_dependencies (task_id, blocks_task_id) VALUES ('a', 'b');
    `)
    runRange(db, 248, 249)
    expect(db.pragma('user_version', { simple: true })).toBe(249)
    expect(db.prepare('SELECT * FROM task_dependencies').get()).toEqual({
      task_id: 'a',
      blocks_task_id: 'b',
      wait_state: null,
      met_at: null,
      added_at: null
    })
    expect(db.prepare("SELECT unblocked_by FROM tasks WHERE id = 'b'").get()).toEqual({
      unblocked_by: null
    })
  } finally {
    db.close()
  }
})
