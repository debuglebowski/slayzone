/**
 * SuperSlay's Smart rule: a weighted blend of Importance, Quick, Unblocks and Waited,
 * with a close meeting and a tired rest meter on top.
 */
import { describe, expect, it } from 'vitest'
import {
  smartContextFromRest,
  DEFAULT_SMART_WEIGHTS,
  handleMinutes,
  nextTurnMinutes,
  parseSmartWeights,
  smartCompare,
  smartPresetOf,
  smartScore,
  smartSize,
  smartWhy,
  SMART_PRESETS,
  type SmartContext
} from './superslay-smart'
import type { SuperSlayTask, WaitingTask } from './superslay'

const NOW = Date.parse('2026-06-15T12:00:00Z')

const task = (id: string, over: Partial<SuperSlayTask> = {}): SuperSlayTask => ({
  id,
  project_id: 'p1',
  parent_id: null,
  title: id,
  status: 'in_progress',
  priority: 3,
  due_date: null,
  task_size_estimate: null,
  agent_id: 'claude-code',
  pinned: false,
  is_blocked: false,
  archived_at: null,
  needs_attention: false,
  needs_attention_at: null,
  agent_state_at: null,
  last_interaction_at: null,
  created_at: '2026-01-01T00:00:00Z',
  snoozed_until: null,
  ...over
})

const w = (
  id: string,
  reason: WaitingTask['reason'],
  over: Partial<SuperSlayTask> = {},
  waitedMin = 0
): WaitingTask => ({ task: task(id, over), reason, since: NOW - waitedMin * 60_000 })

const ctx = (over: Partial<SmartContext> = {}): SmartContext => ({
  now: NOW,
  meetingInMinutes: null,
  restMeter: null,
  nextTurnTimeEstimateOf: () => null,
  ...over
})

const order = (list: WaitingTask[], weights = DEFAULT_SMART_WEIGHTS, c = ctx()): string[] =>
  [...list].sort((a, b) => smartCompare(weights, a, b, c)).map((x) => x.task.id)

describe('size and your time', () => {
  it('reads points as T-shirt sizes; none counts as M', () => {
    expect([1, 2, 3, 5, 8, 16, null].map((p) => smartSize(p))).toEqual([
      'XS',
      'S',
      'M',
      'L',
      'XL',
      'XL',
      'M'
    ])
    // Other scales' points land on the nearest size.
    expect(smartSize(4)).toBe('M')
  })

  it('a question, permission or crash takes about a minute whatever the size', () => {
    for (const r of ['asks', 'permission', 'error'] as const) expect(handleMinutes(r, 8)).toBe(1)
  })

  it('a finished task is a review that scales with size', () => {
    expect([1, 2, 3, 5, 8].map((p) => handleMinutes('finished', p))).toEqual([2, 5, 15, 30, 60])
    expect(handleMinutes('background', null)).toBe(15)
  })

  it('a new task takes a few minutes to start, whatever the size', () => {
    expect(handleMinutes('new', 8)).toBe(5)
  })
})

describe('next run', () => {
  it('the agent-stated minutes win', () => {
    expect(
      nextTurnMinutes(w('a', 'permission'), ctx({ nextTurnTimeEstimateOf: () => 40 }))
    ).toEqual({
      minutes: 40,
      stated: true
    })
  })

  it('else a question on an L / XL task is guessed at its review minutes', () => {
    expect(nextTurnMinutes(w('a', 'asks', { task_size_estimate: 5 }), ctx())).toEqual({
      minutes: 30,
      stated: false
    })
    expect(nextTurnMinutes(w('a', 'new', { task_size_estimate: 8 }), ctx())).toEqual({
      minutes: 60,
      stated: false
    })
    expect(nextTurnMinutes(w('a', 'asks', { task_size_estimate: 3 }), ctx())).toBeNull()
    expect(nextTurnMinutes(w('a', 'finished', { task_size_estimate: 8 }), ctx())).toBeNull()
  })
})

describe('presets and weights', () => {
  it('Balanced is the default', () => {
    expect(smartPresetOf(DEFAULT_SMART_WEIGHTS)).toBe('balanced')
    expect(SMART_PRESETS.map((p) => p.key)).toEqual(['balanced', 'busy', 'deadlines', 'clear'])
  })

  it('weights matching no preset are custom', () => {
    expect(smartPresetOf({ importance: 2, quick: 2, unblocks: 2, waited: 2 })).toBeNull()
  })

  it('parses stored weights, clamped to 0–5; anything else: the default', () => {
    expect(parseSmartWeights({ importance: 9, quick: -1, unblocks: 2.4, waited: 'x' })).toEqual({
      importance: 5,
      quick: 0,
      unblocks: 2,
      waited: DEFAULT_SMART_WEIGHTS.waited
    })
    expect(parseSmartWeights(null)).toEqual(DEFAULT_SMART_WEIGHTS)
  })
})

