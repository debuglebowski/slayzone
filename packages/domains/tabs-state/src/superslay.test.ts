/**
 * SuperSlay: which waiting tasks it takes you through, in what order, how it moves
 * between them, and how a session counts what you slew and finished.
 */
import { describe, expect, it } from 'vitest'
import {
  DEFAULT_SUPERSLAY_SETTINGS,
  moveSuperSlayPanel,
  needsYouSince,
  nextInQueue,
  parseSuperSlaySettings,
  prevInQueue,
  SUPERSLAY_REASONS,
  sessionLeftMs,
  shownFate,
  startTally,
  superSlayFlexPanel,
  superSlayQueue,
  tallySession,
  toggleSuperSlayPanel,
  waitReason,
  waitingTasks,
  withProjectToggled,
  superSlayStep,
  sessionClockStep,
  nextSnoozeWake,
  type SuperSlayReason,
  type SuperSlaySettings,
  type SuperSlayTask,
  type WaitingTask,
  nextSuperSlayCorner,
  SUPERSLAY_CORNERS
} from './superslay'

const task = (id: string, over: Partial<SuperSlayTask> = {}): SuperSlayTask => ({
  id,
  project_id: 'p1',
  status: 'in_progress',
  archived_at: null,
  needs_attention: false,
  needs_attention_at: null,
  agent_state_at: null,
  last_interaction_at: null,
  created_at: '2026-01-01T00:00:00Z',
  ...over
})

const settings = (over: Partial<SuperSlaySettings> = {}): SuperSlaySettings => ({
  ...DEFAULT_SUPERSLAY_SETTINGS,
  ...over
})

