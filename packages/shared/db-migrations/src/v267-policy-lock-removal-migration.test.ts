/**
 * v267: hub settings "Lock for projects" is gone, so its `policy_lock:<key>` rows
 * are deleted; every other setting stays.
 *
 * Run with: ELECTRON_RUN_AS_NODE=1 ./node_modules/.bin/electron node_modules/vitest/vitest.mjs run \
 *   --config packages/shared/test-utils/vitest.harness.config.ts \
 *   packages/shared/db-migrations/src/v267-policy-lock-removal-migration.test.ts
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

test('deletes the policy_lock rows, keeps every other setting', () => {
  const db = new Database(':memory:')
  try {
    runRange(db, 0, 266)
    const put = db.prepare('INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)')
    put.run('policy_lock:default_agent_id', '1')
    put.run('policy_lock:terminal_agent_startup', '0')
    put.run('default_agent_id', 'codex')
    put.run('my_policy_lock:x', '1')
    runRange(db, 266, 267)
    const keys = (db.prepare('SELECT key FROM settings ORDER BY key').all() as { key: string }[])
      .map((r) => r.key)
      .filter((k) => k.includes('policy_lock') || k === 'default_agent_id')
    expect(keys).toEqual(['default_agent_id', 'my_policy_lock:x'])
  } finally {
    db.close()
  }
})
