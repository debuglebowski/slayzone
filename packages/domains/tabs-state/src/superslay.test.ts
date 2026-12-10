/**
 * SuperSlay: which waiting tasks it takes you through, in what order, how it moves
 * between them, and how a session counts what you slew and finished.
 */
import { describe, expect, it } from 'vitest'
import {
  DEFAULT_SUPERSLAY_SETTINGS,
  needsYouSince,
  nextInQueue,
  parseSuperSlaySettings,
  prevInQueue,
  SUPERSLAY_REASONS,
  sessionLeftMs,
  shownFate,
  startTally,
  superSlayQueue,
  tallySession,
  waitReason,
  waitingTasks,
  withProjectToggled,
  type SuperSlayReason,
  type SuperSlaySettings,
  type SuperSlayTask,
  type WaitingTask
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
  snoozed_until: null,
  ...over
})

const settings = (over: Partial<SuperSlaySettings> = {}): SuperSlaySettings => ({
  ...DEFAULT_SUPERSLAY_SETTINGS,
  ...over
})

describe('waitReason', () => {
  const unacked = {
    needs_attention: false,
    acknowledged: false,
    snoozed_until: null
  }
  it('a blocker (open ask, question, permission) wins, then an error, then a stop', () => {
    expect(waitReason({ needs_attention: true, snoozed_until: null }, 'error', true)).toBe('asks')
    expect(waitReason({ ...unacked, acknowledged: true }, 'running', true)).toBe('asks')
    expect(waitReason(unacked, 'error', false)).toBe('error')
    expect(waitReason(unacked, 'idle', false)).toBe('finished')
    expect(waitReason(unacked, 'background', false)).toBe('finished')
  })

  it('an acknowledged stop is not waiting on you; unread alone does not decide', () => {
    for (const state of ['idle', 'error', 'background'])
      expect(
        waitReason({ needs_attention: true, acknowledged: true, snoozed_until: null }, state, false)
      ).toBeNull()
    // An older hub (no `acknowledged`): NOT unread stands in for it.
    expect(waitReason({ needs_attention: true, snoozed_until: null }, 'idle', false)).toBe(
      'finished'
    )
    expect(waitReason({ needs_attention: false, snoozed_until: null }, 'idle', false)).toBeNull()
  })

  it('a snoozed task waits on no one, blocked or not, until it wakes', () => {
    const snoozed = {
      ...unacked,
      needs_attention: true,
      snoozed_until: '2099-01-01T00:00:00Z'
    }
    for (const state of ['idle', 'error', 'background', 'running'])
      for (const blocked of [false, true]) expect(waitReason(snoozed, state, blocked)).toBeNull()
    expect(waitReason({ ...snoozed, snoozed_until: '2020-01-01T00:00:00Z' }, 'idle', false)).toBe(
      'finished'
    )
  })

  it('SUPERSLAY_REASONS lists the reasons in the order it tries them (Settings says so)', () => {
    expect(SUPERSLAY_REASONS.map((r) => r.key)).toEqual(['asks', 'error', 'finished'])
  })

  it('a paused agent is a stopped one: finished, until acknowledged', () => {
    expect(waitReason(unacked, 'hibernated', false)).toBe('finished')
  })

  it('a working agent or none is not waiting on you', () => {
    for (const state of ['running', 'starting', 'dead', undefined])
      expect(waitReason(unacked, state, false)).toBeNull()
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
    isDone: (t: SuperSlayTask) => t.status === 'done'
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

  it('leaves out snoozed tasks, even blocked ones', () => {
    const snoozed = {
      snoozed_until: '2099-01-01T00:00:00Z',
      acknowledged: false
    }
    const out = waitingTasks(input([task('a', snoozed), task('b', snoozed)], ['b'], ['b']))
    expect(out).toEqual([])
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
      timeline: true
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
        timeline: false,
        timelineSettings: { range: 'today' }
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
      timeline: false,
      timelineSettings: { range: 'today' }
    })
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
