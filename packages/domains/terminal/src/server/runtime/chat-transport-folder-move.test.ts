/**
 * The chat's folder changes while the chat is open (the task's worktree is linked
 * or unlinked): the agent process runs in one folder, so a new one is started in
 * the new folder, resuming the conversation. Never while something runs that the
 * replacement would kill — the turn, a prompt, a background sub-agent or command:
 * the move waits for all of it to end (or for "Move now"), and the chat says so.
 */
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, test } from 'vitest'
import type { AgentEvent } from '@slayzone/terminal-contracts'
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

const SESSION = `${TAB_OPTS.taskId}:${TAB_OPTS.tabId}`
let from = ''
let to = ''
beforeEach(() => {
  from = mkdtempSync(join(tmpdir(), 'chat-move-from-'))
  to = mkdtempSync(join(tmpdir(), 'chat-move-to-'))
})
afterEach(() => {
  mgr.__resetForTests()
  mgr.resetTransportDeps()
  rmSync(from, { recursive: true, force: true })
  rmSync(to, { recursive: true, force: true })
})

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
const taskNotification = (taskId: string, toolUseId: string, status: string) => ({
  type: 'system',
  subtype: 'task_notification',
  task_id: taskId,
  tool_use_id: toolUseId,
  status,
  summary: 'finished'
})
const commandStarted = (taskId: string, toolUseId: string) => ({
  type: 'system',
  subtype: 'task_started',
  task_id: taskId,
  tool_use_id: toolUseId,
  description: 'Loop',
  is_backgrounded: true,
  task_type: 'local_bash'
})
const taskUpdated = (taskId: string, patch: Record<string, unknown>) => ({
  type: 'system',
  subtype: 'task_updated',
  task_id: taskId,
  patch
})

const moves = (h: { saved(): AgentEvent[] }) =>
  h
    .saved()
    .filter((e): e is Extract<AgentEvent, { kind: 'session-move' }> => e.kind === 'session-move')

/** The panel opens the chat again with the new folder (what the task page's remount does). */
const reopen = (cwd: string) => mgr.hydrateSession({ ...TAB_OPTS, cwd })

test('mid-turn: the agent keeps working until the turn ends, then moves', async () => {
  const h = transportHarness()
  await startTab({ cwd: from })
  const f = h.fakes[0]
  await sendAndStart(f, 'u1')

  const info = await reopen(to)
  expect(info.cwd).toBe(from)
  expect(info.pendingCwd).toBe(to)
  await wait(20)
  expect(f.kills).toEqual([])
  expect(h.fakes).toHaveLength(1)
  expect(moves(h)).toMatchObject([{ phase: 'pending', from, to }])

  emitLine(f, sj.success('done'))
  emitLine(f, sj.lifecycle('u1', 'completed'))
  await until(() => h.fakes.length === 2)
  expect(f.kills.length).toBeGreaterThan(0)
  expect(mgr.getSessionInfo(TAB_OPTS.tabId)).toMatchObject({ cwd: to })
  expect(mgr.getSessionInfo(TAB_OPTS.tabId)?.pendingCwd).toBeUndefined()
  await until(() => moves(h).length === 2)
  expect(moves(h)[1]).toMatchObject({ phase: 'moved', from, to })
  expect(moves(h)[1]?.stopped).toBeUndefined()
})

test('a background sub-agent outliving its turn: the move waits for its end', async () => {
  const h = transportHarness()
  await startTab({ cwd: from })
  const f = h.fakes[0]
  await sendAndStart(f, 'u1')
  emitLine(f, sj.toolUse('toolu_a', 'Agent', { prompt: 'x', run_in_background: true }))
  emitLine(f, agentStarted('a1', 'toolu_a'))
  emitLine(f, asyncLaunched('toolu_a', 'a1'))
  emitLine(f, sj.success('launched'))
  emitLine(f, sj.lifecycle('u1', 'completed'))
  await until(() => mgr.getChatSessionState(SESSION) === 'background')

  await reopen(to)
  await wait(20)
  expect(f.kills).toEqual([])
  expect(h.fakes).toHaveLength(1)

  emitLine(f, taskNotification('a1', 'toolu_a', 'completed'))
  await until(() => h.fakes.length === 2)
  expect(mgr.getSessionInfo(TAB_OPTS.tabId)).toMatchObject({ cwd: to })
})

test('a background command: the move waits for its end', async () => {
  const h = transportHarness()
  await startTab({ cwd: from })
  const f = h.fakes[0]
  await sendAndStart(f, 'u1')
  emitLine(f, sj.toolUse('toolu_b', 'Bash', { command: 'sleep 150', run_in_background: true }))
  emitLine(f, commandStarted('t1', 'toolu_b'))
  emitLine(f, sj.success('started'))
  emitLine(f, sj.lifecycle('u1', 'completed'))
  await until(
    () =>
      mgr.listChatSessions().find((s) => s.sessionId === SESSION)?.backgroundJobs === 1 &&
      mgr.getSessionTerminalState(TAB_OPTS.tabId) === 'idle'
  )

  await reopen(to)
  await wait(20)
  expect(f.kills).toEqual([])

  emitLine(f, taskUpdated('t1', { status: 'completed', end_time: 1 }))
  await until(() => h.fakes.length === 2)
  expect(mgr.getSessionInfo(TAB_OPTS.tabId)).toMatchObject({ cwd: to })
})

