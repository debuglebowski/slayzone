/**
 * Integration test: the main-authoritative conversation resolver is WIRED into
 * createPty. With a null renderer hint but a ledger id (via the injected
 * resolver), the spawn must build the RESUME command — NOT mint a fresh session.
 * This is the end-to-end guard for the restart-clobber regression (resolver
 * registered + createPty consults it before the fresh-vs-resume branch). Uses a
 * fake adopted pty + stub db — no real shell spawns.
 */
import { expect, test } from 'vitest'
import type { PtySessionWindow } from '../pty-host'
import type { IPty } from 'node-pty'
import type { BatchOp, SlayzoneDb } from '@slayzone/platform'
import Database from 'better-sqlite3'
import {
  createPty,
  killPty,
  setDatabase,
  setConversationResolver,
  setReinstallHooks,
  SessionLedgerUnreadableError
} from './pty-manager'
import { setPtyBackend, type PtyBackend } from './pty-backend'
import { createFakeTaskSessionStore } from './fake-task-session-store'

interface FakePty {
  pid: number
  process: string
  written: string[]
  onData: (cb: (d: string) => void) => { dispose: () => void }
  onExit: (cb: (e: { exitCode: number }) => void) => { dispose: () => void }
  write: (s: string) => void
  kill: (sig?: string) => void
  resize: (c: number, r: number) => void
}
function makeFakePty(): FakePty {
  return {
    pid: 4242,
    process: 'zsh',
    written: [],
    onData() {
      return { dispose() {} }
    },
    onExit() {
      return { dispose() {} }
    },
    write(s) {
      this.written.push(s)
    },
    kill() {},
    resize() {}
  }
}

const fakeWin = {
  isDestroyed: () => false,
  webContents: { send: () => {} }
} as unknown as PtySessionWindow

// Tolerant stub: buildMcpEnv reads the project row; the spawn path may record a
// pending-spawn — all no-ops here.
const stubDb = {
  get: async () => ({ project_id: 'proj-1' }),
  all: async () => [],
  run: async () => ({ changes: 0, lastInsertRowid: 0 }),
  batchTxn: async (ops: unknown[]) => ops.map(() => undefined)
} as unknown as SlayzoneDb

setDatabase(stubDb, createFakeTaskSessionStore())

/**
 * Warm adoption is a REKEY on a COMPUTER (`pty.warmAdopt`) reached through
 * `PtyBackend.adopt` — there is no hub-local warm pool. These tests exercise the
 * adoption BRANCH of createPty, so they stand in a backend whose `adopt` returns
 * the fake pty the computer would have handed back.
 */
function installAdoptBackend(fake: unknown): void {
  setPtyBackend({
    spawn() {
      throw new Error('adoption must not cold-spawn')
    },
    async adopt() {
      return fake as never
    }
  } as unknown as PtyBackend)
}

test('null renderer hint + ledger id → RESUME (no fresh mint)', async () => {
  setConversationResolver(async () => 'REAL-LEDGER-ID')
  const fake = makeFakePty()
  installAdoptBackend(fake)
  const sid = 'resTaskA:resTaskA'
  await createPty({
    win: fakeWin,
    sessionId: sid,
    cwd: '/tmp',
    mode: 'claude-code',
    type: 'claude-code',
    existingConversationId: undefined,
    conversationId: undefined,
    initialCommand: 'claude --session-id {id} {flags}',
    resumeCommand: 'claude --resume {id} {flags}',
    defaultFlags: '--allow-dangerously-skip-permissions',
    adoptPty: { warmId: 'warm-1', computerId: 'computer-1' }
  })
  const cmd = fake.written.join('')
  expect(cmd, `expected resume template, got: ${cmd}`).toContain('--resume')
  expect(cmd, `expected ledger id in command, got: ${cmd}`).toContain('REAL-LEDGER-ID')
  expect(cmd, `must NOT fresh-spawn when ledger id known: ${cmd}`).not.toContain('--session-id')
  killPty(sid)
  setConversationResolver(null)
})

