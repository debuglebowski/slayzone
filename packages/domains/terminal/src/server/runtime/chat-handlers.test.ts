/**
 * Integration test for chat:reset IPC handler.
 *
 * Uses Electron's bundled Node so better-sqlite3's native module matches. Wires
 * registerChatHandlers against a mock ipcMain + createTestHarness's migrated
 * in-memory sqlite + faked transport
 * spawn, then drives the `chat:reset` channel end-to-end. Asserts the three
 * properties that make reset correct:
 *   - new spawn does NOT use --resume (ignores stored chatConversationId)
 *   - DB chatConversationId is cleared
 *   - persisted chat_events for the tab are wiped
 */
import { afterEach, expect, test } from 'vitest'
import { EventEmitter } from 'node:events'
import { PassThrough } from 'node:stream'
import type { ChildProcess } from 'node:child_process'
import type Database from 'better-sqlite3'
import { createChatOps, registerChatHandlers, setClaudeSessionReader } from './chat-handlers'
import { createDbChatDataOps } from './chat-data-ops'
import { createFakeTaskSessionStore } from './fake-task-session-store'
import * as mgr from './chat-transport-manager'
import { getNextSeqForTab, persistChatEvent } from '../chat-events-store'
import { emitLine, fakeChild, type FakeChild, until } from './chat-transport-testkit'
import { registerConversationHolder } from './live-conversations'
import {
  createSlayzoneDbAdapter,
  createTestHarness
} from '../../../../../shared/test-utils/ipc-harness.js'

function makeFakeChild(
  opts: {
    /** Control requests (by subtype) this CLI answers with an error, as a CLI without them does. */
    refuseControl?: string[]
    /** Exit once killed, as a real child does (else `stop()` waits out its grace periods). */
    exitOnKill?: boolean
  } = {}
): ChildProcess {
  const emitter = new EventEmitter()
  const stdout = new PassThrough()
  const stderr = new PassThrough()
  emitter.once('exit', (code, signal) => {
    const drained = Promise.all(
      [stdout, stderr].map((stream) =>
        stream.readableEnded
          ? Promise.resolve()
          : new Promise<void>((resolve) => stream.once('end', resolve))
      )
    )
    stdout.end()
    stderr.end()
    void drained.then(() => emitter.emit('close', code, signal))
  })
  // Like a real pipe: the callback reports the chunk reached the process.
  const stdin = {
    write: (s: string, cb?: (err?: Error | null) => void) => {
      cb?.()
      for (const line of s.split('\n')) {
        if (!line.trim()) continue
        const msg = JSON.parse(line) as {
          type?: string
          request_id?: string
          request?: { subtype?: string }
        }
        const subtype = msg.request?.subtype
        if (msg.type === 'control_request' && subtype && opts.refuseControl?.includes(subtype)) {
          const reply = {
            type: 'control_response',
            response: { subtype: 'error', request_id: msg.request_id, error: `no ${subtype}` }
          }
          setImmediate(() => stdout.write(`${JSON.stringify(reply)}\n`))
        }
      }
      return true
    }
  }
  // Like a real child: `spawn` fires once the OS started it (a later tick).
  setImmediate(() => emitter.emit('spawn'))
  let killed = false
  return Object.assign(emitter, {
    stdout,
    stderr,
    stdin,
    pid: 12345,
    kill: (signal?: NodeJS.Signals) => {
      if (opts.exitOnKill && !killed) {
        killed = true
        setImmediate(() => emitter.emit('exit', null, signal ?? 'SIGTERM'))
      }
      return true
    }
  }) as unknown as ChildProcess
}

interface MockIpcMain {
  handle: (channel: string, handler: (...args: unknown[]) => unknown) => void
  invoke: (channel: string, ...args: unknown[]) => Promise<unknown>
}

function createMockIpcMain(): MockIpcMain {
  const handlers = new Map<string, (...args: unknown[]) => unknown>()
  return {
    handle: (channel, handler) => {
      handlers.set(channel, handler)
    },
    invoke: async (channel, ...args) => {
      const handler = handlers.get(channel)
      if (!handler) throw new Error(`No handler for ${channel}`)
      // chat-handlers register(_, ...args) — pass null event placeholder.
      return handler(null, ...args)
    }
  }
}

/** The composition root's local-DB chat data ops; task's ledger store is a fake
 * (terminal tests cannot import the task package). */
function localChatOpts(db: Database.Database) {
  return {
    dataOps: createDbChatDataOps(createSlayzoneDbAdapter(db), createFakeTaskSessionStore())
  }
}

/** Real migrated schema (FK pragmas on) — the handlers read projects/tasks/
 * terminal_tabs/chat_events/chat_queue, so fixtures go through the full chain. */
async function setupDb(): Promise<Database.Database> {
  return (await createTestHarness()).db
}

function seedTask(
  db: Database.Database,
  taskId: string,
  providerConfig: string | null,
  tabId?: string
): void {
  db.prepare(
    "INSERT OR IGNORE INTO projects (id, name, color) VALUES ('proj-1', 'P', '#000')"
  ).run()
  db.prepare(
    "INSERT INTO tasks (id, project_id, title, provider_config) VALUES (?, 'proj-1', 'T', ?)"
  ).run(taskId, providerConfig ?? '{}')
  if (tabId) {
    db.prepare(
      "INSERT INTO terminal_tabs (id, task_id, mode, position) VALUES (?, ?, 'claude-chat', 0)"
    ).run(tabId, taskId)
  }
}

test('Codex plan approval switches once and queues one implementation message', async () => {
  mgr.__resetForTests()
  mgr.resetTransportDeps()
  const db = await setupDb()
  seedTask(
    db,
    'task-codex-plan',
    JSON.stringify({ 'codex-chat': { chatCollaboration: 'plan' } }),
    'tab-codex-plan'
  )
  db.prepare("UPDATE terminal_tabs SET mode = 'codex-chat' WHERE id = 'tab-codex-plan'").run()
  const ops = createChatOps(localChatOpts(db))
  mgr.setTransportDepsForTests({
    whichBinary: async () => '/fake/codex',
    spawn: () => makeFakeChild(),
    broadcastEvent: () => {},
    broadcastExit: () => {},
    broadcastStateChange: () => {}
  })
  const target = {
    tabId: 'tab-codex-plan',
    taskId: 'task-codex-plan',
    mode: 'codex-chat',
    cwd: '/tmp',
    providerFlagsOverride: null
  }
  await mgr.hydrateSession({
    ...target,
    conversationId: null,
    providerFlags: [],
    chatCollaboration: 'plan',
    initialBuffer: [
      {
        seq: 1,
        event: {
          kind: 'codex-plan',
          planId: 'p1',
          turnId: 't1',
          text: 'Build it',
          phase: 'completed'
        }
      },
      {
        seq: 2,
        event: {
          kind: 'result',
          subtype: 'success',
          isError: false,
          durationMs: 1,
          durationApiMs: 0,
          totalCostUsd: 0,
          numTurns: 1,
          stopReason: null,
          terminalReason: null,
          text: null,
          modelUsage: {},
          usage: {
            inputTokens: 0,
            outputTokens: 0,
            cacheReadInputTokens: 0,
            cacheCreationInputTokens: 0
          },
          permissionDenials: []
        }
      }
    ]
  })
  const choice = { ...target, planId: 'p1', decision: 'implement' as const, messageId: 'm1' }
  await ops.decidePlan(choice)
  await ops.decidePlan(choice)
  expect(mgr.getSessionInfo(target.tabId)?.chatCollaboration).toBe('default')
  const events = mgr.getEventBufferSince(target.tabId, -1).map((row) => row.event)
  expect(events.filter((event) => event.kind === 'user-message' && event.id === 'm1')).toHaveLength(
    1
  )
  expect(
    events.filter((event) => event.kind === 'codex-plan-decision' && event.phase === 'completed')
  ).toHaveLength(1)
})

