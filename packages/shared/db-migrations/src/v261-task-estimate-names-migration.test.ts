/**
 * v261: a task's progress and estimates renamed by what they are about and measure.
 * progress → task_progress, estimate (+ _source) → task_size_estimate (+ _source),
 * next_run_minutes → next_turn_time_estimate_minutes,
 * run_until → current_turn_time_estimate_at. Values and indexes carry over.
 *
 * Run with: ./node_modules/.bin/vitest run \
 *   --config packages/shared/test-utils/vitest.harness.config.ts \
 *   packages/shared/db-migrations/src/v261-task-estimate-names-migration.test.ts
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

test('renames keep every value', () => {
  const db = new Database(':memory:')
  try {
    runRange(db, 0, 260)
    db.exec(`
      INSERT INTO projects (id, name, color) VALUES ('p', 'P', '#000');
      INSERT INTO tasks (id, project_id, title, progress, estimate, estimate_source,
        next_run_minutes, run_until)
      VALUES ('t', 'p', 'T', 40, 3, 'agent', 45, 1700000000000);
    `)
    runRange(db, 260, 261)
    expect(db.pragma('user_version', { simple: true })).toBe(261)
    expect(
      db
        .prepare(
          `SELECT task_progress, task_size_estimate, task_size_estimate_source,
             next_turn_time_estimate_minutes, current_turn_time_estimate_at
           FROM tasks WHERE id = 't'`
        )
        .get()
    ).toEqual({
      task_progress: 40,
      task_size_estimate: 3,
      task_size_estimate_source: 'agent',
      next_turn_time_estimate_minutes: 45,
      current_turn_time_estimate_at: 1700000000000
    })
    const cols = (db.prepare('PRAGMA table_info(tasks)').all() as { name: string }[]).map(
      (c) => c.name
    )
    for (const old of ['progress', 'estimate', 'estimate_source', 'next_run_minutes', 'run_until'])
      expect(cols).not.toContain(old)
    // A new task still defaults to 0 % done.
    db.exec(`INSERT INTO tasks (id, project_id, title) VALUES ('u', 'p', 'U')`)
    expect(db.prepare(`SELECT task_progress FROM tasks WHERE id = 'u'`).get()).toEqual({
      task_progress: 0
    })
  } finally {
    db.close()
  }
})
