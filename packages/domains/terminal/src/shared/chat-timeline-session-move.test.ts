/**
 * The chat's folder changes (the task's worktree is linked or unlinked): the
 * transport waits for running work, then moves the agent. The timeline holds the
 * waiting move (the composer's bar, with "Move now") and shows the done move as a
 * notice row — warning when the move stopped work.
 */
import { expect, test } from 'vitest'
import type { AgentEvent } from '@slayzone/terminal-contracts'
import { initialState, reducer, type ChatTimelineState } from './chat-timeline'

const run = (events: AgentEvent[], state: ChatTimelineState = initialState()) =>
  events.reduce((s, event) => reducer(s, { type: 'event', event }), state)

const pending: AgentEvent = {
  kind: 'session-move',
  phase: 'pending',
  from: '/repo',
  to: '/repo/wt'
}

test('a waiting move is state, not a row', () => {
  const s = run([pending])
  expect(s.pendingMove).toEqual({ from: '/repo', to: '/repo/wt' })
  expect(s.timeline.length).toBe(0)
})

test('a cancelled move clears it, with no row', () => {
  const s = run([
    pending,
    { kind: 'session-move', phase: 'cancelled', from: '/repo', to: '/repo/wt' }
  ])
  expect(s.pendingMove).toBeNull()
  expect(s.timeline.length).toBe(0)
})

test('a done move clears it and says where the agent runs now', () => {
  const s = run([pending, { kind: 'session-move', phase: 'moved', from: '/repo', to: '/repo/wt' }])
  expect(s.pendingMove).toBeNull()
  const row = s.timeline.at(-1)
  expect(row).toMatchObject({ kind: 'notice', level: 'info', code: 'session-moved' })
  expect(row && 'text' in row ? row.text : '').toContain('/repo/wt')
})

test('a move that stopped work warns, naming what stopped', () => {
  const s = run([
    {
      kind: 'session-move',
      phase: 'moved',
      from: '/repo',
      to: '/repo/wt',
      stopped: { turn: true, subAgents: 2, jobs: 1 }
    }
  ])
  const row = s.timeline.at(-1)
  expect(row).toMatchObject({ kind: 'notice', level: 'warning', code: 'session-moved' })
  const text = row && 'text' in row ? row.text : ''
  expect(text).toContain('the turn')
  expect(text).toContain('2 sub-agents')
  expect(text).toContain('1 background job')
})