test('chat:restart replaces a live process and preserves conversation history', async () => {
  mgr.__resetForTests()
  mgr.resetTransportDeps()
  const db = await setupDb()
  const taskId = 'task-restart-account'
  const tabId = 'tab-restart-account'
  const conversationId = 'old-stored-sid'
  seedTask(
    db,
    taskId,
    JSON.stringify({ 'claude-chat': { chatConversationId: conversationId } }),
    tabId
  )

  const children: FakeChild[] = []
  const spawnArgs: string[][] = []
  mgr.setTransportDepsForTests({
    whichBinary: async () => '/fake/claude',
    spawn: (_cmd, args) => {
      spawnArgs.push(args)
      const child = fakeChild({ exitOnKill: true })
      children.push(child)
      setImmediate(() => child.emitter.emit('spawn'))
      return child.child
    },
    broadcastEvent: () => {},
    broadcastExit: () => {},
    broadcastStateChange: () => {}
  })
  const ipc = createMockIpcMain()
  registerChatHandlers(
    ipc as unknown as Parameters<typeof registerChatHandlers>[0],
    createSlayzoneDbAdapter(db),
    localChatOpts(db)
  )
  const target = { tabId, taskId, mode: 'claude-chat', cwd: '/tmp', providerFlagsOverride: null }
  await ipc.invoke('chat:start', target)
  await persistChatEvent(createSlayzoneDbAdapter(db), tabId, 100, {
    kind: 'assistant-text',
    messageId: 'prior',
    text: 'history survives'
  })

  const restarted = (await ipc.invoke('chat:restart', target)) as { sessionId: string }
  expect(children).toHaveLength(2)
  expect(children[0]!.kills).toContain('SIGTERM')
  expect(spawnArgs[1]).toContain('--resume')
  expect(restarted.sessionId).toBe(conversationId)
  const saved = db
    .prepare('SELECT event FROM chat_events WHERE tab_id = ? AND seq = 100')
    .get(tabId) as { event: string } | undefined
  expect(saved?.event).toContain('history survives')
})

test('chat:reset spawns fresh (no --resume) even when DB has stored chatConversationId', async () => {
  mgr.__resetForTests()
  mgr.resetTransportDeps()

  const db = await setupDb()
  const taskId = 'task-reset-1'
  const tabId = 'tab-reset-1'
  const mode = 'claude-chat'

  seedTask(db, taskId, JSON.stringify({ [mode]: { chatConversationId: 'old-stored-sid' } }), tabId)

  const spawnArgsLog: string[][] = []
  mgr.setTransportDepsForTests({
    whichBinary: async () => '/fake/claude',
    spawn: (_cmd, args) => {
      spawnArgsLog.push(args)
      return makeFakeChild({ exitOnKill: true })
    },
    broadcastEvent: () => {},
    broadcastExit: () => {},
    broadcastStateChange: () => {}
  })

  const ipc = createMockIpcMain()
  registerChatHandlers(
    ipc as unknown as Parameters<typeof registerChatHandlers>[0],
    createSlayzoneDbAdapter(db),
    localChatOpts(db)
  )

  // Pre-seed: eager start that DOES --resume the stored id (mirrors what
  // happens when the user explicitly clicks Restart, or sends their first
  // message in a tab with a stored conversationId).
  await ipc.invoke('chat:start', {
    tabId,
    taskId,
    mode,
    cwd: '/tmp',
    providerFlagsOverride: null
  })
  expect(spawnArgsLog.length).toBe(1)
  expect(spawnArgsLog[0].includes('--resume')).toBeTruthy()

  // Persist some chat events for this tab.
  const nextSeq = await getNextSeqForTab(createSlayzoneDbAdapter(db), tabId)
  await persistChatEvent(createSlayzoneDbAdapter(db), tabId, nextSeq, {
    kind: 'turn-init',
    sessionId: 'old-stored-sid',
    model: 'opus',
    cwd: '/tmp',
    tools: []
  })
  await persistChatEvent(createSlayzoneDbAdapter(db), tabId, nextSeq + 1, {
    kind: 'assistant-text',
    messageId: 'm',
    text: 'hi'
  })
  const evCountBefore = db
    .prepare('SELECT COUNT(*) AS c FROM chat_events WHERE tab_id = ?')
    .get(tabId) as { c: number }
  expect(evCountBefore.c).toBe(nextSeq + 2)

  // Now reset. Reset is lazy — wipes DB + skeleton-only; does NOT spawn.
  const resetInfo = (await ipc.invoke('chat:reset', {
    tabId,
    taskId,
    mode,
    cwd: '/tmp',
    providerFlagsOverride: null
  })) as { sessionId: string; pid: number | null; ended: boolean }

  // Reset does NOT trigger a fresh spawn — still 1 spawn (the pre-seed).
  expect(spawnArgsLog.length).toBe(1)
  // Skeleton returned: no live pid, ended sentinel still false (skeleton, not exited).
  expect(resetInfo.pid).toBe(null)

  // Explicit eager start triggers the spawn. THIS spawn is fresh (no --resume).
  const info = (await ipc.invoke('chat:start', {
    tabId,
    taskId,
    mode,
    cwd: '/tmp',
    providerFlagsOverride: null
  })) as { sessionId: string }
  expect(spawnArgsLog.length).toBe(2)
  expect(spawnArgsLog[1].includes('--resume')).toBeFalsy()
  expect(spawnArgsLog[1].includes('--session-id')).toBeTruthy()

  // Returned session info has a fresh sessionId, not the stored one.
  expect(info.sessionId === 'old-stored-sid').toBe(false)

  // DB chatConversationId is cleared (so future hydrate/start don't re-resume).
  const cfgRow = db.prepare('SELECT provider_config FROM tasks WHERE id = ?').get(taskId) as
    | { provider_config: string }
    | undefined
  const cfg = JSON.parse(cfgRow!.provider_config) as Record<
    string,
    { chatConversationId?: string | null }
  >
  expect(cfg[mode]?.chatConversationId).toBe(null)

  // The old conversation's persisted events are wiped; only the fresh
  // process's own rows (its session-spawn) exist now.
  const rowsAfter = db
    .prepare('SELECT event FROM chat_events WHERE tab_id = ?')
    .all(tabId) as Array<{ event: string }>
  expect(rowsAfter.map((r) => (JSON.parse(r.event) as { kind: string }).kind)).toEqual([
    'session-spawn'
  ])
})

test('chat:reset still wipes events + clears conv id when no live session exists', async () => {
  mgr.__resetForTests()
  mgr.resetTransportDeps()

  const db = await setupDb()
  const taskId = 'task-reset-2'
  const tabId = 'tab-reset-2'
  const mode = 'claude-chat'

  seedTask(db, taskId, JSON.stringify({ [mode]: { chatConversationId: 'stale-sid' } }), tabId)
  await persistChatEvent(createSlayzoneDbAdapter(db), tabId, 0, {
    kind: 'turn-init',
    sessionId: 'stale-sid',
    model: 'opus',
    cwd: '/tmp',
    tools: []
  })

  mgr.setTransportDepsForTests({
    whichBinary: async () => '/fake/claude',
    spawn: () => makeFakeChild(),
    broadcastEvent: () => {},
    broadcastExit: () => {},
    broadcastStateChange: () => {}
  })

  const ipc = createMockIpcMain()
  registerChatHandlers(
    ipc as unknown as Parameters<typeof registerChatHandlers>[0],
    createSlayzoneDbAdapter(db),
    localChatOpts(db)
  )

  // Reset on a tab whose session is NOT in the in-memory map (e.g. after app restart
  // before any panel mount). Must not throw; must still clear DB state. Reset is
  // lazy now, so no spawn happens.
  await ipc.invoke('chat:reset', {
    tabId,
    taskId,
    mode,
    cwd: '/tmp',
    providerFlagsOverride: null
  })

  const cfgRow = db.prepare('SELECT provider_config FROM tasks WHERE id = ?').get(taskId) as {
    provider_config: string
  }
  const cfg = JSON.parse(cfgRow.provider_config) as Record<
    string,
    { chatConversationId?: string | null }
  >
  expect(cfg[mode]?.chatConversationId).toBe(null)

  const evCount = db
    .prepare('SELECT COUNT(*) AS c FROM chat_events WHERE tab_id = ?')
    .get(tabId) as { c: number }
  expect(evCount.c).toBe(0)
})

test('chat:getModel falls back to account default (or DEFAULT_CHAT_MODEL=opus) when nothing stored', async () => {
  mgr.__resetForTests()
  mgr.resetTransportDeps()
  const db = await setupDb()
  const taskId = 'task-model-1'
  const mode = 'claude-chat'
  seedTask(db, taskId, null)

  const ipc = createMockIpcMain()
  registerChatHandlers(
    ipc as unknown as Parameters<typeof registerChatHandlers>[0],
    createSlayzoneDbAdapter(db),
    localChatOpts(db)
  )

  // Resolution reads `~/.claude/settings.json` on the host. Result is one of
  // the three concrete aliases — never `'default'`. We assert the union, not
  // a specific value, so the test stays portable across machines.
  const got = (await ipc.invoke('chat:getModel', taskId, mode)) as string
  expect(['opus', 'sonnet', 'haiku'].includes(got)).toBe(true)
})

