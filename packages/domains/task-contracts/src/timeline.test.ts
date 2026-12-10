/**
 * The Timeline's derivation: range, axis, lanes (bars, marks, state) and totals.
 * Times are local (as the panel draws them), so these hold in any time zone.
 */
import { describe, expect, it } from 'vitest'
import {
  DEFAULT_TIMELINE_SETTINGS,
  deriveTimeline,
  formatTimelineDuration,
  timelineAxis,
  timelineLane,
  timelineMarkLine,
  timelineSettingsOf,
  timelineSince,
  timelineTasksInView,
  timelineWindow,
  type TimelineMark,
  type TimelineSettings,
  type TimelineTask
} from './timeline'

/** Local time on 1 Dec 2026 (a Tuesday), `day` days later. */
const at = (h: number, m = 0, day = 0): number => new Date(2026, 11, 1 + day, h, m).getTime()
const iso = (h: number, m = 0, day = 0): string => new Date(at(h, m, day)).toISOString()
const NOW = at(11, 35)
const MIN = 60_000

const span = (state: string, from: string, to: string | null, tabId = 'tab') => ({
  tabId,
  state,
  startedAt: from,
  endedAt: to
})
const mark = (type: string, createdAt: string, text = type, id = `${type}@${createdAt}`) =>
  ({
    id,
    type,
    text,
    state: null,
    author: { type: 'agent', id: 'claude-code' },
    createdAt
  }) satisfies TimelineMark
const taskOf = (over: Partial<TimelineTask> & { taskId: string }): TimelineTask => ({
  title: over.taskId,
  projectId: 'p1',
  projectName: 'Alpha',
  projectColor: '#ff0000',
  done: false,
  spans: [],
  waits: [],
  marks: [],
  ...over
})
const settings = (over: Partial<TimelineSettings> = {}): TimelineSettings => ({
  ...DEFAULT_TIMELINE_SETTINGS,
  ...over
})

describe('timeline settings', () => {
  it('reads a panel’s settings, defaults for the rest, drops what is not known', () => {
    expect(timelineSettingsOf({})).toEqual(DEFAULT_TIMELINE_SETTINGS)
    expect(
      timelineSettingsOf({
        range: '7d',
        projectIds: ['p1', 'p1', 3],
        states: ['wait', 'nope', 'wait'],
        order: 'recent',
        group: 'project',
        marks: ['ask'],
        other: true
      })
    ).toEqual({
      range: '7d',
      projectIds: ['p1'],
      states: ['wait'],
      order: 'recent',
      group: 'project',
      marks: ['ask']
    })
    expect(timelineSettingsOf({ range: 'year', marks: 'all' })).toMatchObject({
      range: 'today',
      marks: DEFAULT_TIMELINE_SETTINGS.marks
    })
  })
})

describe('timeline range and axis', () => {
  it('asks the hub from midnight, a day back on the hour, or six midnights back', () => {
    expect(timelineSince('today', NOW)).toBe(at(0))
    expect(timelineSince('24h', NOW)).toBe(at(11, 0, -1))
    expect(timelineSince('7d', NOW)).toBe(at(0, 0, -6))
  })

  it('today starts at the hour of its first activity, at least an hour back, not before midnight', () => {
    expect(timelineWindow('today', NOW, at(8, 47)).from).toBe(at(8))
    expect(timelineWindow('today', NOW, null).from).toBe(at(10))
    expect(timelineWindow('today', at(0, 20), null).from).toBe(at(0))
    const w = timelineWindow('24h', NOW, null)
    expect([w.from, w.now]).toEqual([NOW - 24 * 60 * MIN, NOW])
    expect(w.to).toBeGreaterThan(NOW)
  })

  it('ticks: hours today, every 3 hours over 24 hours, days over 7 days', () => {
    const today = timelineAxis('today', timelineWindow('today', NOW, at(8, 10)))
    expect(today.ticks.map((t) => t.label)).toEqual(['08:00', '09:00', '10:00', '11:00'])
    expect(today.dayLines).toEqual([])

    const day = timelineAxis('24h', timelineWindow('24h', NOW, null))
    expect(day.ticks.map((t) => t.label)).toEqual([
      '12:00',
      '15:00',
      '18:00',
      '21:00',
      'Today',
      '03:00',
      '06:00',
      '09:00'
    ])
    expect(day.dayLines).toEqual([at(0)])

    const week = timelineAxis('7d', timelineWindow('7d', NOW, null))
    expect(week.ticks.map((t) => t.label)).toEqual([
      'Wed',
      'Thu',
      'Fri',
      'Sat',
      'Sun',
      'Mon',
      'Today'
    ])
    expect(week.dayLines).toHaveLength(6)
  })

  it('durations in minutes and hours', () => {
    expect(formatTimelineDuration(45 * MIN)).toBe('45m')
    expect(formatTimelineDuration(125 * MIN + 30_000)).toBe('2h 5m')
    expect(formatTimelineDuration(-5)).toBe('0m')
  })
})