test('null hint + no ledger id → fresh mint (--session-id), not resume', async () => {
  setConversationResolver(async () => null)
  const fake = makeFakePty()
  installAdoptBackend(fake)
  const sid = 'resTaskB:resTaskB'
  await createPty({
    win: fakeWin,
    sessionId: sid,
    cwd: '/tmp',
    mode: 'claude-code',
    type: 'claude-code',
    existingConversationId: undefined,
    conversationId: undefined,
    initialCommand: 'claude --session-id {id} {flags}',
    resumeCommand: 'claude --resume {id} {flags}',
    defaultFlags: '--allow-dangerously-skip-permissions',
    adoptPty: { warmId: 'warm-1', computerId: 'computer-1' }
  })
  const cmd = fake.written.join('')
  expect(cmd, `expected fresh --session-id, got: ${cmd}`).toContain('--session-id')
  expect(cmd, `must NOT resume when nothing known: ${cmd}`).not.toContain('--resume')
  killPty(sid)
  setConversationResolver(null)
})

// ── Retry-on-flaky-resolver: the actual restart-clobber fix ──────────────────
// The production bug: on the first boot spawn the resolver returned null when
// the ledger HAD a real id (a transient read during heavy boot). The old test
// stubbed the resolver to always succeed, so it never covered this. These cover
// the retry that hardens the destructive fresh-mint decision against it.

async function spawnWithResolver(
  sid: string,
  resolver: () => Promise<string | null>
): Promise<string> {
  setConversationResolver(resolver)
  const fake = makeFakePty()
  installAdoptBackend(fake)
  await createPty({
    win: fakeWin,
    sessionId: sid,
    cwd: '/tmp',
    mode: 'claude-code',
    type: 'claude-code',
    existingConversationId: undefined,
    conversationId: undefined,
    initialCommand: 'claude --session-id {id} {flags}',
    resumeCommand: 'claude --resume {id} {flags}',
    defaultFlags: '--allow-dangerously-skip-permissions',
    adoptPty: { warmId: 'warm-1', computerId: 'computer-1' }
  })
  const cmd = fake.written.join('')
  killPty(sid)
  setConversationResolver(null)
  return cmd
}

test('retry: resolver null THEN real → resumes (boot-race fix)', async () => {
  let calls = 0
  const cmd = await spawnWithResolver('retryA:retryA', async () => {
    calls++
    return calls === 1 ? null : 'RETRIED-REAL'
  })
  expect(
    calls,
    `resolver must be retried after a transient null (calls=${calls})`
  ).toBeGreaterThanOrEqual(2)
  expect(cmd, `must resume after retry, got: ${cmd}`).toContain('--resume')
  expect(cmd, `must resume the retried id, got: ${cmd}`).toContain('RETRIED-REAL')
  expect(cmd, `must NOT fresh-mint when retry finds a real id: ${cmd}`).not.toContain(
    '--session-id'
  )
})

test('retry: resolver THROWS then real → resumes (db-not-ready)', async () => {
  let calls = 0
  const cmd = await spawnWithResolver('retryB:retryB', async () => {
    calls++
    if (calls === 1) throw new Error('db worker not ready')
    return 'AFTER-THROW'
  })
  expect(cmd, `must resume after a thrown first attempt: ${cmd}`).toContain('--resume')
  expect(cmd, `must resume after a thrown first attempt: ${cmd}`).toContain('AFTER-THROW')
})

test('retry is bounded: resolver ALWAYS null → fresh mint, no hang', async () => {
  let calls = 0
  const cmd = await spawnWithResolver('retryC:retryC', async () => {
    calls++
    return null
  })
  expect(calls, `retry must be bounded to 3 attempts (calls=${calls})`).toBe(3)
  expect(cmd, `genuinely-no-convo task must fresh-spawn: ${cmd}`).toContain('--session-id')
  expect(cmd, `must not resume when nothing is ever found: ${cmd}`).not.toContain('--resume')
})