test('chat:getModel returns stored value', async () => {
  mgr.__resetForTests()
  mgr.resetTransportDeps()
  const db = await setupDb()
  const taskId = 'task-model-2'
  const mode = 'claude-chat'
  seedTask(db, taskId, JSON.stringify({ [mode]: { chatModel: 'opus' } }))

  const ipc = createMockIpcMain()
  registerChatHandlers(
    ipc as unknown as Parameters<typeof registerChatHandlers>[0],
    createSlayzoneDbAdapter(db),
    localChatOpts(db)
  )

  const got = (await ipc.invoke('chat:getModel', taskId, mode)) as string
  expect(got).toBe('opus')
})

test('chat:getModel falls back to account default for unknown / legacy stored value', async () => {
  mgr.__resetForTests()
  mgr.resetTransportDeps()
  const db = await setupDb()
  const taskId = 'task-model-3'
  const mode = 'claude-chat'
  // Includes legacy `'default'` from before the option was removed — must
  // coerce to a concrete model rather than echo back.
  seedTask(db, taskId, JSON.stringify({ [mode]: { chatModel: 'default' } }))

  const ipc = createMockIpcMain()
  registerChatHandlers(
    ipc as unknown as Parameters<typeof registerChatHandlers>[0],
    createSlayzoneDbAdapter(db),
    localChatOpts(db)
  )

  const got = (await ipc.invoke('chat:getModel', taskId, mode)) as string
  expect(['opus', 'sonnet', 'haiku'].includes(got)).toBe(true)
})

test('chat:setModel persists to provider_config + respawns with --model flag', async () => {
  mgr.__resetForTests()
  mgr.resetTransportDeps()
  const db = await setupDb()
  const taskId = 'task-model-4'
  const tabId = 'tab-model-4'
  const mode = 'claude-chat'
  seedTask(db, taskId, null, tabId)

  const spawnArgsLog: string[][] = []
  mgr.setTransportDepsForTests({
    whichBinary: async () => '/fake/claude',
    spawn: (_cmd, args) => {
      spawnArgsLog.push(args)
      // A CLI that refuses `set_model`, so setModel takes its kill + respawn path —
      // on the CLI's answer, and the killed process exits like a real one.
      return makeFakeChild({ refuseControl: ['set_model'], exitOnKill: true })
    },
    broadcastEvent: () => {},
    broadcastExit: () => {},
    broadcastStateChange: () => {}
  })

  const ipc = createMockIpcMain()
  registerChatHandlers(
    ipc as unknown as Parameters<typeof registerChatHandlers>[0],
    createSlayzoneDbAdapter(db),
    localChatOpts(db)
  )

  // Initial eager start — no model stored. We always emit --model now, picking
  // the account default from `~/.claude/settings.json` (or DEFAULT_CHAT_MODEL).
  await ipc.invoke('chat:start', {
    tabId,
    taskId,
    mode,
    cwd: '/tmp',
    providerFlagsOverride: null
  })
  expect(spawnArgsLog.length).toBe(1)
  const firstIdx = spawnArgsLog[0].indexOf('--model')
  expect(firstIdx >= 0).toBe(true)
  expect(['opus', 'sonnet', 'haiku'].includes(spawnArgsLog[0][firstIdx + 1])).toBe(true)

  // setModel → kill+respawn with --model sonnet.
  await ipc.invoke('chat:setModel', {
    tabId,
    taskId,
    mode,
    cwd: '/tmp',
    chatModel: 'sonnet'
  })
  expect(spawnArgsLog.length).toBe(2)
  const second = spawnArgsLog[1]
  const idx = second.indexOf('--model')
  expect(idx >= 0).toBe(true)
  expect(second[idx + 1]).toBe('sonnet')

  // DB persisted.
  const cfgRow = db.prepare('SELECT provider_config FROM tasks WHERE id = ?').get(taskId) as
    | { provider_config: string }
    | undefined
  const cfg = JSON.parse(cfgRow!.provider_config) as Record<string, { chatModel?: string }>
  expect(cfg[mode]?.chatModel).toBe('sonnet')
  // Far under the 30 s control-request timeout: the respawn follows the CLI's answer,
  // never a timer running out (it used to: ~37 s per run, and 120 s+ under load).
}, 15_000)

test('chat:setModel rejects invalid model id', async () => {
  mgr.__resetForTests()
  mgr.resetTransportDeps()
  const db = await setupDb()
  const taskId = 'task-model-5'
  const tabId = 'tab-model-5'
  const mode = 'claude-chat'
  seedTask(db, taskId, null, tabId)

  mgr.setTransportDepsForTests({
    whichBinary: async () => '/fake/claude',
    spawn: () => makeFakeChild(),
    broadcastEvent: () => {},
    broadcastExit: () => {},
    broadcastStateChange: () => {}
  })

  const ipc = createMockIpcMain()
  registerChatHandlers(
    ipc as unknown as Parameters<typeof registerChatHandlers>[0],
    createSlayzoneDbAdapter(db),
    localChatOpts(db)
  )

  let threw = false
  try {
    await ipc.invoke('chat:setModel', {
      tabId,
      taskId,
      mode,
      cwd: '/tmp',
      chatModel: 'gpt-5'
    })
  } catch {
    threw = true
  }
  expect(threw).toBe(true)
})

test('chat:start reads stored chatModel and adds --model on cold spawn', async () => {
  mgr.__resetForTests()
  mgr.resetTransportDeps()
  const db = await setupDb()
  const taskId = 'task-model-6'
  const tabId = 'tab-model-6'
  const mode = 'claude-chat'
  seedTask(db, taskId, JSON.stringify({ [mode]: { chatModel: 'haiku' } }), tabId)

  const spawnArgsLog: string[][] = []
  mgr.setTransportDepsForTests({
    whichBinary: async () => '/fake/claude',
    spawn: (_cmd, args) => {
      spawnArgsLog.push(args)
      return makeFakeChild()
    },
    broadcastEvent: () => {},
    broadcastExit: () => {},
    broadcastStateChange: () => {}
  })

  const ipc = createMockIpcMain()
  registerChatHandlers(
    ipc as unknown as Parameters<typeof registerChatHandlers>[0],
    createSlayzoneDbAdapter(db),
    localChatOpts(db)
  )

  await ipc.invoke('chat:start', {
    tabId,
    taskId,
    mode,
    cwd: '/tmp',
    providerFlagsOverride: null
  })
  expect(spawnArgsLog.length).toBe(1)
  const args = spawnArgsLog[0]
  const idx = args.indexOf('--model')
  expect(idx >= 0).toBe(true)
  expect(args[idx + 1]).toBe('haiku')
})

/** Spawn args of one cold `chat:start` for a seeded task. */
async function coldStartArgs(
  providerConfig: Record<string, unknown>,
  providerFlagsOverride: string | null
): Promise<string[]> {
  mgr.__resetForTests()
  mgr.resetTransportDeps()
  const db = await setupDb()
  const taskId = `task-flags-${Math.random().toString(36).slice(2, 8)}`
  const tabId = `tab-${taskId}`
  seedTask(db, taskId, JSON.stringify({ 'claude-chat': providerConfig }), tabId)
  const spawnArgsLog: string[][] = []
  mgr.setTransportDepsForTests({
    whichBinary: async () => '/fake/claude',
    spawn: (_cmd, args) => {
      spawnArgsLog.push(args)
      return makeFakeChild()
    },
    broadcastEvent: () => {},
    broadcastExit: () => {},
    broadcastStateChange: () => {}
  })
  const ipc = createMockIpcMain()
  registerChatHandlers(
    ipc as unknown as Parameters<typeof registerChatHandlers>[0],
    createSlayzoneDbAdapter(db),
    localChatOpts(db)
  )
  await ipc.invoke('chat:start', {
    tabId,
    taskId,
    mode: 'claude-chat',
    cwd: '/tmp',
    providerFlagsOverride
  })
  expect(spawnArgsLog.length).toBe(1)
  return spawnArgsLog[0]
}

/**
 * Run `fn` as if this process were `uid` with `IS_SANDBOX` as given — the
 * identity the Claude CLI's root guard reads. Defined, not spied: Windows has
 * no `process.getuid`.
 */
async function asProcessIdentity<T>(
  uid: number,
  isSandbox: string | undefined,
  fn: () => Promise<T>
): Promise<T> {
  const ownGetuid = Object.getOwnPropertyDescriptor(process, 'getuid')
  const ownSandbox = process.env.IS_SANDBOX
  Object.defineProperty(process, 'getuid', { value: () => uid, configurable: true })
  if (isSandbox === undefined) delete process.env.IS_SANDBOX
  else process.env.IS_SANDBOX = isSandbox
  try {
    return await fn()
  } finally {
    if (ownGetuid) Object.defineProperty(process, 'getuid', ownGetuid)
    else delete (process as { getuid?: unknown }).getuid
    if (ownSandbox === undefined) delete process.env.IS_SANDBOX
    else process.env.IS_SANDBOX = ownSandbox
  }
}

