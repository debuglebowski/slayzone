/**
 * v254: SuperSlay's Smart rule.
 * - `tasks.next_run_minutes`: how long the task's agent says it works alone once you
 *   answer its current wait; null: unsaid. Cleared when the agent runs again.
 * - `tasks.estimate_source`: who set the estimate ('user' | 'agent'); an agent never
 *   overwrites a person's. Existing estimates count as a person's.
 * - Every project with estimates off gets the T-shirt scale (Smart reads sizes).
 *
 * Run with: ./node_modules/.bin/vitest run \
 *   --config packages/shared/test-utils/vitest.harness.config.ts \
 *   packages/shared/db-migrations/src/v254-smart-queue-migration.test.ts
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

test('next run empty, existing estimates a person’s, estimates on as T-shirt', () => {
  const db = new Database(':memory:')
  try {
    runRange(db, 0, 253)
    db.exec(`
      INSERT INTO projects (id, name, color) VALUES ('off', 'Off', '#000');
      INSERT INTO projects (id, name, color, estimate_scale) VALUES ('fib', 'Fib', '#000', 'fibonacci');
      INSERT INTO tasks (id, project_id, title, estimate) VALUES ('sized', 'fib', 'A', 5);
      INSERT INTO tasks (id, project_id, title) VALUES ('bare', 'off', 'B');
    `)
    runRange(db, 253, 254)
    expect(db.pragma('user_version', { simple: true })).toBe(254)
    const scale = (id: string) =>
      (
        db.prepare('SELECT estimate_scale FROM projects WHERE id = ?').get(id) as {
          estimate_scale: string | null
        }
      ).estimate_scale
    expect(scale('off')).toBe('tshirt')
    expect(scale('fib')).toBe('fibonacci')
    const row = (id: string) =>
      db.prepare('SELECT next_run_minutes, estimate_source FROM tasks WHERE id = ?').get(id)
    expect(row('sized')).toEqual({ next_run_minutes: null, estimate_source: 'user' })
    expect(row('bare')).toEqual({ next_run_minutes: null, estimate_source: null })
  } finally {
    db.close()
  }
})
