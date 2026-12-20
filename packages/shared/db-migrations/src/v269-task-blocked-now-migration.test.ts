/**
 * v269: `tasks.blocked_now` — whether anything blocks the task: by hand (`is_blocked`),
 * a link still waiting (`task_dependencies` without `met_at`), or a task on another hub
 * (`task_remote_blockers`, `blocked_by`). Backfilled, then kept by triggers on every
 * write that can change it, so no write path can forget it. A blocked task waits on
 * someone else: the Needs you rules hold it out (`@slayzone/task-contracts`
 * agent-group.ts `heldScope`).
 *
 * Run with: ./node_modules/.bin/vitest run \
 *   --config packages/shared/test-utils/vitest.harness.config.ts \
 *   packages/shared/db-migrations/src/v269-task-blocked-now-migration.test.ts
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

const blockedNow = (db: Database.Database, id: string): number =>
  (db.prepare('SELECT blocked_now FROM tasks WHERE id = ?').get(id) as { blocked_now: number })
    .blocked_now

function seed(db: Database.Database): void {
  db.exec(`
    INSERT INTO projects (id, name, color) VALUES ('p', 'P', '#000');
    INSERT INTO tasks (id, project_id, title) VALUES
      ('free', 'p', 'Free'), ('byHand', 'p', 'By hand'), ('byLink', 'p', 'By link'),
      ('metLink', 'p', 'Met link'), ('byRemote', 'p', 'By remote'), ('blocker', 'p', 'Blocker');
    UPDATE tasks SET is_blocked = 1 WHERE id = 'byHand';
    INSERT INTO task_dependencies (task_id, blocks_task_id) VALUES
      ('blocker', 'byLink'), ('blocker', 'metLink');
    UPDATE task_dependencies SET met_at = 1 WHERE blocks_task_id = 'metLink';
    INSERT INTO task_remote_blockers (task_id, role, remote_hub_id, remote_task_id, created_at)
      VALUES ('byRemote', 'blocked_by', 'h2', 'r1', 1), ('blocker', 'blocks', 'h2', 'r2', 1);
  `)
}

test('backfill: by hand, a waiting link or a remote blocker; a met link or blocking others is not', () => {
  const db = new Database(':memory:')
  try {
    runRange(db, 0, 268)
    seed(db)
    runRange(db, 268, 269)
    expect(db.pragma('user_version', { simple: true })).toBe(269)
    expect(blockedNow(db, 'free')).toBe(0)
    expect(blockedNow(db, 'byHand')).toBe(1)
    expect(blockedNow(db, 'byLink')).toBe(1)
    expect(blockedNow(db, 'metLink')).toBe(0)
    expect(blockedNow(db, 'byRemote')).toBe(1)
    expect(blockedNow(db, 'blocker')).toBe(0)
  } finally {
    db.close()
  }
})

test('kept by every write: block by hand, links added / met / removed, remote blockers', () => {
  const db = new Database(':memory:')
  try {
    runRange(db, 0, 269)
    seed(db)
    // By hand, both ways; a link still blocks after the hand block lifts.
    db.exec(`UPDATE tasks SET is_blocked = 1 WHERE id = 'free'`)
    expect(blockedNow(db, 'free')).toBe(1)
    db.exec(`UPDATE tasks SET is_blocked = 0 WHERE id = 'free'`)
    expect(blockedNow(db, 'free')).toBe(0)
    db.exec(`UPDATE tasks SET is_blocked = 1 WHERE id = 'byLink'`)
    db.exec(`UPDATE tasks SET is_blocked = 0 WHERE id = 'byLink'`)
    expect(blockedNow(db, 'byLink')).toBe(1)
    // A link met, then waiting again, then removed.
    db.exec(`UPDATE task_dependencies SET met_at = 5 WHERE blocks_task_id = 'byLink'`)
    expect(blockedNow(db, 'byLink')).toBe(0)
    db.exec(`UPDATE task_dependencies SET met_at = NULL WHERE blocks_task_id = 'byLink'`)
    expect(blockedNow(db, 'byLink')).toBe(1)
    db.exec(`DELETE FROM task_dependencies WHERE blocks_task_id = 'byLink'`)
    expect(blockedNow(db, 'byLink')).toBe(0)
    db.exec(`INSERT INTO task_dependencies (task_id, blocks_task_id) VALUES ('blocker', 'free')`)
    expect(blockedNow(db, 'free')).toBe(1)
    // A link moved to another task: the old one free, the new one blocked.
    db.exec(`UPDATE task_dependencies SET blocks_task_id = 'byLink' WHERE blocks_task_id = 'free'`)
    expect(blockedNow(db, 'free')).toBe(0)
    expect(blockedNow(db, 'byLink')).toBe(1)
    // Remote blockers: only `blocked_by` blocks.
    db.exec(`DELETE FROM task_remote_blockers WHERE task_id = 'byRemote'`)
    expect(blockedNow(db, 'byRemote')).toBe(0)
    db.exec(`INSERT INTO task_remote_blockers (task_id, role, remote_hub_id, remote_task_id, created_at)
      VALUES ('free', 'blocks', 'h2', 'r3', 1)`)
    expect(blockedNow(db, 'free')).toBe(0)
    db.exec(`INSERT INTO task_remote_blockers (task_id, role, remote_hub_id, remote_task_id, created_at)
      VALUES ('free', 'blocked_by', 'h2', 'r4', 1)`)
    expect(blockedNow(db, 'free')).toBe(1)
    // A task inserted blocked.
    db.exec(`INSERT INTO tasks (id, project_id, title, is_blocked) VALUES ('new', 'p', 'N', 1)`)
    expect(blockedNow(db, 'new')).toBe(1)
    db.exec(`INSERT INTO tasks (id, project_id, title) VALUES ('new2', 'p', 'N2')`)
    expect(blockedNow(db, 'new2')).toBe(0)
  } finally {
    db.close()
  }
})
