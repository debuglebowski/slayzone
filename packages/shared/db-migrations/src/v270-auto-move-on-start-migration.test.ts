/**
 * v270: "When Agent starts working" turns on for the projects there already are. Every
 * project still on "Do nothing" (no task automation, or none for the start) gets its
 * first started column (In progress with the default columns); a project that already
 * moves somewhere keeps it, and its "When Agent becomes idle" stays as it was. A
 * deliberate "Do nothing" can't be told apart from the old default: the user switches it
 * back in Project settings.
 *
 * Run with: ./node_modules/.bin/vitest run \
 *   --config packages/shared/test-utils/vitest.harness.config.ts \
 *   packages/shared/db-migrations/src/v270-auto-move-on-start-migration.test.ts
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

const CUSTOM = JSON.stringify([
  { id: 'todo', label: 'Todo', color: 'blue', position: 0, category: 'unstarted' },
  { id: 'doing', label: 'Doing', color: 'yellow', position: 2, category: 'started' },
  { id: 'qa', label: 'QA', color: 'gray', position: 1, category: 'started' },
  { id: 'shipped', label: 'Shipped', color: 'green', position: 3, category: 'completed' }
])
const NO_STARTED = JSON.stringify([
  { id: 'todo', label: 'Todo', color: 'blue', position: 0, category: 'unstarted' },
  { id: 'done', label: 'Done', color: 'green', position: 1, category: 'completed' }
])

const configOf = (db: Database.Database, id: string): unknown => {
  const raw = (
    db.prepare('SELECT task_automation_config AS c FROM projects WHERE id = ?').get(id) as {
      c: string | null
    }
  ).c
  try {
    return raw === null ? null : JSON.parse(raw)
  } catch {
    return raw
  }
}

test('"Do nothing" projects move a task its agent starts on to their first started column', () => {
  const db = new Database(':memory:')
  try {
    runRange(db, 0, 269)
    const insert = db.prepare(
      'INSERT INTO projects (id, name, color, columns_config, task_automation_config) VALUES (?, ?, ?, ?, ?)'
    )
    insert.run('plain', 'Plain', '#000', null, null)
    insert.run('custom', 'Custom', '#000', CUSTOM, null)
    insert.run(
      'idleOnly',
      'Idle only',
      '#000',
      null,
      JSON.stringify({ on_terminal_active: null, on_terminal_idle: 'review' })
    )
    insert.run(
      'chosen',
      'Chosen',
      '#000',
      null,
      JSON.stringify({ on_terminal_active: 'review', on_terminal_idle: null })
    )
    insert.run('noStarted', 'No started', '#000', NO_STARTED, null)
    insert.run('broken', 'Broken', '#000', null, '{not json')
    runRange(db, 269, 270)
    expect(db.pragma('user_version', { simple: true })).toBe(270)
    expect(configOf(db, 'plain')).toEqual({
      on_terminal_active: 'in_progress',
      on_terminal_idle: null
    })
    expect(configOf(db, 'custom')).toEqual({ on_terminal_active: 'qa', on_terminal_idle: null })
    expect(configOf(db, 'idleOnly')).toEqual({
      on_terminal_active: 'in_progress',
      on_terminal_idle: 'review'
    })
    expect(configOf(db, 'chosen')).toEqual({ on_terminal_active: 'review', on_terminal_idle: null })
    expect(configOf(db, 'noStarted')).toBeNull()
    expect(configOf(db, 'broken')).toBe('{not json')
  } finally {
    db.close()
  }
})