function flagValue(args: string[], flag: string): string | null {
  const i = args.indexOf(flag)
  return i === -1 ? null : (args[i + 1] ?? null)
}

// N2: task create seeded the mode's default flags (--allow-dangerously-skip-
// permissions) into provider_config, and explicit flags used to win over the
// chat mode — the CLI started in `default` while the pill showed Auto-accept.
test("a task's own flags are extras: the chat mode, model and effort still decide the spawn", async () => {
  const seeded = await asProcessIdentity(501, undefined, () =>
    coldStartArgs({ flags: '--allow-dangerously-skip-permissions', chatModel: 'sonnet' }, null)
  )
  expect(flagValue(seeded, '--permission-mode')).toBe('acceptEdits')
  expect(flagValue(seeded, '--model')).toBe('sonnet')
  // Once: the pills allow bypass (live switch), the task's own copy is dropped.
  expect(seeded.filter((a) => a === '--allow-dangerously-skip-permissions')).toHaveLength(1)

  const override = await asProcessIdentity(501, undefined, () =>
    coldStartArgs(
      { chatMode: 'ask', chatModel: 'sonnet', chatEffort: 'high' },
      '--allow-dangerously-skip-permissions --add-dir ../shared --permission-mode plan --model opus'
    )
  )
  expect(flagValue(override, '--permission-mode')).toBe('default')
  expect(flagValue(override, '--model')).toBe('sonnet')
  expect(flagValue(override, '--effort')).toBe('high')
  expect(flagValue(override, '--add-dir')).toBe('../shared')
  expect(override.filter((a) => a === '--permission-mode')).toHaveLength(1)
  expect(override.filter((a) => a === '--model')).toHaveLength(1)
  expect(override.filter((a) => a === '--allow-dangerously-skip-permissions')).toHaveLength(1)
})

// Release blocker (0.36.4 → main): Claude 2.1.317 exits 1 at startup when
// `--allow-dangerously-skip-permissions` is set under uid 0 without IS_SANDBOX=1,
// so every chat send on a root VPS/container computer failed in every mode.
test('a root computer spawns non-bypass chat without the bypass allow flag', async () => {
  const allow = '--allow-dangerously-skip-permissions'
  for (const chatMode of ['ask', 'plan', 'auto-accept']) {
    const root = await asProcessIdentity(0, undefined, () => coldStartArgs({ chatMode }, null))
    expect(root).not.toContain(allow)
    expect(root).toContain('--permission-mode')
  }
  // A task's own copy of the flag must not sneak it back in.
  const ownFlag = await asProcessIdentity(0, undefined, () =>
    coldStartArgs({ chatMode: 'ask', flags: allow }, null)
  )
  expect(ownFlag).not.toContain(allow)
  // A declared sandbox lifts the CLI's root guard: keep the live bypass switch.
  const sandbox = await asProcessIdentity(0, '1', () => coldStartArgs({ chatMode: 'ask' }, null))
  expect(sandbox.filter((a) => a === allow)).toHaveLength(1)
  // Non-root keeps it too.
  const user = await asProcessIdentity(501, undefined, () =>
    coldStartArgs({ chatMode: 'ask' }, null)
  )
  expect(user.filter((a) => a === allow)).toHaveLength(1)
})

test('chat bypass really bypasses (not just allows it)', async () => {
  const args = await coldStartArgs({ chatMode: 'bypass' }, null)
  expect(flagValue(args, '--permission-mode')).toBe('bypassPermissions')
})

test('chat:hydrate does NOT spawn a subprocess', async () => {
  mgr.__resetForTests()
  mgr.resetTransportDeps()
  const db = await setupDb()
  const taskId = 'task-lazy-1'
  const tabId = 'tab-lazy-1'
  const mode = 'claude-chat'
  seedTask(db, taskId, null, tabId)

  const spawnCount = { n: 0 }
  mgr.setTransportDepsForTests({
    whichBinary: async () => '/fake/claude',
    spawn: () => {
      spawnCount.n++
      return makeFakeChild()
    },
    broadcastEvent: () => {},
    broadcastExit: () => {},
    broadcastStateChange: () => {}
  })

  const ipc = createMockIpcMain()
  registerChatHandlers(
    ipc as unknown as Parameters<typeof registerChatHandlers>[0],
    createSlayzoneDbAdapter(db),
    localChatOpts(db)
  )

  const info = (await ipc.invoke('chat:hydrate', {
    tabId,
    taskId,
    mode,
    cwd: '/tmp',
    providerFlagsOverride: null
  })) as { pid: number | null; ended: boolean }

  // Hydrate returns a skeleton: no live pid, ended is false (skeleton, not exited).
  expect(spawnCount.n).toBe(0)
  expect(info.pid).toBe(null)
})

test('chat:send triggers lazy spawn on a hydrated session', async () => {
  mgr.__resetForTests()
  mgr.resetTransportDeps()
  const db = await setupDb()
  const taskId = 'task-lazy-2'
  const tabId = 'tab-lazy-2'
  const mode = 'claude-chat'
  seedTask(db, taskId, null, tabId)

  const spawnCount = { n: 0 }
  let lastChild: ChildProcess | null = null
  mgr.setTransportDepsForTests({
    whichBinary: async () => '/fake/claude',
    spawn: () => {
      spawnCount.n++
      lastChild = makeFakeChild()
      return lastChild
    },
    broadcastEvent: () => {},
    broadcastExit: () => {},
    broadcastStateChange: () => {}
  })

  const ipc = createMockIpcMain()
  registerChatHandlers(
    ipc as unknown as Parameters<typeof registerChatHandlers>[0],
    createSlayzoneDbAdapter(db),
    localChatOpts(db)
  )

  await ipc.invoke('chat:hydrate', {
    tabId,
    taskId,
    mode,
    cwd: '/tmp',
    providerFlagsOverride: null
  })
  expect(spawnCount.n).toBe(0)

  // Capture the kernel-spawn signal that promotes 'starting' → 'idle'. Fired
  // synchronously by ensureSpawned after wiring handlers; we re-emit here so
  // the spawned-flag check is meaningful (the fake spawn never auto-fires).
  const sent = (await ipc.invoke('chat:send', tabId, {
    id: 'msg-lazy-2',
    content: [{ type: 'text', text: 'hello' }]
  })) as { id: string; state: string }
  // Accepted at once; the outbox starts the agent and writes it when ready.
  expect(sent).toEqual({ id: 'msg-lazy-2', state: 'queued' })
  expect(await eventually(async () => (spawnCount.n === 1 ? true : null))).toBe(true)
})

// The computer runs requests in the order they arrive, but a hydrate first builds its
// options (reads the task's stored config) before the session exists: a send that
// arrived right after it ran first and was refused ("No chat session for tab"), so
// the first message of a chat never reached the agent.
test('chat:send right behind a hydrate still in flight waits for it, then starts the agent', async () => {
  mgr.__resetForTests()
  mgr.resetTransportDeps()
  const db = await setupDb()
  const taskId = 'task-lazy-race'
  const tabId = 'tab-lazy-race'
  seedTask(db, taskId, null, tabId)
  const spawnCount = { n: 0 }
  mgr.setTransportDepsForTests({
    whichBinary: async () => '/fake/claude',
    spawn: () => {
      spawnCount.n++
      return makeFakeChild()
    },
    broadcastEvent: () => {},
    broadcastExit: () => {},
    broadcastStateChange: () => {}
  })
  const ipc = createMockIpcMain()
  registerChatHandlers(
    ipc as unknown as Parameters<typeof registerChatHandlers>[0],
    createSlayzoneDbAdapter(db),
    localChatOpts(db)
  )
  const hydrated = ipc.invoke('chat:hydrate', {
    tabId,
    taskId,
    mode: 'claude-chat',
    cwd: '/tmp',
    providerFlagsOverride: null
  })
  const sent = ipc.invoke('chat:send', tabId, {
    id: 'msg-race',
    content: [{ type: 'text', text: 'hello' }]
  })
  await hydrated
  expect(await sent).toEqual({ id: 'msg-race', state: 'queued' })
  expect(await eventually(async () => (spawnCount.n === 1 ? true : null))).toBe(true)
})

test('chat:send for a tab nobody hydrates is still refused (no session to wait for)', async () => {
  mgr.__resetForTests()
  mgr.resetTransportDeps()
  const db = await setupDb()
  const ipc = createMockIpcMain()
  registerChatHandlers(
    ipc as unknown as Parameters<typeof registerChatHandlers>[0],
    createSlayzoneDbAdapter(db),
    localChatOpts(db)
  )
  await expect(
    ipc.invoke('chat:send', 'tab-nobody', { id: 'm', content: [{ type: 'text', text: 'x' }] })
  ).rejects.toThrow('No chat session for tab tab-nobody')
})

