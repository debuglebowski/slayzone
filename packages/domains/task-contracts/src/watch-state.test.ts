/**
 * The states a blocker is waited for (`blocker-wait.ts`): when one is met, and how a
 * state is typed (the CLI's `slay tasks blockers --until`).
 */
import { describe, expect, test } from 'vitest'
import type { ColumnConfig } from '@slayzone/workflow'
import { resolveSnoozeWatchState, snoozeWatchMet, type SnoozeWatchFacts } from './snooze'

const COLUMNS: ColumnConfig[] = [
  { id: 'todo', label: 'Todo', color: 'gray', position: 0, category: 'unstarted' },
  { id: 'review', label: 'Review', color: 'blue', position: 1, category: 'started' },
  { id: 'done', label: 'Done', color: 'green', position: 2, category: 'completed' },
  { id: 'nope', label: 'Nope', color: 'red', position: 3, category: 'canceled' }
]

const facts = (over: Partial<SnoozeWatchFacts> = {}): SnoozeWatchFacts => ({
  status: 'todo',
  columns: COLUMNS,
  mainState: undefined,
  agentGroup: 'none',
  ...over
})

describe('snoozeWatchMet', () => {
  test('status: the exact column', () => {
    const state = { kind: 'status', status: 'done' } as const
    expect(snoozeWatchMet(state, facts({ status: 'done' }))).toBe(true)
    expect(snoozeWatchMet(state, facts({ status: 'review' }))).toBe(false)
  })

  test('category: any column of it in the watched task’s project', () => {
    const state = { kind: 'category', category: 'completed' } as const
    expect(snoozeWatchMet(state, facts({ status: 'done' }))).toBe(true)
    expect(snoozeWatchMet(state, facts({ status: 'nope' }))).toBe(false)
    expect(snoozeWatchMet(state, facts({ status: 'todo' }))).toBe(false)
  })

  test('agent stopped: its main agent finished its turn, errored, or paused', () => {
    const state = { kind: 'agent', agent: 'stopped' } as const
    for (const s of ['idle', 'error', 'background', 'hibernated'] as const)
      expect(snoozeWatchMet(state, facts({ mainState: s }))).toBe(true)
    for (const s of ['running', 'starting', undefined] as const)
      expect(snoozeWatchMet(state, facts({ mainState: s }))).toBe(false)
  })

  test('agent running / needs you: its agent group', () => {
    expect(
      snoozeWatchMet({ kind: 'agent', agent: 'running' }, facts({ mainState: 'running' }))
    ).toBe(true)
    expect(
      snoozeWatchMet({ kind: 'agent', agent: 'running' }, facts({ mainState: 'starting' }))
    ).toBe(true)
    expect(
      snoozeWatchMet({ kind: 'agent', agent: 'needs-you' }, facts({ agentGroup: 'needs-you' }))
    ).toBe(true)
    expect(
      snoozeWatchMet({ kind: 'agent', agent: 'needs-you' }, facts({ agentGroup: 'idle' }))
    ).toBe(false)
  })
})

describe('resolveSnoozeWatchState: a state as typed (the CLI)', () => {
  test('agent words, then a column of the watched task’s project, then a category', () => {
    expect(resolveSnoozeWatchState('stopped', COLUMNS)).toEqual({ kind: 'agent', agent: 'stopped' })
    expect(resolveSnoozeWatchState('needs-you', COLUMNS)).toEqual({
      kind: 'agent',
      agent: 'needs-you'
    })
    expect(resolveSnoozeWatchState('Review', COLUMNS)).toEqual({ kind: 'status', status: 'review' })
    expect(resolveSnoozeWatchState('done', COLUMNS)).toEqual({ kind: 'status', status: 'done' })
    expect(resolveSnoozeWatchState('completed', COLUMNS)).toEqual({
      kind: 'category',
      category: 'completed'
    })
  })

  test('a prefix says which kind; unknown is null', () => {
    expect(resolveSnoozeWatchState('category:canceled', COLUMNS)).toEqual({
      kind: 'category',
      category: 'canceled'
    })
    expect(resolveSnoozeWatchState('status:Done', COLUMNS)).toEqual({
      kind: 'status',
      status: 'done'
    })
    expect(resolveSnoozeWatchState('agent:running', COLUMNS)).toEqual({
      kind: 'agent',
      agent: 'running'
    })
    expect(resolveSnoozeWatchState('agent:dancing', COLUMNS)).toBeNull()
    expect(resolveSnoozeWatchState('nowhere', COLUMNS)).toBeNull()
  })
})
