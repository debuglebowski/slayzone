/**
 * Background work of a chat tab, as clients see it — the same two signals a
 * terminal agent's hooks give (`agent-tree.ts`):
 *   - `background` state: the turn ended, a background sub-agent still runs
 *     (Claude's `Agent` with `run_in_background`, a Codex sub-agent thread);
 *   - the background-job count: `run_in_background` commands still running
 *     (the row's background marker), published on the `background-jobs` stream.
 * The turn's own state (queue gate, sends, watchdog) stays `idle`.
 */
import { afterEach, expect, test } from 'vitest'
import { initialState, reducer } from '../../shared/chat-timeline'
import * as mgr from './chat-transport-manager'
import {
  emitLine,
  sendAndStart,
  sj,
  startTab,
  TAB_OPTS,
  transportHarness,
  until,
  wait
} from './chat-transport-testkit'

afterEach(() => {
  mgr.__resetForTests()
  mgr.resetTransportDeps()
})

const SESSION = `${TAB_OPTS.taskId}:${TAB_OPTS.tabId}`

const agentStarted = (taskId: string, toolUseId: string) => ({
  type: 'system',
  subtype: 'task_started',
  task_id: taskId,
  tool_use_id: toolUseId,
  description: 'Research',
  task_type: 'local_agent'
})
const asyncLaunched = (toolUseId: string, agentId: string) => ({
  type: 'user',
  message: { content: [{ type: 'tool_result', tool_use_id: toolUseId, content: 'launched' }] },
  parent_tool_use_id: null,
  tool_use_result: { isAsync: true, status: 'async_launched', agentId }
})
const toolResult = (toolUseId: string) => ({
  type: 'user',
  message: { content: [{ type: 'tool_result', tool_use_id: toolUseId, content: 'done' }] },
  parent_tool_use_id: null
})
const taskNotification = (taskId: string, toolUseId: string, status: string) => ({
  type: 'system',
  subtype: 'task_notification',
  task_id: taskId,
  tool_use_id: toolUseId,
  status,
  summary: 'finished'
})
const commandStarted = (taskId: string, toolUseId: string, backgrounded: boolean) => ({
  type: 'system',
  subtype: 'task_started',
  task_id: taskId,
  tool_use_id: toolUseId,
  description: 'Loop',
  is_backgrounded: backgrounded,
  task_type: 'local_bash'
})
const taskUpdated = (taskId: string, patch: Record<string, unknown>) => ({
  type: 'system',
  subtype: 'task_updated',
  task_id: taskId,
  patch
})

function jobsHarness() {
  const jobs: number[] = []
  const h = transportHarness({
    deps: {
      broadcastBackgroundJobs: (sessionId, count) => {
        if (sessionId === SESSION) jobs.push(count)
      }
    }
  })
  return { h, jobs }
}

test('a background sub-agent outliving its turn reads background, then idle at its end', async () => {
  const h = transportHarness()
  await startTab()
  const f = h.fakes[0]
  await sendAndStart(f, 'u1', 'research in the background')
  emitLine(f, sj.toolUse('toolu_a', 'Agent', { prompt: 'x', run_in_background: true }))
  emitLine(f, agentStarted('a1', 'toolu_a'))
  emitLine(f, asyncLaunched('toolu_a', 'a1'))
  emitLine(f, sj.success('launched'))
  emitLine(f, sj.lifecycle('u1', 'completed'))
  await until(() => mgr.getChatSessionState(SESSION) === 'background')
  // The turn itself is over: a queued message may go (the gate reopens when the
  // tab's event publication settles).
  expect(mgr.getSessionTerminalState(TAB_OPTS.tabId)).toBe('idle')
  await until(() => mgr.isReadyForQueuedMessage(TAB_OPTS.tabId))
  expect(mgr.listChatSessions().find((s) => s.sessionId === SESSION)?.state).toBe('background')

  emitLine(f, taskNotification('a1', 'toolu_a', 'completed'))
  await until(() => mgr.getChatSessionState(SESSION) === 'idle')
  expect(h.states).toEqual(['starting', 'idle', 'running', 'background', 'idle'])
})

