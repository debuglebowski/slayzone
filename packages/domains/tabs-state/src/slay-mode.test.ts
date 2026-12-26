/**
 * Slay Mode: which waiting tasks it takes you through, in what order, how it moves
 * between them, and how a session counts what you slew and finished.
 */
import { describe, expect, it } from 'vitest'
import { DEFAULT_REST_SETTINGS } from '@slayzone/rest'
import type { NeedsYouScope } from '@slayzone/task-contracts'
import {
  DEFAULT_SLAY_MODE_SETTINGS,
  needsYouSince,
  nextInQueue,
  parseSlayModeSettings,
  prevInQueue,
  SLAY_MODE_REASONS,
  sessionLeftMs,
  answeredElsewhere,
  shownFate,
  sortRule,
  startTally,
  slayModeProjectIds,
  slayModeQueue,
  slayModeTakes,
  tallySession,
  untally,
  toggleLeftOut,
  waitReason,
  waitingTasks,
  snoozedAndBlockedTasks,
  type SlayModeBlocker,
  type SlayModeCondition,
  type SlayModeFacts,
  slayModeStep,
  slayModeLengthLabel,
  slayModeSessionMinutes,
  nextSnoozeWake,
  type SlayModeReason,
  type SlayModeSettings,
  type SlayModeSort,
  type SlayModeTask,
  type WaitingTask,
  nextSlayModeCorner,
  SLAY_MODE_CORNERS,
  toSlayModeCorner
} from './slay-mode'
import { slayModePanelsOnScreen } from './slay-mode-layout'
import { panelColumns } from './slay-mode-layout.testing'
import { DEFAULT_SMART_WEIGHTS } from './slay-mode-smart'

