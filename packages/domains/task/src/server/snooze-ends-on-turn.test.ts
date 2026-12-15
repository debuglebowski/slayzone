/**
 * A message reaching a snoozed task's agent ends the snooze: the agent goes to running
 * (a real turn of its main agent, `attention.ts`), and its turn ending puts the task in
 * Needs you. Whoever sent the message — the user, another agent, an automation. A spawn
 * settle or another tab's agent is no message to the task's agent: the snooze stays.
 * Blocked is left as it is.
 * Run with: vitest (packages/shared/test-utils/vitest.harness.config.ts).
 */
import crypto from 'node:crypto'
import { afterAll, describe, expect, test } from 'vitest'
import { createTestHarness } from '../../../../shared/test-utils/ipc-harness.js'
import { handleAttentionTransition } from './attention.js'
import { createTaskOp } from './ops/create.js'
import { updateTaskOp } from './ops/update.js'

const NOOP_DEPS = { ipcMain: undefined, onMutation: undefined } as never

const h = await createTestHarness()
afterAll(() => h.cleanup())

interface Row {
  snoozed_until: string | null
  needs_attention: number
  acknowledged: number
  is_blocked: number
}
const rowOf = (id: string): Row =>
  h.db
    .prepare(
      'SELECT snoozed_until, needs_attention, acknowledged, is_blocked FROM tasks WHERE id = ?'
    )
    .get(id) as Row

function project(): string {
  const pid = crypto.randomUUID()
  h.db
    .prepare('INSERT INTO projects (id, name, color, path) VALUES (?, ?, ?, ?)')
    .run(pid, `P-${pid.slice(0, 4)}`, '#000', '/tmp/p')
  return pid
}

const IN_AN_HOUR = new Date(Date.now() + 3_600_000).toISOString()

/** A task, acknowledged, snoozed for an hour. */
async function snoozedTask(): Promise<string> {
  const t = await createTaskOp(h.slayDb, { projectId: project(), title: 't' }, NOOP_DEPS)
  await updateTaskOp(
    h.slayDb,
    { id: t!.id, acknowledged: true, snoozedUntil: IN_AN_HOUR },
    NOOP_DEPS
  )
  return t!.id
}

const main = (id: string): string => `${id}:${id}`
const USER_TURN = { hasUserInput: true, mode: 'codex' }
const CLAUDE = { hasUserInput: false, mode: 'claude-code' }

describe('a message to a snoozed task’s agent ends its snooze', () => {
  test('its main agent going to running clears it, not unread: it is working', async () => {
    const id = await snoozedTask()
    expect(rowOf(id).snoozed_until).toBe(IN_AN_HOUR)
    expect(await handleAttentionTransition(h.slayDb, main(id), 'running', 'idle', USER_TURN)).toBe(
      true
    )
    expect(rowOf(id)).toMatchObject({ snoozed_until: null, needs_attention: 0, acknowledged: 0 })
  })

  test('then its turn ending puts it in Needs you: unread, not acknowledged', async () => {
    const id = await snoozedTask()
    await handleAttentionTransition(h.slayDb, main(id), 'running', 'idle', USER_TURN)
    await handleAttentionTransition(h.slayDb, main(id), 'idle', 'running', USER_TURN)
    expect(rowOf(id)).toMatchObject({ snoozed_until: null, needs_attention: 1, acknowledged: 0 })
  })

  test('whoever sent it: a claude turn with no typed input counts too', async () => {
    const id = await snoozedTask()
    await handleAttentionTransition(h.slayDb, main(id), 'running', 'idle', CLAUDE)
    expect(rowOf(id).snoozed_until).toBeNull()
  })

  test('a turn whose running edge came before its input mark: ending it clears the snooze', async () => {
    const id = await snoozedTask()
    await handleAttentionTransition(h.slayDb, main(id), 'running', 'idle', {
      hasUserInput: false,
      mode: 'codex'
    })
    expect(rowOf(id).snoozed_until).toBe(IN_AN_HOUR)
    await handleAttentionTransition(h.slayDb, main(id), 'idle', 'running', USER_TURN)
    expect(rowOf(id)).toMatchObject({ snoozed_until: null, needs_attention: 1, acknowledged: 0 })
  })

  test('a spawn settle (no real turn) leaves it snoozed', async () => {
    const id = await snoozedTask()
    const settle = { hasUserInput: false, mode: 'codex' }
    await handleAttentionTransition(h.slayDb, main(id), 'running', 'starting', settle)
    await handleAttentionTransition(h.slayDb, main(id), 'idle', 'running', settle)
    expect(rowOf(id).snoozed_until).toBe(IN_AN_HOUR)
  })

  test('another tab’s agent leaves it snoozed', async () => {
    const id = await snoozedTask()
    await handleAttentionTransition(h.slayDb, `${id}:other-tab`, 'running', 'idle', USER_TURN)
    await handleAttentionTransition(h.slayDb, `${id}:other-tab`, 'idle', 'running', USER_TURN)
    expect(rowOf(id).snoozed_until).toBe(IN_AN_HOUR)
  })

  test('blocked stays blocked', async () => {
    const id = await snoozedTask()
    await updateTaskOp(h.slayDb, { id, isBlocked: true }, NOOP_DEPS)
    await handleAttentionTransition(h.slayDb, main(id), 'running', 'idle', USER_TURN)
    expect(rowOf(id)).toMatchObject({ snoozed_until: null, is_blocked: 1 })
  })
})
