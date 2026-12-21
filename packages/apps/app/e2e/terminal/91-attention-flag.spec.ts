/**
 * needs_attention (unread) flag — running → idle/error only flags the task when the
 * session has had real user input. Spawn/banner settle on auto-respawn after
 * task open must NOT flag. The task sits in Todo, so the Needs you rules never pull it
 * in on a stop: the flag here is the turn's alone. `untouched` (a new task, Slay Mode's
 * New) is cleared only by the MAIN agent's user turn — as it starts or as it ends (a
 * turn's running edge can come before its input mark, `attention.ts`); other tabs and a
 * spawn settle keep it.
 */
import { test, expect, seed, resetApp } from '../fixtures/electron'
import { TEST_PROJECT_PATH } from '../fixtures/electron'
import type { ElectronApplication } from '@playwright/test'

type State = 'starting' | 'running' | 'idle' | 'error' | 'dead'

async function readFlag(electronApp: ElectronApplication, taskId: string): Promise<number> {
  return electronApp.evaluate(async ({}, id: string): Promise<number> => {
    const db = (globalThis as Record<string, unknown>).__db as {
      get: (sql: string, params?: unknown[]) => Promise<{ needs_attention: number } | undefined>
    }
    const row = await db.get('SELECT needs_attention FROM tasks WHERE id = ?', [id])
    return row?.needs_attention ?? 0
  }, taskId)
}

async function setFlag(
  electronApp: ElectronApplication,
  taskId: string,
  value: 0 | 1
): Promise<void> {
  await electronApp.evaluate(
    async ({}, args: { id: string; value: number }) => {
      const db = (globalThis as Record<string, unknown>).__db as {
        run: (sql: string, params?: unknown[]) => Promise<unknown>
      }
      await db.run('UPDATE tasks SET needs_attention = ? WHERE id = ?', [args.value, args.id])
    },
    { id: taskId, value }
  )
}

async function readUntouched(electronApp: ElectronApplication, taskId: string): Promise<number> {
  return electronApp.evaluate(async ({}, id: string): Promise<number> => {
    const db = (globalThis as Record<string, unknown>).__db as {
      get: (sql: string, params?: unknown[]) => Promise<{ untouched: number } | undefined>
    }
    const row = await db.get('SELECT untouched FROM tasks WHERE id = ?', [id])
    return row?.untouched ?? -1
  }, taskId)
}

/** A new task in Todo again: untouched (a user turn's auto-move put it In progress). */
async function resetNew(electronApp: ElectronApplication, taskId: string) {
  await electronApp.evaluate(async ({}, id: string) => {
    const db = (globalThis as Record<string, unknown>).__db as {
      run: (sql: string, params?: unknown[]) => Promise<unknown>
    }
    await db.run("UPDATE tasks SET untouched = 1, status = 'todo' WHERE id = ?", [id])
  }, taskId)
}

async function fireStateChange(
  electronApp: ElectronApplication,
  sessionId: string,
  next: State,
  prev: State
): Promise<void> {
  await electronApp.evaluate(
    ({}, args: { sid: string; next: string; prev: string }) => {
      const fn = (globalThis as Record<string, unknown>).__notifyPtyState as (
        sid: string,
        next: string,
        prev: string
      ) => void | Promise<void>
      // notifyGlobalStateListeners is async (state-change listeners do DB writes
      // through the SQLite worker) — return its promise so evaluate awaits the
      // flag write before the test reads it back.
      return fn(args.sid, args.next, args.prev)
    },
    { sid: sessionId, next, prev }
  )
}

async function markUserInput(electronApp: ElectronApplication, sessionId: string): Promise<void> {
  await electronApp.evaluate(({}, sid: string) => {
    const fn = (globalThis as Record<string, unknown>).__markSessionUserInput as (s: string) => void
    fn(sid)
  }, sessionId)
}