describe('a lane', () => {
  const w = timelineWindow('today', NOW, at(8))

  it('draws running and background as one bar; starting and idle draw nothing', () => {
    const lane = timelineLane(
      taskOf({
        taskId: 't',
        spans: [
          span('starting', iso(8, 59), iso(9)),
          span('running', iso(9), iso(9, 30)),
          span('background', iso(9, 30), iso(9, 45)),
          span('idle', iso(9, 45), iso(10)),
          span('running', iso(10), iso(10, 20), 'tab2')
        ]
      }),
      w,
      DEFAULT_TIMELINE_SETTINGS.marks
    )!
    expect(lane.segments).toEqual([
      { kind: 'run', from: at(9), to: at(9, 45), open: false },
      { kind: 'run', from: at(10), to: at(10, 20), open: false }
    ])
    expect(lane.state).toBe('idle')
    expect(lane.agentTime).toBe(65 * MIN)
    expect(lane.lastActivity).toBe(at(10, 20))
  })

  it('an open span runs until now; the lane is running', () => {
    const lane = timelineLane(
      taskOf({ taskId: 't', spans: [span('running', iso(11), null)] }),
      w,
      []
    )!
    expect(lane.state).toBe('run')
    expect(lane.segments).toEqual([{ kind: 'run', from: at(11), to: NOW, open: true }])
  })

  it('waiting on you: since the task needs you (live), over any running', () => {
    const lane = timelineLane(
      taskOf({ taskId: 't', spans: [span('running', iso(9), iso(11))] }),
      w,
      [],
      at(11)
    )!
    expect(lane.state).toBe('wait')
    expect(lane.waitingFor).toBe(35 * MIN)
    expect(lane.segments).toEqual([
      { kind: 'run', from: at(9), to: at(11), open: false },
      { kind: 'wait', from: at(11), to: NOW, open: true }
    ])
    expect(lane.agentTime).toBe(2 * 60 * MIN)
    // Stored waits (old hubs' asks) are not read.
    const old = timelineLane(
      taskOf({
        taskId: 't',
        spans: [span('running', iso(9), null)],
        waits: [{ askId: 'a', question: 'Q', askedAt: iso(10), answeredAt: null }]
      }),
      w,
      []
    )!
    expect(old.state).toBe('run')
    expect(old.segments.map((s) => s.kind)).toEqual(['run'])
    expect(old).not.toHaveProperty('openAskId')
  })

  it('a done task’s bars are done; activity before the window is cut off', () => {
    const lane = timelineLane(
      taskOf({
        taskId: 't',
        done: true,
        spans: [span('running', iso(22, 0, -1), iso(8, 30))]
      }),
      w,
      []
    )!
    expect(lane.state).toBe('done')
    expect(lane.segments).toEqual([{ kind: 'done', from: at(8), to: at(8, 30), open: false }])
  })

  it('no activity in the window: no lane', () => {
    expect(
      timelineLane(
        taskOf({
          taskId: 't',
          spans: [span('running', iso(9, 0, -1), iso(10, 0, -1)), span('idle', iso(10), null)],
          marks: [mark('note', iso(9, 0, -1))]
        }),
        w,
        DEFAULT_TIMELINE_SETTINGS.marks
      )
    ).toBeNull()
  })

  it('marks: the chosen types; close ones are one, an ask among them shows as the ask', () => {
    const lane = timelineLane(
      taskOf({
        taskId: 't',
        marks: [
          mark('note', iso(9)),
          mark('ask', iso(9, 1)),
          mark('todo', iso(10)),
          mark('answer', iso(11)),
          mark('forward', iso(11, 10)),
          mark('custom', iso(11, 20)),
          mark('reply', iso(11, 30))
        ]
      }),
      w,
      ['note', 'ask', 'todo', 'reply']
    )!
    expect(lane.marks.map((g) => [g.kind, g.marks.length])).toEqual([
      ['ask', 2],
      ['todo', 1],
      ['reply', 1]
    ])
    expect(lane.marks[0].at).toBe((at(9) + at(9, 1)) / 2)
    // Marks of hidden types still make a lane: the task had activity.
    expect(timelineLane(lane.task, w, [])).not.toBeNull()
  })

  it('a mark’s line: time, who, text', () => {
    expect(timelineMarkLine(mark('answer', iso(9, 5), 'Re-record'), false)).toBe(
      '09:05 · claude-code · “Re-record”'
    )
    expect(
      timelineMarkLine(
        {
          ...mark('todo', iso(9, 5), 'Snapshot tests'),
          state: 'doing',
          author: { type: 'hook', id: null }
        },
        true
      )
    ).toBe('Tue 09:05 · Auto · Snapshot tests · doing')
  })
})

