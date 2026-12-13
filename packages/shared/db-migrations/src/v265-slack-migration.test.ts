/**
 * v265: the Slack app's hub state. `slack_channel_projects`: a Slack channel linked to
 * the project its tasks go to. `slack_runs`: the Slack thread a `/slay run` task
 * reports back to. Both follow their project / task out (ON DELETE CASCADE) and carry
 * the content-erasure fence.
 *
 * Run with: ELECTRON_RUN_AS_NODE=1 ./node_modules/.bin/electron node_modules/vitest/vitest.mjs run \
 *   --config packages/shared/test-utils/vitest.harness.config.ts \
 *   packages/shared/db-migrations/src/v265-slack-migration.test.ts
 */
import Database from 'better-sqlite3'
import { expect, test } from 'vitest'
import { staleContentErasureFences } from './content-erasure-fences'
import { migrations } from './index'

function runRange(db: Database.Database, from: number, to: number): void {
  for (const m of migrations)
    if (m.version > from && m.version <= to)
      db.transaction(() => {
        m.up(db)
        db.pragma(`user_version = ${m.version}`)
      })()
}

test('creates the Slack tables; they follow their project and task out', () => {
  const db = new Database(':memory:')
  try {
    db.pragma('foreign_keys = ON')
    runRange(db, 0, 265)
    db.prepare(
      `INSERT INTO projects (id, name, color, path) VALUES ('p1', 'P', '#000', '/p')`
    ).run()
    db.prepare(`INSERT INTO tasks (id, project_id, title) VALUES ('t1', 'p1', 'T')`).run()
    db.prepare(
      `INSERT INTO slack_channel_projects (channel_id, channel_name, project_id) VALUES ('C1', 'general', 'p1')`
    ).run()
    db.prepare(
      `INSERT INTO slack_runs (task_id, channel_id, thread_ts, slack_user_id) VALUES ('t1', 'C1', '1.2', 'U1')`
    ).run()
    expect(db.prepare('SELECT * FROM slack_runs').get()).toMatchObject({ notified_kind: null })
    expect(staleContentErasureFences(db)).toEqual([])

    db.prepare(`DELETE FROM tasks WHERE id = 't1'`).run()
    expect(db.prepare('SELECT COUNT(*) AS n FROM slack_runs').get()).toEqual({ n: 0 })
    db.prepare(`DELETE FROM projects WHERE id = 'p1'`).run()
    expect(db.prepare('SELECT COUNT(*) AS n FROM slack_channel_projects').get()).toEqual({ n: 0 })
  } finally {
    db.close()
  }
})
