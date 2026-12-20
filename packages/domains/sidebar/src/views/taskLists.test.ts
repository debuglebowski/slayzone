import { describe, expect, test } from 'vitest'
import type { NeedsYouRulesInput, NeedsYouScope, Task } from '@slayzone/task-contracts'
import type { TerminalState } from '@slayzone/terminal-contracts'
import { _setTrpcClientSingleton } from '@slayzone/transport/client'
import {
  builtinSpace,
  DEFAULT_TREE_DISPLAY,
  newBlock,
  parseBlock,
  useTabStore,
  type TasksBlockConfig,
  type TreeDisplay
} from '@slayzone/tabs-state'
import {
  agentBucket,
  scopeOfTasks,
  stageOfTasks,
  byNeedsYouSince,
  groupByAgent,
  groupByRecent,
  groupOrderSections,
  holdOrder,
  needsYouSince,
  needsYouTasks,
  nestSections,
  orderSections,
  sectionsForBlock,
  shortAgeLabel,
  rowTimeSince,
  rowTimeTitle,
  tasksForBlock,
  type TaskListInput,
  type TaskSection,
  WAITING_BUCKETS
} from './taskLists'
import { computeVisibleTaskIds } from './__fixtures__/legacyTreeVisibility'
import { groupTreeRows, orderTreeRows } from './treeGrouping'

/** A lens as the lens release saved it (`viewState.lenses[].spec`). */
interface LensSpec {
  group: 'project' | 'agent' | 'status' | 'recent'
  look: 'cards' | 'flat' | 'accordion' | 'dense'
  projects: 'active' | 'all'
  needsYou: boolean
  display: TreeDisplay
}

const task = (id: string, extra: Partial<Task> = {}): Task =>
  ({
    id,
    project_id: 'p1',
    title: id,
    status: 'todo',
    priority: 3,
    order: 0,
    pin_order: 0,
    needs_attention: false,
    archived_at: null,
    last_interaction_at: null,
    created_at: '2026-01-01T00:00:00Z',
    ...extra
  }) as Task

/** What the rules say of a task (`needsYouScope`): in when stopped and when asking; only
 *  when asking; never. */
const IN: NeedsYouScope = { stopped: true, asking: true }
const ASKING_ONLY: NeedsYouScope = { stopped: false, asking: true }
const OUT: NeedsYouScope = { stopped: false, asking: false }

describe('agent buckets', () => {
  test('a main agent not working (or none) needs you where the rules say; running/starting run', () => {
    for (const s of ['idle', 'error', 'background', 'hibernated'] as TerminalState[]) {
      expect(agentBucket(task('a'), s, false, 'open', IN)).toBe('needs-you')
      expect(agentBucket(task('a'), s, false, 'open', ASKING_ONLY)).toBe('idle')
    }
    for (const s of ['running', 'starting'] as TerminalState[])
      expect(agentBucket(task('a'), s, false, 'open', IN)).toBe('running')
    // No live agent: a new task, or its agent gone.
    for (const s of [undefined, 'dead'] as Array<TerminalState | undefined>) {
      expect(agentBucket(task('a'), s, false, 'open', IN)).toBe('needs-you')
      expect(agentBucket(task('a'), s, false, 'open', ASKING_ONLY)).toBe('none')
    }
  })

  test('unread alone does not decide the bucket', () => {
    expect(agentBucket(task('a', { needs_attention: true }), 'idle', false, 'open', ASKING_ONLY)).toBe(
      'idle'
    )
    expect(
      agentBucket(task('a', { needs_attention: true }), 'hibernated', false, 'open', ASKING_ONLY)
    ).toBe('idle')
  })

  test('a done task never needs you: a stop reads idle, a blocker nothing', () => {
    expect(agentBucket(task('a'), 'idle', false, 'done', IN)).toBe('idle')
    expect(agentBucket(task('a'), 'error', true, 'done', IN)).toBe('idle')
    expect(agentBucket(task('a'), 'running', true, 'done', IN)).toBe('running')
  })

  test('a blocker (question, permission, open ask) needs you whatever the state, if the rules take asks', () => {
    for (const s of ['running', 'idle', 'hibernated', undefined] as Array<
      TerminalState | undefined
    >)
      expect(agentBucket(task('a'), s, true, 'open', ASKING_ONLY)).toBe('needs-you')
    expect(agentBucket(task('a'), 'idle', true, 'open', OUT)).toBe('idle')
    expect(agentBucket(task('a'), 'running', true, 'open', OUT)).toBe('running')
  })

  test('groups come in bucket order, empty ones left out (the default rules)', () => {
    const states: Record<string, TerminalState> = {
      r: 'running',
      i: 'idle',
      p: 'hibernated',
      b: 'running',
      u: 'idle'
    }
    const groups = groupByAgent(
      [
        task('p'),
        task('i'),
        task('n'),
        task('r'),
        task('b'),
        task('u', { status: 'in_progress', needs_attention: true })
      ],
      (id) => states[id],
      (id) => id === 'b'
    )
    expect(groups.map((g) => [g.key, g.tasks.map((t) => t.id)])).toEqual([
      ['needs-you', ['b', 'u']],
      ['running', ['r']],
      ['idle', ['p', 'i']],
      ['none', ['n']]
    ])
  })
})

describe('recent', () => {
  test('newest interaction first, bucketed by local day, untouched last', () => {
    const now = new Date(2026, 10, 26, 15, 0)
    const at = (d: number, h: number) => new Date(2026, 10, d, h).getTime()
    const groups = groupByRecent(
      [
        task('old', { last_interaction_at: at(1, 9) }),
        task('never'),
        task('yday', { last_interaction_at: at(25, 9) }),
        task('today2', { last_interaction_at: at(26, 14) }),
        task('today1', { last_interaction_at: at(26, 9) }),
        task('week', { last_interaction_at: at(22, 9) })
      ],
      now
    )
    expect(groups.map((g) => [g.label, g.tasks.map((t) => t.id)])).toEqual([
      ['Today', ['today2', 'today1']],
      ['Yesterday', ['yday']],
      ['This week', ['week']],
      ['Earlier', ['old']],
      ['No activity yet', ['never']]
    ])
  })
})

