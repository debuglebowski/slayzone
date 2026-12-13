/**
 * v257: Slay Mode's events (`slay_mode_events`, v250) carry a `task_id` but were made
 * after the last fence install, so a late Slay Mode write could bring an erased task's
 * id back. v257 fences them like every such table.
 */
import Database from 'better-sqlite3'
import { describe, expect, test } from 'vitest'
import { staleContentErasureFences } from './content-erasure-fences'
import { runMigrations } from './index'

describe('v257: slay_mode_events fenced', () => {
  test('an erased task gains no Slay Mode events', () => {
    const db = new Database(':memory:')
    runMigrations(db)
    expect(staleContentErasureFences(db)).toEqual([])
    db.exec(`INSERT INTO slay_mode_sessions(id,user_id,started_at) VALUES('s',NULL,1);
      INSERT INTO slay_mode_events(id,session_id,at,kind,task_id) VALUES('e1','s',1,'shown','kept');
      INSERT INTO slay_mode_events(id,session_id,at,kind,task_id) VALUES('e2','s',1,'started',NULL);
      INSERT INTO content_erasure_jobs(id,scope,manifest,db_erased) VALUES('j','{}','{}',1);
      INSERT INTO content_erasure_tasks(task_id,job_id) VALUES('gone','j');`)
    expect(() =>
      db.exec(
        `INSERT INTO slay_mode_events(id,session_id,at,kind,task_id) VALUES('e3','s',2,'shown','gone')`
      )
    ).toThrow(/permanently erased/)
    expect(() => db.exec(`UPDATE slay_mode_events SET task_id='gone' WHERE id='e1'`)).toThrow(
      /permanently erased/
    )
    db.close()
  })
})