// A pre-warmed agent is claimed only by a task created this instant (single-use
// reserved id, fresh start), so the ledger cannot know a conversation for it —
// and the agent's own id is adopted regardless. Consulting the resolver there
// only burns the null-retry sleeps (~300ms) on every warm Cmd+Shift+N.
test('preWarmedAgent adoption never consults the resolver (no retry sleep)', async () => {
  let calls = 0
  setConversationResolver(async () => {
    calls++
    return null
  })
  const fake = makeFakePty()
  installAdoptBackend(fake)
  const sid = 'warmNoResolve:warmNoResolve'
  const started = Date.now()
  await createPty({
    win: fakeWin,
    sessionId: sid,
    cwd: '/tmp',
    mode: 'claude-code',
    type: 'claude-code',
    existingConversationId: undefined,
    conversationId: undefined,
    initialCommand: 'claude --session-id {id} {flags}',
    resumeCommand: 'claude --resume {id} {flags}',
    defaultFlags: '--allow-dangerously-skip-permissions',
    adoptPty: {
      warmId: 'warm-1',
      computerId: 'computer-1',
      preWarmedAgent: true,
      sessionId: 'pooled-1',
      conversationId: 'WARM-CONV'
    }
  })
  const elapsed = Date.now() - started
  expect(calls, `warm adoption must not consult the resolver (calls=${calls})`).toBe(0)
  expect(elapsed, `warm adoption must not sleep on resolver retries (${elapsed}ms)`).toBeLessThan(
    250
  )
  killPty(sid)
  setConversationResolver(null)
})

// ── Real-db resolver chain (not a stub): a ledger READ drives the resume ──────
// Closes the gap the stubbed wiring test left: proves a resolver backed by a
// real async db read (the production shape) drives a resume when the renderer
// hint is absent. The canonical query lives + is unit-tested in
// task-conversations.test.ts (getCurrentConversationId); here we exercise the
// createPty ← resolver ← async-db integration without a reverse package import.
function makeAsyncDb(): SlayzoneDb {
  const raw = new Database(':memory:')
  raw.exec(`
    CREATE TABLE tasks (id TEXT PRIMARY KEY, provider_config TEXT, claude_conversation_id TEXT, project_id TEXT);
    CREATE TABLE task_conversations (tab_id TEXT,
      id TEXT PRIMARY KEY, task_id TEXT NOT NULL, mode TEXT NOT NULL, conversation_id TEXT,
      origin TEXT NOT NULL, pending_meta TEXT, created_at INTEGER NOT NULL);
    -- Production schema shape (ledger writes go through the fake task store here).
    CREATE TABLE agent_sessions (tab_id TEXT,
      id TEXT PRIMARY KEY, mode TEXT NOT NULL, cwd TEXT, task_id TEXT, conversation_id TEXT,
      origin TEXT NOT NULL, status TEXT NOT NULL, pending_meta TEXT, created_at INTEGER NOT NULL, bound_at INTEGER);
    CREATE TABLE session_resets (tab_id TEXT,
      id TEXT PRIMARY KEY, task_id TEXT NOT NULL, mode TEXT NOT NULL, created_at INTEGER NOT NULL);
  `)
  raw
    .prepare('INSERT INTO tasks (id, provider_config, project_id) VALUES (?, ?, ?)')
    .run('rt1', '{}', 'proj-1')
  // Tolerant get/all so buildMcpEnv's unrelated queries (missing tables here)
  // return empty instead of throwing — only the ledger queries need to be real.
  return {
    async get(sql: string, params: unknown[] = []) {
      try {
        return raw.prepare(sql).get(...params)
      } catch {
        return undefined
      }
    },
    async all(sql: string, params: unknown[] = []) {
      try {
        return raw.prepare(sql).all(...params)
      } catch {
        return []
      }
    },
    async run(sql: string, params: unknown[] = []) {
      const r = raw.prepare(sql).run(...params)
      return { changes: r.changes, lastInsertRowid: r.lastInsertRowid }
    },
    async batchTxn(ops: BatchOp[]) {
      return raw.transaction(() => ops.map((op) => raw.prepare(op.sql)[op.type](...op.params)))()
    }
  } as unknown as SlayzoneDb
}

