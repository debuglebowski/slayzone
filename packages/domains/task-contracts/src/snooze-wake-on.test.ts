import { describe, expect, test } from 'vitest'
import type { ColumnConfig } from '@slayzone/workflow'
import {
  evaluateSnoozeWakeOn,
  isTaskSnoozed,
  isUnread,
  parseSnoozeWakeOn,
  resolveSnoozeWatchState,
  describeSnoozeWait,
  snoozeOfWrite,
  snoozeWatchMet,
  wakesFromSnooze,
  type SnoozeWakeOn,
  type SnoozeWatchFacts
} from './snooze'

const NOW = Date.parse('2026-12-09T12:00:00Z')
const LATER = '2026-12-09T13:00:00.000Z'
const EARLIER = '2026-12-09T11:00:00.000Z'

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

const untilDone = (taskId = 'a'): SnoozeWakeOn['watches'][number] => ({
  taskId,
  state: { kind: 'status', status: 'done' }
})

describe('a snooze until another task reaches a state', () => {
  const wakeOn: SnoozeWakeOn = { match: 'all', watches: [untilDone()] }

  test('is snoozed with no time limit for as long as it waits', () => {
    expect(isTaskSnoozed({ snoozed_until: null, snooze_wake_on: wakeOn }, NOW)).toBe(true)
    expect(isTaskSnoozed({ snoozed_until: null, snooze_wake_on: null }, NOW)).toBe(false)
  })

  test('with a time limit: snoozed until the limit, then due (whichever comes first)', () => {
    expect(isTaskSnoozed({ snoozed_until: LATER, snooze_wake_on: wakeOn }, NOW)).toBe(true)
    expect(isTaskSnoozed({ snoozed_until: EARLIER, snooze_wake_on: wakeOn }, NOW)).toBe(false)
  })

  test('masks unread like a timed snooze', () => {
    const task = { needs_attention: true, snoozed_until: null, snooze_wake_on: wakeOn }
    expect(isUnread(task, NOW)).toBe(false)
    expect(isUnread({ ...task, snooze_wake_on: null }, NOW)).toBe(true)
  })
})

describe('writing a snooze', () => {
  const wakeOn: SnoozeWakeOn = { match: 'any', watches: [untilDone()] }

  test('either field replaces the whole snooze; the other is cleared', () => {
    expect(snoozeOfWrite({})).toBeUndefined()
    expect(snoozeOfWrite({ snoozedUntil: LATER })).toEqual({ until: LATER, wakeOn: null })
    expect(snoozeOfWrite({ snoozedUntil: null })).toEqual({ until: null, wakeOn: null })
    expect(snoozeOfWrite({ snoozeWakeOn: wakeOn })).toEqual({ until: null, wakeOn })
    expect(snoozeOfWrite({ snoozedUntil: LATER, snoozeWakeOn: wakeOn })).toEqual({
      until: LATER,
      wakeOn
    })
  })

  test('unsnoozing (snoozedUntil: null) wakes a task waiting on another task', () => {
    const before = { snoozed_until: null, snooze_wake_on: wakeOn }
    expect(wakesFromSnooze(before, { snoozedUntil: null })).toBe(true)
    expect(wakesFromSnooze(before, { snoozeWakeOn: null })).toBe(true)
    // Re-snoozing (to a time, or to another condition): no wake.
    expect(wakesFromSnooze(before, { snoozedUntil: LATER })).toBe(false)
    expect(wakesFromSnooze(before, { snoozeWakeOn: wakeOn })).toBe(false)
    // Untouched: no wake.
    expect(wakesFromSnooze(before, {})).toBe(false)
  })

  test('timed snoozes wake as before', () => {
    const before = { snoozed_until: LATER, snooze_wake_on: null }
    expect(wakesFromSnooze(before, { snoozedUntil: null })).toBe(true)
    expect(wakesFromSnooze({ snoozed_until: EARLIER }, { snoozedUntil: null })).toBe(true)
    expect(wakesFromSnooze({ snoozed_until: null }, { snoozedUntil: null })).toBe(false)
    expect(wakesFromSnooze(before, { snoozedUntil: '2026-12-10T00:00:00.000Z' })).toBe(false)
  })
})