describe('order', () => {
  it('Importance alone: urgent and due first', () => {
    const weights = { importance: 5, quick: 0, unblocks: 0, waited: 0 }
    const list = [
      w('low', 'asks', { priority: 4 }),
      w('urgent', 'asks', { priority: 1 }),
      w('due', 'asks', { priority: 4, due_date: '2026-06-15' })
    ]
    expect(order(list, weights)).toEqual(['urgent', 'due', 'low'])
  })

  it('Quick alone: a permission before a big review', () => {
    const weights = { importance: 0, quick: 5, unblocks: 0, waited: 0 }
    const list = [w('review', 'finished', { task_size_estimate: 8 }), w('perm', 'permission')]
    expect(order(list, weights)).toEqual(['perm', 'review'])
  })

  it('Unblocks alone: the longest next run first', () => {
    const weights = { importance: 0, quick: 0, unblocks: 5, waited: 0 }
    const runs: Record<string, number> = { short: 5, long: 90 }
    const list = [w('short', 'asks'), w('none', 'asks'), w('long', 'asks')]
    expect(order(list, weights, ctx({ nextTurnTimeEstimateOf: (id) => runs[id] ?? null }))).toEqual(
      ['long', 'short', 'none']
    )
  })

  it('Waited alone: the longest waiting first', () => {
    const weights = { importance: 0, quick: 0, unblocks: 0, waited: 5 }
    expect(order([w('a', 'asks', {}, 5), w('b', 'asks', {}, 50)], weights)).toEqual(['b', 'a'])
  })

  it('a close meeting: tasks that fit before it go first', () => {
    const list = [
      w('big', 'finished', { priority: 1, due_date: '2026-06-15', task_size_estimate: 8 }),
      w('quick', 'permission', { priority: 5 })
    ]
    expect(order(list)).toEqual(['big', 'quick'])
    expect(order(list, DEFAULT_SMART_WEIGHTS, ctx({ meetingInMinutes: 8 }))).toEqual([
      'quick',
      'big'
    ])
    // A meeting far off changes nothing.
    expect(order(list, DEFAULT_SMART_WEIGHTS, ctx({ meetingInMinutes: 120 }))).toEqual([
      'big',
      'quick'
    ])
  })

  it('a tired rest meter: quick ones rise, big reviews sink', () => {
    const list = [
      w('big', 'finished', { priority: 1, due_date: '2026-06-15', task_size_estimate: 5 }, 30),
      w('quick', 'asks', { priority: 4 })
    ]
    expect(order(list)).toEqual(['big', 'quick'])
    expect(order(list, DEFAULT_SMART_WEIGHTS, ctx({ restMeter: 0.9 }))).toEqual(['quick', 'big'])
  })
})

describe('why here', () => {
  it('fits before the meeting wins', () => {
    expect(
      smartWhy(DEFAULT_SMART_WEIGHTS, w('a', 'permission'), ctx({ meetingInMinutes: 5 }))
    ).toMatchObject({ key: 'fits', label: 'fits · ~1 min' })
  })

  it('else the input that adds the most', () => {
    const c = ctx({ nextTurnTimeEstimateOf: () => 90 })
    expect(smartWhy(DEFAULT_SMART_WEIGHTS, w('a', 'asks', { priority: 4 }), c)).toMatchObject({
      key: 'unblocks',
      label: 'unblocks ~90 min'
    })
    expect(
      smartWhy(
        DEFAULT_SMART_WEIGHTS,
        w('b', 'asks', { priority: 1, due_date: '2026-06-14' }),
        ctx()
      )
    ).toMatchObject({ key: 'importance', label: 'overdue' })
    expect(
      smartWhy({ importance: 0, quick: 0, unblocks: 0, waited: 5 }, w('c', 'asks', {}, 40), ctx())
    ).toMatchObject({ key: 'waited', label: 'waited 40 min' })
  })

  it('the breakdown: each input’s share of the score', () => {
    const why = smartWhy(DEFAULT_SMART_WEIGHTS, w('a', 'permission', {}, 30), ctx())
    const total = why.shares.reduce((s, x) => s + x.share, 0)
    expect(total).toBeCloseTo(1)
    expect(why.shares.map((s) => s.input)).toEqual(['importance', 'quick', 'unblocks', 'waited'])
  })

  it('scores are finite for a task with no known wait time', () => {
    const s = smartScore(DEFAULT_SMART_WEIGHTS, { ...w('a', 'asks'), since: null }, ctx())
    expect(Number.isFinite(s.score)).toBe(true)
  })
})

describe('smartContextFromRest', () => {
  const NOW = 1_000_000_000_000
  const ev = (kind: string, startMin: number) => ({ kind, start: NOW + startMin * 60_000 })

  it('nothing known: no meeting, no meter', () => {
    expect(smartContextFromRest(null, NOW)).toEqual({ meetingInMinutes: null, restMeter: null })
  })

  it('the meter, and the minutes until the next meeting', () => {
    expect(smartContextFromRest({ level: 0.9, now: null, next: ev('meeting', 20) }, NOW)).toEqual({
      meetingInMinutes: 20,
      restMeter: 0.9
    })
  })

  it('only a meeting counts: focus time or a rest next is none', () => {
    expect(
      smartContextFromRest({ level: null, now: null, next: ev('focus', 10) }, NOW).meetingInMinutes
    ).toBeNull()
  })

  it('in a meeting now: none to fit before', () => {
    expect(
      smartContextFromRest({ level: 0.2, now: ev('meeting', -5), next: ev('meeting', 25) }, NOW)
        .meetingInMinutes
    ).toBeNull()
  })
})