test('real-db resolver drives resume from the ledger (renderer hint absent)', async () => {
  const adb = makeAsyncDb()
  // Seed a honored ledger row for rt1 (a real conversation).
  await adb.run(
    `INSERT INTO task_conversations (id, task_id, mode, conversation_id, origin, created_at)
     VALUES ('row1','rt1','claude-code','REAL-LEDGER-ID','slay-spawned-fresh', 1000)`
  )
  setDatabase(adb, createFakeTaskSessionStore())
  // Resolver shape registerConversationResolver wires in production: the
  // latest-honored-after-reset read, run against a real async db.
  setConversationResolver(async ({ taskId, mode }) => {
    const row = await adb.get<{ conversation_id: string | null }>(
      `WITH reset AS (
         SELECT max(created_at) AS at FROM task_conversations
         WHERE task_id=? AND mode=? AND origin='manual-reset')
       SELECT conversation_id FROM task_conversations
       WHERE task_id=? AND mode=?
         AND origin IN ('slay-spawned-fresh','slay-spawned-resume','cas-repoint-heal','legacy-migration')
         AND created_at > coalesce((SELECT at FROM reset),0)
       ORDER BY created_at DESC LIMIT 1`,
      [taskId, mode, taskId, mode]
    )
    return row?.conversation_id ?? null
  })
  const fake = makeFakePty()
  installAdoptBackend(fake)
  const sid = 'rt1:rt1'
  await createPty({
    win: fakeWin,
    sessionId: sid,
    cwd: '/tmp',
    mode: 'claude-code',
    type: 'claude-code',
    existingConversationId: undefined,
    conversationId: undefined,
    initialCommand: 'claude --session-id {id} {flags}',
    resumeCommand: 'claude --resume {id} {flags}',
    defaultFlags: '--allow-dangerously-skip-permissions',
    adoptPty: { warmId: 'warm-1', computerId: 'computer-1' }
  })
  const cmd = fake.written.join('')
  expect(cmd, `real resolver must resume the ledger id: ${cmd}`).toContain('--resume')
  expect(cmd, `real resolver must resume the ledger id: ${cmd}`).toContain('REAL-LEDGER-ID')
  expect(cmd, `must NOT fresh-spawn over the ledger id: ${cmd}`).not.toContain('--session-id')
  killPty(sid)
  setConversationResolver(null)
  setDatabase(stubDb, createFakeTaskSessionStore())
})

// ── Spawn-time hook self-heal (part 3) ───────────────────────────────────────
// A hook-driven spawn must re-run the version-gated notify.sh installer just-in-
// time so a stale cross-release-channel copy can't outlive a boot. Non-hook modes skip
// it, and a throwing repair must NEVER block the spawn.

test('hook-driven spawn (claude-code) fires reinstallHooks', async () => {
  let calls = 0
  setReinstallHooks(async () => {
    calls++
  })
  setConversationResolver(async () => null)
  const fake = makeFakePty()
  installAdoptBackend(fake)
  const sid = 'healA:healA'
  await createPty({
    win: fakeWin,
    sessionId: sid,
    cwd: '/tmp',
    mode: 'claude-code',
    type: 'claude-code',
    existingConversationId: undefined,
    conversationId: undefined,
    initialCommand: 'claude --session-id {id} {flags}',
    resumeCommand: 'claude --resume {id} {flags}',
    defaultFlags: '--allow-dangerously-skip-permissions',
    adoptPty: { warmId: 'warm-1', computerId: 'computer-1' }
  })
  expect(calls, `reinstallHooks must fire once for a hook-driven spawn (calls=${calls})`).toBe(1)
  killPty(sid)
  setConversationResolver(null)
  setReinstallHooks(null)
})