test('chat:hydrate twice is idempotent — only one skeleton, zero spawns', async () => {
  mgr.__resetForTests()
  mgr.resetTransportDeps()
  const db = await setupDb()
  const taskId = 'task-lazy-3'
  const tabId = 'tab-lazy-3'
  const mode = 'claude-chat'
  seedTask(db, taskId, null, tabId)

  const spawnCount = { n: 0 }
  mgr.setTransportDepsForTests({
    whichBinary: async () => '/fake/claude',
    spawn: () => {
      spawnCount.n++
      return makeFakeChild()
    },
    broadcastEvent: () => {},
    broadcastExit: () => {},
    broadcastStateChange: () => {}
  })

  const ipc = createMockIpcMain()
  registerChatHandlers(
    ipc as unknown as Parameters<typeof registerChatHandlers>[0],
    createSlayzoneDbAdapter(db),
    localChatOpts(db)
  )

  await ipc.invoke('chat:hydrate', {
    tabId,
    taskId,
    mode,
    cwd: '/tmp',
    providerFlagsOverride: null
  })
  await ipc.invoke('chat:hydrate', {
    tabId,
    taskId,
    mode,
    cwd: '/tmp',
    providerFlagsOverride: null
  })
  expect(spawnCount.n).toBe(0)
})

test('chat:reset wipes DB and leaves the new session lazy (no spawn)', async () => {
  mgr.__resetForTests()
  mgr.resetTransportDeps()
  const db = await setupDb()
  const taskId = 'task-lazy-4'
  const tabId = 'tab-lazy-4'
  const mode = 'claude-chat'
  seedTask(db, taskId, JSON.stringify({ [mode]: { chatConversationId: 'old-sid' } }), tabId)
  await persistChatEvent(createSlayzoneDbAdapter(db), tabId, 0, {
    kind: 'turn-init',
    sessionId: 'old-sid',
    model: 'opus',
    cwd: '/tmp',
    tools: []
  })

  const spawnCount = { n: 0 }
  mgr.setTransportDepsForTests({
    whichBinary: async () => '/fake/claude',
    spawn: () => {
      spawnCount.n++
      return makeFakeChild()
    },
    broadcastEvent: () => {},
    broadcastExit: () => {},
    broadcastStateChange: () => {}
  })

  const ipc = createMockIpcMain()
  const sessionStore = createFakeTaskSessionStore()
  registerChatHandlers(
    ipc as unknown as Parameters<typeof registerChatHandlers>[0],
    createSlayzoneDbAdapter(db),
    { dataOps: createDbChatDataOps(createSlayzoneDbAdapter(db), sessionStore) }
  )

  await ipc.invoke('chat:reset', {
    tabId,
    taskId,
    mode,
    cwd: '/tmp',
    providerFlagsOverride: null
  })

  // No spawn on reset.
  expect(spawnCount.n).toBe(0)
  // Persisted history wiped.
  const ev = db.prepare('SELECT COUNT(*) AS c FROM chat_events WHERE tab_id = ?').get(tabId) as {
    c: number
  }
  expect(ev.c).toBe(0)
  // Conversation id cleared.
  const cfgRow = db.prepare('SELECT provider_config FROM tasks WHERE id = ?').get(taskId) as {
    provider_config: string
  }
  const cfg = JSON.parse(cfgRow.provider_config) as Record<
    string,
    { chatConversationId?: string | null }
  >
  expect(cfg[mode]?.chatConversationId).toBe(null)
  expect(sessionStore.calls).toContainEqual(
    expect.objectContaining({
      method: 'recordConversation',
      args: {
        taskId,
        tabId,
        mode,
        conversationId: null,
        origin: 'manual-reset',
        legacyJsonField: 'chatConversationId'
      }
    })
  )
})

test('chat:setMode pre-spawn persists DB without spawning', async () => {
  mgr.__resetForTests()
  mgr.resetTransportDeps()
  const db = await setupDb()
  const taskId = 'task-lazy-5'
  const tabId = 'tab-lazy-5'
  const mode = 'claude-chat'
  seedTask(db, taskId, null, tabId)

  const spawnCount = { n: 0 }
  mgr.setTransportDepsForTests({
    whichBinary: async () => '/fake/claude',
    spawn: () => {
      spawnCount.n++
      return makeFakeChild()
    },
    broadcastEvent: () => {},
    broadcastExit: () => {},
    broadcastStateChange: () => {}
  })

  const ipc = createMockIpcMain()
  registerChatHandlers(
    ipc as unknown as Parameters<typeof registerChatHandlers>[0],
    createSlayzoneDbAdapter(db),
    localChatOpts(db)
  )

  // Hydrate skeleton.
  await ipc.invoke('chat:hydrate', {
    tabId,
    taskId,
    mode,
    cwd: '/tmp',
    providerFlagsOverride: null
  })
  expect(spawnCount.n).toBe(0)

  // setMode on a not-spawned skeleton: DB write only, no respawn.
  await ipc.invoke('chat:setMode', {
    tabId,
    taskId,
    mode,
    cwd: '/tmp',
    chatMode: 'plan'
  })
  expect(spawnCount.n).toBe(0)

  const cfgRow = db.prepare('SELECT provider_config FROM tasks WHERE id = ?').get(taskId) as {
    provider_config: string
  }
  const cfg = JSON.parse(cfgRow.provider_config) as Record<string, { chatMode?: string }>
  expect(cfg[mode]?.chatMode).toBe('plan')
})

/** Poll until `read()` returns a non-null value (persistEvent side effects are fire-and-forget). */
async function eventually<T>(read: () => Promise<T | null>, timeoutMs = 2000): Promise<T | null> {
  const deadline = Date.now() + timeoutMs
  for (;;) {
    const v = await read()
    if (v !== null || Date.now() > deadline) return v
    await new Promise((r) => setTimeout(r, 10))
  }
}

test('a turn-init slash command list is stored for the project and served before the next spawn', async () => {
  mgr.__resetForTests()
  mgr.resetTransportDeps()
  const db = await setupDb()
  seedTask(db, 'task-cli-1', null, 'tab-cli-1')
  // Second task of the same project, no session of its own yet.
  db.prepare(
    "INSERT INTO tasks (id, project_id, title, provider_config) VALUES ('task-cli-2', 'proj-1', 'T2', '{}')"
  ).run()

  const child = makeFakeChild()
  mgr.setTransportDepsForTests({
    whichBinary: async () => '/fake/claude',
    spawn: () => child,
    broadcastEvent: () => {},
    broadcastExit: () => {},
    broadcastStateChange: () => {}
  })
  const ops = createChatOps(localChatOpts(db))
  const opts = { tabId: 'tab-cli-1', taskId: 'task-cli-1', mode: 'claude-chat', cwd: '/tmp' }
  expect(await ops.getCliSnapshot('task-cli-2', 'claude-chat')).toBeNull()

  const info = await ops.start({ ...opts, providerFlagsOverride: null })
  ;(child as unknown as EventEmitter).emit('spawn')
  ;(child.stdout as PassThrough).write(
    JSON.stringify({
      type: 'system',
      subtype: 'init',
      session_id: info.sessionId,
      model: 'opus',
      cwd: '/tmp',
      tools: [],
      slash_commands: ['compact', 'context', 'doctor'],
      terminal_slash_commands: ['doctor'],
      skills: [],
      claude_code_version: '2.1.312'
    }) + '\n'
  )

  expect(await eventually(() => ops.getCliSnapshot('task-cli-2', 'claude-chat'))).toEqual({
    slashCommands: ['compact', 'context', 'doctor'],
    terminalSlashCommands: ['doctor'],
    skills: [],
    cliVersion: '2.1.312'
  })
})

test('onChatEvent receives the task, mode and conversation of the event', async () => {
  mgr.__resetForTests()
  mgr.resetTransportDeps()
  const db = await setupDb()
  seedTask(db, 'task-ctx-1', null, 'tab-ctx-1')
  const child = makeFakeChild()
  mgr.setTransportDepsForTests({
    whichBinary: async () => '/fake/claude',
    spawn: () => child,
    broadcastEvent: () => {},
    broadcastExit: () => {},
    broadcastStateChange: () => {}
  })
  const seen: Array<{ kind: string; ctx: unknown }> = []
  const ops = createChatOps({
    ...localChatOpts(db),
    onChatEvent: (_tabId, event, ctx) => {
      seen.push({ kind: event.kind, ctx })
    }
  })
  const info = await ops.start({
    tabId: 'tab-ctx-1',
    taskId: 'task-ctx-1',
    mode: 'claude-chat',
    cwd: '/tmp',
    providerFlagsOverride: null
  })
  ;(child as unknown as EventEmitter).emit('spawn')
  await ops.send('tab-ctx-1', { id: 'msg-ctx-1', content: [{ type: 'text', text: 'hello there' }] })
  const sent = seen.find((s) => s.kind === 'user-message')
  expect(sent?.ctx).toEqual({
    taskId: 'task-ctx-1',
    mode: 'claude-chat',
    conversationId: info.sessionId
  })
})

