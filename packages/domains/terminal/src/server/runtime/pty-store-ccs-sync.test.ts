/**
 * `agentsSyncCcs`: CCS account profiles listed on a computer become Claude Code
 * agents launched through `ccs` (ccs-agents.ts), on a real migrated database.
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

test('each profile becomes an enabled Claude Code agent launched through ccs', async () => {
  // New agents start with the Claude agent's flags as the user has them.
  await ops.agentsUpdate('claude-code', { defaultFlags: '--model opus' })
  answer = listed('work', 'personal')
  expect(await ops.agentsSyncCcs('pc-1')).toEqual({
    status: 'synced',
    profiles: ['work', 'personal'],
    added: 2,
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
  // Listed after every existing agent, in CCS's order.
  const all = await ops.agentsList()
  expect(all.slice(-2).map((a) => a.id)).toEqual(['ccs-work', 'ccs-personal'])
})

test('a gone profile disables its agent; back again re-enables it; a user-disabled one stays off', async () => {
  answer = listed('work', 'personal')
  await ops.agentsSyncCcs()
  await ops.agentsUpdate('ccs-personal', { enabled: false })

  answer = listed()
  expect(await ops.agentsSyncCcs()).toMatchObject({ status: 'synced', added: 0, disabled: 1 })
  expect(await ccsAgents()).toEqual([
    expect.objectContaining({ id: 'ccs-work', enabled: false, sourceMissing: true }),
    expect.objectContaining({ id: 'ccs-personal', enabled: false, sourceMissing: false })
  ])

  answer = listed('work', 'personal')
  await ops.agentsSyncCcs()
  expect(await ccsAgents()).toEqual([
    expect.objectContaining({ id: 'ccs-work', enabled: true, sourceMissing: false }),
    expect.objectContaining({ id: 'ccs-personal', enabled: false, sourceMissing: false })
  ])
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
    expect.objectContaining({ id: 'ccs-work', enabled: true, sourceMissing: false })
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
