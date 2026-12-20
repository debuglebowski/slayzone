import { afterEach, expect, test, vi } from 'vitest'
import * as chat from './chat-transport-manager'
import { childProcessToHandle } from './chat-proc-handle'
import {
  emitLine,
  fakeChild,
  sendAndStart,
  sj,
  startTab,
  TAB_OPTS,
  transportHarness,
  wait
} from './chat-transport-testkit'

const tab = TAB_OPTS.tabId
const inventory = chat.defaultChatTransport.hibernationInventory

afterEach(() => {
  chat.__resetForTests()
  chat.resetTransportDeps()
  chat.setAgentStateTabRecorder(null)
})

async function confirmedChat(opts: Parameters<typeof transportHarness>[0] = {}) {
  let sessionId = ''
  const host = transportHarness({
    ...opts,
    onSpawn: (args) => {
      if (!sessionId) sessionId = args[args.indexOf('--session-id') + 1]
      opts.onSpawn?.(args)
    }
  })
  await startTab()
  emitLine(host.fakes[0], sj.init(sessionId))
  await chat.__flushEventsForTests(tab)
  return host
}

test('hibernation keeps history, ignores background restore, and resumes on send', async () => {
  const argv: string[][] = []
  const host = await confirmedChat({ onSpawn: (args) => argv.push(args) })
  const recorded: string[] = []
  chat.setAgentStateTabRecorder((_id, state) => recorded.push(state))
  const [candidate] = inventory().candidates
  expect(await candidate.hibernate(async () => true)).toBe(true)
  expect(inventory()).toEqual({ hibernated: 1, candidates: [] })
  expect(host.states.at(-1)).toBe('hibernated')
  expect(host.savedKinds()).not.toContain('process-exit')
  expect(await chat.ensureSpawned(tab, { prioritize: false })).toMatchObject({ hibernated: true })
  expect(argv).toHaveLength(1)

  await chat.dispatchUserMessage(tab, {
    id: 'after-sleep',
    content: [{ type: 'text', text: 'Continue' }]
  })
  await expect.poll(() => argv.length).toBe(2)
  expect(argv[1]).toEqual(
    expect.arrayContaining(['--resume', argv[0][argv[0].indexOf('--session-id') + 1]])
  )
  await expect.poll(() => recorded).toEqual(['auto_stopped', 'running'])
  expect((await chat.readEventsSince(tab, -1)).map(({ event }) => event.kind)).toContain(
    'turn-init'
  )
})

test('a turn and an unanswered prompt both veto a stale hibernation candidate', async () => {
  const host = await confirmedChat()
  const [candidate] = inventory().candidates
  expect(await candidate.hibernate(async () => false)).toBe(false)
  await sendAndStart(host.fakes[0], 'working')
  expect(await candidate.hibernate(async () => true)).toBe(false)
  expect(inventory().candidates).toEqual([])

  emitLine(host.fakes[0], sj.toolUse('tool-1'))
  emitLine(host.fakes[0], sj.canUseTool('prompt-1', 'tool-1'))
  await chat.__flushEventsForTests(tab)
  expect(chat.getTurnStatus(tab)?.pendingRequestIds).toEqual(['prompt-1'])
  expect(inventory().candidates).toEqual([])
})

// A schedule the agent set (CronCreate) lives in its process: stopping it deletes
// the schedule, so idle-close waits until none is set (Claude Code 2.1.347 shapes).
const cronResult = (toolUseId: string, structured: Record<string, unknown>, text: string) => ({
  type: 'user',
  message: { content: [{ type: 'tool_result', tool_use_id: toolUseId, content: text }] },
  parent_tool_use_id: null,
  tool_use_result: structured
})

async function scheduled(host: Awaited<ReturnType<typeof confirmedChat>>) {
  const f = host.fakes[0]
  await sendAndStart(f, 'u-cron', 'check tomorrow')
  emitLine(
    f,
    sj.toolUse('tu_cron', 'CronCreate', { cron: '13 9 21 12 *', prompt: 'Check', recurring: false })
  )
  emitLine(
    f,
    cronResult(
      'tu_cron',
      {
        id: '0d171693',
        humanSchedule: '13 9 21 12 *',
        recurring: false,
        durable: false,
        nextFireAt: Date.now() + 9e6
      },
      'Scheduled one-shot task 0d171693 (13 9 21 12 *). Next run: Dec 21 9:13am.'
    )
  )
  emitLine(f, sj.success('scheduled'))
  emitLine(f, sj.lifecycle('u-cron', 'completed'))
  await chat.__flushEventsForTests(tab)
}

test('a schedule the agent set vetoes idle-close until it is cancelled', async () => {
  const host = await confirmedChat()
  await scheduled(host)
  await expect.poll(() => chat.getSessionTerminalState(tab)).toBe('idle')
  expect(inventory().candidates).toEqual([])

  const f = host.fakes[0]
  await sendAndStart(f, 'u-del', 'cancel it')
  emitLine(f, sj.toolUse('tu_del', 'CronDelete', { id: '0d171693' }))
  emitLine(f, cronResult('tu_del', { id: '0d171693' }, 'Cancelled job 0d171693.'))
  emitLine(f, sj.success('cancelled'))
  emitLine(f, sj.lifecycle('u-del', 'completed'))
  await chat.__flushEventsForTests(tab)
  await expect.poll(() => inventory().candidates.length).toBe(1)
})

