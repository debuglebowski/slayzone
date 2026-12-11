/**
 * v259: snoozing until other tasks reach a state is gone — blocking does it. A task
 * still waiting becomes blocked on those tasks (each link with its state, a watch met
 * already met; `any` kept), its time limit the block's time (`blocked_until`; a block
 * time it had stays when there is none), and is no longer snoozed — blocked, it is
 * acknowledged (out of Needs you, as it was snoozed). The snooze-wait columns go.
 *
 * Run with: ./node_modules/.bin/vitest run \
 *   --config packages/shared/test-utils/vitest.harness.config.ts \
 *   packages/shared/db-migrations/src/v259-snooze-waits-to-blockers-migration.test.ts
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

test('a snooze waiting on tasks becomes a block on them; plain snoozes stay', () => {
  const db = new Database(':memory:')
  try {
    runRange(db, 0, 258)
    const waitAllOneMet = JSON.stringify({
      match: 'all',
      watches: [
        { taskId: 'a', state: { kind: 'category', category: 'completed' } },
        { taskId: 'b', state: { kind: 'agent', agent: 'stopped' }, metAt: 5 }
      ]
    })
    const waitAny = JSON.stringify({
      match: 'any',
      watches: [{ taskId: 'b', state: { kind: 'category', category: 'completed' } }]
    })
    const waitAll = JSON.stringify({
      match: 'all',
      watches: [{ taskId: 'a', state: { kind: 'status', status: 'review' } }]
    })
    db.exec(`INSERT INTO projects (id, name, color) VALUES ('p', 'P', '#000')`)
    const ins = db.prepare(
      'INSERT INTO tasks (id, project_id, title, snoozed_until, snooze_wake_on) VALUES (?, ?, ?, ?, ?)'
    )
    ins.run('a', 'p', 'A', null, null)
    ins.run('b', 'p', 'B', null, null)
    ins.run('w1', 'p', 'W1', null, waitAllOneMet)
    ins.run('w3', 'p', 'W3', null, waitAny)
    db.prepare(
      "UPDATE tasks SET acknowledged = 0, needs_attention = 1, blocked_until = '2026-12-25T08:00:00.000Z' WHERE id = 'w3'"
    ).run()
    ins.run('w2', 'p', 'W2', '2026-12-20T08:00:00.000Z', waitAll)
    ins.run('s', 'p', 'Plain', '2026-12-20T08:00:00.000Z', null)
    ins.run('bad', 'p', 'Unreadable', null, '{nope')
    runRange(db, 258, 259)
    expect(db.pragma('user_version', { simple: true })).toBe(259)

    const links = db
      .prepare(
        'SELECT task_id, blocks_task_id, wait_state, met_at FROM task_dependencies ORDER BY blocks_task_id, task_id'
      )
      .all()
    expect(links).toEqual([
      { task_id: 'a', blocks_task_id: 'w1', wait_state: null, met_at: null },
      {
        task_id: 'b',
        blocks_task_id: 'w1',
        wait_state: JSON.stringify({ kind: 'agent', agent: 'stopped' }),
        met_at: 5
      },
      {
        task_id: 'a',
        blocks_task_id: 'w2',
        wait_state: JSON.stringify({ kind: 'status', status: 'review' }),
        met_at: null
      },
      { task_id: 'b', blocks_task_id: 'w3', wait_state: null, met_at: null }
    ])
    const row = (id: string) =>
      db
        .prepare(
          'SELECT snoozed_until, blocked_until, blocker_match, acknowledged, needs_attention FROM tasks WHERE id = ?'
        )
        .get(id)
    const blocked = { acknowledged: 1, needs_attention: 0 }
    expect(row('w1')).toEqual({
      snoozed_until: null,
      blocked_until: null,
      blocker_match: null,
      ...blocked
    })
    expect(row('w3')).toEqual({
      snoozed_until: null,
      blocked_until: '2026-12-25T08:00:00.000Z',
      blocker_match: 'any',
      ...blocked
    })
    expect(row('w2')).toEqual({
      snoozed_until: null,
      blocked_until: '2026-12-20T08:00:00.000Z',
      blocker_match: null,
      ...blocked
    })
    expect(row('s')).toMatchObject({
      snoozed_until: '2026-12-20T08:00:00.000Z',
      blocked_until: null,
      blocker_match: null
    })
    // Unreadable: the snooze ends (it could never wake).
    expect(row('bad')).toMatchObject({ snoozed_until: null })
    const cols = (db.prepare('PRAGMA table_info(tasks)').all() as { name: string }[]).map(
      (c) => c.name
    )
    expect(cols).not.toContain('snooze_wake_on')
    expect(cols).not.toContain('snooze_woke_by')
  } finally {
    db.close()
  }
})