test('the background sub-agents in flight are published with the job count', async () => {
  const pushes: Array<{ count: number; subagents: number }> = []
  const h = transportHarness({
    deps: {
      broadcastBackgroundJobs: (sessionId, count, detail) => {
        if (sessionId === SESSION) pushes.push({ count, subagents: detail?.subagents ?? 0 })
      }
    }
  })
  await startTab()
  const f = h.fakes[0]
  await sendAndStart(f, 'u1', 'research in the background')
  emitLine(f, sj.toolUse('toolu_a', 'Agent', { prompt: 'x', run_in_background: true }))
  emitLine(f, agentStarted('a1', 'toolu_a'))
  emitLine(f, asyncLaunched('toolu_a', 'a1'))
  emitLine(f, sj.success('launched'))
  emitLine(f, sj.lifecycle('u1', 'completed'))
  await until(() => pushes.some((p) => p.subagents === 1))
  expect(mgr.listChatSessions().find((x) => x.sessionId === SESSION)?.backgroundSubagents).toBe(1)
  emitLine(f, taskNotification('a1', 'toolu_a', 'completed'))
  await until(() => pushes.at(-1)?.subagents === 0)
  expect(pushes.at(-1)).toEqual({ count: 0, subagents: 0 })
  expect(
    mgr.listChatSessions().find((x) => x.sessionId === SESSION)?.backgroundSubagents
  ).toBeUndefined()
})

test('a sub-agent resumed by SendMessage runs in the background until its notification', async () => {
  // Claude Code 2.1.339: SendMessage to an ended agent resumes it. Its task_started
  // names the SendMessage call and says `is_backgrounded: true`; the call's result
  // is "Resuming agent …" (no `isAsync`), and the run's end is its notification.
  const h = transportHarness()
  await startTab()
  const f = h.fakes[0]
  await sendAndStart(f, 'u1', 'tell the agent to fix it')
  emitLine(f, sj.toolUse('toolu_s', 'SendMessage', { to: 'a1', message: 'fix it' }))
  emitLine(f, { ...agentStarted('a1', 'toolu_s'), is_backgrounded: true })
  emitLine(f, {
    type: 'user',
    message: { content: [{ type: 'tool_result', tool_use_id: 'toolu_s', content: 'resuming' }] },
    parent_tool_use_id: null,
    tool_use_result: { success: true, message: 'Resuming agent a1', resumedAgentId: 'a1' }
  })
  emitLine(f, sj.success('sent'))
  emitLine(f, sj.lifecycle('u1', 'completed'))
  await until(() => mgr.getChatSessionState(SESSION) === 'background')
  expect(mgr.getSessionTerminalState(TAB_OPTS.tabId)).toBe('idle')
  // The chat panel's row runs on too.
  const rowOf = () =>
    reducer(initialState({ agentStartedTurns: true }), {
      type: 'events',
      events: h.saved()
    }).timeline.find((r) => r?.kind === 'sub-agent' && r.toolUseId === 'toolu_s')
  expect(rowOf()).toMatchObject({ phase: 'in-flight', backgrounded: true })

  emitLine(f, taskNotification('a1', 'toolu_s', 'completed'))
  await until(() => mgr.getChatSessionState(SESSION) === 'idle')
  expect(h.states).toEqual(['starting', 'idle', 'running', 'background', 'idle'])
  await h.savedWhen((e) => e.kind === 'sub-agent' && e.status === 'completed')
  expect(rowOf()).toMatchObject({ phase: 'completed' })
})

test('a sub-agent stopped by task_updated alone leaves the background state', async () => {
  const h = transportHarness()
  await startTab()
  const f = h.fakes[0]
  await sendAndStart(f, 'u1')
  emitLine(f, sj.toolUse('toolu_a', 'Agent', { prompt: 'x', run_in_background: true }))
  emitLine(f, agentStarted('a1', 'toolu_a'))
  emitLine(f, asyncLaunched('toolu_a', 'a1'))
  emitLine(f, sj.success('launched'))
  emitLine(f, sj.lifecycle('u1', 'completed'))
  await until(() => mgr.getChatSessionState(SESSION) === 'background')
  emitLine(f, taskUpdated('a1', { status: 'killed', end_time: 1 }))
  await until(() => mgr.getChatSessionState(SESSION) === 'idle')
  expect(h.states).toEqual(['starting', 'idle', 'running', 'background', 'idle'])
})