describe('parseSnoozeWakeOn', () => {
  test('reads a stored condition; anything malformed is none', () => {
    const wakeOn: SnoozeWakeOn = {
      match: 'all',
      watches: [
        untilDone(),
        { taskId: 'b', state: { kind: 'category', category: 'completed' }, metAt: NOW },
        { taskId: 'c', state: { kind: 'agent', agent: 'stopped' } }
      ]
    }
    expect(parseSnoozeWakeOn(JSON.stringify(wakeOn))).toEqual(wakeOn)
    expect(parseSnoozeWakeOn(wakeOn)).toEqual(wakeOn)
    expect(parseSnoozeWakeOn(null)).toBeNull()
    expect(parseSnoozeWakeOn('not json')).toBeNull()
    expect(parseSnoozeWakeOn({ match: 'all', watches: [] })).toBeNull()
    expect(parseSnoozeWakeOn({ match: 'some', watches: [untilDone()] })).toBeNull()
    expect(
      parseSnoozeWakeOn({
        match: 'all',
        watches: [{ taskId: 'a', state: { kind: 'agent', agent: 'dancing' } }]
      })
    ).toBeNull()
  })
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

describe('evaluateSnoozeWakeOn', () => {
  const two = (match: 'all' | 'any'): SnoozeWakeOn => ({
    match,
    watches: [untilDone('a'), untilDone('b')]
  })
  const factsOf =
    (byId: Record<string, SnoozeWatchFacts | null>) =>
    (id: string): SnoozeWatchFacts | null =>
      byId[id] ?? null

  test('nothing met: no change, no wake', () => {
    const r = evaluateSnoozeWakeOn(two('all'), factsOf({ a: facts(), b: facts() }), NOW)
    expect(r).toEqual({ wakeOn: two('all'), changed: false, wake: null })
  })

  test('all: a met watch is latched (stays met), the task wakes once every one was', () => {
    const first = evaluateSnoozeWakeOn(
      two('all'),
      factsOf({ a: facts({ status: 'done' }), b: facts() }),
      NOW
    )
    expect(first.changed).toBe(true)
    expect(first.wake).toBeNull()
    expect(first.wakeOn.watches.map((w) => w.metAt ?? null)).toEqual([NOW, null])

    // A moved back out of Done: still latched. B reaches Done: wake.
    const second = evaluateSnoozeWakeOn(
      first.wakeOn,
      factsOf({ a: facts(), b: facts({ status: 'done' }) }),
      NOW + 1
    )
    expect(second.wake).toEqual({ reason: 'met', taskIds: ['a', 'b'] })
  })

  test('any: the first watch met wakes it', () => {
    const r = evaluateSnoozeWakeOn(
      two('any'),
      factsOf({ a: facts(), b: facts({ status: 'done' }) }),
      NOW
    )
    expect(r.wake).toEqual({ reason: 'met', taskIds: ['b'] })
  })

  test('a watched task deleted or archived wakes it at once, naming that task', () => {
    const r = evaluateSnoozeWakeOn(two('all'), factsOf({ a: facts(), b: null }), NOW)
    expect(r.wake).toEqual({ reason: 'gone', taskIds: ['b'] })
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

describe('describeSnoozeWait', () => {
  const lookup = (id: string) =>
    ({ a: { title: 'Alpha', columns: COLUMNS }, b: { title: 'Beta', columns: COLUMNS } })[id]

  test('one task: its title and state', () => {
    expect(describeSnoozeWait({ match: 'all', watches: [untilDone('a')] }, lookup)).toBe(
      'Alpha is in Done'
    )
  })

  test('several: joined by and (all) or or (any); one met says so', () => {
    const watches = [
      { ...untilDone('a'), metAt: NOW },
      { taskId: 'b', state: { kind: 'agent', agent: 'stopped' } as const }
    ]
    expect(describeSnoozeWait({ match: 'all', watches }, lookup)).toBe(
      "Alpha is in Done ✓ and Beta's agent stops"
    )
    expect(describeSnoozeWait({ match: 'any', watches }, lookup)).toBe(
      "Alpha is in Done ✓ or Beta's agent stops"
    )
  })

  test('a task it cannot name', () => {
    expect(describeSnoozeWait({ match: 'all', watches: [untilDone('zzz')] }, lookup)).toBe(
      'a task is in Done'
    )
  })
})
