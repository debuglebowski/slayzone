/**
 * The terminal-state reducers as plain functions (`@slayzone/terminal/terminal-state`):
 * what desktop's zustand store (`useTerminalStateStore`, whose own suite covers every
 * rule through the store) and the phone's agent list both run. Here: the pure
 * contract — a patch from (state, event), the input never mutated, the clock passed in.
 */
import { expect, test } from 'vitest'
import {
  applyExit,
  applyWaiting,
  blockedTaskIds,
  taskBlockers,
  clearSession,
  applyHibernated,
  applyStateChange,
  EMPTY_TERMINAL_STATE,
  hydrate,
  reconcile,
  sessionStateOf,
  type TerminalStateData
} from './terminal-state-reducer'

const apply = (s: TerminalStateData, patch: Partial<TerminalStateData>): TerminalStateData => ({
  ...s,
  ...patch
})

test('a state change is a patch; the input state is never mutated', () => {
  const before = EMPTY_TERMINAL_STATE
  const patch = applyStateChange(before, 'a:a', 'running', 100)
  expect(patch.byId).toEqual({ 'a:a': 'running' })
  expect(patch.lastPushedAt).toEqual({ 'a:a': 100 })
  expect(before.byId).toEqual({})
  expect(sessionStateOf(apply(before, patch), 'a:a')).toBe('running')
})

test('an unknown session reads as starting', () => {
  expect(sessionStateOf(EMPTY_TERMINAL_STATE, 'x:x')).toBe('starting')
})

test('hibernated survives its own kill, flows on a real respawn', () => {
  let s = apply(EMPTY_TERMINAL_STATE, applyHibernated(EMPTY_TERMINAL_STATE, 'h:h', 1))
  s = apply(s, applyExit(s, 'h:h', 2))
  expect(sessionStateOf(s, 'h:h')).toBe('hibernated')
  s = apply(s, applyStateChange(s, 'h:h', 'dead', 3))
  expect(sessionStateOf(s, 'h:h')).toBe('hibernated')
  s = apply(s, applyStateChange(s, 'h:h', 'running', 4))
  expect(sessionStateOf(s, 'h:h')).toBe('running')
})

test('hydrate fills only unknown sessions', () => {
  let s = apply(EMPTY_TERMINAL_STATE, applyStateChange(EMPTY_TERMINAL_STATE, 'a:a', 'running', 1))
  s = apply(
    s,
    hydrate(s, [
      { sessionId: 'a:a', state: 'idle' },
      { sessionId: 'b:b', state: 'idle', backgroundJobs: 2 }
    ])
  )
  expect(sessionStateOf(s, 'a:a')).toBe('running')
  expect(sessionStateOf(s, 'b:b')).toBe('idle')
  expect(s.workById['b:b']).toEqual({ jobs: 2 })
})

test('reconcile: a push newer than the fetch wins over its snapshot', () => {
  let s = apply(EMPTY_TERMINAL_STATE, applyStateChange(EMPTY_TERMINAL_STATE, 'a:a', 'running', 50))
  s = apply(s, reconcile(s, [{ sessionId: 'a:a', state: 'idle' }], undefined, 10))
  expect(sessionStateOf(s, 'a:a')).toBe('running')
  s = apply(s, reconcile(s, [], [], 100))
  expect(sessionStateOf(s, 'a:a')).toBe('dead')
})

test('a partial list (a hub did not answer) marks nothing dead and keeps job counts it lacks', () => {
  let s: TerminalStateData = EMPTY_TERMINAL_STATE
  s = apply(s, reconcile(s, [{ sessionId: 'a:a', state: 'running', backgroundJobs: 2 }]))
  expect(sessionStateOf(s, 'a:a')).toBe('running')
  // The hub holding a:a failed to answer: its absence says nothing.
  s = apply(s, reconcile(s, [], undefined, undefined, { complete: false }))
  expect(sessionStateOf(s, 'a:a')).toBe('running')
  expect(s.workById['a:a']).toEqual({ jobs: 2 })
  // A session it did list is still adopted.
  s = apply(
    s,
    reconcile(s, [{ sessionId: 'a:a', state: 'idle' }], undefined, undefined, { complete: false })
  )
  expect(sessionStateOf(s, 'a:a')).toBe('idle')
  // A complete list converges as before.
  s = apply(s, reconcile(s, []))
  expect(sessionStateOf(s, 'a:a')).toBe('dead')
})

test('waiting: a push replaces the pair; nothing pending drops the entry', () => {
  let s: TerminalStateData = EMPTY_TERMINAL_STATE
  const waitingOn = { permission: { toolName: 'Bash', since: 1 } }
  s = apply(s, applyWaiting(s, 'a:a', { waitingOn, awaitingUser: true }, 10))
  expect(s.waitingById['a:a']).toEqual({ waitingOn, awaitingUser: true })
  expect(s.lastPushedAt['a:a']).toBe(10)
  s = apply(s, applyWaiting(s, 'a:a', { awaitingUser: true }, 11))
  expect(s.waitingById['a:a']).toEqual({ awaitingUser: true })
  s = apply(s, applyWaiting(s, 'a:a', {}, 12))
  expect('a:a' in s.waitingById).toBe(false)
})