test('a foreground sub-agent ends with its tool result: no background state', async () => {
  const h = transportHarness()
  await startTab()
  const f = h.fakes[0]
  await sendAndStart(f, 'u1')
  emitLine(f, sj.toolUse('toolu_f', 'Agent', { prompt: 'x' }))
  emitLine(f, agentStarted('a2', 'toolu_f'))
  emitLine(f, toolResult('toolu_f'))
  emitLine(f, sj.success('done'))
  await until(() => mgr.getSessionTerminalState(TAB_OPTS.tabId) === 'idle')
  await wait(10)
  expect(mgr.getChatSessionState(SESSION)).toBe('idle')
  expect(h.states).not.toContain('background')
})

test('child tools after the main result keep the parent idle and its queue ready', async () => {
  const h = transportHarness()
  await startTab()
  const f = h.fakes[0]
  await sendAndStart(f, 'u1')
  emitLine(f, sj.toolUse('toolu_a', 'Agent', { prompt: 'x', run_in_background: true }))
  emitLine(f, agentStarted('a1', 'toolu_a'))
  emitLine(f, asyncLaunched('toolu_a', 'a1'))
  emitLine(f, sj.success('launched'))
  emitLine(f, sj.lifecycle('u1', 'completed'))
  await until(() => mgr.isReadyForQueuedMessage(TAB_OPTS.tabId))

  // A saved child event is published inside the tab's event publication; the queue
  // gate reopens when that publication settles, and the settle kicks the drainer.
  const readyKicks: string[] = []
  mgr.registerChatQueueDrainer((tabId) => {
    if (mgr.isReadyForQueuedMessage(tabId)) readyKicks.push(tabId)
  })
  try {
    emitLine(f, { ...sj.toolUse('child_tool'), parent_tool_use_id: 'toolu_a' })
    await h.savedWhen((e) => e.kind === 'tool-call' && e.id === 'child_tool')
    readyKicks.length = 0 // only a kick after this publication settles counts
    expect(mgr.getTurnStatus(TAB_OPTS.tabId)).toMatchObject({ state: 'idle', turnOpen: false })
    expect(mgr.getChatSessionState(SESSION)).toBe('background')
    await until(() => readyKicks.includes(TAB_OPTS.tabId))
    expect(mgr.isReadyForQueuedMessage(TAB_OPTS.tabId)).toBe(true)
    expect(mgr.getTurnStatus(TAB_OPTS.tabId)).toMatchObject({ state: 'idle', turnOpen: false })
    expect(mgr.getChatSessionState(SESSION)).toBe('background')
  } finally {
    mgr.registerChatQueueDrainer(() => {})
  }

  emitLine(f, { ...toolResult('child_tool'), parent_tool_use_id: 'toolu_a' })
  emitLine(f, taskNotification('a1', 'toolu_a', 'completed'))
  await until(() => mgr.getChatSessionState(SESSION) === 'idle')
  expect(mgr.getTurnStatus(TAB_OPTS.tabId)).toMatchObject({ state: 'idle', turnOpen: false })
  expect(h.states).toEqual(['starting', 'idle', 'running', 'background', 'idle'])
})

test.each([null, 'toolu_a'])(
  'tool activity cannot unpark a pending prompt (parent %s)',
  async (parent) => {
    const h = transportHarness()
    await startTab()
    const f = h.fakes[0]
    await sendAndStart(f, 'u1')
    emitLine(f, sj.canUseTool('r1', 'waiting_tool'))
    await until(() => mgr.isSessionAwaitingUserInput(TAB_OPTS.tabId))

    emitLine(f, { ...sj.toolUse('parallel_tool'), parent_tool_use_id: parent })
    await h.savedWhen((e) => e.kind === 'tool-call' && e.id === 'parallel_tool')
    expect(mgr.getTurnStatus(TAB_OPTS.tabId)).toMatchObject({
      state: 'idle',
      turnOpen: true,
      pendingRequestIds: ['r1']
    })
    expect(mgr.isReadyForQueuedMessage(TAB_OPTS.tabId)).toBe(false)
  }
)