describe('waitReason', () => {
  const unacked = { needs_attention: false, acknowledged: false }
  it('a done task never waits on you, blocked or not', () => {
    expect(waitReason(unacked, 'idle', false, true)).toBeNull()
    expect(waitReason(unacked, 'error', true, true)).toBeNull()
  })

  it('a blocker (open ask, question, permission) wins, then an error, then a stop', () => {
    expect(waitReason({ needs_attention: true }, 'error', true, false)).toBe('asks')
    expect(waitReason({ ...unacked, acknowledged: true }, 'running', true, false)).toBe('asks')
    expect(waitReason(unacked, 'error', false, false)).toBe('error')
    expect(waitReason(unacked, 'idle', false, false)).toBe('finished')
    expect(waitReason(unacked, 'background', false, false)).toBe('finished')
  })

  it('an acknowledged stop is not waiting on you; unread alone does not decide', () => {
    for (const state of ['idle', 'error', 'background'])
      expect(
        waitReason({ needs_attention: true, acknowledged: true }, state, false, false)
      ).toBeNull()
    // An older hub (no `acknowledged`): NOT unread stands in for it.
    expect(waitReason({ needs_attention: true }, 'idle', false, false)).toBe('finished')
    expect(waitReason({ needs_attention: false }, 'idle', false, false)).toBeNull()
  })

  it('SUPERSLAY_REASONS lists the reasons in the order it tries them (Settings says so)', () => {
    expect(SUPERSLAY_REASONS.map((r) => r.key)).toEqual(['asks', 'error', 'finished'])
  })

  it('a working agent, a paused one or none is not waiting on you', () => {
    for (const state of ['running', 'starting', 'hibernated', 'dead', undefined])
      expect(waitReason(unacked, state, false, false)).toBeNull()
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
})

describe('waitingTasks', () => {
  const states: Record<string, string> = { a: 'idle', b: 'running', c: 'error', d: 'idle' }
  const input = (tasks: SuperSlayTask[], asks: string[] = [], blocked: string[] = []) => ({
    tasks,
    stateOf: (id: string) => states[id],
    openAskTaskIds: new Set(asks),
    blockedTaskIds: new Set(blocked),
    isDone: (t: SuperSlayTask) => t.status === 'done',
    now: 0
  })

  it('every task waiting on you, with why and since when', () => {
    const out = waitingTasks(
      input(
        [
          task('a', { agent_state_at: 1, acknowledged: false }),
          task('b'),
          task('c', { agent_state_at: 2, acknowledged: false }),
          task('d', { acknowledged: true })
        ],
        ['b']
      )
    )
    expect(out.map((w) => [w.task.id, w.reason, w.since])).toEqual([
      ['a', 'finished', 1],
      ['b', 'asks', null],
      ['c', 'error', 2]
    ])
  })

  it("an agent blocked on a question or permission asks, whatever it's acknowledged", () => {
    const out = waitingTasks(input([task('b'), task('d', { acknowledged: true })], [], ['b', 'd']))
    expect(out.map((w) => [w.task.id, w.reason])).toEqual([
      ['b', 'asks'],
      ['d', 'asks']
    ])
  })

  it('leaves out a snoozed task until its snooze lapses', () => {
    const now = Date.parse('2026-06-01T12:00:00Z')
    const tasks = [
      task('a', { agent_state_at: 1, acknowledged: false, snoozed_until: '2026-06-01T13:00:00Z' }),
      task('b', { snoozed_until: '2026-06-01T13:00:00Z' }),
      task('c', { agent_state_at: 2, acknowledged: false, snoozed_until: '2026-06-01T11:00:00Z' })
    ]
    expect(waitingTasks({ ...input(tasks, ['b']), now }).map((w) => w.task.id)).toEqual(['c'])
    const later = Date.parse('2026-06-01T13:00:01Z')
    expect(waitingTasks({ ...input(tasks, ['b']), now: later }).map((w) => w.task.id)).toEqual([
      'a',
      'b',
      'c'
    ])
  })

  it('leaves out archived and done tasks', () => {
    const out = waitingTasks(
      input([task('a', { archived_at: '2026-01-02' }), task('d', { status: 'done' })])
    )
    expect(out).toEqual([])
  })
})

describe('superSlayQueue', () => {
  const w = (
    id: string,
    since: number | null,
    over: Partial<SuperSlayTask> = {},
    reason: SuperSlayReason = 'finished'
  ): WaitingTask => ({ task: task(id, over), reason, since })

  it('longest waiting first by default; unknown times last', () => {
    const q = superSlayQueue([w('a', 30), w('b', null), w('c', 10)], settings(), new Set())
    expect(q.map((x) => x.task.id)).toEqual(['c', 'a', 'b'])
  })

  it('newest first when asked; unknown times still last', () => {
    const q = superSlayQueue(
      [w('a', 30), w('b', null), w('c', 10)],
      settings({ order: 'newest' }),
      new Set()
    )
    expect(q.map((x) => x.task.id)).toEqual(['a', 'c', 'b'])
  })

  it("only the chosen projects' tasks; null means every project", () => {
    const list = [w('a', 1, { project_id: 'p1' }), w('b', 2, { project_id: 'p2' })]
    expect(
      superSlayQueue(list, settings({ projectIds: ['p2'] }), new Set()).map((x) => x.task.id)
    ).toEqual(['b'])
    expect(superSlayQueue(list, settings({ projectIds: [] }), new Set())).toEqual([])
    expect(superSlayQueue(list, settings({ projectIds: null }), new Set())).toHaveLength(2)
  })

  it('only the chosen reasons', () => {
    const list = [w('a', 1, {}, 'asks'), w('b', 2, {}, 'finished')]
    expect(
      superSlayQueue(list, settings({ reasons: ['asks'] }), new Set()).map((x) => x.task.id)
    ).toEqual(['a'])
  })

  it('skips tasks another task controls when asked', () => {
    const list = [w('a', 1), w('b', 2)]
    expect(superSlayQueue(list, settings(), new Set(['a']))).toHaveLength(2)
    expect(
      superSlayQueue(list, settings({ skipControlled: true }), new Set(['a'])).map((x) => x.task.id)
    ).toEqual(['b'])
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
  it('defaults: every project and reason, 25 minute sessions, 3 s countdown', () => {
    expect(parseSuperSlaySettings(undefined)).toEqual(DEFAULT_SUPERSLAY_SETTINGS)
    expect(DEFAULT_SUPERSLAY_SETTINGS).toMatchObject({
      projectIds: null,
      reasons: ['asks', 'error', 'finished'],
      skipControlled: false,
      order: 'oldest',
      advance: 'countdown',
      sessionMinutes: 25,
      whenUp: 'ask',
      agentTaskId: null,
      panels: {
        order: ['queue', 'task', 'agent', 'timeline'],
        shown: ['queue', 'task', 'agent'],
        widths: { queue: 300, agent: 480, timeline: 420 }
      }
    })
  })

  it("drops the retired 'idle' reason (an acknowledged agent no longer waits on you)", () => {
    expect(parseSuperSlaySettings(JSON.stringify({ reasons: ['idle', 'error'] })).reasons).toEqual([
      'error'
    ])
  })

  it('keeps every valid value and drops the rest', () => {
    const parsed = parseSuperSlaySettings(
      JSON.stringify({
        projectIds: ['p1', 7, 'p2'],
        reasons: ['asks', 'nope', 'asks'],
        skipControlled: true,
        order: 'newest',
        advance: 'sideways',
        sessionMinutes: 50,
        whenUp: 'end',
        timelineSettings: { range: 'today' },
        agentTaskId: 't9',
        panels: {
          order: ['agent', 'nope', 'task', 'agent'],
          shown: ['task', 'timeline', 'nope'],
          widths: { agent: 520.4, queue: 'wide', timeline: 50 }
        }
      })
    )
    expect(parsed).toEqual({
      projectIds: ['p1', 'p2'],
      reasons: ['asks'],
      skipControlled: true,
      order: 'newest',
      advance: 'countdown',
      sessionMinutes: 50,
      whenUp: 'end',
      timelineSettings: { range: 'today' },
      agentTaskId: 't9',
      panels: {
        // Unknown and repeated panels dropped, missing ones after the rest.
        order: ['agent', 'task', 'queue', 'timeline'],
        shown: ['task', 'timeline'],
        // Whole pixels, never under the least a panel takes; anything else: its default.
        widths: { queue: 300, agent: 520, timeline: 220 }
      }
    })
  })

  it('panels kept before there were panels: the Timeline as it was switched', () => {
    expect(parseSuperSlaySettings('{"timeline": true}').panels.shown).toEqual([
      'queue',
      'task',
      'agent',
      'timeline'
    ])
    expect(parseSuperSlaySettings('{"timeline": false}').panels.shown).toEqual([
      'queue',
      'task',
      'agent'
    ])
  })

  it('no panel shown is no choice: the default panels', () => {
    expect(parseSuperSlaySettings('{"panels": {"shown": []}}').panels.shown).toEqual([
      'queue',
      'task',
      'agent'
    ])
  })

  it('an unknown session length or broken JSON falls back to the defaults', () => {
    expect(parseSuperSlaySettings('{"sessionMinutes": 7}').sessionMinutes).toBe(25)
    expect(parseSuperSlaySettings('{').sessionMinutes).toBe(25)
    expect(parseSuperSlaySettings('{"sessionMinutes": 0}').sessionMinutes).toBe(0)
  })

  it('toggling a project: from every project, all but it; back to all of them, every project', () => {
    const all = ['p1', 'p2', 'p3']
    expect(withProjectToggled(null, 'p2', all)).toEqual(['p1', 'p3'])
    expect(withProjectToggled(['p1', 'p3'], 'p2', all)).toBeNull()
    expect(withProjectToggled(['p1'], 'p1', all)).toEqual([])
  })
})

describe('panels', () => {
  const panels = DEFAULT_SUPERSLAY_SETTINGS.panels

  it('toggles a panel on and off, but never the last one shown off', () => {
    const noQueue = toggleSuperSlayPanel(panels, 'queue')
    expect(noQueue.shown).toEqual(['task', 'agent'])
    expect(toggleSuperSlayPanel(noQueue, 'queue').shown).toEqual(['queue', 'task', 'agent'])
    const alone = { ...panels, shown: ['agent' as const] }
    expect(toggleSuperSlayPanel(alone, 'agent')).toBe(alone)
  })

  it('moves a panel before another, or to the end', () => {
    expect(moveSuperSlayPanel(panels, 'agent', 'queue').order).toEqual([
      'agent',
      'queue',
      'task',
      'timeline'
    ])
    expect(moveSuperSlayPanel(panels, 'queue', null).order).toEqual([
      'task',
      'agent',
      'timeline',
      'queue'
    ])
    expect(moveSuperSlayPanel(panels, 'task', 'task')).toBe(panels)
  })

  it('the task takes the room left; without it, the last panel shown does', () => {
    expect(superSlayFlexPanel(panels)).toBe('task')
    expect(superSlayFlexPanel({ ...panels, shown: ['queue', 'agent'] })).toBe('agent')
    expect(
      superSlayFlexPanel({
        ...panels,
        order: ['agent', 'queue', 'task', 'timeline'],
        shown: ['agent', 'queue']
      })
    ).toBe('queue')
  })
})

describe('corner', () => {
  it('is one of the nine, never the one shown last time', () => {
    expect(SUPERSLAY_CORNERS).toEqual([
      'ring',
      'tile',
      'combo',
      'neon',
      'blade',
      'badge',
      'stack',
      'ember',
      'prompt'
    ])
    for (const previous of SUPERSLAY_CORNERS)
      for (const r of [0, 0.3, 0.5, 0.999999]) {
        const next = nextSuperSlayCorner(previous, () => r)
        expect(SUPERSLAY_CORNERS).toContain(next)
        expect(next).not.toBe(previous)
      }
  })

  it('reaches every other corner', () => {
    const seen = new Set(
      Array.from({ length: 8 }, (_, i) => nextSuperSlayCorner('ring', () => i / 8))
    )
    expect([...seen].sort()).toEqual(SUPERSLAY_CORNERS.filter((c) => c !== 'ring').sort())
  })

  it('without a last one, any of the nine', () => {
    expect(nextSuperSlayCorner(null, () => 0)).toBe('ring')
    expect(nextSuperSlayCorner(null, () => 0.999999)).toBe('prompt')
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
    shownFate({ inQueue: false, waiting: false, closed: false, touched: false, ...over })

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
})

describe('moving on (superSlayStep)', () => {
  type In = Parameters<typeof superSlayStep>[0]
  const step = (over: Partial<In> = {}) =>
    superSlayStep({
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

describe('the session clock (sessionClockStep)', () => {
  it('no length: nothing', () => {
    expect(sessionClockStep(null, false, 'ask')).toBeNull()
  })

  it('time left: nothing; going again if it was up (a longer length set)', () => {
    expect(sessionClockStep(1000, false, 'ask')).toBeNull()
    expect(sessionClockStep(1000, true, 'ask')).toBe('resume')
  })

  it('time up: asks (Ask me) or closes SuperSlay (End), once', () => {
    expect(sessionClockStep(0, false, 'ask')).toBe('end')
    expect(sessionClockStep(-5, false, 'end')).toBe('close')
    expect(sessionClockStep(-5, true, 'ask')).toBeNull()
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