async function clearUserInput(electronApp: ElectronApplication, sessionId: string): Promise<void> {
  await electronApp.evaluate(({}, sid: string) => {
    const fn = (globalThis as Record<string, unknown>).__clearSessionUserInputMark as (
      s: string
    ) => void
    fn(sid)
  }, sessionId)
}

test.describe('Attention flag gating', () => {
  let taskId: string
  const sid = (id: string): string => `${id}:${id}`

  test.beforeAll(async ({ mainWindow }) => {
    await resetApp(mainWindow)
    const s = seed(mainWindow)
    const p = await s.createProject({
      name: 'Attn Gate',
      color: '#f43f5e',
      path: TEST_PROJECT_PATH
    })
    const t = await s.createTask({
      projectId: p.id,
      title: 'Attention task',
      status: 'todo'
    })
    taskId = t.id
    await s.refreshData()
  })

  test.beforeEach(async ({ electronApp }) => {
    await setFlag(electronApp, taskId, 0)
    await resetNew(electronApp, taskId)
    await clearUserInput(electronApp, sid(taskId))
    await clearUserInput(electronApp, `${taskId}:other-tab`)
  })

  test('running → idle WITHOUT user input does NOT flag (boot/banner case)', async ({
    electronApp
  }) => {
    await fireStateChange(electronApp, sid(taskId), 'running', 'starting')
    await fireStateChange(electronApp, sid(taskId), 'idle', 'running')
    expect(await readFlag(electronApp, taskId)).toBe(0)
  })

  test('running → idle WITH user input DOES flag', async ({ electronApp }) => {
    await markUserInput(electronApp, sid(taskId))
    await fireStateChange(electronApp, sid(taskId), 'idle', 'running')
    expect(await readFlag(electronApp, taskId)).toBe(1)
  })

  test('running → error WITHOUT user input does NOT flag', async ({ electronApp }) => {
    await fireStateChange(electronApp, sid(taskId), 'error', 'running')
    expect(await readFlag(electronApp, taskId)).toBe(0)
  })

  test('running → error WITH user input DOES flag', async ({ electronApp }) => {
    await markUserInput(electronApp, sid(taskId))
    await fireStateChange(electronApp, sid(taskId), 'error', 'running')
    expect(await readFlag(electronApp, taskId)).toBe(1)
  })

  test('* → running clears flag regardless of user input mark', async ({ electronApp }) => {
    await setFlag(electronApp, taskId, 1)
    await fireStateChange(electronApp, sid(taskId), 'running', 'idle')
    expect(await readFlag(electronApp, taskId)).toBe(0)
  })

  test('the main agent starting a user turn clears untouched', async ({ electronApp }) => {
    await markUserInput(electronApp, sid(taskId))
    await fireStateChange(electronApp, sid(taskId), 'running', 'idle')
    expect(await readUntouched(electronApp, taskId)).toBe(0)
  })

  test('a running without user input (spawn settle) keeps it untouched', async ({
    electronApp
  }) => {
    await fireStateChange(electronApp, sid(taskId), 'running', 'starting')
    expect(await readUntouched(electronApp, taskId)).toBe(1)
  })

  test("another tab's agent starting a turn keeps it untouched", async ({ electronApp }) => {
    const other = `${taskId}:other-tab`
    await markUserInput(electronApp, other)
    await fireStateChange(electronApp, other, 'running', 'idle')
    expect(await readUntouched(electronApp, taskId)).toBe(1)
  })

  test('a user turn ending clears untouched; its stop is unread', async ({ electronApp }) => {
    await markUserInput(electronApp, sid(taskId))
    await fireStateChange(electronApp, sid(taskId), 'idle', 'running')
    expect(await readFlag(electronApp, taskId)).toBe(1)
    expect(await readUntouched(electronApp, taskId)).toBe(0)
  })

  test('a turn ending without user input (a settle) keeps it untouched', async ({
    electronApp
  }) => {
    await fireStateChange(electronApp, sid(taskId), 'idle', 'running')
    expect(await readUntouched(electronApp, taskId)).toBe(1)
  })
})
