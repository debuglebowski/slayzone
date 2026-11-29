/**
 * v230: each phone's notification style per hub (`push_devices.style`): 'each' (one
 * notification per agent, the default) or 'summary' (the phone merges them into one).
 *
 * Run with: ELECTRON_RUN_AS_NODE=1 ./node_modules/.bin/electron node_modules/vitest/vitest.mjs run \
 *   --config packages/shared/test-utils/vitest.harness.config.ts \
 *   packages/shared/db-migrations/src/v230-push-device-style-migration.test.ts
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

test("existing phones get 'each'; only 'each' and 'summary' are kept", () => {
  const db = new Database(':memory:')
  try {
    runRange(db, 0, 229)
    db.prepare(
      `INSERT INTO push_devices (user_id, device_id, token, hub_ref) VALUES ('u', 'd', 'ExponentPushToken[a]', 'h')`
    ).run()
    runRange(db, 229, 230)
    expect(db.prepare('SELECT style FROM push_devices').get()).toEqual({ style: 'each' })
    db.prepare(`UPDATE push_devices SET style = 'summary'`).run()
    expect(() => db.prepare(`UPDATE push_devices SET style = 'loud'`).run()).toThrow(/CHECK/)
  } finally {
    db.close()
  }
})