describe('needs you', () => {
  test('only the Needs-you group: stopped outside the rules and running left out, blocked in; archived and done left out', () => {
    const states: Record<string, TerminalState> = {
      idle: 'idle',
      todo: 'idle',
      run: 'running',
      asks: 'running',
      gone: 'idle',
      done: 'idle'
    }
    const started = { status: 'in_progress' }
    const list = needsYouTasks(
      [
        task('idle', started),
        task('todo', { needs_attention: true }),
        task('run', started),
        task('asks'),
        task('gone', { ...started, archived_at: '2026-01-01' }),
        task('done', started)
      ],
      (id) => states[id],
      new Set(['done']),
      'in-place',
      (id) => id === 'asks'
    )
    expect(list.map((t) => t.id)).toEqual(['idle', 'asks'])
  })

  test('the rules given decide (`scopeOf`): here Todo, not In progress', () => {
    const todoOnly = scopeOfTasks(
      {
        rules: { op: 'and', items: [{ field: 'column', op: 'is', values: ['unstarted'] }] },
        isOrchestrated: () => false
      },
      undefined
    )
    const list = needsYouTasks(
      [task('todo'), task('prog', { status: 'in_progress' })],
      () => 'idle',
      undefined,
      'in-place',
      undefined,
      undefined,
      todoOnly
    )
    expect(list.map((t) => t.id)).toEqual(['todo'])
  })

  test('a snoozed task is not in Needs you — stopped, unread or blocked', () => {
    const snoozed = { snoozed_until: '2099-01-01T00:00:00Z', status: 'in_progress' }
    const list = needsYouTasks(
      [
        task('stopped', snoozed),
        task('unread', { ...snoozed, needs_attention: true }),
        task('blocked', snoozed),
        task('woke', { ...snoozed, snoozed_until: null })
      ],
      () => 'idle',
      undefined,
      'in-place',
      (id) => id === 'blocked'
    )
    expect(list.map((t) => t.id)).toEqual(['woke'])
    expect(agentBucket(task('a', snoozed), 'idle', false, 'open', IN)).toBe('idle')
  })

  test('a task in triage or Todo is not in Needs you by the default rules, unless an agent of it asks', () => {
    const columns = new Map([
      [
        'p1',
        [
          { id: 'inbox', label: 'Triage', color: 'gray', position: 0, category: 'triage' as const },
          { id: 'todo', label: 'Todo', color: 'blue', position: 1, category: 'unstarted' as const }
        ]
      ]
    ])
    const fresh = { untouched: true, status: 'inbox' }
    const list = needsYouTasks(
      [task('new', fresh), task('asks', fresh), task('accepted', { ...fresh, status: 'todo' })],
      () => undefined,
      undefined,
      'in-place',
      (id) => id === 'asks',
      columns
    )
    expect(list.map((t) => t.id)).toEqual(['asks'])
    expect(
      groupByAgent(
        [task('new', fresh)],
        () => undefined,
        undefined,
        stageOfTasks(undefined, columns),
        scopeOfTasks(null, columns)
      ).map((g) => g.key)
    ).toEqual(['none'])
  })

  test('only Needs you waits on you', () => {
    expect([...WAITING_BUCKETS]).toEqual(['needs-you'])
  })
})

describe('needs you order', () => {
  const states: Record<string, TerminalState> = {
    idleOld: 'idle',
    idleNew: 'idle',
    idleNever: 'idle',
    err: 'error'
  }
  // Every agent stopped (idle unless named), every task In progress (the default rules).
  const list = (tasks: Task[]) =>
    needsYouTasks(
      tasks.map((t) => ({ ...t, status: 'in_progress' })),
      (id) => states[id] ?? 'idle'
    ).map((t) => t.id)

  test('newest first by when each started waiting on you; unread and not among them', () => {
    expect(
      list([
        task('idleOld', { last_interaction_at: 100 }),
        task('unreadOld', {
          needs_attention: true,
          needs_attention_at: 200,
          last_interaction_at: 900
        }),
        task('idleNever'),
        task('err', { last_interaction_at: 300 }),
        task('idleNew', { last_interaction_at: 500 }),
        task('unreadNew', { needs_attention: true, needs_attention_at: 400 })
      ])
    ).toEqual(['idleNew', 'unreadNew', 'err', 'unreadOld', 'idleOld', 'idleNever'])
  })

  test('since: the unread stamp, else (waiting, errored) when the agent got there, else (older hub) the last interaction', () => {
    expect(
      needsYouSince(
        task('a', { needs_attention: true, needs_attention_at: 5, last_interaction_at: 9 })
      )
    ).toBe(5)
    expect(needsYouSince(task('a', { needs_attention: true, last_interaction_at: 9 }))).toBe(9)
    expect(needsYouSince(task('a', { needs_attention_at: 5, last_interaction_at: 9 }))).toBe(9)
    expect(needsYouSince(task('a', { agent_state_at: 7, last_interaction_at: 9 }))).toBe(7)
    expect(needsYouSince(task('a'))).toBeNull()
  })

  test('unknown times last, newest created first', () => {
    expect(
      list([
        task('u1', { needs_attention: true, created_at: '2026-01-01T00:00:00Z' }),
        task('u2', { needs_attention: true, created_at: '2026-02-01T00:00:00Z' }),
        task('u3', { needs_attention: true, needs_attention_at: 1 })
      ])
    ).toEqual(['u3', 'u2', 'u1'])
  })

  test('age at a glance', () => {
    const now = 10 * 24 * 60 * 60_000
    expect(shortAgeLabel(now - 30_000, now)).toBe('now')
    expect(shortAgeLabel(now - 4 * 60_000, now)).toBe('4m')
    expect(shortAgeLabel(now - 2 * 60 * 60_000 - 5, now)).toBe('2h')
    expect(shortAgeLabel(now - 3 * 24 * 60 * 60_000, now)).toBe('3d')
    // A clock behind the stamp never reads negative.
    expect(shortAgeLabel(now + 60_000, now)).toBe('now')
  })

  test("the row time's tooltip says what the time is, per the row's agent", () => {
    const now = Date.UTC(2026, 0, 2, 12)
    const ago = (m: number) => now - m * 60_000
    expect(rowTimeTitle('running', 'running', false, ago(23), now)).toBe('Working for 23m')
    expect(rowTimeTitle('running', 'starting', false, ago(1), now)).toBe('Starting for 1m')
    expect(rowTimeTitle('needs-you', 'idle', false, ago(16), now)).toBe('Stopped 16m ago')
    expect(rowTimeTitle('idle', 'background', false, ago(16), now)).toBe('Stopped 16m ago')
    expect(rowTimeTitle('idle', 'error', false, ago(120), now)).toBe('Errored 2h ago')
    expect(rowTimeTitle('needs-you', 'hibernated', false, ago(3 * 1440), now)).toBe('Paused 3d ago')
    expect(rowTimeTitle('needs-you', 'running', true, ago(4), now)).toBe('Waiting on you for 4m')
    expect(rowTimeTitle('needs-you', undefined, true, ago(4), now)).toBe('Waiting on you for 4m')
    expect(rowTimeTitle('none', undefined, false, ago(60), now)).toBe('Last activity 1h ago')
    expect(rowTimeTitle('none', 'dead', false, ago(0), now)).toBe('Last activity just now')
    expect(rowTimeTitle('running', 'running', false, ago(0), now)).toBe(
      'Working for less than a minute'
    )
  })

  test('hold: shown tasks keep their places, new ones follow, gone ones drop', () => {
    const ids = (ts: Task[]) => ts.map((t) => t.id)
    expect(ids(holdOrder([task('c'), task('a'), task('b')], ['a', 'b', 'c']))).toEqual([
      'a',
      'b',
      'c'
    ])
    expect(ids(holdOrder([task('new'), task('b'), task('a')], ['a', 'gone', 'b']))).toEqual([
      'a',
      'b',
      'new'
    ])
  })
})

