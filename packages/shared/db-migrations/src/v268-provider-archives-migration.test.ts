import Database from 'better-sqlite3'
import { expect, test } from 'vitest'
import { migrations } from './index'

test('only unclaimed provider archives become history-only tabs', () => {
  const db = new Database(':memory:')
  try {
    for (const migration of migrations) {
      if (migration.version > 267) break
      db.transaction(() => migration.up(db))()
    }
    db.exec(`
      INSERT INTO projects(id,name,color) VALUES('p','Project','#000');
      INSERT INTO tasks(id,project_id,title,panel_layout) VALUES
        ('task','p','Task','{"instances":{"agent:custom":{"settings":{"terminalTabId":"saved"}}}}');
      INSERT INTO terminal_tabs(id,task_id,mode,group_id,label)
        VALUES('real','task','claude-chat','real','claude-chat');
    `)
    for (const id of ['archive', 'saved', 'running', 'main', 'split', 'repurposed']) {
      db.prepare(`INSERT INTO terminal_tabs(id,task_id,mode,group_id,label,is_main,agent_state)
        VALUES(?,'task','claude-chat',?,'claude-chat',?,?)`).run(
        id,
        id,
        Number(id === 'main'),
        id === 'running' ? 'running' : 'stopped'
      )
      db.prepare(`INSERT INTO chat_ownership(id,task_id,tab_id,mode,computer_id,epoch,state)
        VALUES(?,'task',?,'claude-chat','pc',2,'active')`).run(id, id)
      db.prepare(`INSERT INTO chat_provider_transitions
        VALUES(?,?,'task','original',?,?,'codex-chat','pc',1,'complete')`).run(
        id,
        id,
        id,
        'next-' + id
      )
      db.prepare('INSERT INTO chat_tab_bindings(tab_id,conversation_id) VALUES(?,?)').run(id, id)
    }
    db.exec(`
      INSERT INTO terminal_tabs(id,task_id,mode,group_id) VALUES('shell','task','terminal','split');
      UPDATE terminal_tabs SET mode = 'codex' WHERE id = 'repurposed';
    `)
    migrations.find((m) => m.version === 268)!.up(db)
    expect(db.prepare('SELECT id FROM terminal_tabs WHERE is_provider_archive = 1').all()).toEqual([
      { id: 'archive' }
    ])
    expect(db.prepare('SELECT count(*) FROM chat_tab_bindings').pluck().get()).toBe(6)
  } finally {
    db.close()
  }
})