test('user-defined provider wrapping claude-code fires reinstallHooks', async () => {
  // Its own mode id is not hook-driven; the agent it declares (`type`) is, and it
  // posts through the same shared notify.sh — so it must be healed too.
  let calls = 0
  setReinstallHooks(async () => {
    calls++
  })
  setConversationResolver(async () => null)
  const fake = makeFakePty()
  installAdoptBackend(fake)
  const sid = 'healD:healD'
  await createPty({
    win: fakeWin,
    sessionId: sid,
    cwd: '/tmp',
    mode: 'my-claude',
    type: 'claude-code',
    existingConversationId: undefined,
    conversationId: undefined,
    initialCommand: 'claude --session-id {id} {flags}',
    resumeCommand: 'claude --resume {id} {flags}',
    adoptPty: { warmId: 'warm-1', computerId: 'computer-1' }
  })
  expect(
    calls,
    `reinstallHooks must fire for a provider wrapping claude-code (calls=${calls})`
  ).toBe(1)
  killPty(sid)
  setConversationResolver(null)
  setReinstallHooks(null)
})

test('non-hook mode (terminal) does NOT fire reinstallHooks', async () => {
  let calls = 0
  setReinstallHooks(async () => {
    calls++
  })
  const fake = makeFakePty()
  installAdoptBackend(fake)
  const sid = 'healB:healB'
  await createPty({
    win: fakeWin,
    sessionId: sid,
    cwd: '/tmp',
    mode: 'terminal',
    type: 'terminal',
    existingConversationId: undefined,
    conversationId: undefined,
    adoptPty: { warmId: 'warm-1', computerId: 'computer-1' }
  })
  expect(calls, `plain terminal must not touch notify.sh (calls=${calls})`).toBe(0)
  killPty(sid)
  setReinstallHooks(null)
})

test('a throwing reinstallHooks never blocks the spawn', async () => {
  setReinstallHooks(async () => {
    throw new Error('installer blew up')
  })
  setConversationResolver(async () => null)
  const fake = makeFakePty()
  installAdoptBackend(fake)
  const sid = 'healC:healC'
  // Must resolve (not reject) despite the throwing repair.
  await createPty({
    win: fakeWin,
    sessionId: sid,
    cwd: '/tmp',
    mode: 'claude-code',
    type: 'claude-code',
    existingConversationId: undefined,
    conversationId: undefined,
    initialCommand: 'claude --session-id {id} {flags}',
    resumeCommand: 'claude --resume {id} {flags}',
    defaultFlags: '--allow-dangerously-skip-permissions',
    adoptPty: { warmId: 'warm-1', computerId: 'computer-1' }
  })
  const cmd = fake.written.join('')
  expect(cmd, `spawn must still complete despite a failing repair: ${cmd}`).toContain('claude')
  killPty(sid)
  setConversationResolver(null)
  setReinstallHooks(null)
})

// ── Per-tab sessions (v201): the resolver is asked for the SPAWNING tab ─────────
test('the resolver is asked for the spawning tab (secondary tab ≠ main tab)', async () => {
  const asked: Array<{ taskId: string; mode: string; tabId: string }> = []
  setConversationResolver(async (req) => {
    asked.push(req)
    return req.tabId === 'deploy' ? 'DEPLOY-CONV' : 'MAIN-CONV'
  })
  const fake = makeFakePty()
  installAdoptBackend(fake)
  const sid = 'tabTask:deploy'
  await createPty({
    win: fakeWin,
    sessionId: sid,
    cwd: '/tmp',
    mode: 'claude-code',
    type: 'claude-code',
    initialCommand: 'claude --session-id {id} {flags}',
    resumeCommand: 'claude --resume {id} {flags}',
    defaultFlags: '',
    adoptPty: { warmId: 'warm-1', computerId: 'computer-1' }
  })
  expect(asked[0]).toEqual({
    computerId: null,
    taskId: 'tabTask',
    mode: 'claude-code',
    tabId: 'deploy'
  })
  const cmd = fake.written.join('')
  expect(cmd).toContain('--resume')
  expect(cmd).toContain('DEPLOY-CONV')
  killPty(sid)
  setConversationResolver(null)
})