describe('row time', () => {
  const t = task('a', {
    needs_attention: true,
    needs_attention_at: 1,
    agent_state_at: 2,
    last_interaction_at: 3
  })
  test('waiting on you since, in its state since, else the last activity', () => {
    expect(rowTimeSince(t, 'needs-you')).toBe(1)
    expect(rowTimeSince(t, 'running')).toBe(2)
    expect(rowTimeSince(t, 'idle')).toBe(2)
    expect(rowTimeSince(t, 'none')).toBe(3)
  })
  test('before the hub stamped its state: the last activity', () => {
    const old = task('b', { last_interaction_at: 3 })
    expect(rowTimeSince(old, 'running')).toBe(3)
    expect(rowTimeSince(old, 'idle')).toBe(3)
    expect(rowTimeSince(task('c'), 'none')).toBeNull()
  })
})

/**
 * A Tasks block as releases before conditions saved it (`show`, `status`, `priority`,
 * `tagIds`, `projects`, the tree's include flags), read as a saved block is: converted to
 * conditions. These tests predate conditions; each checks the converted block lists what
 * the old one did.
 */
const legacyConfig = (patch: Record<string, unknown> = {}): TasksBlockConfig => {
  const block = parseBlock({
    id: 'b',
    type: 'tasks',
    config: {
      show: 'all',
      time: true,
      groupOrder: {},
      ...patch,
      display: { ...newBlock('tasks').config.display, ...(patch.display as object | undefined) }
    }
  })
  if (block?.type !== 'tasks') throw new Error('not a Tasks block')
  return block.config
}