test('a mode switch the CLI reports mid-session (plan approval) reaches the session and the stored mode', async () => {
  mgr.__resetForTests()
  mgr.resetTransportDeps()
  const db = await setupDb()
  seedTask(db, 'task-mode-1', JSON.stringify({ 'claude-chat': { chatMode: 'plan' } }), 'tab-mode-1')
  const child = makeFakeChild()
  mgr.setTransportDepsForTests({
    whichBinary: async () => '/fake/claude',
    spawn: () => child,
    broadcastEvent: () => {},
    broadcastExit: () => {},
    broadcastStateChange: () => {}
  })
  const ops = createChatOps(localChatOpts(db))
  const opts = { tabId: 'tab-mode-1', taskId: 'task-mode-1', mode: 'claude-chat', cwd: '/tmp' }
  const info = await ops.start({ ...opts, providerFlagsOverride: null })
  ;(child as unknown as EventEmitter).emit('spawn')
  const stdout = child.stdout as PassThrough
  stdout.write(
    JSON.stringify({
      type: 'system',
      subtype: 'init',
      session_id: info.sessionId,
      permissionMode: 'plan'
    }) + '\n'
  )
  // Approving the plan with "Yes, and use auto mode" flips the CLI's mode.
  stdout.write(
    JSON.stringify({
      type: 'system',
      subtype: 'status',
      status: null,
      permissionMode: 'acceptEdits'
    }) + '\n'
  )
  expect(
    await eventually(async () =>
      (await ops.getMode('task-mode-1', 'claude-chat')) === 'auto-accept' ? true : null
    )
  ).toBe(true)
  expect((await ops.getInfo('tab-mode-1'))?.chatMode).toBe('auto-accept')
})

// Codex chat: a task that never picked a mode reports the user's Codex default
// (Settings → Providers), not the old boot backfill's 'bypass' tag.
test('user default chat mode applies to Codex chat tasks without a stored mode', async () => {
  const db = await setupDb()
  db.prepare(
    "INSERT INTO settings (key, value) VALUES ('chat_default_mode:codex-chat', 'full-access')"
  ).run()
  seedTask(db, 'task-cx-1', JSON.stringify({ 'codex-chat': { flags: '' } }))
  seedTask(db, 'task-cx-2', JSON.stringify({ 'codex-chat': { chatMode: 'approval-required' } }))
  const ops = createChatOps(localChatOpts(db))
  expect(await ops.getMode('task-cx-1', 'codex-chat')).toBe('full-access')
  expect(await ops.getMode('task-cx-2', 'codex-chat')).toBe('approval-required')
})

// Settings → Providers → default permission mode: a task that never picked a
// mode starts (and reports) in the user's default; one that picked keeps its own.
test('user default chat mode applies to tasks without a stored mode', async () => {
  mgr.__resetForTests()
  mgr.resetTransportDeps()
  const db = await setupDb()
  db.prepare(
    "INSERT INTO settings (key, value) VALUES ('chat_default_mode:claude-chat', 'bypass')"
  ).run()
  seedTask(db, 'task-def-1', null, 'tab-def-1')
  seedTask(db, 'task-def-2', JSON.stringify({ 'claude-chat': { chatMode: 'plan' } }), 'tab-def-2')
  const spawnArgsLog: string[][] = []
  mgr.setTransportDepsForTests({
    whichBinary: async () => '/fake/claude',
    spawn: (_cmd, args) => {
      spawnArgsLog.push(args)
      return makeFakeChild()
    },
    broadcastEvent: () => {},
    broadcastExit: () => {},
    broadcastStateChange: () => {}
  })
  const ipc = createMockIpcMain()
  registerChatHandlers(
    ipc as unknown as Parameters<typeof registerChatHandlers>[0],
    createSlayzoneDbAdapter(db),
    localChatOpts(db)
  )
  const ops = createChatOps(localChatOpts(db))
  expect(await ops.getMode('task-def-1', 'claude-chat')).toBe('bypass')
  expect(await ops.getMode('task-def-2', 'claude-chat')).toBe('plan')
  await ipc.invoke('chat:start', {
    tabId: 'tab-def-1',
    taskId: 'task-def-1',
    mode: 'claude-chat',
    cwd: '/tmp',
    providerFlagsOverride: null
  })
  const args = spawnArgsLog[0]
  expect(args[args.indexOf('--permission-mode') + 1]).toBe('bypassPermissions')
})

// Model/effort pickers → "Set default": a task that never picked one starts
// (and reports) in the user's default; one that picked keeps its own.
test('user default chat model + effort apply to tasks without stored values', async () => {
  mgr.__resetForTests()
  mgr.resetTransportDeps()
  const db = await setupDb()
  db.prepare(
    "INSERT INTO settings (key, value) VALUES ('chat_default_model:claude-chat', 'haiku'), ('chat_default_effort:claude-chat', 'low')"
  ).run()
  seedTask(db, 'task-dm-1', null, 'tab-dm-1')
  seedTask(
    db,
    'task-dm-2',
    JSON.stringify({ 'claude-chat': { chatModel: 'sonnet', chatEffort: 'max' } }),
    'tab-dm-2'
  )
  const spawnArgsLog: string[][] = []
  mgr.setTransportDepsForTests({
    whichBinary: async () => '/fake/claude',
    spawn: (_cmd, args) => {
      spawnArgsLog.push(args)
      return makeFakeChild()
    },
    broadcastEvent: () => {},
    broadcastExit: () => {},
    broadcastStateChange: () => {}
  })
  const ipc = createMockIpcMain()
  registerChatHandlers(
    ipc as unknown as Parameters<typeof registerChatHandlers>[0],
    createSlayzoneDbAdapter(db),
    localChatOpts(db)
  )
  const ops = createChatOps(localChatOpts(db))
  expect(await ops.getModel('task-dm-1', 'claude-chat')).toBe('haiku')
  expect(await ops.getEffort('task-dm-1', 'claude-chat')).toBe('low')
  expect(await ops.getModel('task-dm-2', 'claude-chat')).toBe('sonnet')
  expect(await ops.getEffort('task-dm-2', 'claude-chat')).toBe('max')
  await ipc.invoke('chat:start', {
    tabId: 'tab-dm-1',
    taskId: 'task-dm-1',
    mode: 'claude-chat',
    cwd: '/tmp',
    providerFlagsOverride: null
  })
  const args = spawnArgsLog[0]
  expect(args[args.indexOf('--model') + 1]).toBe('haiku')
  expect(args[args.indexOf('--effort') + 1]).toBe('low')
})

// ---- chat A: live effort (3.11) ----

async function liveEffortSetup(answer: 'success' | 'error') {
  mgr.__resetForTests()
  mgr.resetTransportDeps()
  const db = await setupDb()
  const taskId = `task-effort-${answer}`
  const tabId = `tab-effort-${answer}`
  seedTask(db, taskId, null, tabId)
  const spawns: Array<{ args: string[]; child: FakeChild }> = []
  mgr.setTransportDepsForTests({
    whichBinary: async () => '/fake/claude',
    spawn: (_cmd, args) => {
      const child = fakeChild({ exitOnKill: true })
      if (answer === 'error') child.answer('apply_flag_settings', () => ({ error: 'refused' }))
      else child.answer('apply_flag_settings', () => ({ success: undefined }))
      spawns.push({ args, child })
      setImmediate(() => child.emitter.emit('spawn'))
      return child.child
    },
    broadcastEvent: () => {},
    broadcastExit: () => {},
    broadcastStateChange: () => {}
  })
  const ipc = createMockIpcMain()
  registerChatHandlers(
    ipc as unknown as Parameters<typeof registerChatHandlers>[0],
    createSlayzoneDbAdapter(db),
    localChatOpts(db)
  )
  const o = { tabId, taskId, mode: 'claude-chat', cwd: '/tmp', providerFlagsOverride: null }
  await ipc.invoke('chat:start', o)
  await until(() => mgr.getSessionTerminalState(tabId) === 'idle')
  const storedEffort = () => {
    const row = db.prepare('SELECT provider_config FROM tasks WHERE id = ?').get(taskId) as {
      provider_config: string
    }
    return (JSON.parse(row.provider_config) as Record<string, { chatEffort?: string }>)[
      'claude-chat'
    ]?.chatEffort
  }
  return { ipc, o, spawns, storedEffort }
}