test('pause refuses while a schedule is set: stopping would delete it', async () => {
  const host = await confirmedChat()
  await scheduled(host)
  await expect(chat.hibernateNow(tab)).rejects.toThrow(/schedule/i)
  expect(host.states.at(-1)).not.toBe('hibernated')
})

test('an agent can wait in admission beyond the startup watchdog and receive a priority bump', async () => {
  const child = fakeChild({ exitOnKill: true })
  const prioritize = vi.fn()
  const spawn = vi.fn(() => childProcessToHandle(child.child))
  const host = chat.createChatTransport({
    backend: { spawn, prioritize },
    waitsForAdmission: true,
    watchdogTimings: {
      startingBoundMs: 10,
      spawnReplyBoundMs: 10,
      runningStallMs: 1_000,
      killGraceMs: 10
    }
  })
  try {
    await host.hydrateSession({ ...TAB_OPTS, admission: 'background' })
    const restored = host.ensureSpawned(tab, { prioritize: false })
    await expect.poll(() => spawn.mock.calls.length).toBe(1)
    await wait(40)
    expect(host.getSessionTerminalState(tab)).toBe('starting')
    const revealed = host.ensureSpawned(tab, { prioritize: true })
    await expect.poll(() => prioritize.mock.calls).toEqual([['task:tab']])
    child.emitter.emit('spawn')
    await Promise.all([restored, revealed])
    expect(host.getSessionTerminalState(tab)).toBe('idle')
  } finally {
    await host.shutdownAll()
  }
})

// ---- Pause (manual hibernate) ----

test('pause hibernates an idle chat now: 💤, auto_stopped, no process-exit, resumes on send', async () => {
  const argv: string[][] = []
  const host = await confirmedChat({ onSpawn: (args) => argv.push(args) })
  const recorded: string[] = []
  chat.setAgentStateTabRecorder((_id, state) => recorded.push(state))
  await chat.hibernateNow(tab)
  expect(host.states.at(-1)).toBe('hibernated')
  expect(host.savedKinds()).not.toContain('process-exit')
  expect(recorded).toEqual(['auto_stopped'])
  // Pausing a paused agent is a no-op, not an error.
  await chat.hibernateNow(tab)
  await chat.dispatchUserMessage(tab, { id: 'resume', content: [{ type: 'text', text: 'Go on' }] })
  await expect.poll(() => argv.length).toBe(2)
  expect(argv[1]).toEqual(
    expect.arrayContaining(['--resume', argv[0][argv[0].indexOf('--session-id') + 1]])
  )
})

test('pause stops a running turn first, then hibernates', async () => {
  const host = await confirmedChat()
  const f = host.fakes[0]
  await sendAndStart(f, 'working')
  emitLine(f, sj.lifecycle('working', 'started'))
  emitLine(f, sj.text('busy…'))
  await chat.__flushEventsForTests(tab)
  f.answer('interrupt', () => {
    setImmediate(() => {
      emitLine(f, sj.aborted())
      emitLine(f, sj.lifecycle('working', 'completed'))
    })
    return { success: { still_queued: [] } }
  })
  await chat.hibernateNow(tab)
  expect(f.controlRequests('interrupt')).toHaveLength(1)
  expect(host.states.at(-1)).toBe('hibernated')
})

test('pause stops a chat that never ran a turn: nothing to lose, it wakes on a fresh conversation', async () => {
  const argv: string[][] = []
  const host = transportHarness({ onSpawn: (args) => argv.push(args) })
  await startTab()
  // No turn yet: the CLI has not even confirmed the session id.
  await chat.hibernateNow(tab)
  expect(host.states.at(-1)).toBe('hibernated')
  await chat.dispatchUserMessage(tab, { id: 'first', content: [{ type: 'text', text: 'Hi' }] })
  await expect.poll(() => argv.length).toBe(2)
  expect(argv[1]).toContain('--session-id')
  expect(argv[1]).not.toContain('--resume')
})

test('pause refuses a used conversation it could not resume, and one that is not running', async () => {
  const host = transportHarness()
  await startTab()
  // A turn ran, but the CLI never confirmed the session id: a resume could not find it.
  await sendAndStart(host.fakes[0], 'unconfirmed')
  await expect(chat.hibernateNow(tab)).rejects.toThrow(/could not resume/)
  await expect(chat.hibernateNow('nope')).rejects.toThrow(/No running agent/)
})

test('shutting down a paused chat ends it: stopped, dead, no resume on send', async () => {
  const argv: string[][] = []
  const host = await confirmedChat({ onSpawn: (args) => argv.push(args) })
  await chat.hibernateNow(tab)
  const recorded: string[] = []
  chat.setAgentStateTabRecorder((_id, state) => recorded.push(state))
  chat.kill(tab)
  await chat.__flushEventsForTests(tab)
  expect(recorded).toEqual(['stopped'])
  expect(host.states.at(-1)).toBe('dead')
  expect(host.savedKinds()).toContain('process-exit')
  expect(chat.getSessionInfo(tab)).toMatchObject({ ended: true })
  expect(argv).toHaveLength(1)
})
