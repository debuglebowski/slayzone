/**
 * `agentsSyncCcs`: CCS account profiles listed on a computer become a Claude Code
 * terminal agent and a Claude chat agent each, launched through `ccs`
 * (ccs-agents.ts), on a real migrated database.
 */
import { afterEach, beforeEach, expect, test } from 'vitest'
import { createPtyOps, setCcsProfilesProbe, type CcsProfilesProbe } from './pty-store'
import { createFakeTaskSessionStore } from './fake-task-session-store'
import { syncAgents } from '../startup-sync'
import { createTestHarness, type TestHarness } from '../../../../../shared/test-utils/ipc-harness'

let h: TestHarness
let ops: ReturnType<typeof createPtyOps>
let answer: Awaited<ReturnType<CcsProfilesProbe>>
const asked: Array<string | undefined> = []

const listed = (...names: string[]) => ({
  status: 0,
  stdout: JSON.stringify({ version: '7.65.1', profiles: names.map((name) => ({ name })) }),
  stderr: '',
  timedOut: false
})

beforeEach(async () => {
  h = await createTestHarness()
  syncAgents(h.db) // the built-ins, as at hub boot
  ops = createPtyOps(h.slayDb, createFakeTaskSessionStore())
  asked.length = 0
  setCcsProfilesProbe(async (computerId) => {
    asked.push(computerId)
    return answer
  })
})
afterEach(() => {
  ops.dispose()
  h.cleanup()
  setCcsProfilesProbe(null)
})

const ccsAgents = async () => (await ops.agentsList()).filter((a) => a.source === 'ccs')

test('each profile becomes an enabled terminal and chat agent launched through ccs', async () => {
  // New agents start with the matching Claude agent's flags as the user has them.
  await ops.agentsUpdate('claude-code', { defaultFlags: '--model opus' })
  await ops.agentsUpdate('claude-chat', { defaultFlags: '--model haiku' })
  answer = listed('work', 'personal')
  expect(await ops.agentsSyncCcs('pc-1')).toEqual({
    status: 'synced',
    profiles: ['work', 'personal'],
    added: 4,
    disabled: 0
  })
  expect(asked).toEqual(['pc-1'])
  const work = await ops.agentsGet('ccs-work')
  expect(work).toMatchObject({
    label: 'Claude · work (CCS)',
    type: 'claude-code',
    initialCommand: 'ccs work --session-id {id} {flags}',
    resumeCommand: 'ccs work --resume {id} {flags}',
    headlessCommand: 'ccs work --print {prompt} {flags}',
    defaultFlags: '--model opus',
    enabled: true,
    isBuiltin: false,
    source: 'ccs',
    sourceRef: 'work',
    sourceMissing: false
  })
  expect(await ops.agentsGet('ccschat-work')).toMatchObject({
    label: 'Claude Chat · work (CCS)',
    type: 'claude-code',
    initialCommand: null,
    resumeCommand: null,
    headlessCommand: 'ccs work --print {prompt} {flags}',
    defaultFlags: '--model haiku',
    enabled: true,
    source: 'ccs',
    sourceRef: 'work'
  })
  // Listed after every existing agent, in CCS's order.
  const all = await ops.agentsList()
  expect(all.slice(-4).map((a) => a.id)).toEqual([
    'ccs-work',
    'ccschat-work',
    'ccs-personal',
    'ccschat-personal'
  ])
})

test('a gone profile disables its agents; back again re-enables them; a user-disabled one stays off', async () => {
  answer = listed('work', 'personal')
  await ops.agentsSyncCcs()
  await ops.agentsUpdate('ccs-personal', { enabled: false })

  answer = listed()
  expect(await ops.agentsSyncCcs()).toMatchObject({ status: 'synced', added: 0, disabled: 3 })
  const state = async () =>
    Object.fromEntries((await ccsAgents()).map((a) => [a.id, [a.enabled, a.sourceMissing]]))
  expect(await state()).toEqual({
    'ccs-work': [false, true],
    'ccschat-work': [false, true],
    'ccs-personal': [false, false],
    'ccschat-personal': [false, true]
  })

  answer = listed('work', 'personal')
  await ops.agentsSyncCcs()
  expect(await state()).toEqual({
    'ccs-work': [true, false],
    'ccschat-work': [true, false],
    'ccs-personal': [false, false],
    'ccschat-personal': [true, false]
  })
})

test('a profile synced before chat agents existed gets its chat agent', async () => {
  answer = listed('work')
  await ops.agentsSyncCcs()
  await h.slayDb.prepare(`DELETE FROM agents WHERE id = 'ccschat-work'`).run()
  expect(await ops.agentsSyncCcs()).toMatchObject({ added: 1 })
  expect((await ccsAgents()).map((a) => a.id).sort()).toEqual(['ccs-work', 'ccschat-work'])
})

test('no ccs on the computer, or an unusable answer, changes nothing', async () => {
  answer = listed('work')
  await ops.agentsSyncCcs()
  answer = { status: 127, stdout: '', stderr: 'ccs not found', timedOut: false }
  expect(await ops.agentsSyncCcs()).toEqual({ status: 'not-installed' })
  answer = { status: 0, stdout: 'garbage', stderr: '', timedOut: false }
  expect(await ops.agentsSyncCcs()).toEqual({
    status: 'failed',
    error: 'unrecognised ccs output'
  })
  answer = { status: null, stdout: '', stderr: '', timedOut: true }
  expect(await ops.agentsSyncCcs()).toEqual({ status: 'failed', error: 'ccs timed out' })
  expect(await ccsAgents()).toEqual([
    expect.objectContaining({ id: 'ccs-work', enabled: true, sourceMissing: false }),
    expect.objectContaining({ id: 'ccschat-work', enabled: true, sourceMissing: false })
  ])
})

test("a synced agent's label and commands are the sync's; it can be disabled, not deleted", async () => {
  answer = listed('work')
  await ops.agentsSyncCcs()
  await ops.agentsUpdate('ccs-work', {
    label: 'Mine',
    initialCommand: 'rm -rf /',
    resumeCommand: 'x',
    headlessCommand: 'y',
    type: 'codex',
    defaultFlags: '--model sonnet',
    enabled: false
  })
  expect(await ops.agentsGet('ccs-work')).toMatchObject({
    label: 'Claude · work (CCS)',
    type: 'claude-code',
    initialCommand: 'ccs work --session-id {id} {flags}',
    headlessCommand: 'ccs work --print {prompt} {flags}',
    defaultFlags: '--model sonnet',
    enabled: false
  })
  expect(await ops.agentsDelete('ccs-work')).toBe(false)
  expect(await ops.agentsGet('ccs-work')).not.toBeNull()
})

test("a user agent that already has a profile's id is left alone", async () => {
  await ops.agentsCreate({
    id: 'ccs-work',
    label: 'My own',
    type: 'claude-code',
    initialCommand: 'claude {flags}'
  })
  answer = listed('work')
  await ops.agentsSyncCcs()
  expect(await ops.agentsGet('ccs-work')).toMatchObject({ label: 'My own', source: null })
})