const task = (id: string, over: Partial<SlayModeTask> = {}): SlayModeTask => ({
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

const NOW = Date.parse('2026-06-15T12:00:00Z')
const facts = (over: Partial<SlayModeFacts> = {}): SlayModeFacts => ({
  now: NOW,
  controlledIds: new Set(),
  openTabIds: new Set(),
  tagsOf: () => [],
  ...over
})

const rules = (
  conditions: SlayModeCondition[] = [],
  sorts: SlayModeSort[] = [],
  op: 'and' | 'or' = 'and',
  leftOutTaskIds: string[] = []
): Pick<SlayModeSettings, 'conditions' | 'sorts' | 'leftOutTaskIds'> => ({
  conditions: { op, items: conditions },
  sorts,
  leftOutTaskIds
})

describe('waitReason', () => {
  const IN: NeedsYouScope = { stopped: true, asking: true }
  const ASKING_ONLY: NeedsYouScope = { stopped: false, asking: true }
  const OUT: NeedsYouScope = { stopped: false, asking: false }
  const t = { needs_attention: false, snoozed_until: null, is_blocked: false }

  it('a done task never waits on you, asking or not', () => {
    expect(waitReason(t, 'idle', false, IN, 'done')).toBeNull()
    expect(waitReason(t, 'error', 'permission', IN, 'done')).toBeNull()
  })

  it('outside the Needs you rules a stop waits on no one; an agent asking where they let it', () => {
    for (const state of ['idle', 'error', 'dead', undefined, 'background', 'hibernated'])
      expect(waitReason(t, state, false, ASKING_ONLY), String(state)).toBeNull()
    expect(waitReason(t, 'idle', 'question', ASKING_ONLY)).toBe('asks')
    expect(waitReason(t, 'idle', 'permission', ASKING_ONLY)).toBe('permission')
    expect(waitReason(t, 'idle', 'question', OUT)).toBeNull()
  })

  it('a blocker wins (a question before a permission), then an error, then a stop', () => {
    expect(waitReason({ ...t, needs_attention: true }, 'error', true, IN)).toBe('asks')
    expect(waitReason(t, 'running', 'question', IN)).toBe('asks')
    expect(waitReason(t, 'running', 'permission', IN)).toBe('permission')
    expect(waitReason(t, 'error', false, IN)).toBe('error')
    expect(waitReason(t, 'idle', false, IN)).toBe('finished')
    expect(waitReason(t, 'idle', null, IN)).toBe('finished')
  })

  it('a stop with subagents or background jobs still running is background work', () => {
    expect(waitReason(t, 'background', false, IN)).toBe('background')
  })

  it('unread alone does not decide', () => {
    for (const state of ['idle', 'error', 'background'])
      expect(waitReason({ ...t, needs_attention: true }, state, false, OUT)).toBeNull()
    expect(waitReason({ ...t, needs_attention: false }, 'idle', false, IN)).toBe('finished')
  })

  it('a snoozed task waits on no one, asking or not, until it wakes', () => {
    const snoozed = { ...t, needs_attention: true, snoozed_until: '2099-01-01T00:00:00Z' }
    for (const state of ['idle', 'error', 'background', 'running'])
      for (const blocked of [false, true, 'permission' as const])
        expect(waitReason(snoozed, state, blocked, IN)).toBeNull()
    expect(
      waitReason({ ...snoozed, snoozed_until: '2020-01-01T00:00:00Z' }, 'idle', false, IN)
    ).toBe('finished')
  })

  it('SLAY_MODE_REASONS lists the reasons in the order it tries them', () => {
    expect(SLAY_MODE_REASONS.map((r) => r.key)).toEqual([
      'asks',
      'permission',
      'error',
      'new',
      'finished',
      'background'
    ])
  })

  it('a paused agent is a stopped one: finished', () => {
    expect(waitReason(t, 'hibernated', false, IN)).toBe('finished')
  })

  it('a working agent is not waiting on you', () => {
    for (const state of ['running', 'starting']) expect(waitReason(t, state, false, IN)).toBeNull()
  })

  it('no live agent in the rules: on you (finished)', () => {
    for (const state of ['dead', undefined])
      expect(waitReason(t, state, false, IN)).toBe('finished')
    for (const state of ['dead', undefined]) expect(waitReason(t, state, false, OUT)).toBeNull()
  })

  it('a new task nobody touched yet is new, whatever its agent does at its prompt', () => {
    const fresh = { ...t, untouched: true }
    for (const state of ['idle', 'dead', undefined, 'background', 'hibernated'])
      expect(waitReason(fresh, state, false, IN), String(state)).toBe('new')
    expect(waitReason(fresh, 'running', false, IN)).toBeNull()
    // A blocker or a crash says more.
    expect(waitReason(fresh, 'idle', 'question', IN)).toBe('asks')
    expect(waitReason(fresh, 'error', false, IN)).toBe('error')
    expect(waitReason(fresh, 'idle', false, OUT)).toBeNull()
  })
})

describe('needsYouSince', () => {
  it('flagged: when the flag turned on; else when the agent got there; else the last activity', () => {
    expect(
      needsYouSince(task('a', { needs_attention: true, needs_attention_at: 5, agent_state_at: 9 }))
    ).toBe(5)
    expect(needsYouSince(task('a', { agent_state_at: 9, last_interaction_at: 3 }))).toBe(9)
    expect(needsYouSince(task('a', { last_interaction_at: 3 }))).toBe(3)
    expect(needsYouSince(task('a'))).toBeNull()
  })

  it('a new task nobody touched yet: since it was created', () => {
    const created_at = '2026-12-10T10:00:00.000Z'
    expect(needsYouSince(task('a', { untouched: true, created_at, agent_state_at: 9 }))).toBe(
      Date.parse(created_at)
    )
  })

  it('accepted from triage: since it was accepted', () => {
    const created_at = '2026-12-10T10:00:00.000Z'
    const accepted_at = Date.parse('2026-12-11T09:00:00.000Z')
    expect(needsYouSince(task('a', { untouched: true, created_at, accepted_at }))).toBe(accepted_at)
  })
})

describe('waitingTasks', () => {
  const states: Record<string, string> = {
    a: 'idle',
    b: 'running',
    c: 'error',
    d: 'idle',
    e: 'background'
  }
  // The default Needs you rules, in short: In progress needs you when stopped; an agent
  // asking needs you anywhere.
  const scopeOf = (t: SlayModeTask): NeedsYouScope => ({
    stopped: t.status === 'in_progress',
    asking: true
  })
  const input = (tasks: SlayModeTask[], blockers: Record<string, SlayModeBlocker> = {}) => ({
    tasks,
    stateOf: (id: string) => states[id],
    blockers: new Map(Object.entries(blockers)),
    stageOf: (t: SlayModeTask) =>
      t.status === 'done'
        ? ('done' as const)
        : t.status === 'inbox'
          ? ('triage' as const)
          : ('open' as const),
    scopeOf,
    now: 0
  })

  it('a task in triage waits in Triage, not here, unless its agent asks', () => {
    const fresh = { untouched: true, status: 'inbox', created_at: '2026-01-02T00:00:00Z' }
    const out = waitingTasks(input([task('a', fresh), task('c', fresh)], { c: 'question' }))
    expect(out.map((w) => [w.task.id, w.reason])).toEqual([['c', 'asks']])
  })

  it('every task waiting on you, with why and since when', () => {
    const out = waitingTasks(
      input(
        [
          task('a', { agent_state_at: 1 }),
          task('b'),
          task('c', { agent_state_at: 2 }),
          task('d', { status: 'todo' }),
          task('e')
        ],
        { b: 'question' }
      )
    )
    expect(out.map((w) => [w.task.id, w.reason, w.since])).toEqual([
      ['a', 'finished', 1],
      ['b', 'asks', null],
      ['c', 'error', 2],
      ['e', 'background', null]
    ])
  })

  it('an agent blocked on a question or permission waits on you, in any column', () => {
    const out = waitingTasks(
      input([task('b'), task('d', { status: 'todo' })], { b: 'question', d: 'permission' })
    )
    expect(out.map((w) => [w.task.id, w.reason])).toEqual([
      ['b', 'asks'],
      ['d', 'permission']
    ])
  })

  it('leaves out snoozed tasks, even asking ones, triage ones too', () => {
    const snoozed = { snoozed_until: '2099-01-01T00:00:00Z' }
    const out = waitingTasks(
      input([task('a', snoozed), task('b', snoozed), task('f', { ...snoozed, status: 'inbox' })], {
        b: 'question'
      })
    )
    expect(out).toEqual([])
  })

  it('leaves out a snoozed task until its snooze lapses', () => {
    const now = Date.parse('2026-06-01T12:00:00Z')
    const tasks = [
      task('a', { agent_state_at: 1, snoozed_until: '2026-06-01T13:00:00Z' }),
      task('b', { snoozed_until: '2026-06-01T13:00:00Z' }),
      task('c', { agent_state_at: 2, snoozed_until: '2026-06-01T11:00:00Z' })
    ]
    expect(waitingTasks({ ...input(tasks, { b: 'question' }), now }).map((w) => w.task.id)).toEqual(
      ['c']
    )
    const later = Date.parse('2026-06-01T13:00:01Z')
    expect(
      waitingTasks({ ...input(tasks, { b: 'question' }), now: later }).map((w) => w.task.id)
    ).toEqual(['a', 'b', 'c'])
  })

  it('leaves out blocked tasks (by hand, by a task) until unblocked, unless their agent asks', () => {
    const tasks = [
      task('a', { is_blocked: true }),
      task('b', { is_blocked: true }),
      task('c'),
      task('d'),
      task('g', { blocked_now: true })
    ]
    const out = waitingTasks({
      ...input(tasks, { b: 'question' }),
      blockedIds: new Set(['c'])
    })
    expect(out.map((w) => [w.task.id, w.reason])).toEqual([
      ['b', 'asks'],
      ['d', 'finished']
    ])
  })

  it('leaves out archived and done tasks', () => {
    const out = waitingTasks(
      input([task('a', { archived_at: '2026-01-02' }), task('d', { status: 'done' })])
    )
    expect(out).toEqual([])
  })
})

describe('snoozedAndBlockedTasks', () => {
  const stageOf = (t: SlayModeTask) =>
    t.status === 'done'
      ? ('done' as const)
      : t.status === 'inbox'
        ? ('triage' as const)
        : ('open' as const)
  const run = (
    tasks: SlayModeTask[],
    over: {
      blockers?: Record<string, SlayModeBlocker>
      blockedIds?: string[]
      states?: Record<string, string>
      rules?: ReturnType<typeof rules>
    } = {}
  ) => {
    const out = snoozedAndBlockedTasks(
      {
        tasks,
        stateOf: (id) => over.states?.[id] ?? 'idle',
        blockers: new Map(Object.entries(over.blockers ?? {})),
        blockedIds: new Set(over.blockedIds ?? []),
        stageOf,
        scopeOf: (t) => ({ stopped: t.status !== 'todo', asking: true }),
        now: NOW
      },
      over.rules ?? rules(),
      facts()
    )
    return { snoozed: out.snoozed.map((t) => t.id), blocked: out.blocked.map((t) => t.id) }
  }
  const later = (h: number): string => new Date(NOW + h * 3_600_000).toISOString()

  it('snoozed tasks, soonest wake first', () => {
    expect(
      run([
        task('a', { snoozed_until: later(5) }),
        task('c', { snoozed_until: later(1) }),
        task('d', { snoozed_until: later(-1) }),
        task('e')
      ])
    ).toEqual({ snoozed: ['c', 'a'], blocked: [] })
  })

  it('blocked tasks (by hand or by a task), unless their agent asks; a time to lift first', () => {
    expect(
      run(
        [
          task('a', { is_blocked: true }),
          task('b', { is_blocked: true, blocked_until: later(2) }),
          task('c'),
          task('d', { is_blocked: true })
        ],
        { blockedIds: ['c'], blockers: { d: 'question' } }
      )
    ).toEqual({ snoozed: [], blocked: ['b', 'a', 'c'] })
  })

  it('snoozed and blocked counts as snoozed', () => {
    expect(run([task('a', { is_blocked: true, snoozed_until: later(1) })])).toEqual({
      snoozed: ['a'],
      blocked: []
    })
  })

  it('whatever their agent does: a running one is still out of the queue', () => {
    expect(run([task('a', { snoozed_until: later(1) })], { states: { a: 'running' } })).toEqual({
      snoozed: ['a'],
      blocked: []
    })
  })

  it('leaves out what the Needs you rules would leave out once back', () => {
    expect(run([task('a', { snoozed_until: later(1), status: 'todo' })])).toEqual({
      snoozed: [],
      blocked: []
    })
  })

  it("leaves out what wouldn't come back to the queue: done, archived, triage, left out, not taken", () => {
    const snoozed = { snoozed_until: later(1) }
    expect(
      run(
        [
          task('a', { ...snoozed, status: 'done' }),
          task('b', { ...snoozed, archived_at: '2026-01-02' }),
          task('c', { ...snoozed, status: 'inbox' }),
          task('d', snoozed),
          task('e', { ...snoozed, project_id: 'p2' }),
          task('f', { ...snoozed })
        ],
        {
          rules: rules(
            [{ field: 'project', op: 'is', values: ['p1'] } as SlayModeCondition],
            [],
            'and',
            ['d']
          )
        }
      )
    ).toEqual({ snoozed: ['f'], blocked: [] })
  })
})

describe('slayModeTakes in a space', () => {
  const waiting = (id: string, over: Partial<SlayModeTask> = {}): WaitingTask<SlayModeTask> => ({
    task: task(id, over),
    reason: 'finished',
    since: null
  })
  const inSpace = facts({ spaceTaskIds: new Set(['a', 'hidden']) })

  it('the space decides: its tasks, whatever the conditions', () => {
    const narrow = rules([{ field: 'project', op: 'is', values: ['p2'] }])
    expect(slayModeTakes(narrow, waiting('a'), inSpace)).toBe(true)
    expect(slayModeTakes(narrow, waiting('b', { project_id: 'p2' }), inSpace)).toBe(false)
    expect(slayModeTakes(narrow, waiting('b', { project_id: 'p2' }), facts())).toBe(true)
  })

  it('a task hidden from Slay Mode stays out', () => {
    expect(slayModeTakes(rules([], [], 'and', ['hidden']), waiting('hidden'), inSpace)).toBe(false)
  })
})

describe('slayModeQueue in a space', () => {
  const w = (id: string, since: number): WaitingTask => ({
    task: task(id),
    reason: 'finished',
    since
  })
  const waiting = [w('a', 1), w('b', 2), w('c', 3), w('out', 0)]
  const inSpace = facts({ spaceTaskIds: new Set(['c', 'a', 'idle', 'b']) })
  const newest = rules([], [{ ...sortRule('waited'), dir: 'desc' }])
  const ids = (notNow: string[] = []): string[] =>
    slayModeQueue(waiting, newest, inSpace, notNow).map((x) => x.task.id)

  it("the space's order, whatever the sorts", () => {
    expect(ids()).toEqual(['c', 'a', 'b'])
  })

  it('Not now goes last, in the order they were put back', () => {
    expect(ids(['a', 'c'])).toEqual(['b', 'a', 'c'])
  })
})

describe('slayModeQueue', () => {
  const w = (
    id: string,
    since: number | null,
    over: Partial<SlayModeTask> = {},
    reason: SlayModeReason = 'finished'
  ): WaitingTask => ({ task: task(id, over), reason, since })
  const ids = (q: WaitingTask[]): string[] => q.map((x) => x.task.id)
  const cond = (
    field: SlayModeCondition['field'],
    op: SlayModeCondition['op'] = 'is',
    values: string[] = []
  ): SlayModeCondition => ({ field, op, values })

  it('no rules: every waiting task, longest waiting first, unknown times last', () => {
    const q = slayModeQueue([w('a', 30), w('b', null), w('c', 10)], rules(), facts())
    expect(ids(q)).toEqual(['c', 'a', 'b'])
  })

  it('Time waiting: shortest first when asked; unknown times still last', () => {
    const q = slayModeQueue(
      [w('a', 30), w('b', null), w('c', 10)],
      rules([], [{ ...sortRule('waited'), dir: 'desc' }]),
      facts()
    )
    expect(ids(q)).toEqual(['a', 'c', 'b'])
  })

  describe('not now', () => {
    const byPriority = rules([], [sortRule('priority'), sortRule('waited')])
    const list = [
      w('h1', 10, { priority: 2 }),
      w('h2', 20, { priority: 2 }),
      w('m1', 5, { priority: 3 })
    ]

    it('goes behind the tasks of its group, above the next group', () => {
      expect(ids(slayModeQueue(list, byPriority, facts()))).toEqual(['h1', 'h2', 'm1'])
      expect(ids(slayModeQueue(list, byPriority, facts(), ['h1']))).toEqual(['h2', 'h1', 'm1'])
    })

    it('several: in the order they were put back', () => {
      const more = [...list, w('h3', 30, { priority: 2 })]
      expect(ids(slayModeQueue(more, byPriority, facts(), ['h2', 'h1']))).toEqual([
        'h3',
        'h2',
        'h1',
        'm1'
      ])
    })

    it('counts after every grouping rule, before the first ranking one', () => {
      const reasonThenPriority = rules(
        [],
        [sortRule('reason'), sortRule('priority'), sortRule('waited')]
      )
      const mixed = [
        w('a', 10, { priority: 2 }, 'asks'),
        w('b', 20, { priority: 2 }, 'asks'),
        w('c', 5, { priority: 2 }, 'finished')
      ]
      expect(ids(slayModeQueue(mixed, reasonThenPriority, facts(), ['a']))).toEqual(['b', 'a', 'c'])
    })

    it('no grouping rule: the whole queue is one group, so it goes last', () => {
      const waitedOnly = rules([], [sortRule('waited')])
      expect(ids(slayModeQueue(list, waitedOnly, facts()))).toEqual(['m1', 'h1', 'h2'])
      expect(ids(slayModeQueue(list, waitedOnly, facts(), ['m1']))).toEqual(['h1', 'h2', 'm1'])
      const smartFirst = rules([], [sortRule('smart'), sortRule('priority')])
      expect(ids(slayModeQueue(list, smartFirst, facts(), ['h1'])).at(-1)).toBe('h1')
    })

    it('no rules at all: last', () => {
      expect(ids(slayModeQueue(list, rules(), facts(), ['m1'])).at(-1)).toBe('m1')
    })
  })

  describe('tasks left out', () => {
    it('a task left out is never taken, whatever the conditions', () => {
      const list = [w('a', 30), w('orch', 60), w('c', 10)]
      expect(ids(slayModeQueue(list, rules([], [], 'and', ['orch']), facts()))).toEqual(['c', 'a'])
      const anyOf = rules([cond('project', 'is', ['p1'])], [], 'or', ['orch'])
      expect(slayModeTakes(anyOf, w('orch', 60), facts())).toBe(false)
      expect(slayModeTakes(anyOf, w('a', 30), facts())).toBe(true)
    })

    it('leaving out and bringing back: one id each, the others kept', () => {
      expect(toggleLeftOut([], 'a')).toEqual(['a'])
      expect(toggleLeftOut(['a', 'b'], 'a')).toEqual(['b'])
      expect(toggleLeftOut(['b'], 'a', true)).toEqual(['b', 'a'])
      expect(toggleLeftOut(['a'], 'a', true)).toEqual(['a'])
      expect(toggleLeftOut(['a'], 'b', false)).toEqual(['a'])
    })
  })

  describe('conditions', () => {
    const list = [
      w('a', 1, { project_id: 'p1', priority: 1 }, 'asks'),
      w('b', 2, { project_id: 'p2', priority: 3 }, 'permission'),
      w('c', 3, { project_id: 'p2', priority: 5 }, 'error')
    ]

    it('a list condition: any of (is), none of (is not); nothing picked: no constraint', () => {
      expect(ids(slayModeQueue(list, rules([cond('project', 'is', ['p2'])]), facts()))).toEqual([
        'b',
        'c'
      ])
      expect(
        ids(slayModeQueue(list, rules([cond('reason', 'not', ['asks', 'error'])]), facts()))
      ).toEqual(['b'])
      expect(ids(slayModeQueue(list, rules([cond('priority', 'is', [])]), facts()))).toHaveLength(3)
    })

    it('joined by and / or', () => {
      const both = [cond('project', 'is', ['p2']), cond('priority', 'is', ['1'])]
      expect(ids(slayModeQueue(list, rules(both, [], 'and'), facts()))).toEqual([])
      expect(ids(slayModeQueue(list, rules(both, [], 'or'), facts()))).toEqual(['a', 'b', 'c'])
    })

    it('tags: any of its tags', () => {
      const tagsOf = (id: string): string[] => (id === 'b' ? ['bug', 'ui'] : [])
      expect(
        ids(slayModeQueue(list, rules([cond('tags', 'is', ['ui'])]), facts({ tagsOf })))
      ).toEqual(['b'])
    })

    it('waiting at least / under so many minutes; unknown times never match', () => {
      const timed = [w('old', NOW - 90 * 60_000), w('new', NOW - 5 * 60_000), w('x', null)]
      expect(ids(slayModeQueue(timed, rules([cond('waited', 'gte', ['30'])]), facts()))).toEqual([
        'old'
      ])
      expect(ids(slayModeQueue(timed, rules([cond('waited', 'lt', ['30'])]), facts()))).toEqual([
        'new'
      ])
    })

    it('flags: orchestrated, blocked, sub-task, pinned, open in a tab', () => {
      const flagged = [
        w('a', 1, { is_blocked: true }),
        w('b', 2, { parent_id: 'a' }),
        w('c', 3, { pinned: true }),
        w('d', 4)
      ]
      const f = facts({ controlledIds: new Set(['d']), openTabIds: new Set(['a', 'c']) })
      const take = (c: SlayModeCondition): string[] => ids(slayModeQueue(flagged, rules([c]), f))
      expect(take(cond('controlled', 'not'))).toEqual(['a', 'b', 'c'])
      expect(take(cond('blocked', 'is'))).toEqual(['a'])
      expect(take(cond('subtask', 'not'))).toEqual(['a', 'c', 'd'])
      expect(take(cond('pinned', 'is'))).toEqual(['c'])
      expect(take(cond('open', 'is'))).toEqual(['a', 'c'])
    })
  })

  describe('sort rules', () => {
    it('a rank rule puts the picked values first, in their order; the rest follow, tied', () => {
      const list = [
        w('done', 1, {}, 'finished'),
        w('perm', 2, {}, 'permission'),
        w('ask', 3, {}, 'asks'),
        w('err', 4, {}, 'error')
      ]
      const q = slayModeQueue(list, rules([], [sortRule('reason', ['error', 'asks'])]), facts())
      // err, ask ranked; done and perm tie, then longest waiting first.
      expect(ids(q)).toEqual(['err', 'ask', 'done', 'perm'])
    })

    it('one value picked: that one first', () => {
      const list = [w('a', 1, { status: 'todo' }), w('b', 2, { status: 'review' })]
      const q = slayModeQueue(list, rules([], [sortRule('status', ['review'])]), facts())
      expect(ids(q)).toEqual(['b', 'a'])
    })

    it('tags rank a task by its best-ranked tag', () => {
      const tags: Record<string, string[]> = { a: ['ui'], b: ['infra', 'bug'], c: [] }
      const q = slayModeQueue(
        [w('a', 1), w('b', 2), w('c', 0)],
        rules([], [sortRule('tags', ['bug', 'ui', 'infra'])]),
        facts({ tagsOf: (id) => tags[id] })
      )
      expect(ids(q)).toEqual(['b', 'a', 'c'])
    })

    it('rules apply in turn: the next one breaks the ties of the one before', () => {
      const list = [
        w('a', 1, { priority: 3 }, 'asks'),
        w('b', 2, { priority: 1 }, 'asks'),
        w('c', 3, { priority: 1 }, 'error')
      ]
      const q = slayModeQueue(list, rules([], [sortRule('reason'), sortRule('priority')]), facts())
      expect(ids(q)).toEqual(['b', 'a', 'c'])
    })

    it('a value rule sorts either way; tasks without a value go last both ways', () => {
      const list = [
        w('a', 1, { due_date: '2026-07-01' }),
        w('b', 2, { due_date: null }),
        w('c', 3, { due_date: '2026-06-01' })
      ]
      expect(ids(slayModeQueue(list, rules([], [sortRule('due')]), facts()))).toEqual([
        'c',
        'a',
        'b'
      ])
      expect(
        ids(slayModeQueue(list, rules([], [{ ...sortRule('due'), dir: 'desc' }]), facts()))
      ).toEqual(['a', 'c', 'b'])
    })

    it('title A → Z, created newest first, estimate smallest first', () => {
      const list = [
        w('a', 1, { title: 'beta', created_at: '2026-01-01', task_size_estimate: 5 }),
        w('b', 2, { title: 'Alpha', created_at: '2026-03-01', task_size_estimate: 1 })
      ]
      expect(ids(slayModeQueue(list, rules([], [sortRule('title')]), facts()))).toEqual(['b', 'a'])
      expect(ids(slayModeQueue(list, rules([], [sortRule('created')]), facts()))).toEqual([
        'b',
        'a'
      ])
      expect(ids(slayModeQueue(list, rules([], [sortRule('estimate')]), facts()))).toEqual([
        'b',
        'a'
      ])
    })

    it('a flag rule puts the flagged first, or last', () => {
      const list = [w('a', 1), w('b', 2, { due_date: '2026-06-01' }), w('c', 3, { pinned: true })]
      expect(ids(slayModeQueue(list, rules([], [sortRule('overdue')]), facts()))).toEqual([
        'b',
        'a',
        'c'
      ])
      expect(ids(slayModeQueue(list, rules([], [sortRule('pinned')]), facts()))).toEqual([
        'c',
        'a',
        'b'
      ])
      expect(
        ids(slayModeQueue(list, rules([], [{ ...sortRule('pinned'), dir: 'desc' }]), facts()))
      ).toEqual(['a', 'b', 'c'])
    })

    describe('Smart', () => {
      const list = [
        w('review', NOW - 60_000, { task_size_estimate: 8 }, 'finished'),
        w('perm', NOW - 60_000, {}, 'permission'),
        w('plan', NOW - 60_000, { pinned: true }, 'asks')
      ]

      it('a new Smart rule carries the Balanced weights', () => {
        expect(sortRule('smart').weights).toEqual(DEFAULT_SMART_WEIGHTS)
      })

      it('orders by its score; no context needed', () => {
        const q = slayModeQueue(list, rules([], [sortRule('smart')]), facts())
        expect(ids(q)).toEqual(['perm', 'plan', 'review'])
      })

      it('reads the Next run and the meeting from the facts', () => {
        const busy = {
          ...sortRule('smart'),
          weights: { importance: 0, quick: 0, unblocks: 5, waited: 0 }
        }
        const smart = {
          meetingInMinutes: null,
          restMeter: null,
          nextTurnTimeEstimateOf: (id: string) => (id === 'review' ? 90 : null)
        }
        expect(ids(slayModeQueue(list, rules([], [busy]), facts({ smart })))[0]).toBe('review')
      })

      it('rules above it still win', () => {
        const q = slayModeQueue(list, rules([], [sortRule('pinned'), sortRule('smart')]), facts())
        expect(ids(q)).toEqual(['plan', 'perm', 'review'])
      })
    })
  })
})

describe('moving through the queue', () => {
  const q = ['a', 'b', 'c']

  it('next: the one after the current; the first when the current left the queue', () => {
    expect(nextInQueue(q, 'a')).toBe('b')
    expect(nextInQueue(q, 'c')).toBeNull()
    expect(nextInQueue(q, 'x')).toBe('a')
    expect(nextInQueue(q, null)).toBe('a')
    expect(nextInQueue([], 'x')).toBeNull()
  })

  it('previous: the one before the current; none from the first or outside the queue', () => {
    expect(prevInQueue(q, 'b')).toBe('a')
    expect(prevInQueue(q, 'a')).toBeNull()
    expect(prevInQueue(q, 'x')).toBeNull()
  })
})

describe('settings', () => {
  it('defaults: every waiting task by reason, priority, then time waiting; the default rest', () => {
    expect(parseSlayModeSettings(undefined)).toEqual(DEFAULT_SLAY_MODE_SETTINGS)
    expect(DEFAULT_SLAY_MODE_SETTINGS).toMatchObject({
      conditions: { op: 'and', items: [] },
      sorts: [
        {
          field: 'reason',
          order: ['asks', 'permission', 'error', 'new', 'finished', 'background']
        },
        { field: 'priority', dir: 'asc' },
        { field: 'waited', dir: 'asc' }
      ],
      advance: 'countdown',
      rest: DEFAULT_REST_SETTINGS,
      agentTaskId: null,
      historyKeepDays: 0,
      spotlight: false,
      slide: 'vertical',
      taskFocus: 'unfocused'
    })
    expect(panelColumns(DEFAULT_SLAY_MODE_SETTINGS.layout)).toEqual([
      ['queue', 'shown'],
      ['task', 'shown'],
      ['agent', 'shown'],
      ['timeline', 'hidden'],
      ['history', 'hidden']
    ])
  })

  it('keeps every valid rule and value and drops the rest', () => {
    const parsed = parseSlayModeSettings(
      JSON.stringify({
        conditions: {
          op: 'or',
          items: [
            { field: 'reason', op: 'not', values: ['asks', 'nope'] },
            { field: 'priority', op: 'is', values: ['1', '9'] },
            { field: 'waited', op: 'lt', values: ['30'] },
            { field: 'waited', op: 'gte', values: ['x'] },
            { field: 'pinned', op: 'not', values: ['junk'] },
            { field: 'nope', op: 'is', values: [] },
            { op: 'and', items: [{ field: 'open', op: 'is' }] }
          ]
        },
        sorts: [
          { field: 'reason', order: ['error', 'idle', 'asks'] },
          { field: 'due', dir: 'desc' },
          { field: 'due', dir: 'asc' },
          { field: 'tags', order: ['t1', 3] },
          { field: 'smart', weights: { importance: 9, quick: 1 } },
          { field: 'nope' }
        ],
        advance: 'sideways',
        sessionMinutes: 50,
        whenUp: 'end',
        timelineSettings: { range: 'today' },
        agentTaskId: 't9',
        leftOutTaskIds: ['t3', 7, 't3'],
        spotlight: 'yes',
        slide: 'diagonal',
        taskFocus: 'inside',
        panels: {
          order: ['agent', 'nope', 'task', 'agent'],
          shown: ['task', 'timeline', 'nope'],
          widths: { agent: 520.4, queue: 'wide', timeline: 50 }
        }
      })
    )
    expect(parsed).toEqual({
      conditions: {
        op: 'or',
        items: [
          { field: 'reason', op: 'not', values: ['asks'] },
          { field: 'priority', op: 'is', values: ['1'] },
          { field: 'waited', op: 'lt', values: ['30'] },
          { field: 'pinned', op: 'not', values: [] },
          { op: 'and', items: [{ field: 'open', op: 'is', values: [] }] }
        ]
      },
      sorts: [
        { field: 'reason', dir: 'asc', order: ['error', 'asks'] },
        { field: 'due', dir: 'desc', order: [] },
        { field: 'tags', dir: 'asc', order: ['t1'] },
        {
          field: 'smart',
          dir: 'asc',
          order: [],
          weights: { importance: 5, quick: 1, unblocks: 3, waited: 1 }
        }
      ],
      advance: 'countdown',
      rest: expect.objectContaining({ rhythm: 'pomodoro', show: 'nudge' }),
      agentTaskId: 't9',
      leftOutTaskIds: ['t3'],
      layout: expect.anything(),
      historyKeepDays: 0,
      spotlight: false,
      slide: 'vertical',
      confirm: { backToTodo: true, done: true },
      taskFocus: 'unfocused',
      headerButtons: DEFAULT_SLAY_MODE_SETTINGS.headerButtons
    })
    expect(parseSlayModeSettings('{"spotlight": true}').spotlight).toBe(true)
    // Asking before Back to Todo / Done: on unless turned off ("Don't show again").
    expect(parseSlayModeSettings('{"confirm": {"done": false}}').confirm).toEqual({
      backToTodo: true,
      done: false
    })
    expect(parseSlayModeSettings('{"confirm": {"backToTodo": "no", "x": false}}').confirm).toEqual({
      backToTodo: true,
      done: true
    })
    // Acknowledge's answer, kept before Back to Todo took its place, carries over.
    expect(parseSlayModeSettings('{"confirm": {"acknowledge": false}}').confirm).toEqual({
      backToTodo: false,
      done: true
    })
    expect(parseSlayModeSettings('{"slide": "horizontal"}').slide).toBe('horizontal')
    expect(parseSlayModeSettings('{"slide": "off"}').slide).toBe('off')
    // Tasks start focused only when set so; anything else: unfocused.
    expect(parseSlayModeSettings('{"taskFocus": "focused"}').taskFocus).toBe('focused')
    expect(parseSlayModeSettings('{"taskFocus": "unfocused"}').taskFocus).toBe('unfocused')
    expect(parseSlayModeSettings('{"taskFocus": true}').taskFocus).toBe('unfocused')
    expect(parseSlayModeSettings('{"slide": "off"}').taskFocus).toBe('unfocused')
    // Panels kept before they were a layout: a column each.
    expect(panelColumns(parsed.layout)).toEqual([
      // Unknown and repeated panels dropped, missing ones after the rest. Widths in
      // whole pixels, never under the least a panel takes; anything else: its default.
      ['agent', 'hidden', 520],
      ['task', 'shown'],
      ['queue', 'hidden'],
      ['timeline', 'shown', 220],
      ['history', 'hidden']
    ])
    // The Timeline's settings are its instance's.
    expect(parsed.layout.instances['slay-mode:timeline'].settings).toEqual({ range: 'today' })
  })

  it('panels kept before there were panels: the Timeline as it was switched', () => {
    const shown = (raw: string) => slayModePanelsOnScreen(parseSlayModeSettings(raw).layout)
    expect(shown('{"timeline": true}')).toEqual(['queue', 'task', 'agent', 'timeline'])
    expect(shown('{"timeline": false}')).toEqual(['queue', 'task', 'agent'])
  })

  it('no panel shown is no choice: the default panels', () => {
    expect(
      slayModePanelsOnScreen(parseSlayModeSettings('{"panels": {"shown": []}}').layout)
    ).toEqual(['queue', 'task', 'agent'])
  })

  it('settings saved before rules take the same tasks in the same order', () => {
    const parsed = parseSlayModeSettings(
      JSON.stringify({
        projectIds: ['p1', 7, 'p2'],
        reasons: ['asks', 'idle', 'finished'],
        skipControlled: true,
        order: 'newest',
        sessionMinutes: 50
      })
    )
    expect(parsed.conditions).toEqual({
      op: 'and',
      items: [
        { field: 'project', op: 'is', values: ['p1', 'p2'] },
        { field: 'reason', op: 'is', values: ['asks', 'permission', 'finished', 'background'] },
        { field: 'controlled', op: 'not', values: [] }
      ]
    })
    expect(parsed.sorts).toEqual([{ field: 'waited', dir: 'desc', order: [] }])
    expect(slayModeSessionMinutes(parsed)).toBe(50)
  })

  it('old settings with every project and reason, oldest first: no conditions, longest first', () => {
    const parsed = parseSlayModeSettings(
      JSON.stringify({ projectIds: null, reasons: ['asks', 'error', 'finished'], order: 'oldest' })
    )
    expect(parsed.conditions).toEqual({ op: 'and', items: [] })
    expect(parsed.sorts).toEqual([{ field: 'waited', dir: 'asc', order: [] }])
  })

  it('tasks left out: kept as ids, once each; anything else dropped', () => {
    expect(DEFAULT_SLAY_MODE_SETTINGS.leftOutTaskIds).toEqual([])
    expect(
      parseSlayModeSettings(JSON.stringify({ leftOutTaskIds: ['a', 'a', 3, 'b'] })).leftOutTaskIds
    ).toEqual(['a', 'b'])
    expect(parseSlayModeSettings('{"leftOutTaskIds": "a"}').leftOutTaskIds).toEqual([])
  })

  it('a session length saved before rhythms: No limit is Off, a length a Pomodoro', () => {
    const rest = (raw: string) => parseSlayModeSettings(raw).rest
    expect(rest('{"sessionMinutes": 0}').rhythm).toBe('off')
    expect(rest('{"sessionMinutes": 50, "whenUp": "end"}')).toMatchObject({
      rhythm: 'pomodoro',
      pomodoro: { workMinutes: 50 },
      show: 'nudge'
    })
    expect(rest('{}')).toEqual(DEFAULT_REST_SETTINGS)
    expect(rest('{')).toEqual(DEFAULT_REST_SETTINGS)
    // Saved since: the rest settings win over an old length.
    expect(rest('{"sessionMinutes": 50, "rest": {"rhythm": "smart"}}').rhythm).toBe('smart')
  })

  it("the session length is a Pomodoro's work; Off and Smart have none", () => {
    const d = DEFAULT_REST_SETTINGS
    expect(slayModeSessionMinutes({ rest: { ...d, rhythm: 'smart' } })).toBe(0)
    expect(slayModeSessionMinutes({ rest: { ...d, rhythm: 'off' } })).toBe(0)
    expect(slayModeSessionMinutes({ rest: { ...d, rhythm: 'pomodoro' } })).toBe(
      d.pomodoro.workMinutes
    )
  })

  it('the projects every taken task comes from', () => {
    const p = (values: string[]): SlayModeCondition => ({ field: 'project', op: 'is', values })
    expect(slayModeProjectIds({ op: 'and', items: [p(['a', 'b'])] })).toEqual(['a', 'b'])
    expect(slayModeProjectIds({ op: 'or', items: [p(['a']), p(['b'])] })).toEqual([])
    expect(slayModeProjectIds({ op: 'and', items: [] })).toEqual([])
  })
})

describe('corner', () => {
  it('is one of the eight, never the one shown last time', () => {
    expect(SLAY_MODE_CORNERS).toEqual([
      'ring',
      'tile',
      'combo',
      'neon',
      'blade',
      'badge',
      'stack',
      'ember'
    ])
    for (const previous of SLAY_MODE_CORNERS)
      for (const r of [0, 0.3, 0.5, 0.999999]) {
        const next = nextSlayModeCorner(previous, () => r)
        expect(SLAY_MODE_CORNERS).toContain(next)
        expect(next).not.toBe(previous)
      }
  })

  it('reaches every other corner', () => {
    const seen = new Set(
      Array.from({ length: 7 }, (_, i) => nextSlayModeCorner('ring', () => i / 7))
    )
    expect([...seen].sort()).toEqual(SLAY_MODE_CORNERS.filter((c) => c !== 'ring').sort())
  })

  it('without a last one, any of the eight', () => {
    expect(nextSlayModeCorner(null, () => 0)).toBe('ring')
    expect(nextSlayModeCorner(null, () => 0.999999)).toBe('ember')
  })

  it('after a look no longer offered (the removed prompt), any of the eight', () => {
    for (const r of [0, 0.5, 0.999999])
      expect(SLAY_MODE_CORNERS).toContain(nextSlayModeCorner('prompt', () => r))
  })

  it('a look no longer offered shows as Ring', () => {
    for (const c of SLAY_MODE_CORNERS) expect(toSlayModeCorner(c)).toBe(c)
    for (const v of ['prompt', '', null, undefined, 3]) expect(toSlayModeCorner(v)).toBe('ring')
  })
})

describe('session', () => {
  it('time left counts down from the length plus any time added; none without a length', () => {
    const s = { startedAt: 1_000, extendedMs: 0 }
    expect(sessionLeftMs(s, 25, 1_000 + 60_000)).toBe(24 * 60_000)
    expect(sessionLeftMs({ ...s, extendedMs: 25 * 60_000 }, 25, 1_000)).toBe(50 * 60_000)
    expect(sessionLeftMs(s, 0, 5_000)).toBeNull()
  })

  const snap = (
    waiting: string[],
    open: string[],
    done: string[] = [],
    working: string[] = []
  ) => ({
    waitingIds: new Set(waiting),
    openIds: new Set(open),
    doneIds: new Set(done),
    closed: (id: string) => done.includes(id),
    settled: (id: string) => done.includes(id) || working.includes(id)
  })

  it('the task shown, untouched, is not slain by its agent getting going on its own', () => {
    // A hibernated agent resumes as its page shows; the hub clears unread on any start.
    const t0 = startTally(snap(['a', 'b'], ['a', 'b']))
    const t1 = tallySession(t0, snap(['b'], ['a', 'b'], [], ['a']), 'a')
    expect(t1.slain).toBe(0)
    // …but marked done it is, touched or not.
    const t2 = tallySession(t0, snap(['b'], ['b'], ['a']), 'a')
    expect([t2.slain, t2.done]).toEqual([1, 1])
  })

  it('a waiting task you answered (its agent working again) is slain', () => {
    const t0 = startTally(snap(['a', 'b'], ['a', 'b']))
    const t1 = tallySession(t0, snap(['b'], ['a', 'b'], [], ['a']))
    expect(t1.slain).toBe(1)
    expect(t1.slainIds).toEqual(['a'])
  })

  it('a waiting task marked done is slain and done', () => {
    const t0 = startTally(snap(['a'], ['a']))
    const t1 = tallySession(t0, snap([], [], ['a']))
    expect([t1.slain, t1.done]).toEqual([1, 1])
  })

  it('a task that only dropped out of sight (deleted, its state unknown) is not slain', () => {
    const t0 = startTally(snap(['a', 'b'], ['a', 'b']))
    const t1 = tallySession(t0, snap([], ['b']))
    expect(t1.slain).toBe(0)
  })

  it('every finish counts: a task back waiting and answered again is slain again', () => {
    let t = startTally(snap(['a'], ['a']))
    t = tallySession(t, snap([], ['a'], [], ['a']))
    t = tallySession(t, snap(['a'], ['a']))
    t = tallySession(t, snap([], ['a'], [], ['a']))
    expect(t.slain).toBe(2)
  })

  it('done counts tasks finished in the session, waiting or not, and not those done before it', () => {
    let t = startTally(snap([], ['a', 'b'], ['old']))
    t = tallySession(t, snap([], ['b', 'new'], ['old', 'a']))
    t = tallySession(t, snap([], [], ['old', 'a', 'b', 'new']))
    expect(t.done).toBe(3)
  })

  it('an undone action takes back what it counted: its task done, slain since its visit began', () => {
    let t = startTally(snap(['a', 'b'], ['a', 'b']))
    t = tallySession(t, snap(['b'], ['b'], ['a']))
    expect([t.slain, t.done, t.doneIds, t.slainIds]).toEqual([1, 1, ['a'], ['a']])
    const undone = untally(untally(t, 'done', 'a', 0), 'slain', 'a', 0)
    expect([undone.slain, undone.done, undone.doneIds, undone.slainIds]).toEqual([0, 0, [], []])
    // Counted before the visit (from): left alone.
    expect(untally(t, 'slain', 'a', 1)).toBe(t)
    // Not counted at all: left alone.
    expect(untally(t, 'done', 'b', 0)).toBe(t)
  })

  it('takes back the latest of a task counted twice, and only one counted from its visit on', () => {
    let t = startTally(snap(['a'], ['a']))
    t = tallySession(t, snap([], ['a'], [], ['a']))
    t = tallySession(t, snap(['a'], ['a']))
    t = tallySession(t, snap([], ['a'], [], ['a']))
    expect(t.slainIds).toEqual(['a', 'a'])
    expect(untally(t, 'slain', 'a', 1).slainIds).toEqual(['a'])
    expect(untally(t, 'slain', 'a', 2)).toBe(t)
  })

  it('a task reopened and finished again counts again', () => {
    let t = startTally(snap([], ['a']))
    t = tallySession(t, snap([], [], ['a']))
    t = tallySession(t, snap([], ['a']))
    t = tallySession(t, snap([], [], ['a']))
    expect(t.done).toBe(2)
  })
})

describe('the task shown, as the queue changes', () => {
  const fate = (over: Partial<Parameters<typeof shownFate>[0]> = {}) =>
    shownFate({
      inQueue: false,
      queued: true,
      waiting: false,
      closed: false,
      touched: false,
      ...over
    })

  it('stays while it is in the queue', () => {
    expect(fate({ inQueue: true, waiting: true })).toBe('stays')
    expect(fate({ inQueue: true, waiting: true, touched: true })).toBe('stays')
  })

  it('moves on once you acted on its page and it stopped waiting (you replied)', () => {
    expect(fate({ touched: true })).toBe('moves-on')
  })

  it('moves on when done, archived or gone, touched or not', () => {
    expect(fate({ closed: true })).toBe('moves-on')
  })

  it('moves on when it still waits but the settings no longer take it', () => {
    expect(fate({ waiting: true })).toBe('moves-on')
  })

  it('is held when it stopped waiting without you (its agent resumed as it showed)', () => {
    expect(fate()).toBe('held')
  })

  it('is held when you picked it from outside the queue (left out, not taken, running)', () => {
    expect(fate({ queued: false, waiting: true })).toBe('held')
    expect(fate({ queued: false })).toBe('held')
    expect(fate({ queued: false, touched: true })).toBe('held')
  })

  it('moves on when a task picked from outside the queue is done', () => {
    expect(fate({ queued: false, closed: true })).toBe('moves-on')
  })
})

describe('answered elsewhere (answeredElsewhere)', () => {
  const shownAt = 1_000
  const at = (over: Partial<Parameters<typeof answeredElsewhere>[0]> = {}) =>
    answeredElsewhere({
      mainState: 'idle',
      realTurns: true,
      lastInteractionAt: null,
      shownAt,
      ...over
    })

  it('is true while its agent runs a real turn (claude runs only on one)', () => {
    expect(at({ mainState: 'running' })).toBe(true)
  })

  it('is false for an agent whose running may be a resume settling, not a turn', () => {
    expect(at({ mainState: 'running', realTurns: false })).toBe(false)
  })

  it('is false while its agent is not running', () => {
    for (const mainState of ['idle', 'starting', 'error', 'background', 'hibernated', undefined])
      expect(at({ mainState })).toBe(false)
  })

  it('is true once someone interacted with it after it was shown (a message sent)', () => {
    expect(at({ realTurns: false, lastInteractionAt: shownAt + 1 })).toBe(true)
  })

  it('is false for an interaction from before it was shown', () => {
    expect(at({ lastInteractionAt: shownAt })).toBe(false)
    expect(at({ lastInteractionAt: shownAt - 5 })).toBe(false)
  })
})

describe('moving on (slayModeStep)', () => {
  type In = Parameters<typeof slayModeStep>[0]
  const step = (over: Partial<In> = {}) =>
    slayModeStep({
      currentId: 'a',
      following: true,
      fate: 'stays',
      queueIds: ['a', 'b'],
      advance: 'countdown',
      countdown: null,
      ...over
    })

  it('the task shown stays while it is in the queue: nothing happens', () => {
    expect(step()).toEqual({ countdown: null })
  })

  it('none shown and a task waits: shows the first in line', () => {
    expect(step({ currentId: null, fate: null, queueIds: ['b', 'c'] })).toEqual({
      countdown: null,
      show: 'b'
    })
  })

  it('the task shown is gone from the board: the first in line, or none', () => {
    expect(step({ fate: null, queueIds: ['b'] })).toEqual({ countdown: null, show: 'b' })
    expect(step({ fate: null, queueIds: [] })).toEqual({ countdown: null, show: null })
  })

  it('none shown and none waiting: stays on all slain', () => {
    expect(step({ currentId: null, fate: null, queueIds: [] })).toEqual({ countdown: null })
  })

  it('moves on after the countdown: starts it once, from the task shown', () => {
    const first = step({ fate: 'moves-on', queueIds: ['b'] })
    expect(first).toEqual({ countdown: { from: 'a' } })
    // Running: kept as it is (the same object), the timer is not restarted.
    const again = step({ fate: 'moves-on', queueIds: ['b'], countdown: first.countdown })
    expect(again.countdown).toBe(first.countdown)
    expect(again.show).toBeUndefined()
  })

  it('moves on at once when Instant', () => {
    expect(step({ fate: 'moves-on', queueIds: ['b', 'c'], advance: 'instant' })).toEqual({
      countdown: null,
      show: 'b'
    })
  })

  it('stays put when Manual', () => {
    expect(step({ fate: 'moves-on', queueIds: ['b'], advance: 'manual' })).toEqual({
      countdown: null
    })
  })

  it('the last one dealt with: on to none at once, whatever the setting', () => {
    for (const advance of ['countdown', 'instant'] as const)
      expect(step({ fate: 'moves-on', queueIds: [], advance })).toEqual({
        countdown: null,
        show: null
      })
  })

  it('a held task stays shown', () => {
    expect(step({ fate: 'held', queueIds: ['b'] })).toEqual({ countdown: null })
  })

  it('Stay (not following): nothing moves, and a running countdown stops', () => {
    expect(
      step({ fate: 'moves-on', queueIds: ['b'], following: false, countdown: { from: 'a' } })
    ).toEqual({ countdown: null })
    expect(step({ currentId: null, fate: null, following: false })).toEqual({ countdown: null })
  })

  it('a running countdown stops when the task waits again, another shows, or the setting changes', () => {
    const countdown = { from: 'a' }
    expect(step({ fate: 'stays', countdown })).toEqual({ countdown: null })
    expect(step({ currentId: 'b', fate: 'stays', countdown })).toEqual({ countdown: null })
    expect(step({ fate: 'moves-on', queueIds: ['b'], advance: 'manual', countdown })).toEqual({
      countdown: null
    })
    expect(step({ fate: 'moves-on', queueIds: ['b', 'c'], advance: 'instant', countdown })).toEqual(
      { countdown: null, show: 'b' }
    )
  })
})

describe('nextSnoozeWake', () => {
  const now = Date.parse('2026-06-01T12:00:00Z')
  it('the earliest snooze still ahead; none without one', () => {
    expect(
      nextSnoozeWake(
        [
          { snoozed_until: '2026-06-01T15:00:00Z' },
          { snoozed_until: '2026-06-01T11:00:00Z' },
          { snoozed_until: null },
          { snoozed_until: '2026-06-01T13:00:00Z' },
          {}
        ],
        now
      )
    ).toBe(Date.parse('2026-06-01T13:00:00Z'))
    expect(nextSnoozeWake([{ snoozed_until: '2026-06-01T11:00:00Z' }], now)).toBeNull()
    expect(nextSnoozeWake([{ snoozed_until: 'not a date' }], now)).toBeNull()
  })
})

describe('a session length as shown (slayModeLengthLabel)', () => {
  it('minutes, or No limit for 0', () => {
    expect(slayModeLengthLabel(25)).toBe('25 min')
    expect(slayModeLengthLabel(0)).toBe('No limit')
  })
})

describe('Slay Mode header buttons (Settings › Slay Mode)', () => {
  const buttons = (raw: unknown) =>
    parseSlayModeSettings(JSON.stringify({ headerButtons: raw })).headerButtons

  it('default: Back to Todo, Snooze, Blocked, Done shown; Not now hidden', () => {
    expect(DEFAULT_SLAY_MODE_SETTINGS.headerButtons).toEqual([
      { action: 'back-to-todo', shown: true },
      { action: 'snooze', shown: true },
      { action: 'block', shown: true },
      { action: 'done', shown: true },
      { action: 'not-now', shown: false }
    ])
    expect(parseSlayModeSettings('{}').headerButtons).toEqual(
      DEFAULT_SLAY_MODE_SETTINGS.headerButtons
    )
  })

  it('kept order and switches; unknown and repeated dropped, missing ones after, at default', () => {
    expect(
      buttons([
        { action: 'done', shown: false },
        { action: 'not-now', shown: true },
        { action: 'acknowledge', shown: true },
        { action: 'done', shown: true },
        { action: 'snooze', shown: 'yes' },
        'block'
      ])
    ).toEqual([
      { action: 'done', shown: false },
      { action: 'not-now', shown: true },
      { action: 'snooze', shown: true },
      { action: 'back-to-todo', shown: true },
      { action: 'block', shown: true }
    ])
    expect(buttons('nope')).toEqual(DEFAULT_SLAY_MODE_SETTINGS.headerButtons)
  })
})
