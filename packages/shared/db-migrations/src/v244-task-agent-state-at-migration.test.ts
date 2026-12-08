/**
 * v244: `tasks.agent_state_at` — when the task's main agent entered its current state
 * (running, idle, stopped): the time a sidebar row shows. Null until its next change.
 *
 * Run with: ./node_modules/.bin/vitest run \
 *   --config packages/shared/test-utils/vitest.harness.config.ts \
 *   packages/shared/db-migrations/src/v244-task-agent-state-at-migration.test.ts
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

test('adds the column, null for existing tasks', () => {
  const db = new Database(':memory:')
  try {
    runRange(db, 0, 243)
    db.exec(`
      INSERT INTO projects (id, name, color) VALUES ('p', 'P', '#000');
      INSERT INTO tasks (id, project_id, title) VALUES ('t', 'p', 'A');
    `)
    runRange(db, 243, 244)
    expect(db.pragma('user_version', { simple: true })).toBe(244)
    expect(db.prepare('SELECT agent_state_at FROM tasks WHERE id = ?').get('t')).toEqual({
      agent_state_at: null
    })
  } finally {
    db.close()
  }
})