describe('Tasks block', () => {
  const config = legacyConfig
  // The Needs you rules here: a task tagged `waits`, or an agent asking. `err` and
  // `unread` (tagged, stopped) need you; `idle` (stopped, untagged) is Idle, `prog` (no
  // agent, untagged) has none.
  const needsYou: NeedsYouRulesInput = {
    rules: {
      op: 'or',
      items: [
        { field: 'tags', op: 'is', values: ['waits'] },
        { field: 'asks', op: 'is', values: [] }
      ]
    },
    isOrchestrated: () => false
  }
  const taskTags = new Map([
    ['todo1', ['bug']],
    ['prog', ['ui', 'bug']],
    ['err', ['waits']],
    ['unread', ['waits']]
  ])
  const states: Record<string, TerminalState> = {
    run: 'running',
    idle: 'idle',
    err: 'error',
    unread: 'idle'
  }
  const tasks = [
    task('todo1', { order: 2, priority: 2 }),
    task('todo2', { order: 1, priority: 4, project_id: 'p2' }),
    task('prog', { status: 'in_progress', order: 3, priority: 1 }),
    task('done', { status: 'done', order: 4 }),
    task('run', { status: 'in_progress', order: 5, project_id: 'p2' }),
    task('idle', { order: 6 }),
    task('err', { order: 7 }),
    task('unread', { needs_attention: true, order: 8 }),
    task('pin', { order: 9, pin_order: 1 }),
    task('arch', { archived_at: '2026-01-01', order: 10 }),
    task('tmp', { is_temporary: true, order: 11 })
  ]
  const input = (patch: Partial<TaskListInput> = {}): TaskListInput => ({
    tasks,
    stateOf: (id) => states[id],
    pinnedIds: new Set(['pin']),
    sessionTaskIds: new Set(),
    openTabTaskIds: ['idle', 'done', 'todo2'],
    doneTaskIds: new Set(['done']),
    taskTags,
    needsYou,
    activeProjectIds: new Set(['p2']),
    ...patch
  })
  const ids = (c: TasksBlockConfig, i = input()) => tasksForBlock(c, i).map((t) => t.id)

  test('all: any status but done (an open tab still shows), archived never; manual order', () => {
    expect(ids(config())).toEqual([
      'todo2',
      'todo1',
      'prog',
      'done',
      'run',
      'idle',
      'err',
      'unread',
      'pin'
    ])
    expect(ids(config(), input({ openTabTaskIds: [] }))).not.toContain('done')
    // A closed temporary task stays out by default; an open one shows.
    expect(ids(config(), input({ openTabTaskIds: ['tmp'] }))).toContain('tmp')
  })

  test('all: the status, priority and include filters work as in the tree', () => {
    // Pinned tasks pass the status filter; the priority filter applies to everything.
    const c = config({ status: ['in_progress'] })
    expect(ids(c, input({ openTabTaskIds: [] }))).toEqual(['prog', 'run', 'pin'])
    expect(
      ids(config({ status: ['in_progress'], priority: [1] }), input({ openTabTaskIds: [] }))
    ).toEqual(['prog'])
    const withTemp = config({ display: { ...config().display, treeShowClosedTemporary: true } })
    expect(ids(withTemp)).toContain('tmp')
  })

  test('needs: the Needs-you group only (idle outside the rules left out); filters narrow it', () => {
    expect(ids(config({ show: 'needs' }))).toEqual(['err', 'unread'])
    // Manual: newest first; another sort still applies.
    const stamped = input({
      tasks: tasks.map((t) =>
        t.id === 'unread'
          ? { ...t, needs_attention_at: 2 }
          : t.id === 'err'
            ? { ...t, last_interaction_at: 1 }
            : t
      )
    })
    expect(ids(config({ show: 'needs' }), stamped)).toEqual(['unread', 'err'])
    expect(ids(config({ show: 'needs', arrivals: 'bottom' }), stamped)).toEqual(['err', 'unread'])
    expect(ids(config({ show: 'needs', arrivals: 'in-place' }), stamped)).toEqual(['err', 'unread'])
    expect(ids(config({ show: 'needs', sort: 'title' }), stamped)).toEqual(['err', 'unread'])
    expect(ids(config({ show: 'needs', limit: 1 }))).toEqual(['err'])
    // A blocked task (open ask, question, permission) needs you whatever its state.
    expect(ids(config({ show: 'needs' }), input({ blockedOf: (id) => id === 'run' }))).toEqual([
      'run',
      'err',
      'unread'
    ])
  })

  test('running, pinned and open tabs', () => {
    expect(ids(config({ show: 'running' }))).toEqual(['run'])
    expect(ids(config({ show: 'pinned' }))).toEqual(['pin'])
    expect(ids(config({ show: 'open' }))).toEqual(['idle', 'done', 'todo2'])
    expect(ids(config({ show: 'open', status: ['todo'] }))).toEqual(['idle', 'todo2'])
  })

  test('tag and project filters', () => {
    expect(ids(config({ tagIds: ['bug'] }))).toEqual(['todo1', 'prog'])
    expect(ids(config({ projects: ['p2'] }))).toEqual(['todo2', 'run'])
    expect(ids(config({ projects: 'active' }))).toEqual(['todo2', 'run'])
    // An erased project filter (every id removed) lists nothing, not everything.
    expect(ids(config({ projects: [] }))).toEqual([])
  })

  test('a done task never needs you: Idle when stopped inside the rules, out of a Needs-you list', () => {
    const st: Record<string, TerminalState> = { ...states, done: 'idle' }
    const withUnackedDone = tasks
    const i = input({
      stateOf: (id) => st[id],
      taskTags: new Map([...taskTags, ['done', ['waits']]])
    })
    const c = config({ groupBy: 'agent', show: 'all' })
    const sections = Object.fromEntries(
      sectionsForBlock(tasksForBlock(c, i), c, {
        stateOf: (id) => st[id],
        needsYou,
        taskTags,
        doneTaskIds: i.doneTaskIds,
        pinnedIds: new Set(),
        projects: [],
        now: new Date()
      }).map((s) => [s.key, s.tasks.map((t) => t.id)])
    )
    expect(sections['needs-you']).toEqual(['err', 'unread'])
    expect(sections.idle).toContain('done')
    // A list of what needs you leaves it out, with or without a "not done" condition.
    expect(ids(config({ show: 'needs' }), i)).toEqual(['err', 'unread'])
    expect(
      needsYouTasks(
        withUnackedDone,
        (id) => st[id],
        i.doneTaskIds,
        'top',
        undefined,
        undefined,
        scopeOfTasks(needsYou, undefined, i.taskTags)
      )
    ).not.toContainEqual(
      expect.objectContaining({ id: 'done' })
    )
  })

  test('grouped by agent, manual: Needs you newest first, Idle in manual order; other orders as before', () => {
    const stamped = tasks.map((t) =>
      t.id === 'unread'
        ? { ...t, needs_attention_at: 1 }
        : t.id === 'err'
          ? { ...t, last_interaction_at: 2 }
          : t
    )
    const withIdle = [
      ...stamped,
      task('idle2', { order: 12, last_interaction_at: 5 }),
      { ...task('idle'), order: 6, last_interaction_at: 3 }
    ].filter((t, i, all) => all.findIndex((x) => x.id === t.id) === i)
    const st: Record<string, TerminalState> = { ...states, idle2: 'idle' }
    const run = (patch: Record<string, unknown>) => {
      const c = config({ groupBy: 'agent', ...patch })
      const i = input({ tasks: withIdle, stateOf: (id) => st[id] })
      return Object.fromEntries(
        sectionsForBlock(tasksForBlock(c, i), c, {
          stateOf: (id) => st[id],
          needsYou,
          taskTags,
          pinnedIds: new Set(),
          projects: [],
          now: new Date()
        }).map((s) => [s.key, s.tasks.map((t) => t.id)])
      )
    }
    const manual = run({})
    expect(manual['needs-you']).toEqual(['err', 'unread'])
    expect(manual.idle).toEqual(['idle', 'idle2'])
    // Arrivals at the bottom: oldest first. In place: the manual order.
    const bottom = run({ arrivals: 'bottom' })
    expect(bottom['needs-you']).toEqual(['unread', 'err'])
    expect(bottom.idle).toEqual(['idle', 'idle2'])
    const inPlace = run({ arrivals: 'in-place' })
    expect(inPlace.idle).toEqual(['idle', 'idle2'])
    const byTitle = run({ sort: 'title' })
    expect(byTitle['needs-you']).toEqual(['err', 'unread'])
    expect(byTitle.idle).toEqual(['idle', 'idle2'])
  })

  test('sections: by status with own groups, by agent, by project, by priority', () => {
    const run = (patch: Record<string, unknown>) => {
      const c = config(patch)
      return sectionsForBlock(tasksForBlock(c, input()), c, {
        stateOf: (id) => states[id],
        needsYou,
        taskTags,
        pinnedIds: new Set(['pin']),
        projects: [
          { id: 'p2', name: 'Two', color: '#000' },
          { id: 'p1', name: 'One', color: '#fff' }
        ],
        now: new Date()
      }).map((s) => [s.label, s.tasks.map((t) => t.id)])
    }
    expect(
      run({
        groupBy: 'status',
        display: {
          ...config().display,
          treeShowClosedTemporary: true,
          treeGroupPinned: true,
          treeGroupTemporary: true
        }
      })
    ).toEqual([
      ['__pinned__', ['pin']],
      ['todo', ['todo2', 'todo1', 'idle', 'err', 'unread']],
      ['in_progress', ['prog', 'run']],
      ['done', ['done']],
      ['__temporary__', ['tmp']]
    ])
    expect(run({ show: 'needs', groupBy: 'agent' })).toEqual([['Needs you', ['err', 'unread']]])
    expect(run({ show: 'open', groupBy: 'project' })).toEqual([
      ['Two', ['todo2']],
      ['One', ['idle', 'done']]
    ])
    expect(run({ show: 'running', groupBy: 'priority' })).toEqual([['p3', ['run']]])
    expect(run({ show: 'running', groupBy: 'none' })).toEqual([[null, ['run']]])
  })

  describe('separate groups and group order, under every grouping', () => {
    const separate = (on: boolean) => ({
      ...config().display,
      treeShowClosedTemporary: true,
      treeGroupPinned: on,
      treeGroupTemporary: on,
      treeGroupBlocked: on
    })
    const blockedIds = new Set(['todo1'])
    const run = (patch: Record<string, unknown>, more: Record<string, TerminalState> = {}) => {
      const c = config(patch)
      const stateOf = (id: string) => more[id] ?? states[id]
      return sectionsForBlock(tasksForBlock(c, input({ stateOf })), c, {
        stateOf,
        needsYou,
        taskTags,
        pinnedIds: new Set(['pin']),
        blockedIds,
        projects: [
          { id: 'p2', name: 'Two', color: '#000' },
          { id: 'p1', name: 'One', color: '#fff' }
        ],
        now: new Date(2026, 0, 1)
      }).map((s) => [s.key, s.tasks.map((t) => t.id)])
    }

    test('pinned, blocked and temporary split off whatever the grouping', () => {
      const pinRuns = { pin: 'running' } as const
      expect(run({ groupBy: 'agent', display: separate(true) }, pinRuns)).toEqual([
        ['__pinned__', ['pin']],
        ['__blocked__', ['todo1']],
        ['needs-you', ['err', 'unread']],
        ['running', ['run']],
        ['idle', ['idle']],
        ['none', ['todo2', 'prog', 'done']],
        ['__temporary__', ['tmp']]
      ])
      // Off: the pinned task is in its agent's group again.
      expect(run({ groupBy: 'agent', display: separate(false) }, pinRuns)).toEqual([
        ['needs-you', ['err', 'unread']],
        ['running', ['run', 'pin']],
        ['idle', ['idle']],
        ['none', ['todo2', 'todo1', 'prog', 'done', 'tmp']]
      ])
      expect(run({ groupBy: 'project', display: separate(true) })).toEqual([
        ['__pinned__', ['pin']],
        ['__blocked__', ['todo1']],
        ['p2', ['todo2', 'run']],
        ['p1', ['prog', 'done', 'idle', 'err', 'unread']],
        ['__temporary__', ['tmp']]
      ])
      expect(run({ groupBy: 'recent', display: separate(true) })).toEqual([
        ['__pinned__', ['pin']],
        ['__blocked__', ['todo1']],
        ['never', ['todo2', 'prog', 'done', 'run', 'idle', 'err', 'unread']],
        ['__temporary__', ['tmp']]
      ])
    })

    test('snoozed tasks split off, ahead of temporary, whatever the grouping', () => {
      const c = (groupBy: TasksBlockConfig['groupBy']) =>
        config({
          groupBy,
          display: { ...separate(true), treeShowSnoozed: true, treeGroupSnoozed: true }
        })
      const tasks = [
        task('unread', { needs_attention: true, status: 'in_progress' }),
        task('snoozedUnread', { needs_attention: true, snoozed_until: '2027-01-01T00:00:00Z' }),
        task('tmp', { is_temporary: true })
      ]
      for (const groupBy of ['agent', 'none', 'status', 'project', 'recent'] as const) {
        const sections = sectionsForBlock(tasks, c(groupBy), {
          stateOf: () => undefined,
          pinnedIds: new Set(),
          projects: [{ id: 'p1', name: 'One', color: '#fff' }],
          now: new Date(2026, 0, 1)
        })
        expect(sections.slice(-2).map((s) => [s.key, s.tasks.map((t) => t.id)])).toEqual([
          ['__snoozed__', ['snoozedUnread']],
          ['__temporary__', ['tmp']]
        ])
        expect(sections.at(-2)?.group?.isSnoozed).toBe(true)
      }
      // Snoozed after the order was saved: it trails, ahead of temporary.
      const saved = config({
        groupBy: 'agent',
        display: { ...separate(true), treeGroupSnoozed: true },
        groupOrder: { agent: ['needs-you', 'none', '__temporary__'] }
      })
      expect(
        sectionsForBlock(tasks, saved, {
          stateOf: () => 'idle',
          pinnedIds: new Set(),
          projects: [],
          now: new Date(2026, 0, 1)
        }).map((s) => s.key)
      ).toEqual(['needs-you', '__temporary__', '__snoozed__'])
    })

    test('ungrouped: the rest is "Other" once a group splits off, headerless otherwise', () => {
      const c = config({ show: 'running', display: separate(true) })
      expect(
        sectionsForBlock(tasksForBlock(c, input()), c, {
          stateOf: (id) => states[id],
          needsYou,
          taskTags,
          pinnedIds: new Set(['run']),
          projects: [],
          now: new Date()
        }).map((s) => [s.key, s.label])
      ).toEqual([['__pinned__', '__pinned__']])
      const all = config({ display: separate(true) })
      const sections = sectionsForBlock(tasksForBlock(all, input()), all, {
        stateOf: (id) => states[id],
        needsYou,
        taskTags,
        pinnedIds: new Set(['pin']),
        projects: [],
        now: new Date()
      })
      expect(sections.map((s) => [s.key, s.label])).toEqual([
        ['__pinned__', '__pinned__'],
        ['all', 'Other'],
        ['__temporary__', '__temporary__']
      ])
      expect(run({ show: 'running' })).toEqual([['all', ['run']]])
    })

    test("the block's group order wins; groups it doesn't name keep their natural place", () => {
      const agentOrder = ['running', 'needs-you', 'idle', 'none']
      const keys = (patch: Record<string, unknown>) => run(patch).map(([k]) => k)
      expect(keys({ groupBy: 'agent', groupOrder: { agent: agentOrder } })).toEqual(agentOrder)
      // Groups split off after the order was saved: pinned and blocked lead, temporary trails.
      expect(
        keys({ groupBy: 'agent', display: separate(true), groupOrder: { agent: agentOrder } })
      ).toEqual(['__pinned__', '__blocked__', ...agentOrder, '__temporary__'])
      const placed = ['running', '__temporary__', 'needs-you', '__pinned__', 'idle', 'none']
      expect(
        keys({ groupBy: 'agent', display: separate(true), groupOrder: { agent: placed } })
      ).toEqual(['__blocked__', ...placed])
      // Another grouping's order doesn't apply.
      expect(
        run({ groupBy: 'agent', groupOrder: { status: ['done', 'todo'] } }).map(([k]) => k)
      ).toEqual(['needs-you', 'running', 'idle', 'none'])
      expect(
        run({
          groupBy: 'status',
          display: separate(true),
          groupOrder: { status: ['__temporary__', 'done', 'todo'] }
        }).map(([k]) => k)
      ).toEqual(['__pinned__', '__blocked__', '__temporary__', 'done', 'todo', 'in_progress'])
    })
  })

  test("the group order editor lists every group the block's grouping can show, in the block's order", () => {
    const keys = (patch: Record<string, unknown>) =>
      groupOrderSections(config(patch), {
        projects: [
          { id: 'p2', name: 'Two', color: '#000' },
          { id: 'p1', name: 'One', color: '#fff' }
        ],
        statuses: ['todo', 'in_progress', 'done']
      }).map((s) => s.key)
    const on = { ...config().display, treeGroupPinned: true, treeGroupTemporary: true }
    expect(keys({ groupBy: 'agent' })).toEqual(['needs-you', 'running', 'idle', 'none'])
    expect(keys({ groupBy: 'agent', display: on })).toEqual([
      '__pinned__',
      'needs-you',
      'running',
      'idle',
      'none',
      '__temporary__'
    ])
    const saved = ['running', 'needs-you', 'none', 'idle']
    expect(keys({ groupBy: 'agent', groupOrder: { agent: saved } })).toEqual(saved)
    // An order saved while Paused was a group: it is left out, the rest keep their places.
    const withPaused = ['running', 'paused', 'needs-you', 'none', 'idle']
    expect(keys({ groupBy: 'agent', groupOrder: { agent: withPaused } })).toEqual(saved)
    expect(keys({ groupBy: 'status' })).toEqual(['todo', 'in_progress', 'done'])
    expect(keys({ groupBy: 'status', status: ['done', 'todo'] })).toEqual(['todo', 'done'])
    expect(keys({ groupBy: 'priority', priority: [4, 1] })).toEqual(['p1', 'p4'])
    expect(keys({ groupBy: 'project' })).toEqual(['p2', 'p1'])
    expect(keys({ groupBy: 'project', projects: ['p1'] })).toEqual(['p1'])
    expect(keys({ groupBy: 'recent' })).toEqual(['today', 'yesterday', 'week', 'earlier', 'never'])
    // Ungrouped: only something to order once a group splits off.
    expect(keys({ groupBy: 'none' })).toEqual(['all'])
    expect(keys({ groupBy: 'none', display: on })).toEqual(['__pinned__', 'all', '__temporary__'])
    expect(
      keys({ groupBy: 'agent', display: { ...config().display, treeGroupSnoozed: true } })
    ).toEqual(['needs-you', 'running', 'idle', 'none', '__snoozed__'])
  })

  test('orderSections: saved order first, unnamed ones after their natural predecessor', () => {
    const keys = (natural: string[], order?: string[]) =>
      orderSections(
        natural.map((key) => ({ key })),
        order
      ).map((s) => s.key)
    expect(keys(['a', 'b', 'c'])).toEqual(['a', 'b', 'c'])
    expect(keys(['a', 'b', 'c'], [])).toEqual(['a', 'b', 'c'])
    expect(keys(['a', 'b', 'c'], ['c', 'a'])).toEqual(['c', 'a', 'b'])
    expect(keys(['a', 'b', 'c', 'd'], ['d', 'b'])).toEqual(['a', 'd', 'b', 'c'])
    // Keys the order names that aren't here are skipped.
    expect(keys(['a', 'b'], ['x', 'b', 'y'])).toEqual(['a', 'b'])
    // Pinned and blocked it doesn't name lead, temporary trails.
    expect(keys(['__pinned__', 'a', 'b', '__temporary__'], ['b', 'a'])).toEqual([
      '__pinned__',
      'b',
      'a',
      '__temporary__'
    ])
  })

  test('the built-in Agents space lists running agents', () => {
    const running = builtinSpace('agents').blocks[1]
    if (running.type !== 'tasks') throw new Error('not a tasks block')
    expect(ids(running.config)).toEqual(['run'])
  })
})

