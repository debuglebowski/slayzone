/**
 * v264: SuperSlay is now Slay Mode in the data: its history tables, its setting, and
 * the ids saved in settings and history. Free text stays as it was.
 *
 * Run with: ./node_modules/.bin/vitest run \
 *   --config packages/shared/test-utils/vitest.harness.config.ts \
 *   packages/shared/db-migrations/src/v264-slay-mode-rename-migration.test.ts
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

const setting = (db: Database.Database, key: string): unknown => {
  const row = db.prepare('SELECT value FROM settings WHERE key = ?').get(key) as
    | { value: string }
    | undefined
  return row ? JSON.parse(row.value) : undefined
}

function seeded(): Database.Database {
  const db = new Database(':memory:')
  runRange(db, 0, 263)
  const set = db.prepare('INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)')
  set.run(
    'superslay',
    JSON.stringify({
      spotlight: true,
      layout: {
        layoutId: 'superslay',
        instances: { 'superslay:queue': { id: 'superslay:queue', kind: 'superslay-queue' } }
      },
      rest: { breaks: [{ name: 'superslay walk' }] }
    })
  )
  set.run(
    'viewState',
    JSON.stringify({ superSlayOpen: true, sidebarFooterPins: ['new', 'superslay', 'search'] })
  )
  set.run('custom_shortcuts', JSON.stringify({ superslay: 'mod+k', 'superslay-next': null }))
  db.prepare('INSERT INTO user_settings (user_id, key, value) VALUES (?, ?, ?)').run(
    'u1',
    'superslay',
    JSON.stringify({ sorts: [] })
  )
  db.exec(`
    INSERT INTO projects (id, name, color) VALUES ('p', 'P', '#000');
    INSERT INTO tasks (id, project_id, title, panel_layout) VALUES ('t', 'p', 'T',
      '{"instances":{"superslay:agent":{"id":"superslay:agent","kind":"superslay-agent"}}}');
    INSERT INTO project_settings (project_id, key, value) VALUES ('p', 'layout', '["superslay"]');
  `)
  db.exec(`
    INSERT INTO superslay_sessions (id, user_id, started_at, meta_json)
      VALUES ('s', 'u1', 1, '{"superSlaySessionMinutes":30,"note":"superslay day"}');
    INSERT INTO superslay_events (id, session_id, at, kind, task_id, payload_json)
      VALUES ('e', 's', 2, 'shown', 't1', '{"place":"superslay:agent"}');
  `)
  return db
}

test('history tables, indexes and fences carry the new name; rows kept', () => {
  const db = seeded()
  runRange(db, 263, 264)
  const names = (type: string) =>
    (
      db.prepare(`SELECT name FROM sqlite_master WHERE type = ? ORDER BY name`).all(type) as Array<{
        name: string
      }>
    ).map((r) => r.name)
  expect(names('table').filter((n) => /slay/.test(n))).toEqual([
    'slay_mode_events',
    'slay_mode_sessions'
  ])
  expect(names('index').filter((n) => /^idx_.*slay/.test(n))).toEqual([
    'idx_slay_mode_events_session',
    'idx_slay_mode_events_task',
    'idx_slay_mode_sessions_user'
  ])
  expect(names('trigger').filter((n) => /slay/.test(n))).toEqual([
    'content_erasure_slay_mode_events_insert',
    'content_erasure_slay_mode_events_update'
  ])
  expect(staleContentErasureFences(db)).toEqual([])
  expect(db.prepare('SELECT session_id, task_id FROM slay_mode_events').all()).toEqual([
    { session_id: 's', task_id: 't1' }
  ])
  // The foreign key followed the rename: removing the session removes its entries.
  db.pragma('foreign_keys = ON')
  db.exec(`DELETE FROM slay_mode_sessions WHERE id = 's'`)
  expect(db.prepare('SELECT COUNT(*) AS n FROM slay_mode_events').get()).toEqual({ n: 0 })
  db.close()
})

test('settings: the key and the saved ids renamed, free text kept', () => {
  const db = seeded()
  runRange(db, 263, 264)
  expect(setting(db, 'superslay')).toBeUndefined()
  expect(setting(db, 'slay-mode')).toEqual({
    spotlight: true,
    layout: {
      layoutId: 'slay-mode',
      instances: { 'slay-mode:queue': { id: 'slay-mode:queue', kind: 'slay-mode-queue' } }
    },
    rest: { breaks: [{ name: 'superslay walk' }] }
  })
  expect(setting(db, 'viewState')).toEqual({
    slayModeOpen: true,
    sidebarFooterPins: ['new', 'slay-mode', 'search']
  })
  expect(setting(db, 'custom_shortcuts')).toEqual({ 'slay-mode': 'mod+k', 'slay-mode-next': null })
  expect(db.prepare(`SELECT key, value FROM user_settings WHERE user_id = 'u1'`).all()).toEqual([
    { key: 'slay-mode', value: '{"sorts":[]}' }
  ])
  expect(db.prepare(`SELECT panel_layout FROM tasks WHERE id = 't'`).get()).toEqual({
    panel_layout:
      '{"instances":{"slay-mode:agent":{"id":"slay-mode:agent","kind":"slay-mode-agent"}}}'
  })
  expect(db.prepare('SELECT value FROM project_settings').get()).toEqual({
    value: '["slay-mode"]'
  })
  expect(db.prepare('SELECT meta_json FROM slay_mode_sessions').get()).toEqual({
    meta_json: '{"slayModeSessionMinutes":30,"note":"superslay day"}'
  })
  expect(db.prepare('SELECT payload_json FROM slay_mode_events').get()).toEqual({
    payload_json: '{"place":"slay-mode:agent"}'
  })
  db.close()
})

test('a slay-mode setting already there wins; the old row stays, unread', () => {
  const db = seeded()
  db.prepare('INSERT INTO settings (key, value) VALUES (?, ?)').run('slay-mode', '{"new":true}')
  runRange(db, 263, 264)
  expect(setting(db, 'slay-mode')).toEqual({ new: true })
  expect(setting(db, 'superslay')).toBeDefined()
  db.close()
})
