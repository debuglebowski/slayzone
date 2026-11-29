/**
 * A task moved into this hub registers the chats its computer now holds. Its chat
 * tab may already have a chat by then (one minted while the task was arriving): the
 * moved chat takes the tab, and the displaced one is retired — deleted here and on
 * its computers — never left active beside it. Two active chats on one tab fence the
 * task ("Chat tab has another active owner") and refuse its agents.
 */
import Database from 'better-sqlite3'
import { afterEach, beforeEach, expect, it } from 'vitest'
import { runMigrations } from '@slayzone/db-migrations'
import { taskTxns } from './task-txns'

const PC = 'pc-1'
let db: Database.Database

beforeEach(() => {
  db = new Database(':memory:')
  runMigrations(db)
  db.exec(`
    INSERT INTO projects (id, name, color) VALUES ('p', 'P', '#000');
    INSERT INTO tasks (id, project_id, title) VALUES ('t', 'p', 'moved in');
    INSERT INTO terminal_tabs (id, task_id, mode) VALUES ('t', 't', 'claude-chat');
  `)
})
afterEach(() => db.close())

const register = () =>
  taskTxns['task:register-moved-chats'](db as never, {
    taskId: 't',
    computerId: PC,
    chats: [{ id: 'moved', tabId: 't', mode: 'claude-chat', epoch: 2 }]
  })

it('retires the chat the moved chat displaces from its tab', () => {
  db.exec(`
    INSERT INTO chat_task_computers VALUES ('t', '${PC}');
    INSERT INTO chat_ownership (id, task_id, tab_id, mode, computer_id, epoch, state)
      VALUES ('minted', 't', 't', 'claude-chat', '${PC}', 1, 'active');
    INSERT INTO chat_tab_bindings (tab_id, conversation_id) VALUES ('t', 'minted');
  `)
  register()
  expect(db.prepare('SELECT id, state, epoch FROM chat_ownership ORDER BY id').all()).toEqual([
    { id: 'minted', state: 'deleted', epoch: 2 },
    { id: 'moved', state: 'active', epoch: 2 }
  ])
  expect(db.prepare('SELECT conversation_id FROM chat_tab_bindings').all()).toEqual([
    { conversation_id: 'moved' }
  ])
  expect(
    db.prepare('SELECT conversation_id, computer_id, acknowledged FROM chat_deletion_targets').all()
  ).toEqual([{ conversation_id: 'minted', computer_id: PC, acknowledged: 0 }])
})

it('registering again (a retried step) changes nothing', () => {
  register()
  register()
  expect(db.prepare('SELECT id, state FROM chat_ownership').all()).toEqual([
    { id: 'moved', state: 'active' }
  ])
  expect(db.prepare('SELECT COUNT(*) AS n FROM chat_deletion_targets').get()).toEqual({ n: 0 })
})
