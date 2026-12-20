import Database from 'better-sqlite3'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, test } from 'vitest'
import {
  finishStoredTaskErasure,
  markStoredTaskErasureCompacted,
  prepareStoredTaskErasure
} from './erase-stored-task'
import { rebuildStoreFile } from './storage-compaction'

test('preparing blob inventory is captured durably before journals disappear; another task retains a shared hash', async () => {
  const { root, db } = store()
  const mine = 'a'.repeat(64),
    shared = 'b'.repeat(64)
  try {
    db.exec(
      'CREATE TABLE task_artifacts(id TEXT,task_id TEXT); CREATE TABLE artifact_versions(artifact_id TEXT,content_hash TEXT); CREATE TABLE artifact_blobs(hash TEXT,size INTEGER);'
    )
    db.prepare('INSERT INTO task_artifacts VALUES(?,?)').run('bob-artifact', 'bob')
    db.prepare('INSERT INTO artifact_versions VALUES(?,?)').run('bob-artifact', shared)
    for (const [index, hash] of [mine, shared].entries()) {
      const id = `00000000-0000-4000-8000-00000000000${index}`
      const job = join(root, 'artifacts', '.transactions', id)
      mkdirSync(job, { recursive: true })
      writeFileSync(
        join(job, 'owner.json'),
        JSON.stringify({
          version: 1,
          kind: 'artifact-publication-preparing',
          taskId: 'alice',
          conversationId: 'c-alice',
          operationId: `prepare-${index}`,
          intentHash: 'c'.repeat(64),
          jobId: id,
          cleanupToken: id
        })
      )
      writeFileSync(join(job, 'blob.json'), JSON.stringify({ version: 1, sha256: hash, size: 12 }))
      mkdirSync(join(root, 'blobs', hash.slice(0, 2)), { recursive: true })
      writeFileSync(join(root, 'blobs', hash.slice(0, 2), hash.slice(2)), 'private body')
    }
    for (const task of ['alice', 'bob']) {
      const copies = join(root, 'agent-files', task)
      mkdirSync(copies, { recursive: true })
      writeFileSync(join(copies, 'copy.zip'), 'private body')
    }
    prepareStoredTaskErasure(db, 'alice', root)
    rmSync(join(root, 'artifacts', '.transactions'), { recursive: true })
    await finishStoredTaskErasure(db, root, 'alice')
    expect(existsSync(join(root, 'agent-files', 'alice'))).toBe(false)
    expect(existsSync(join(root, 'agent-files', 'bob', 'copy.zip'))).toBe(true)
    expect(existsSync(join(root, 'blobs', mine.slice(0, 2), mine.slice(2)))).toBe(false)
    expect(existsSync(join(root, 'blobs', shared.slice(0, 2), shared.slice(2)))).toBe(true)
  } finally {
    db.close()
    rmSync(root, { recursive: true, force: true })
  }
})

test('erasure inventories preparing owner headers and claimed cleanup UUIDs without erasing another task', async () => {
  const { root, db } = store()
  const jobs = join(root, 'artifacts', '.transactions')
  const original = '00000000-0000-4000-8000-000000000001'
  const mine = join(jobs, '00000000-0000-4000-8000-000000000002')
  const other = join(jobs, '00000000-0000-4000-8000-000000000003')
  try {
    for (const [path, taskId] of [
      [mine, 'alice'],
      [other, 'bob']
    ]) {
      mkdirSync(path, { recursive: true })
      writeFileSync(
        join(path, 'owner.json'),
        JSON.stringify({
          version: 1,
          kind: 'artifact-publication-preparing',
          taskId,
          conversationId: `c-${taskId}`,
          operationId: 'preparing',
          intentHash: 'a'.repeat(64),
          jobId: original,
          cleanupToken: original
        })
      )
      writeFileSync(join(path, 'after'), 'private body')
    }
    prepareStoredTaskErasure(db, 'alice')
    await finishStoredTaskErasure(db, root, 'alice')
    expect(existsSync(mine)).toBe(false)
    expect(existsSync(other)).toBe(true)
  } finally {
    db.close()
    rmSync(root, { recursive: true, force: true })
  }
})

test('unattributable preparation bytes prevent a verified computer erasure', async () => {
  const { root, db } = store()
  const job = join(root, 'artifacts', '.transactions', '00000000-0000-4000-8000-000000000004')
  try {
    mkdirSync(job, { recursive: true })
    writeFileSync(join(job, 'after'), 'unknown private body')
    prepareStoredTaskErasure(db, 'alice')
    await expect(finishStoredTaskErasure(db, root, 'alice')).rejects.toThrow(
      /[Uu]nattributed|[Oo]wnership/
    )
    expect(existsSync(job)).toBe(true)
  } finally {
    db.close()
    rmSync(root, { recursive: true, force: true })
  }
})