describe('deriveTimeline', () => {
  const waiting = taskOf({ taskId: 'waiting', title: 'Waiting long' })
  const waitingLess = taskOf({
    taskId: 'waitingLess',
    title: 'Waiting less',
    projectId: 'p2',
    projectName: 'Beta',
    projectColor: null
  })
  // Needs you since: the live agent group's (a stopped agent the user has not seen).
  const SINCE: Record<string, number> = { waiting: at(10), waitingLess: at(11) }
  const waitingSince = (taskId: string): number | null => SINCE[taskId] ?? null
  const running = taskOf({
    taskId: 'running',
    title: 'Running',
    spans: [span('running', iso(9), null)]
  })
  const done = taskOf({
    taskId: 'done',
    title: 'Done',
    done: true,
    spans: [span('running', iso(8), iso(8, 30))],
    marks: [mark('note', iso(11, 30))]
  })
  const tasks = [done, running, waitingLess, waiting]
  const view = { projectIds: [] }

  it('waiting first (longest wait first), then running, idle, done; totals over the lanes', () => {
    const t = deriveTimeline(tasks, { now: NOW, settings: settings(), view, waitingSince })
    expect(t.lanes.map((l) => l.task.taskId)).toEqual(['waiting', 'waitingLess', 'running', 'done'])
    expect(t.waitingNow).toBe(95 * MIN + 35 * MIN)
    expect(t.waitingTasks).toBe(2)
    expect(t.agentTime).toBe(NOW - at(9) + 30 * MIN)
    expect(t.window.from).toBe(at(8))
    expect(t.projects).toEqual([
      { id: 'p1', name: 'Alpha', color: '#ff0000' },
      { id: 'p2', name: 'Beta', color: null }
    ])
    expect(t.groups).toBeNull()
  })

  it('latest activity first', () => {
    const t = deriveTimeline(tasks, {
      now: NOW,
      settings: settings({ order: 'recent' }),
      view,
      waitingSince
    })
    // Three still going now: a tie, by title.
    expect(t.lanes.map((l) => l.task.taskId)).toEqual(['running', 'waitingLess', 'waiting', 'done'])
    const later = taskOf({ taskId: 'later', marks: [mark('note', iso(11, 34))] })
    const before = taskOf({ taskId: 'before', marks: [mark('note', iso(9))] })
    expect(
      deriveTimeline([before, later], {
        now: NOW,
        settings: settings({ order: 'recent' }),
        view
      }).lanes.map((l) => l.task.taskId)
    ).toEqual(['later', 'before'])
  })

  it('filters by project and state; the choices are the view’s projects', () => {
    const byProject = deriveTimeline(tasks, {
      now: NOW,
      settings: settings({ projectIds: ['p2'] }),
      view,
      waitingSince
    })
    expect(byProject.lanes.map((l) => l.task.taskId)).toEqual(['waitingLess'])
    expect(byProject.projects.map((p) => p.id)).toEqual(['p1', 'p2'])
    const byState = deriveTimeline(tasks, {
      now: NOW,
      settings: settings({ states: ['run', 'done'] }),
      view,
      waitingSince
    })
    expect(byState.lanes.map((l) => l.task.taskId)).toEqual(['running', 'done'])
    expect(byState.waitingNow).toBe(0)
  })

  it('a view shows its project only, and whatever else it filters (one place)', () => {
    expect(timelineTasksInView(tasks, { projectIds: ['p2'] }).map((t) => t.taskId)).toEqual([
      'waitingLess'
    ])
    const t = deriveTimeline(tasks, {
      now: NOW,
      settings: settings(),
      view: { projectIds: ['p1'], include: (task) => task.taskId !== 'done' },
      waitingSince
    })
    expect(t.lanes.map((l) => l.task.taskId)).toEqual(['waiting', 'running'])
    expect(t.projects.map((p) => p.id)).toEqual(['p1'])
  })

  it('grouped by project, in lane order', () => {
    const t = deriveTimeline(tasks, {
      now: NOW,
      settings: settings({ group: 'project' }),
      view,
      waitingSince
    })
    expect(t.groups?.map((g) => [g.project.name, g.lanes.map((l) => l.task.taskId)])).toEqual([
      ['Alpha', ['waiting', 'running', 'done']],
      ['Beta', ['waitingLess']]
    ])
  })

  it('7 days: the window starts six midnights back; older activity is left out', () => {
    const old = taskOf({ taskId: 'old', spans: [span('running', iso(9, 0, -8), iso(10, 0, -8))] })
    const t = deriveTimeline([old, running], {
      now: NOW,
      settings: settings({ range: '7d' }),
      view
    })
    expect(t.window.from).toBe(at(0, 0, -6))
    expect(t.lanes.map((l) => l.task.taskId)).toEqual(['running'])
  })
})