test('a child finishing cannot close a newer main turn', async () => {
  const h = transportHarness()
  await startTab()
  const f = h.fakes[0]
  await sendAndStart(f, 'u1')
  emitLine(f, sj.toolUse('toolu_a', 'Agent', { prompt: 'x', run_in_background: true }))
  emitLine(f, agentStarted('a1', 'toolu_a'))
  emitLine(f, asyncLaunched('toolu_a', 'a1'))
  emitLine(f, sj.success('launched'))
  emitLine(f, sj.lifecycle('u1', 'completed'))
  await until(() => mgr.isReadyForQueuedMessage(TAB_OPTS.tabId))

  await sendAndStart(f, 'u2')
  emitLine(f, taskNotification('a1', 'toolu_a', 'completed'))
  await h.savedWhen((e) => e.kind === 'sub-agent' && e.status === 'completed')
  expect(mgr.getTurnStatus(TAB_OPTS.tabId)).toMatchObject({ state: 'running', turnOpen: true })
  expect(mgr.isReadyForQueuedMessage(TAB_OPTS.tabId)).toBe(false)
})

test('a prompt waiting while a background sub-agent runs reads idle (needs you)', async () => {
  const h = transportHarness()
  await startTab()
  const f = h.fakes[0]
  await sendAndStart(f, 'u1')
  emitLine(f, sj.toolUse('toolu_a', 'Agent', { prompt: 'x', run_in_background: true }))
  emitLine(f, agentStarted('a1', 'toolu_a'))
  emitLine(f, asyncLaunched('toolu_a', 'a1'))
  emitLine(f, sj.canUseTool('r1', 'tu1'))
  await until(() => mgr.isSessionAwaitingUserInput(TAB_OPTS.tabId))
  expect(mgr.getChatSessionState(SESSION)).toBe('idle')
  expect(h.states).not.toContain('background')
})

test('the process ending drops its background sub-agents', async () => {
  const h = transportHarness()
  await startTab()
  const f = h.fakes[0]
  await sendAndStart(f, 'u1')
  emitLine(f, sj.toolUse('toolu_a', 'Agent', { prompt: 'x', run_in_background: true }))
  emitLine(f, agentStarted('a1', 'toolu_a'))
  emitLine(f, asyncLaunched('toolu_a', 'a1'))
  emitLine(f, sj.success('launched'))
  await until(() => mgr.getChatSessionState(SESSION) === 'background')
  f.exit(1)
  await until(() => h.states[h.states.length - 1] === 'dead')
  expect(h.states.slice(-2)).toEqual(['background', 'dead'])
})

test('a running background command is counted as a job until it ends', async () => {
  const { h, jobs } = jobsHarness()
  await startTab()
  const f = h.fakes[0]
  await sendAndStart(f, 'u1', 'loop in the background')
  emitLine(f, sj.toolUse('toolu_b', 'Bash', { command: 'loop', run_in_background: true }))
  emitLine(f, commandStarted('t1', 'toolu_b', true))
  emitLine(f, sj.success('STARTED'))
  // The job is counted at its start, before the turn's success is handled: wait for both.
  await until(() => jobs[jobs.length - 1] === 1 && mgr.getChatSessionState(SESSION) !== 'running')
  // Jobs alone are the background marker, not a state (terminal-mode parity).
  expect(mgr.getChatSessionState(SESSION)).toBe('idle')
  expect(mgr.listChatSessions().find((s) => s.sessionId === SESSION)?.backgroundJobs).toBe(1)

  emitLine(f, taskUpdated('t1', { status: 'completed', end_time: 1 }))
  await until(() => jobs[jobs.length - 1] === 0)
  expect(jobs).toEqual([1, 0])
  expect(mgr.listChatSessions().find((s) => s.sessionId === SESSION)?.backgroundJobs).toBe(
    undefined
  )
})

test('a foreground command moved to the background becomes a job', async () => {
  const { h, jobs } = jobsHarness()
  await startTab()
  const f = h.fakes[0]
  await sendAndStart(f, 'u1')
  emitLine(f, sj.toolUse('toolu_c', 'Bash', { command: 'serve' }))
  emitLine(f, commandStarted('t2', 'toolu_c', false))
  await wait(10)
  expect(jobs).toEqual([])
  emitLine(f, taskUpdated('t2', { is_backgrounded: true }))
  await until(() => jobs[jobs.length - 1] === 1)
  f.exit(0)
  await until(() => jobs[jobs.length - 1] === 0)
  expect(jobs).toEqual([1, 0])
})