function store() {
  const root = mkdtempSync(join(tmpdir(), 'stored-task-erasure-')),
    path = join(root, 'chat.sqlite'),
    db = new Database(path)
  db.pragma('journal_mode=WAL')
  db.pragma('secure_delete=ON')
  db.exec(`
    CREATE TABLE conversations(id TEXT PRIMARY KEY,task_id TEXT NOT NULL,tab_id TEXT NOT NULL,mode TEXT NOT NULL,
      epoch INTEGER NOT NULL,state TEXT NOT NULL,migration_id TEXT,migration_hash TEXT);
    CREATE TABLE events(conversation_id TEXT NOT NULL,seq INTEGER NOT NULL,saved_at INTEGER NOT NULL,event TEXT NOT NULL,PRIMARY KEY(conversation_id,seq));
    CREATE TABLE records(conversation_id TEXT NOT NULL,kind TEXT NOT NULL,id TEXT NOT NULL,value TEXT NOT NULL,saved_at INTEGER NOT NULL,PRIMARY KEY(conversation_id,kind,id));
    CREATE TABLE receipts(conversation_id TEXT NOT NULL,id TEXT NOT NULL,hash TEXT NOT NULL,state TEXT NOT NULL,result TEXT NOT NULL,PRIMARY KEY(conversation_id,id));
    INSERT INTO conversations VALUES('c-alice','alice','tab','claude-chat',1,'active',NULL,NULL);
    INSERT INTO conversations VALUES('c-bob','bob','tab-b','claude-chat',1,'active',NULL,NULL);`)
  let vacuums = 0
  const exec = db.exec.bind(db)
  db.exec = ((sql: string) => {
    if (/^\s*VACUUM\b/i.test(sql)) vacuums++
    return exec(sql)
  }) as typeof db.exec
  const event = (conversation: string, seq: number, text: string) =>
    db
      .prepare('INSERT INTO events(conversation_id,seq,saved_at,event) VALUES(?,?,1,?)')
      .run(conversation, seq, text)
  return { root, path, db, vacuums: () => vacuums, event }
}

test('erasure never VACUUMs on the calling thread; the off-thread rebuild leaves no copy; a repeat needs none', async () => {
  let { root, path, db, vacuums, event } = store()
  const secret = 'COMPUTER-ERASURE-MARKER-9f02'
  try {
    event('c-alice', 1, secret.repeat(100))
    event('c-bob', 1, 'bob keeps this')
    prepareStoredTaskErasure(db, 'alice')
    expect(await finishStoredTaskErasure(db, root, 'alice')).toEqual({ compact: true })
    expect(vacuums()).toBe(0)
    db.close()
    await rebuildStoreFile(path)
    db = new Database(path)
    markStoredTaskErasureCompacted(db, 'alice')
    for (const file of [path, `${path}-wal`])
      if (existsSync(file)) expect(readFileSync(file).includes(Buffer.from(secret))).toBe(false)
    // The hub re-sends after a lost reply, or an account erasure lists old tasks again.
    prepareStoredTaskErasure(db, 'alice')
    expect(await finishStoredTaskErasure(db, root, 'alice')).toEqual({ compact: false })
    expect(db.prepare("SELECT event FROM events WHERE conversation_id='c-bob'").get()).toEqual({
      event: 'bob keeps this'
    })
  } finally {
    db.close()
    rmSync(root, { recursive: true, force: true })
  }
})

test('content removed by another path between preparation and finish still needs the rewrite', async () => {
  const { root, db, event } = store()
  try {
    event('c-alice', 1, 'first')
    prepareStoredTaskErasure(db, 'alice')
    expect(await finishStoredTaskErasure(db, root, 'alice')).toEqual({ compact: true })
    markStoredTaskErasureCompacted(db, 'alice')
    // A restored copy brings content back; the lifecycle purge deletes it after the
    // preparation, so the finishing step itself deletes nothing.
    event('c-alice', 2, 'restored content')
    prepareStoredTaskErasure(db, 'alice')
    db.prepare("DELETE FROM events WHERE conversation_id='c-alice'").run()
    expect(await finishStoredTaskErasure(db, root, 'alice')).toEqual({ compact: true })
  } finally {
    db.close()
    rmSync(root, { recursive: true, force: true })
  }
})

test('erasing a task removes its session ledger; a proof another task still names stays', async () => {
  const { SESSION_LEDGER_DDL } = await import('./storage')
  const { root, db } = store()
  try {
    db.exec(SESSION_LEDGER_DDL)
    const session = db.prepare(
      `INSERT INTO agent_sessions(id,mode,task_id,tab_id,conversation_id,origin,status,created_at)
       VALUES(?,'claude-code',?,?,?,'slay-spawned-resume','dead',1)`
    )
    session.run('s-alice', 'alice', 'alice', 'shared')
    session.run('s-alice-own', 'alice', 'alice', 'alice-only')
    session.run('s-bob', 'bob', 'bob', 'shared')
    db.exec(`INSERT INTO session_turns VALUES('shared',1),('alice-only',1);
      INSERT INTO session_resets(id,task_id,mode,tab_id,created_at) VALUES('r','alice','*',NULL,2);
      INSERT INTO session_deletions VALUES('d','alice','claude-code','x',3);
      INSERT INTO legacy_conversation_history VALUES('alice','claude-code','["old"]');`)
    prepareStoredTaskErasure(db, 'alice')
    await finishStoredTaskErasure(db, root, 'alice')
    for (const table of [
      'agent_sessions',
      'session_resets',
      'session_deletions',
      'legacy_conversation_history'
    ])
      expect(
        db.prepare(`SELECT count(*) AS n FROM ${table} WHERE task_id='alice'`).get(),
        table
      ).toEqual({ n: 0 })
    expect(db.prepare('SELECT conversation_id FROM session_turns').all()).toEqual([
      { conversation_id: 'shared' }
    ])
  } finally {
    db.close()
    rmSync(root, { recursive: true, force: true })
  }
})