describe('Tasks block: sub-tasks nested under their parent', () => {
  const section = (key: string, tasks: Task[]): TaskSection => ({
    key,
    kind: 'agent',
    label: key,
    tasks
  })
  const ids = (list: readonly Task[] | undefined) => (list ?? []).map((t) => t.id)
  const byId = (list: Task[]) => new Map(list.map((t) => [t.id, t]))

  test("a sub-task listed in its parent's section goes under it, in the section's order", () => {
    const parent = task('parent')
    const a = task('a', { parent_id: 'parent' })
    const b = task('b', { parent_id: 'parent' })
    const other = task('other')
    // A sub-task listed above its parent still goes under it.
    const all = [b, other, parent, a]
    const { sections, childrenByParent } = nestSections([section('s', all)], byId(all))
    expect(ids(sections[0].roots)).toEqual(['other', 'parent'])
    expect(ids(childrenByParent.get('parent'))).toEqual(['b', 'a'])
    // Every listed task is still the section's (counts, selection ranges).
    expect(ids(sections[0].tasks)).toEqual(['b', 'other', 'parent', 'a'])
  })

  test('nested to any depth; under the nearest listed ancestor when its parent is not listed', () => {
    const root = task('root')
    const mid = task('mid', { parent_id: 'root' })
    const leaf = task('leaf', { parent_id: 'mid' })
    const orphan = task('orphan', { parent_id: 'hidden' })
    const hidden = task('hidden', { parent_id: 'root' })
    const listed = [root, mid, leaf, orphan]
    const { sections, childrenByParent } = nestSections(
      [section('s', listed)],
      byId([...listed, hidden])
    )
    expect(ids(sections[0].roots)).toEqual(['root'])
    expect(ids(childrenByParent.get('root'))).toEqual(['mid', 'orphan'])
    expect(ids(childrenByParent.get('mid'))).toEqual(['leaf'])
  })

  test('a parent in another section leaves its sub-task at the top of its own', () => {
    const parent = task('parent')
    const child = task('child', { parent_id: 'parent' })
    const { sections, childrenByParent } = nestSections(
      [section('running', [parent]), section('needs-you', [child])],
      byId([parent, child])
    )
    expect(ids(sections[0].roots)).toEqual(['parent'])
    expect(ids(sections[1].roots)).toEqual(['child'])
    expect(childrenByParent.size).toBe(0)
  })

  test('a parent cycle (bad data) lists both at the top, never neither', () => {
    const a = task('a', { parent_id: 'b' })
    const b = task('b', { parent_id: 'a' })
    const { sections, childrenByParent } = nestSections([section('s', [a, b])], byId([a, b]))
    expect(ids(sections[0].roots)).toEqual(['a', 'b'])
    expect(childrenByParent.size).toBe(0)
  })
})