test('nothing running: it moves at once, and the chat says so', async () => {
  const h = transportHarness()
  await startTab({ cwd: from })
  const f = h.fakes[0]
  await until(() => mgr.getSessionTerminalState(TAB_OPTS.tabId) === 'idle')

  const info = await reopen(to)
  expect(info.cwd).toBe(to)
  expect(info.pendingCwd).toBeUndefined()
  expect(f.kills.length).toBeGreaterThan(0)
  await until(() => h.fakes.length === 2)
  await until(() => moves(h).length === 1)
  expect(moves(h)).toMatchObject([{ phase: 'moved', from, to }])
})

test('a chat never started moves at once without starting one', async () => {
  const h = transportHarness()
  await mgr.hydrateSession({ ...TAB_OPTS, cwd: from })
  const info = await reopen(to)
  expect(info.cwd).toBe(to)
  await wait(20)
  expect(h.fakes).toHaveLength(0)
})

test('the folder changes back before the move: no move', async () => {
  const h = transportHarness()
  await startTab({ cwd: from })
  const f = h.fakes[0]
  await sendAndStart(f, 'u1')
  await reopen(to)
  const back = await reopen(from)
  expect(back.cwd).toBe(from)
  expect(back.pendingCwd).toBeUndefined()

  emitLine(f, sj.success('done'))
  emitLine(f, sj.lifecycle('u1', 'completed'))
  await until(() => mgr.getSessionTerminalState(TAB_OPTS.tabId) === 'idle')
  await wait(30)
  expect(f.kills).toEqual([])
  expect(h.fakes).toHaveLength(1)
  expect(moves(h).map((m) => m.phase)).toEqual(['pending', 'cancelled'])
})

test('a second reopen with the same new folder records one pending move', async () => {
  const h = transportHarness()
  await startTab({ cwd: from })
  await sendAndStart(h.fakes[0]!, 'u1')
  await reopen(to)
  await reopen(to)
  await wait(10)
  expect(moves(h).map((m) => m.phase)).toEqual(['pending'])
})

test('the old folder is gone: it moves at once, even mid-turn', async () => {
  const h = transportHarness()
  await startTab({ cwd: from })
  const f = h.fakes[0]
  await sendAndStart(f, 'u1')
  rmSync(from, { recursive: true, force: true })

  const info = await reopen(to)
  expect(info.cwd).toBe(to)
  expect(f.kills.length).toBeGreaterThan(0)
  await until(() => moves(h).some((m) => m.phase === 'moved'))
  expect(moves(h).at(-1)).toMatchObject({ phase: 'moved', from, to, stopped: { turn: true } })
})

test('Move now: moves while background work runs, naming what it stopped', async () => {
  const h = transportHarness()
  await startTab({ cwd: from })
  const f = h.fakes[0]
  await sendAndStart(f, 'u1')
  emitLine(f, sj.toolUse('toolu_a', 'Agent', { prompt: 'x', run_in_background: true }))
  emitLine(f, agentStarted('a1', 'toolu_a'))
  emitLine(f, asyncLaunched('toolu_a', 'a1'))
  emitLine(f, sj.toolUse('toolu_b', 'Bash', { command: 'sleep 150', run_in_background: true }))
  emitLine(f, commandStarted('t1', 'toolu_b'))
  emitLine(f, sj.success('launched'))
  emitLine(f, sj.lifecycle('u1', 'completed'))
  await until(() => mgr.getChatSessionState(SESSION) === 'background')
  await reopen(to)

  await mgr.moveSessionNow(TAB_OPTS.tabId)
  expect(f.kills.length).toBeGreaterThan(0)
  await until(() => h.fakes.length === 2)
  expect(mgr.getSessionInfo(TAB_OPTS.tabId)).toMatchObject({ cwd: to })
  await until(() => moves(h).some((m) => m.phase === 'moved'))
  expect(moves(h).at(-1)).toMatchObject({
    phase: 'moved',
    from,
    to,
    stopped: { subAgents: 1, jobs: 1 }
  })
})

test('Move now with no move waiting is refused', async () => {
  transportHarness()
  await startTab({ cwd: from })
  await expect(mgr.moveSessionNow(TAB_OPTS.tabId)).rejects.toThrow(/No folder move/)
})

test('after a restart, a move the history left waiting is over: the chat says so', async () => {
  const waiting: AgentEvent = { kind: 'session-move', phase: 'pending', from: '/a', to: '/b' }
  const h = transportHarness({ history: [{ seq: 0, event: waiting }] })
  await mgr.hydrateSession({ ...TAB_OPTS, cwd: from })
  expect(moves(h).map((e) => e.phase)).toEqual(['cancelled'])
})

test('after a restart, a finished move is not cancelled again', async () => {
  const history: AgentEvent[] = [
    { kind: 'session-move', phase: 'pending', from: '/a', to: '/b' },
    { kind: 'session-move', phase: 'moved', from: '/a', to: '/b' }
  ]
  const h = transportHarness({ history: history.map((event, seq) => ({ seq, event })) })
  await mgr.hydrateSession({ ...TAB_OPTS, cwd: from })
  expect(moves(h)).toEqual([])
})