test('waiting: an exit or a forgotten session drops it', () => {
  let s: TerminalStateData = EMPTY_TERMINAL_STATE
  s = apply(s, applyWaiting(s, 'a:a', { awaitingUser: true }, 1))
  s = apply(s, applyWaiting(s, 'b:b', { awaitingUser: true }, 1))
  s = apply(s, applyExit(s, 'a:a', 2))
  expect('a:a' in s.waitingById).toBe(false)
  s = apply(s, clearSession(s, 'b:b'))
  expect('b:b' in s.waitingById).toBe(false)
})

test('waiting: hydrate fills it, reconcile converges to the list (fresher pushes kept)', () => {
  let s: TerminalStateData = EMPTY_TERMINAL_STATE
  s = apply(s, hydrate(s, [{ sessionId: 'a:a', state: 'idle', awaitingUser: true }]))
  expect(s.waitingById['a:a']).toEqual({ awaitingUser: true })
  // The list says nothing pending any more.
  s = apply(s, reconcile(s, [{ sessionId: 'a:a', state: 'idle' }]))
  expect('a:a' in s.waitingById).toBe(false)
  const waitingOn = { subagents: ['x'] }
  s = apply(s, reconcile(s, [{ sessionId: 'a:a', state: 'idle', waitingOn }]))
  expect(s.waitingById['a:a']).toEqual({ waitingOn })
  // A push newer than the fetch wins over the snapshot.
  s = apply(s, applyWaiting(s, 'a:a', {}, 100))
  s = apply(s, reconcile(s, [{ sessionId: 'a:a', state: 'idle', waitingOn }], undefined, 50))
  expect('a:a' in s.waitingById).toBe(false)
  // A partial list keeps what it lacks.
  s = apply(s, applyWaiting(s, 'b:b', { awaitingUser: true }, 200))
  s = apply(s, reconcile(s, [], undefined, 300, { complete: false }))
  expect(s.waitingById['b:b']).toEqual({ awaitingUser: true })
})

test('blockedTaskIds: tasks with any blocked session (main or another tab), sorted', () => {
  let s: TerminalStateData = EMPTY_TERMINAL_STATE
  s = apply(s, applyWaiting(s, 't2:t2', { awaitingUser: true }, 1))
  s = apply(
    s,
    applyWaiting(s, 't1:tab', { waitingOn: { permission: { toolName: null, since: 1 } } }, 1)
  )
  s = apply(
    s,
    applyWaiting(s, 't3:t3', { waitingOn: { lastNotification: { type: 'idle_prompt', at: 1 } } }, 1)
  )
  expect(blockedTaskIds(s.waitingById)).toEqual(['t1', 't2'])
})

test('taskBlockers: what blocks each task; a question on any session beats a permission', () => {
  let s: TerminalStateData = EMPTY_TERMINAL_STATE
  const perm = { waitingOn: { permission: { toolName: 'Bash', since: 1 } } }
  s = apply(s, applyWaiting(s, 't1:t1', perm, 1))
  s = apply(s, applyWaiting(s, 't2:t2', perm, 1))
  s = apply(s, applyWaiting(s, 't2:tab', { awaitingUser: true }, 1))
  s = apply(
    s,
    applyWaiting(s, 't3:t3', { waitingOn: { lastNotification: { type: 'idle_prompt', at: 1 } } }, 1)
  )
  expect(taskBlockers(s.waitingById)).toEqual(['t1:permission', 't2:question'])
})

test('sinceById: a state change stamps when the new state began; the same state keeps it', () => {
  let s = apply(EMPTY_TERMINAL_STATE, applyStateChange(EMPTY_TERMINAL_STATE, 'a:a', 'running', 100))
  expect(s.sinceById['a:a']).toBe(100)
  s = apply(s, applyStateChange(s, 'a:a', 'running', 200))
  expect(s.sinceById['a:a']).toBe(100)
  s = apply(s, applyStateChange(s, 'a:a', 'idle', 300))
  expect(s.sinceById['a:a']).toBe(300)
})

test('sinceById: exit and hibernate stamp; the kill’s swallowed dead does not', () => {
  let s = apply(EMPTY_TERMINAL_STATE, applyStateChange(EMPTY_TERMINAL_STATE, 'a:a', 'running', 100))
  s = apply(s, applyHibernated(s, 'a:a', 200))
  expect(s.sinceById['a:a']).toBe(200)
  s = apply(s, applyStateChange(s, 'a:a', 'dead', 300))
  expect(s.sinceById['a:a']).toBe(200)
  s = apply(s, applyStateChange(s, 'a:a', 'running', 400))
  expect(s.sinceById['a:a']).toBe(400)
  s = apply(s, applyExit(s, 'a:a', 500))
  expect(s.sinceById['a:a']).toBe(500)
})

test('sinceById: unknown after hydrate or a reconcile-adopted change; cleared with the session', () => {
  let s = apply(
    EMPTY_TERMINAL_STATE,
    hydrate(EMPTY_TERMINAL_STATE, [{ sessionId: 'a:a', state: 'running' }])
  )
  expect(s.sinceById['a:a']).toBeUndefined()
  s = apply(s, applyStateChange(s, 'b:b', 'running', 100))
  s = apply(
    s,
    reconcile(s, [
      { sessionId: 'a:a', state: 'running' },
      { sessionId: 'b:b', state: 'idle' }
    ])
  )
  expect(s.byId['b:b']).toBe('idle')
  expect('b:b' in s.sinceById).toBe(false)
  s = apply(s, applyStateChange(s, 'a:a', 'idle', 200))
  s = apply(s, clearSession(s, 'a:a'))
  expect('a:a' in s.sinceById).toBe(false)
})