test('chat:setEffort on a live Claude process applies it live (apply_flag_settings), no respawn', async () => {
  const { ipc, o, spawns, storedEffort } = await liveEffortSetup('success')
  const info = (await ipc.invoke('chat:setEffort', { ...o, chatEffort: 'high' })) as {
    chatEffort: string
  }
  expect(spawns).toHaveLength(1)
  expect(spawns[0].child.controlRequests('apply_flag_settings')).toEqual([
    { subtype: 'apply_flag_settings', settings: { effortLevel: 'high' } }
  ])
  expect(info.chatEffort).toBe('high')
  expect(storedEffort()).toBe('high')
})

test('chat:setEffort falls back to a respawn with --effort when the CLI refuses the live change', async () => {
  const { ipc, o, spawns, storedEffort } = await liveEffortSetup('error')
  await ipc.invoke('chat:setEffort', { ...o, chatEffort: 'low' })
  expect(spawns).toHaveLength(2)
  const args = spawns[1].args
  expect(args[args.indexOf('--effort') + 1]).toBe('low')
  expect(storedEffort()).toBe('low')
})

// ---- live settings mid-turn: a refused change must not cut the turn ----

async function midTurnSetup(refuse: string, opts: { parkOnPrompt?: boolean } = {}) {
  mgr.__resetForTests()
  mgr.resetTransportDeps()
  const db = await setupDb()
  const taskId = `task-midturn-${refuse}-${opts.parkOnPrompt ? 'parked' : 'live'}`
  const tabId = `tab-${taskId}`
  seedTask(db, taskId, null, tabId)
  const spawns: Array<{ args: string[]; child: FakeChild }> = []
  mgr.setTransportDepsForTests({
    whichBinary: async () => '/fake/claude',
    spawn: (_cmd, args) => {
      const child = fakeChild({ exitOnKill: true })
      child.answer(refuse, () => ({ error: 'refused' }))
      spawns.push({ args, child })
      setImmediate(() => child.emitter.emit('spawn'))
      return child.child
    },
    broadcastEvent: () => {},
    broadcastExit: () => {},
    broadcastStateChange: () => {}
  })
  const ipc = createMockIpcMain()
  registerChatHandlers(
    ipc as unknown as Parameters<typeof registerChatHandlers>[0],
    createSlayzoneDbAdapter(db),
    localChatOpts(db)
  )
  const o = { tabId, taskId, mode: 'claude-chat', cwd: '/tmp', providerFlagsOverride: null }
  await ipc.invoke('chat:start', o)
  await until(() => mgr.getSessionTerminalState(tabId) === 'idle')
  await ipc.invoke('chat:send', tabId, {
    id: 'msg-midturn',
    content: [{ type: 'text', text: 'work' }]
  })
  await until(() => mgr.getSessionTerminalState(tabId) === 'running')
  if (opts.parkOnPrompt) {
    // The turn waits on a permission card: the transport reads it as `idle`,
    // yet the turn is still open and a respawn would kill it.
    emitLine(spawns[0].child, {
      type: 'control_request',
      request_id: 'cu_midturn',
      request: {
        subtype: 'can_use_tool',
        tool_name: 'Bash',
        tool_use_id: 'tu_midturn',
        input: { command: 'ls' }
      }
    })
    await until(() => mgr.isSessionAwaitingUserInput(tabId))
  }
  const stored = () => {
    const row = db.prepare('SELECT provider_config FROM tasks WHERE id = ?').get(taskId) as {
      provider_config: string | null
    }
    return (JSON.parse(row.provider_config ?? '{}') as Record<string, Record<string, unknown>>)[
      'claude-chat'
    ]
  }
  return { ipc, o, spawns, stored, tabId }
}

test('mid-turn: a refused live mode change rejects and keeps the running process', async () => {
  const { ipc, o, spawns, stored, tabId } = await midTurnSetup('set_permission_mode')
  await expect(ipc.invoke('chat:setMode', { ...o, chatMode: 'plan' })).rejects.toThrow()
  expect(spawns).toHaveLength(1)
  expect(spawns[0].child.kills).toEqual([])
  expect(stored()?.chatMode).not.toBe('plan')
  expect(mgr.getSessionTerminalState(tabId)).toBe('running')
})

test('mid-turn: a refused live model change rejects and keeps the running process', async () => {
  const { ipc, o, spawns, stored, tabId } = await midTurnSetup('set_model')
  await expect(ipc.invoke('chat:setModel', { ...o, chatModel: 'sonnet' })).rejects.toThrow()
  expect(spawns).toHaveLength(1)
  expect(spawns[0].child.kills).toEqual([])
  expect(stored()?.chatModel).not.toBe('sonnet')
  expect(mgr.getSessionTerminalState(tabId)).toBe('running')
})

test('mid-turn: a refused live effort change rejects and keeps the running process', async () => {
  const { ipc, o, spawns, stored, tabId } = await midTurnSetup('apply_flag_settings')
  await expect(ipc.invoke('chat:setEffort', { ...o, chatEffort: 'low' })).rejects.toThrow()
  expect(spawns).toHaveLength(1)
  expect(spawns[0].child.kills).toEqual([])
  expect(stored()?.chatEffort).not.toBe('low')
  expect(mgr.getSessionTerminalState(tabId)).toBe('running')
})

test('mid-turn: a turn parked on a prompt keeps its process when a live change is refused', async () => {
  const { ipc, o, spawns, stored, tabId } = await midTurnSetup('set_model', { parkOnPrompt: true })
  await expect(ipc.invoke('chat:setModel', { ...o, chatModel: 'sonnet' })).rejects.toThrow()
  expect(spawns).toHaveLength(1)
  expect(spawns[0].child.kills).toEqual([])
  expect(stored()?.chatModel).not.toBe('sonnet')
  expect(mgr.isSessionAwaitingUserInput(tabId)).toBe(true)
})

test('mid-turn: an accepted live model change applies without a respawn', async () => {
  const { ipc, o, spawns, stored } = await midTurnSetup('none')
  const info = (await ipc.invoke('chat:setModel', { ...o, chatModel: 'sonnet' })) as {
    chatModel: string
  }
  expect(spawns).toHaveLength(1)
  expect(spawns[0].child.controlRequests('set_model')).toEqual([
    { subtype: 'set_model', model: 'sonnet' }
  ])
  expect(info.chatModel).toBe('sonnet')
  expect(stored()?.chatModel).toBe('sonnet')
})

// ---- chat A: switching conversations (Sessions picker, plan 3.6) ----

const PICKED = '22222222-3333-4444-8555-666666666666'

async function switchSetup(
  opts: {
    honored?: boolean
    current?: Record<string, string>
    reader?: Parameters<typeof setClaudeSessionReader>[0]
  } = {}
) {
  mgr.__resetForTests()
  mgr.resetTransportDeps()
  const db = await setupDb()
  const taskId = `task-switch-${Math.random().toString(36).slice(2)}`
  const tabId = `tab-${taskId}`
  seedTask(db, taskId, null, tabId)
  const spawns: string[][] = []
  mgr.setTransportDepsForTests({
    whichBinary: async () => '/fake/claude',
    spawn: (_cmd, args) => {
      spawns.push(args)
      const child = fakeChild({ exitOnKill: true })
      setImmediate(() => child.emitter.emit('spawn'))
      return child.child
    },
    broadcastEvent: () => {},
    broadcastExit: () => {},
    broadcastStateChange: () => {}
  })
  const store = createFakeTaskSessionStore({ honored: opts.honored ?? true, current: opts.current })
  const ops = createChatOps({ dataOps: createDbChatDataOps(createSlayzoneDbAdapter(db), store) })
  setClaudeSessionReader(
    opts.reader ??
      (async () => ({
        found: true,
        omitted: 0,
        records: [
          { type: 'user', uuid: 'h1', message: { role: 'user', content: 'picked conversation' } },
          {
            type: 'assistant',
            uuid: 'h2',
            message: {
              id: 'msg_h2',
              role: 'assistant',
              content: [{ type: 'text', text: 'its answer' }]
            }
          }
        ]
      }))
  )
  const o = { tabId, taskId, mode: 'claude-chat', cwd: '/tmp', providerFlagsOverride: null }
  await ops.start(o)
  await until(() => mgr.getSessionTerminalState(tabId) === 'idle')
  const kinds = () =>
    (
      db
        .prepare('SELECT event FROM chat_events WHERE tab_id = ? ORDER BY seq')
        .all(tabId) as Array<{ event: string }>
    ).map((r) => JSON.parse(r.event) as { kind: string; [k: string]: unknown })
  return { ops, o, spawns, store, kinds, tabId }
}