describe('Tasks block: order, limit and filters on every show', () => {
  const config = legacyConfig
  // Three tasks whose every order disagrees with the others. `a` (idle) and `c`
  // (errored) are stopped In progress: they need you (the default rules).
  const tasks = [
    task('a', {
      status: 'in_progress',
      title: 'Charlie',
      priority: 3,
      order: 1,
      pin_order: 3,
      created_at: '2026-01-02T00:00:00Z',
      due_date: '2026-03-01',
      last_interaction_at: 100
    }),
    task('b', {
      title: 'Alpha',
      priority: 1,
      order: 2,
      pin_order: 1,
      created_at: '2026-01-03T00:00:00Z',
      due_date: null,
      last_interaction_at: 300
    }),
    task('c', {
      status: 'in_progress',
      title: 'Bravo',
      priority: 2,
      order: 3,
      pin_order: 2,
      created_at: '2026-01-01T00:00:00Z',
      due_date: '2026-02-01',
      last_interaction_at: null
    })
  ]
  const states: Record<string, TerminalState> = { a: 'idle', b: 'running', c: 'error' }
  const input = (patch: Partial<TaskListInput> = {}): TaskListInput => ({
    tasks,
    stateOf: (id) => states[id],
    pinnedIds: new Set(['a', 'b', 'c']),
    sessionTaskIds: new Set(),
    openTabTaskIds: ['c', 'a', 'b'],
    taskTags: new Map([['a', ['bug']]]),
    activeProjectIds: new Set(),
    ...patch
  })
  const ids = (c: TasksBlockConfig, i = input()) => tasksForBlock(c, i).map((t) => t.id)

  test('every order, both ways', () => {
    const order = (sort: TasksBlockConfig['sort'], sortDir: TasksBlockConfig['sortDir']) =>
      ids(config({ sort, sortDir }))
    expect(order('manual', 'asc')).toEqual(['a', 'b', 'c'])
    expect(order('manual', 'desc')).toEqual(['c', 'b', 'a'])
    expect(order('priority', 'asc')).toEqual(['b', 'c', 'a'])
    expect(order('priority', 'desc')).toEqual(['a', 'c', 'b'])
    expect(order('title', 'asc')).toEqual(['b', 'c', 'a'])
    expect(order('title', 'desc')).toEqual(['a', 'c', 'b'])
    // Newest first, as in the tree.
    expect(order('created', 'asc')).toEqual(['b', 'a', 'c'])
    expect(order('created', 'desc')).toEqual(['c', 'a', 'b'])
    // No due date / never touched: last.
    expect(order('due_date', 'asc')).toEqual(['c', 'a', 'b'])
    expect(order('last_interaction', 'asc')).toEqual(['b', 'a', 'c'])
  })

  test("manual is the show's own order: pinned by pin order, open tabs by tab order, needs newest first", () => {
    expect(ids(config({ show: 'pinned' }))).toEqual(['b', 'c', 'a'])
    expect(ids(config({ show: 'open' }))).toEqual(['c', 'a', 'b'])
    expect(ids(config({ show: 'open', sortDir: 'desc' }))).toEqual(['c', 'a', 'b'])
    expect(ids(config({ show: 'open', sort: 'title' }))).toEqual(['b', 'c', 'a'])
    // One list by when each started waiting (c's time unknown: last).
    expect(ids(config({ show: 'needs', sortDir: 'desc' }))).toEqual(['a', 'c'])
    expect(ids(config({ show: 'needs', sort: 'priority', sortDir: 'desc' }))).toEqual(['a', 'c'])
  })

  test('grouped by day: newest interaction first, whatever the order says', () => {
    const c = config({ groupBy: 'recent', sort: 'title' })
    expect(ids(c)).toEqual(['b', 'a', 'c'])
    const now = new Date(2026, 0, 10)
    const sections = sectionsForBlock(tasksForBlock(c, input()), c, {
      stateOf: (id) => states[id],
      pinnedIds: new Set(),
      projects: [],
      now
    })
    expect(sections.map((s) => [s.kind, s.label, s.tasks.map((t) => t.id)])).toEqual([
      ['recent', 'Earlier', ['b', 'a']],
      ['recent', 'No activity yet', ['c']]
    ])
  })

  test('the limit cuts the ordered, filtered list; 0 is no limit', () => {
    expect(ids(config({ sort: 'priority', limit: 2 }))).toEqual(['b', 'c'])
    expect(ids(config({ sort: 'priority', sortDir: 'desc', limit: 1 }))).toEqual(['a'])
    expect(ids(config({ show: 'open', limit: 2 }))).toEqual(['c', 'a'])
    expect(ids(config({ priority: [2, 3], limit: 1 }))).toEqual(['a'])
    expect(ids(config({ limit: 0 }))).toHaveLength(3)
    expect(ids(config({ limit: 10 }))).toHaveLength(3)
  })

  test('status, priority, tag and project filters narrow every show', () => {
    const p2 = input({
      tasks: tasks.map((t) => (t.id === 'c' ? { ...t, project_id: 'p2', status: 'review' } : t)),
      activeProjectIds: new Set(['p2'])
    })
    for (const show of ['needs', 'running', 'pinned', 'open'] as const) {
      const all = ids(config({ show }), p2)
      const by = (patch: Record<string, unknown>) => ids(config({ show, ...patch }), p2)
      expect(by({ status: ['review'] }), show).toEqual(all.filter((id) => id === 'c'))
      expect(by({ priority: [1] }), show).toEqual(all.filter((id) => id === 'b'))
      expect(by({ tagIds: ['bug'] }), show).toEqual(all.filter((id) => id === 'a'))
      expect(by({ projects: ['p2'] }), show).toEqual(all.filter((id) => id === 'c'))
      expect(by({ projects: 'active' }), show).toEqual(all.filter((id) => id === 'c'))
      // Every picked project erased: nothing, never everything.
      expect(by({ projects: [] }), show).toEqual([])
    }
  })

  test('a tag filter with no tags known lists nothing; any one of the tags is enough', () => {
    expect(ids(config({ tagIds: ['bug'] }), input({ taskTags: undefined }))).toEqual([])
    const tags = new Map([
      ['a', ['ui']],
      ['b', ['bug', 'ui']]
    ])
    expect(ids(config({ tagIds: ['bug', 'docs'] }), input({ taskTags: tags }))).toEqual(['b'])
    expect(ids(config({ tagIds: ['ui'] }), input({ taskTags: tags }))).toEqual(['a', 'b'])
  })

  test('all, no status picked, only active: what is pinned, open or has a live agent', () => {
    const c = config({ display: { ...config().display, treeShowOnlyActive: true } })
    const only = (patch: Partial<TaskListInput>) =>
      ids(c, input({ pinnedIds: new Set(), openTabTaskIds: [], ...patch }))
    expect(only({})).toEqual([])
    expect(only({ pinnedIds: new Set(['a']) })).toEqual(['a'])
    expect(only({ openTabTaskIds: ['b'] })).toEqual(['b'])
    expect(only({ sessionTaskIds: new Set(['c']) })).toEqual(['c'])
  })

  test('open tabs of tasks gone or archived are left out', () => {
    const withArchived = input({
      tasks: [...tasks, task('old', { archived_at: '2026-01-01' })],
      openTabTaskIds: ['gone', 'old', 'b']
    })
    expect(ids(config({ show: 'open' }), withArchived)).toEqual(['b'])
  })
})

