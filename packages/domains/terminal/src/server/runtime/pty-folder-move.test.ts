/**
 * A terminal agent's folder move (its task's worktree linked or unlinked): the
 * pane asks `requestPtyMove` with the task's folder, and the move waits while
 * anything runs that a restart would kill — the turn, a question to the user,
 * background jobs, background sub-agents. Once all of it ended, `move-ready`
 * fires and the pane restarts the agent there.
 *
 * Fake pty + stub db — nothing spawns.
 *
 * Run with:
 *   ELECTRON_RUN_AS_NODE=1 ./node_modules/.bin/electron node_modules/vitest/vitest.mjs run \
 *     --config packages/shared/test-utils/vitest.harness.config.ts \
 *     packages/domains/terminal/src/server/runtime/pty-folder-move.test.ts
 */
import { afterEach, expect, test } from 'vitest'
import type { PtySessionWindow } from '../pty-host'
import type { SlayzoneDb } from '@slayzone/platform'
import {
  createPty,
  getState,
  killPty,
  ptyEvents,
  requestPtyMove,
  setDatabase,
  setSessionAwaitingInput,
  setSessionBackgroundJobs,
  transitionStateFromHook
} from './pty-manager'
import { setPtyBackend, type PtyBackend } from './pty-backend'
import { createFakeTaskSessionStore } from './fake-task-session-store'

const fakeWin = {
  isDestroyed: () => false,
  webContents: { send: () => {}, getURL: () => 'https://app' }
} as unknown as PtySessionWindow

const stubDb = {
  get: async () => ({ project_id: 'proj-1' }),
  all: async () => [],
  run: async () => ({ changes: 0, lastInsertRowid: 0 }),
  batchTxn: async (ops: unknown[]) => ops.map(() => undefined)
} as unknown as SlayzoneDb
setDatabase(stubDb, createFakeTaskSessionStore())

function makeFakePty(): unknown {
  const exitCbs: Array<(e: { exitCode: number }) => void> = []
  return {
    pid: 4242,
    process: 'zsh',
    onData: (cb: (d: string) => void) => {
      queueMicrotask(() => cb('ready\r\n'))
      return { dispose() {} }
    },
    onExit: (cb: (e: { exitCode: number }) => void) => {
      exitCbs.push(cb)
      return { dispose() {} }
    },
    write: () => {},
    resize: () => {},
    kill: () => {
      for (const cb of exitCbs) cb({ exitCode: 0 })
    }
  }
}
setPtyBackend({
  spawn() {
    throw new Error('test sessions are adopted, never cold-spawned')
  },
  async adopt() {
    return makeFakePty() as never
  }
} as unknown as PtyBackend)

const until = async (cond: () => boolean, what: string): Promise<void> => {
  const deadline = Date.now() + 3000
  while (!cond()) {
    if (Date.now() > deadline) throw new Error(`timed out waiting for ${what}`)
    await new Promise((r) => setTimeout(r, 5))
  }
}

const OLD = '/repo'
const NEW = '/worktrees/feature'

/** A main-tab claude session started in OLD, in `state`. */
async function startAgent(taskId: string, state: 'idle' | 'running'): Promise<string> {
  const sid = `${taskId}:${taskId}`
  const res = await createPty({
    win: fakeWin,
    sessionId: sid,
    cwd: OLD,
    mode: 'claude-code' as never,
    type: 'claude-code',
    conversationId: `conv-${taskId}`,
    initialCommand: 'agent {flags}',
    adoptPty: { warmId: `warm-${taskId}`, computerId: 'computer-1' }
  })
  expect(res.success, `createPty failed: ${res.error}`).toBe(true)
  transitionStateFromHook(sid, state, 'test')
  await until(() => getState(sid) === state, `${sid} → ${state}`)
  return sid
}

function recordReady(): string[] {
  const ready: string[] = []
  ptyEvents.on('move-ready', (sid, to) => ready.push(`${sid}→${to}`))
  return ready
}

const started: string[] = []
async function agent(taskId: string, state: 'idle' | 'running'): Promise<string> {
  const sid = await startAgent(taskId, state)
  started.push(sid)
  return sid
}

afterEach(async () => {
  ptyEvents.removeAllListeners('move-ready')
  for (const sid of started.splice(0)) killPty(sid)
  await new Promise((r) => setTimeout(r, 250))
})

test('no session, or the same folder: nothing to move', async () => {
  expect(requestPtyMove('nope:nope', NEW)).toEqual({ status: 'none' })
  const sid = await agent('same', 'idle')
  expect(requestPtyMove(sid, OLD)).toEqual({ status: 'none' })
  expect(requestPtyMove(sid, `${OLD}/`)).toEqual({ status: 'none' })
})

test('a quiet agent moves at once', async () => {
  const sid = await agent('quiet', 'idle')
  expect(requestPtyMove(sid, NEW)).toEqual({ status: 'ready', from: OLD, to: NEW })
})

test('a running turn: the move waits, then is ready once the turn ends', async () => {
  const ready = recordReady()
  const sid = await agent('turn', 'running')
  expect(requestPtyMove(sid, NEW)).toEqual({ status: 'pending', from: OLD, to: NEW })
  expect(ready).toEqual([])
  transitionStateFromHook(sid, 'idle', 'test')
  await until(() => ready.length > 0, 'move-ready')
  expect(ready).toEqual([`${sid}→${NEW}`])
})

test('background jobs and sub-agents hold the move until they end', async () => {
  const ready = recordReady()
  const sid = await agent('jobs', 'idle')
  setSessionBackgroundJobs(sid, 1, [], { subagents: 1 })
  expect(requestPtyMove(sid, NEW).status).toBe('pending')
  setSessionBackgroundJobs(sid, 0, [], { subagents: 1 })
  await new Promise((r) => setTimeout(r, 20))
  expect(ready).toEqual([])
  setSessionBackgroundJobs(sid, 0, [], {})
  await until(() => ready.length > 0, 'move-ready')
  expect(ready).toEqual([`${sid}→${NEW}`])
})

test('a question to the user holds the move until it is answered', async () => {
  const ready = recordReady()
  const sid = await agent('question', 'idle')
  setSessionAwaitingInput(sid, true)
  expect(requestPtyMove(sid, NEW).status).toBe('pending')
  setSessionAwaitingInput(sid, false)
  await until(() => ready.length > 0, 'move-ready')
})

test('the folder changed back before the move: the waiting move is off', async () => {
  const ready = recordReady()
  const sid = await agent('back', 'running')
  expect(requestPtyMove(sid, NEW).status).toBe('pending')
  expect(requestPtyMove(sid, OLD)).toEqual({ status: 'none' })
  transitionStateFromHook(sid, 'idle', 'test')
  await new Promise((r) => setTimeout(r, 250))
  expect(ready).toEqual([])
})

test('Move now: ready at once, whatever runs', async () => {
  const ready = recordReady()
  const sid = await agent('now', 'running')
  expect(requestPtyMove(sid, NEW).status).toBe('pending')
  expect(requestPtyMove(sid, NEW, { now: true })).toEqual({ status: 'ready', from: OLD, to: NEW })
  // The waiting move is used up: the turn's end fires nothing more.
  transitionStateFromHook(sid, 'idle', 'test')
  await new Promise((r) => setTimeout(r, 250))
  expect(ready).toEqual([])
})
