/**
 * v229: a chat tab has at most one active conversation.
 *
 * Moves into a hub left a second, empty conversation active on the moved task's
 * chat tab (minted before the moved history arrived, then unbound when it did).
 * The hub fences it on every reconnect ("Chat tab has another active owner") and
 * that fence refuses the task's agents. The migration retires every active owner
 * its tab is not bound to (deletion delivered to its computers), then makes a second
 * active owner per tab impossible.
 *
 * Run with: ELECTRON_RUN_AS_NODE=1 ./node_modules/.bin/electron node_modules/vitest/vitest.mjs run \
 *   --config packages/shared/test-utils/vitest.harness.config.ts \
 *   packages/shared/db-migrations/src/v229-one-active-chat-per-tab-migration.test.ts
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

const PC = 'pc-1'

function seed(db: Database.Database): void {
  db.exec(`
    INSERT INTO projects (id, name, color) VALUES ('p', 'P', '#000');
    INSERT INTO tasks (id, project_id, title) VALUES ('t1', 'p', 'moved in'), ('t2', 'p', 'healthy');
    INSERT INTO terminal_tabs (id, task_id, mode) VALUES ('t1', 't1', 'claude-chat'), ('t2', 't2', 'claude-chat');
    INSERT INTO chat_task_computers VALUES ('t1', '${PC}'), ('t2', '${PC}');
    -- t1: the stray mint (epoch 1, unbound) and the moved chat (epoch 2, bound).
    INSERT INTO chat_ownership (id, task_id, tab_id, mode, computer_id, epoch, state)
      VALUES ('stray', 't1', 't1', 'claude-chat', '${PC}', 1, 'active'),
             ('moved', 't1', 't1', 'claude-chat', '${PC}', 2, 'active'),
             ('ok', 't2', 't2', 'claude-chat', '${PC}', 1, 'active');
    INSERT INTO chat_tab_bindings (tab_id, conversation_id) VALUES ('t1', 'moved'), ('t2', 'ok');
  `)
}

test('retires the unbound active owner, delivers its deletion, keeps the bound one', () => {
  const db = new Database(':memory:')
  try {
    runRange(db, 0, 228)
    seed(db)
    runRange(db, 228, 229)
    const rows = db
      .prepare('SELECT id, state, epoch, cleanup_pending FROM chat_ownership ORDER BY id')
      .all()
    expect(rows).toEqual([
      { id: 'moved', state: 'active', epoch: 2, cleanup_pending: 0 },
      { id: 'ok', state: 'active', epoch: 1, cleanup_pending: 0 },
      { id: 'stray', state: 'deleted', epoch: 2, cleanup_pending: 1 }
    ])
    expect(db.prepare('SELECT * FROM chat_deletion_targets').all()).toEqual([
      { conversation_id: 'stray', computer_id: PC, epoch: 2, acknowledged: 0 }
    ])
    expect(db.prepare('SELECT * FROM chat_tab_bindings ORDER BY tab_id').all()).toMatchObject([
      { tab_id: 't1', conversation_id: 'moved' },
      { tab_id: 't2', conversation_id: 'ok' }
    ])
  } finally {
    db.close()
  }
})

test('a tab with several active owners and no binding keeps only its newest', () => {
  const db = new Database(':memory:')
  try {
    runRange(db, 0, 228)
    seed(db)
    db.exec(`DELETE FROM chat_tab_bindings WHERE tab_id = 't1'`)
    runRange(db, 228, 229)
    expect(
      db.prepare("SELECT id, state FROM chat_ownership WHERE task_id = 't1' ORDER BY id").all()
    ).toEqual([
      { id: 'moved', state: 'active' },
      { id: 'stray', state: 'deleted' }
    ])
  } finally {
    db.close()
  }
})

test('a second active owner on one tab is refused from now on', () => {
  const db = new Database(':memory:')
  try {
    runRange(db, 0, 229)
    seed(db)
    // seed's own second active owner on tab t1 is already refused.
  } catch (error) {
    expect(String(error)).toMatch(/UNIQUE/)
    return
  } finally {
    db.close()
  }
  throw new Error('expected the second active owner to be refused')
})

test('a provider switch (archived owner moves tab first) and stale locators still fit', () => {
  const db = new Database(':memory:')
  try {
    runRange(db, 0, 229)
    db.exec(`
      INSERT INTO projects (id, name, color) VALUES ('p', 'P', '#000');
      INSERT INTO tasks (id, project_id, title) VALUES ('t', 'p', 'x');
      INSERT INTO chat_ownership (id, task_id, tab_id, mode, computer_id, epoch, state)
        VALUES ('a', 't', 'tab', 'claude-chat', '${PC}', 1, 'active');
      UPDATE chat_ownership SET tab_id = 'archive' WHERE id = 'a';
      INSERT INTO chat_ownership (id, task_id, tab_id, mode, epoch, state, destination_computer_id)
        VALUES ('b', 't', 'tab', 'codex-chat', 1, 'legacy', '${PC}');
      UPDATE chat_ownership SET computer_id = '${PC}', state = 'active' WHERE id = 'b';
      INSERT INTO chat_ownership (id, task_id, tab_id, mode, epoch, state)
        VALUES ('c', 't', 'tab', 'claude-chat', 1, 'legacy'), ('d', 't', 'tab', 'claude-chat', 3, 'deleted');
    `)
    expect((db.prepare('SELECT COUNT(*) AS n FROM chat_ownership').get() as { n: number }).n).toBe(
      4
    )
  } finally {
    db.close()
  }
})