/**
 * The lens release listed a cross-project lens's tasks itself (TreeView + LensTaskLists):
 * the tree's visible tasks under the lens's display settings, from its projects, in the
 * lens's order, then grouped. The upgrade turns the lens into a Tasks block; this is
 * that old listing, to check the block lists the same tasks in the same sections.
 */
describe('a lens migrated to a Tasks block lists what the lens listed', () => {
  _setTrpcClientSingleton({ settings: { set: { mutate: async () => {} } } } as never)
  const now = new Date(2026, 10, 26, 15, 0)
  const at = (d: number, h = 9) => new Date(2026, 10, d, h).getTime()
  const tasks = [
    task('todo-p1', { order: 1, priority: 2, last_interaction_at: at(26) }),
    task('prog-p2', { status: 'in_progress', project_id: 'p2', order: 2, priority: 1 }),
    task('review', { status: 'review', order: 3, priority: 4, last_interaction_at: at(25) }),
    task('done-tab', { status: 'done', order: 4 }),
    task('done', { status: 'done', order: 5, last_interaction_at: at(26, 10) }),
    task('arch', { archived_at: '2026-01-01', order: 6 }),
    task('tmp', { status: 'inbox', is_temporary: true, order: 7 }),
    task('blocked', { is_blocked: true, order: 8, project_id: 'p2' }),
    task('snoozed', { status: 'backlog', snoozed_until: '2027-01-01T00:00:00Z', order: 9 }),
    task('pinned-done', { status: 'done', order: 10, project_id: 'p2' }),
    task('session', { status: 'backlog', order: 11, last_interaction_at: at(20) }),
    task('parent', { order: 12, priority: 5 }),
    task('child', { status: 'in_progress', parent_id: 'parent', order: 13 }),
    task('child-done', { status: 'done', parent_id: 'parent', order: 14 }),
    task('idle', { status: 'in_progress', order: 15, project_id: 'p2' }),
    task('run', { order: 16, priority: 1 }),
    task('err', { status: 'review', order: 17 }),
    task('unread', { needs_attention: true, order: 18, last_interaction_at: at(1) })
  ]
  const states: Record<string, TerminalState> = { idle: 'idle', run: 'running', err: 'error' }
  const stateOf = (id: string) => states[id]
  const pinnedIds = new Set(['pinned-done', 'todo-p1'])
  const sessionTaskIds = new Set(['session'])
  const openTabTaskIds = ['done-tab', 'review']
  const doneTaskIds = new Set(['done-tab', 'done', 'pinned-done', 'child-done'])
  const activeProjectIds = new Set(['p2'])
  const blockedIds = new Set(['blocked'])
  const ids = (list: readonly Task[]) => list.map((t) => t.id)

  function lensListing(spec: LensSpec): Array<[string, string[]]> {
    const d = spec.display
    const visible = computeVisibleTaskIds({
      tasks,
      display: d,
      pinnedIds,
      sessionTaskIds,
      openTabTaskIds: new Set(openTabTaskIds),
      doneTaskIds,
      now
    })
    const list = tasks.filter(
      (t) => visible.has(t.id) && (spec.projects === 'all' || activeProjectIds.has(t.project_id))
    )
    const ordered = orderTreeRows(list, d.treeOrderBy, d.treeOrderDir)
    // What waits on you lists newest first under the manual order (lens or block).
    if (spec.group === 'agent')
      return groupByAgent(ordered, stateOf).map((g) => [
        g.key,
        ids(
          d.treeOrderBy === 'manual' && WAITING_BUCKETS.has(g.key)
            ? [...g.tasks].sort(byNeedsYouSince)
            : g.tasks
        )
      ])
    if (spec.group === 'recent') return groupByRecent(list, now).map((g) => [g.key, ids(g.tasks)])
    return groupTreeRows(ordered, 'status', null, {
      showEmpty: d.treeShowEmptyGroups,
      statusFilter: new Set(d.treeStatusFilter),
      groupTemporary: d.treeGroupTemporary,
      groupPinned: d.treeGroupPinned,
      pinnedIds,
      groupBlocked: d.treeGroupBlocked,
      blockedIds
    }).map((g) => [g.key, ids(g.tasks)])
  }

  /** The lens saved by the lens release, upgraded by loading it into the tab store. */
  function migrated(spec: LensSpec): TasksBlockConfig {
    const lens = { id: 'lens-x', name: 'X', icon: 'lens', builtin: null, hidden: false, spec }
    useTabStore.getState()._loadState(
      JSON.parse(
        JSON.stringify({
          tabs: [],
          activeTabIndex: 0,
          selectedProjectId: '',
          lenses: [lens],
          activeLensId: 'today'
        })
      )
    )
    const space = useTabStore.getState().spaces.find((s) => s.id === 'lens-x')
    const block = space?.blocks.find((b) => b.type === 'tasks')
    if (block?.type !== 'tasks') throw new Error('the lens did not become a Tasks block')
    return block.config
  }

  function blockListing(config: TasksBlockConfig): Array<[string, string[]]> {
    const listed = tasksForBlock(config, {
      tasks,
      stateOf,
      pinnedIds,
      sessionTaskIds,
      openTabTaskIds,
      doneTaskIds,
      activeProjectIds,
      now
    })
    return sectionsForBlock(listed, config, {
      stateOf,
      pinnedIds,
      blockedIds,
      projects: [],
      now
    }).map((s) => [s.key, ids(s.tasks)])
  }

  const OPEN = ['inbox', 'backlog', 'todo', 'in_progress', 'review']
  const displays: Array<[string, Partial<TreeDisplay>]> = [
    ['as shipped', { treeStatusFilter: OPEN }],
    ['no status picked', { treeStatusFilter: [] }],
    [
      'statuses, priorities and an order',
      {
        treeStatusFilter: ['todo', 'in_progress'],
        treePriorityFilter: [1, 2],
        treeOrderBy: 'priority',
        treeOrderDir: 'desc'
      }
    ],
    [
      'every sub-task, nothing temporary, blocked, snoozed or merely open',
      {
        treeStatusFilter: OPEN,
        treeShowAllSubtasks: true,
        treeShowClosedTemporary: false,
        treeShowBlocked: false,
        treeShowSnoozed: false,
        treeShowAllOpen: false
      }
    ],
    ['undone sub-tasks', { treeStatusFilter: ['todo'], treeShowAllUndoneSubtasks: true }],
    ['no sub-tasks', { treeStatusFilter: OPEN, treeShowSubtasks: false }],
    ['only active', { treeStatusFilter: OPEN, treeShowOnlyActive: true }],
    [
      'own groups for blocked, none for pinned or temporary, empty groups shown',
      {
        treeStatusFilter: ['todo', 'review', 'done'],
        treeGroupPinned: false,
        treeGroupTemporary: false,
        treeGroupBlocked: true,
        treeShowEmptyGroups: true,
        treeOrderBy: 'title'
      }
    ]
  ]
  for (const group of ['agent', 'status', 'recent'] as const) {
    for (const projects of ['all', 'active'] as const) {
      for (const [what, display] of displays) {
        test(`${group}, ${projects} projects: ${what}`, () => {
          const spec: LensSpec = {
            group,
            look: 'cards',
            projects,
            needsYou: false,
            display: { ...DEFAULT_TREE_DISPLAY, ...display }
          }
          const expected = lensListing(spec)
          expect(blockListing(migrated(spec))).toEqual(expected)
        })
      }
    }
  }

  test('the listing is not trivially empty', () => {
    const spec: LensSpec = {
      group: 'agent',
      look: 'cards',
      projects: 'all',
      needsYou: false,
      display: { ...DEFAULT_TREE_DISPLAY, treeStatusFilter: OPEN }
    }
    expect(lensListing(spec).flatMap(([, list]) => list).length).toBeGreaterThan(8)
  })
})