test('chat.switchConversation resumes the picked conversation, with its history; same mode = user-selected', async () => {
  const { ops, o, spawns, store, kinds } = await switchSetup()
  await ops.switchConversation({ ...o, conversationId: PICKED, sourceMode: 'claude-chat' })
  expect(spawns).toHaveLength(2)
  expect(spawns[1][spawns[1].indexOf('--resume') + 1]).toBe(PICKED)
  expect(store.calls.find((c) => c.method === 'recordConversation')?.args).toMatchObject({
    conversationId: PICKED,
    mode: 'claude-chat',
    origin: 'user-selected',
    legacyJsonField: 'chatConversationId'
  })
  await until(() => kinds().some((e) => e.kind === 'assistant-text'))
  const events = kinds()
  const at = events.findIndex((e) => e.kind === 'conversation-branch')
  expect(events[at]).toMatchObject({
    reason: 'switched',
    conversationId: PICKED,
    source: 'sessions',
    title: 'picked conversation'
  })
  expect(events[at + 1]).toMatchObject({ kind: 'user-message', id: 'h1', history: true })
  setClaudeSessionReader(null)
})

test('picking a terminal conversation is a hand-off: checked against the terminal agent, recorded as handoff', async () => {
  const { ops, o, store } = await switchSetup()
  await ops.switchConversation({ ...o, conversationId: PICKED, sourceMode: 'claude-code' })
  expect(store.calls.find((c) => c.method === 'isHonoredConversation')?.args).toMatchObject({
    mode: 'claude-code',
    conversationId: PICKED
  })
  expect(store.calls.find((c) => c.method === 'recordConversation')?.args).toMatchObject({
    mode: 'claude-chat',
    origin: 'handoff'
  })
  setClaudeSessionReader(null)
})

test('a conversation this task never ran is refused, nothing switches', async () => {
  const { ops, o, spawns } = await switchSetup({ honored: false })
  await expect(
    ops.switchConversation({ ...o, conversationId: PICKED, sourceMode: 'claude-chat' })
  ).rejects.toThrow(/not a conversation of this task/i)
  expect(spawns).toHaveLength(1)
  setClaudeSessionReader(null)
})

test('history that cannot be read: the switch still happens, and the chat says so', async () => {
  const { ops, o, spawns, kinds } = await switchSetup({
    reader: async () => {
      throw new Error('unimplemented on this computer')
    }
  })
  await ops.switchConversation({ ...o, conversationId: PICKED, sourceMode: 'claude-chat' })
  expect(spawns).toHaveLength(2)
  // Events are saved asynchronously (as the other switch tests wait for theirs).
  await until(() => kinds().some((e) => e.kind === 'notice'))
  expect(kinds().find((e) => e.kind === 'notice')).toMatchObject({ code: 'history-unavailable' })
  setClaudeSessionReader(null)
})

test('chat.fork is refused for a chat mode without forks, and nothing respawns', async () => {
  const { ops, o, spawns } = await switchSetup()
  // Every chat mode forks now (Codex since X1): a mode with no capabilities stands in.
  await expect(ops.fork({ ...o, mode: 'no-such-chat', messageId: 'm1' })).rejects.toThrow(/fork/i)
  expect(spawns).toHaveLength(1)
  setClaudeSessionReader(null)
})

test('chat.fork of a message the conversation does not hold is refused', async () => {
  const { ops, o, spawns } = await switchSetup()
  await expect(ops.fork({ ...o, messageId: 'nope' })).rejects.toThrow(/not in the conversation/)
  expect(spawns).toHaveLength(1)
  setClaudeSessionReader(null)
})

// ---- chat A, plan 3.10: the chat ↔ terminal hand-off ----

/** A terminal side that runs `conversationId` until released (records the order of things). */
function fakeTerminal(conversationId: string, order: string[]): { live: () => boolean } {
  let live = true
  registerConversationHolder('terminal', {
    isLive: (_taskId, conv) => live && conv === conversationId,
    release: async (taskId, conv) => {
      order.push(`release ${taskId === '' ? '?' : 'task'} ${conv}`)
      live = false
    }
  })
  return { live: () => live }
}

afterEach(() => {
  registerConversationHolder('terminal', { isLive: () => false, release: async () => {} })
})

test('continue in terminal: the chat process stops and is gone, then the terminal is told the conversation', async () => {
  const { ops, o, store, tabId } = await switchSetup()
  await ops.switchConversation({ ...o, conversationId: PICKED, sourceMode: 'claude-chat' })
  const result = await ops.continueInTerminal(o)
  expect(result).toEqual({ conversationId: PICKED })
  expect(mgr.getSessionInfo(tabId)).toBeNull()
  expect(store.calls.filter((c) => c.method === 'recordConversation').at(-1)?.args).toMatchObject({
    mode: 'claude-code',
    conversationId: PICKED,
    origin: 'handoff'
  })
  setClaudeSessionReader(null)
})

test('continue in chat: the terminal is released first, then the chat shows its history and resumes it', async () => {
  const order: string[] = []
  const { ops, o, spawns, store, kinds } = await switchSetup({ current: { 'claude-code': PICKED } })
  fakeTerminal(PICKED, order)
  const info = await ops.continueInChat(o)
  expect(info.sessionId).toBe(PICKED)
  expect(order).toEqual([`release task ${PICKED}`])
  expect(store.calls.filter((c) => c.method === 'recordConversation').at(-1)?.args).toMatchObject({
    mode: 'claude-chat',
    conversationId: PICKED,
    origin: 'handoff',
    legacyJsonField: 'chatConversationId'
  })
  expect(spawns.at(-1)?.[spawns.at(-1)!.indexOf('--resume') + 1]).toBe(PICKED)
  await until(() => kinds().some((e) => e.kind === 'assistant-text'))
  expect(kinds().find((e) => e.kind === 'conversation-branch')).toMatchObject({
    reason: 'switched',
    source: 'terminal'
  })
  setClaudeSessionReader(null)
})

test('a chat never resumes a conversation the terminal runs: it says so; "continue here" releases the terminal and starts', async () => {
  const order: string[] = []
  const { ops, o, spawns, kinds } = await switchSetup()
  await ops.switchConversation({ ...o, conversationId: PICKED, sourceMode: 'claude-chat' })
  mgr.kill(o.tabId)
  await until(() => mgr.getSessionInfo(o.tabId)?.ended === true)
  const before = spawns.length
  fakeTerminal(PICKED, order)
  await expect(ops.start(o)).rejects.toThrow(/running in the terminal/)
  expect(spawns).toHaveLength(before)
  expect(
    kinds()
      .filter((e) => e.kind === 'error')
      .at(-1)
  ).toMatchObject({
    detail: { code: 'conversation-in-use' }
  })

  await ops.takeOver(o)
  expect(order).toEqual([`release task ${PICKED}`])
  expect(spawns).toHaveLength(before + 1)
  expect(spawns.at(-1)?.[spawns.at(-1)!.indexOf('--resume') + 1]).toBe(PICKED)
  setClaudeSessionReader(null)
})

test('picking a terminal session in the chat releases the terminal running it first', async () => {
  const order: string[] = []
  const { ops, o } = await switchSetup()
  fakeTerminal(PICKED, order)
  await ops.switchConversation({ ...o, conversationId: PICKED, sourceMode: 'claude-code' })
  expect(order).toEqual([`release task ${PICKED}`])
  setClaudeSessionReader(null)
})

test('chat ops use their injected transport without replacing another hub runtime', async () => {
  const db = await setupDb()
  seedTask(db, 'isolated-task', '{}', 'isolated-tab')
  const a = mgr.createChatTransport(),
    b = mgr.createChatTransport()
  const oa = createChatOps({ ...localChatOpts(db), transport: a })
  const ob = createChatOps({ ...localChatOpts(db), transport: b })
  const opts = { taskId: 'isolated-task', tabId: 'isolated-tab', mode: 'claude-chat', cwd: '/tmp' }
  try {
    await oa.hydrate(opts)
    expect(a.getSessionInfo(opts.tabId)).not.toBeNull()
    expect(b.getSessionInfo(opts.tabId)).toBeNull()
    await ob.hydrate(opts)
    await oa.remove(opts.tabId)
    expect(a.getSessionInfo(opts.tabId)).toBeNull()
    expect(b.getSessionInfo(opts.tabId)).not.toBeNull()
  } finally {
    await a.removeSession('isolated-tab')
    await b.removeSession('isolated-tab')
    a.__resetForTests()
    b.__resetForTests()
    db.close()
  }
})