test('a tab whose session is LIVE in another tab is refused, naming that tab — never a fresh mint', async () => {
  setConversationResolver(async () => 'SHARED-CONV')
  const first = makeFakePty()
  installAdoptBackend(first)
  const holder = 'liveTask:tabA'
  const opts = {
    win: fakeWin,
    cwd: '/tmp',
    mode: 'claude-code' as const,
    type: 'claude-code',
    initialCommand: 'claude --session-id {id} {flags}',
    resumeCommand: 'claude --resume {id} {flags}',
    defaultFlags: '',
    adoptPty: { warmId: 'warm-1', computerId: 'computer-1' }
  }
  expect((await createPty({ ...opts, sessionId: holder })).success).toBe(true)

  const second = makeFakePty()
  installAdoptBackend(second)
  const res = await createPty({ ...opts, sessionId: 'liveTask:tabB' })
  expect(res).toMatchObject({ success: false, code: 'conversation-in-other-tab' })
  expect(res.error).toContain('"tabA"')
  // Nothing was started in the refused tab: no fresh session, no resume.
  expect(second.written.join('')).toBe('')
  killPty(holder)
  setConversationResolver(null)
})

// S2: the session ledger is on the agent's computer. A read that fails there (the
// computer restarting, a timeout) is NOT "no session": minting a fresh session would
// silently shadow the real one. The start is refused, naming why, and nothing runs.
test('a session-ledger read that fails refuses the start visibly — never a fresh mint', async () => {
  let asked = 0
  setConversationResolver(async () => {
    asked++
    throw new SessionLedgerUnreadableError(new Error('computer restarting'))
  })
  const fake = makeFakePty()
  installAdoptBackend(fake)
  const sid = 'ledger-down:ledger-down'
  const result = await createPty({
    win: fakeWin,
    sessionId: sid,
    cwd: '/tmp',
    mode: 'claude-code',
    type: 'claude-code',
    existingConversationId: undefined,
    conversationId: undefined,
    initialCommand: 'claude --session-id {id} {flags}',
    resumeCommand: 'claude --resume {id} {flags}',
    defaultFlags: '--allow-dangerously-skip-permissions',
    adoptPty: { warmId: 'warm-ledger', computerId: 'computer-1' }
  })
  expect(result.success).toBe(false)
  expect(result.code).toBe('session-ledger-unreadable')
  expect(result.error).toMatch(/session history/)
  // Retried (a transient failure may clear), then refused: nothing was started.
  expect(asked).toBe(3)
  expect(fake.written.join('')).not.toContain('--session-id')
  killPty(sid)
  setConversationResolver(null)
})

// Its computer is simply not connected yet: said in `unavailable`, beside the code an app
// that predates it knows (docs/plans/client-hub-compat.md).
test('a ledger on a computer that is not connected refuses as unavailable, code unchanged', async () => {
  const notConnected = Object.assign(new Error("computer 'pc' is not connected"), {
    name: 'RpcError',
    code: -32004
  })
  setConversationResolver(async () => {
    throw new SessionLedgerUnreadableError(notConnected)
  })
  const result = await createPty({
    win: fakeWin,
    sessionId: 'ledger-offline:ledger-offline',
    cwd: '/tmp',
    mode: 'claude-code',
    type: 'claude-code',
    initialCommand: 'claude --session-id {id} {flags}'
  })
  expect(result).toMatchObject({
    success: false,
    code: 'session-ledger-unreadable',
    unavailable: 'computer-offline'
  })
  setConversationResolver(null)
})
