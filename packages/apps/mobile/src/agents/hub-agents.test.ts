import type { TerminalState } from '@slayzone/terminal-contracts'
import { EMPTY_TERMINAL_STATE, type TerminalStateData } from '@slayzone/terminal/terminal-state'
import { defaultNeedsYouRules, type NeedsYouRules } from '@slayzone/task-contracts'
import type { BoardData, BoardTask, HubFeed } from '../hub-board'
import { rowKey } from '../hub-board'
import { hubEntryOf } from '../hub-session'
import {
  mergeHubAgents,
  tabIdOfSession,
  taskAgentSessions,
  taskGroupOf,
  taskNeedsYouVerdict
} from './hub-agents'

const home = hubEntryOf('home.example')
const work = hubEntryOf('work.example')

const task = (id: string, title: string, fields: Record<string, unknown> = {}): BoardTask =>
  ({
    id,
    title,
    status: 'todo',
    priority: 2,
    project_id: 'p1',
    parent_id: null,
    needs_attention: false,
    agent_id: 'claude-code',
    ...fields
  }) as unknown as BoardTask

const board = (...tasks: BoardTask[]): BoardData =>
  ({
    tasks,
    projects: [{ id: 'p1', name: 'Proj', color: null }],
    tags: [],
    taskTags: {},
    blockedTaskIds: []
  }) as unknown as BoardData

function sessions(
  byId: Record<string, TerminalState>,
  extra: Partial<TerminalStateData> = {}
): TerminalStateData {
  return { ...EMPTY_TERMINAL_STATE, byId, ...extra }
}

function feed(
  hub: typeof home,
  data: BoardData,
  state: TerminalStateData,
  fields: Partial<HubFeed> = {}
): HubFeed {
  return {
    hub,
    connection: { status: 'open', error: null },
    stalled: false,
    board: { data, pending: false, error: null, refreshing: false },
    agents: { state, loaded: true, error: null },
    ...fields
  }
}

/** A hub whose user saved `rules` (nothing orchestrated unless `orchestrated` says so). */
const withRules = (
  rules: NeedsYouRules,
  orchestrated: readonly string[] = []
): Partial<HubFeed> => ({
  needsYou: { rules, isOrchestrated: (id) => orchestrated.includes(id) }
})

describe('mergeHubAgents', () => {
  it('lists every task with an agent session, across hubs, tagged with its hub', () => {
    const rows = mergeHubAgents([
      feed(home, board(task('a', 'Spec'), task('b', 'Idle task')), sessions({ 'a:a': 'running' })),
      feed(work, board(task('a', 'Ship')), sessions({ 'a:a': 'running' }))
    ])
    expect(rows.map((r) => [r.hubId, r.task.title, r.state])).toEqual([
      [home.id, 'Spec', 'running'],
      [work.id, 'Ship', 'running']
    ])
    // Hubs may share task ids: keys stay unique.
    expect(new Set(rows.map((r) => r.key)).size).toBe(2)
  })

  it('groups by the shared rule, in its order: needs you, running, idle, no agent (paused = stopped)', () => {
    // The default rules: a started column (In progress, Review) or an agent asking.
    const rows = mergeHubAgents([
      feed(
        home,
        board(
          task('done', 'Done one'),
          task('run', 'Running one', { status: 'in_progress' }),
          task('wait', 'Finished one', { status: 'in_progress' }),
          task('err', 'Broken one', { status: 'review' }),
          task('seen', 'Back in Todo'),
          task('hib', 'Paused one')
        ),
        sessions({
          'done:done': 'dead',
          'run:run': 'running',
          'wait:wait': 'idle',
          'err:err': 'error',
          'seen:seen': 'idle',
          'hib:hib': 'hibernated'
        })
      )
    ])
    expect(rows.map((r) => [r.task.title, r.group])).toEqual([
      ['Finished one', 'needs-you'],
      ['Broken one', 'needs-you'],
      ['Running one', 'running'],
      ['Back in Todo', 'idle'],
      ['Paused one', 'idle'],
      ['Done one', 'none']
    ])
  })

  it('unread is only the dot: it never decides the group', () => {
    const rows = mergeHubAgents([
      feed(
        home,
        board(
          task('a', 'Todo but unread', { needs_attention: true }),
          task('b', 'Started, read', { status: 'in_progress', needs_attention: false })
        ),
        sessions({ 'a:a': 'idle', 'b:b': 'idle' })
      )
    ])
    expect(rows.map((r) => [r.task.title, r.group, r.unread])).toEqual([
      ['Started, read', 'needs-you', false],
      ['Todo but unread', 'idle', true]
    ])
  })

  it('a snoozed task is just snoozed: not unread, not Needs you, blocked or not', () => {
    const snoozed = {
      status: 'in_progress',
      needs_attention: true,
      snoozed_until: '2099-01-01T00:00:00Z'
    }
    const rows = mergeHubAgents([
      feed(
        home,
        board(
          task('s', 'Snoozed', snoozed),
          task('w', 'Woken', { ...snoozed, snoozed_until: null })
        ),
        sessions(
          { 's:s': 'idle', 'w:w': 'idle' },
          { waitingById: { 's:s': { awaitingUser: true } } }
        )
      )
    ])
    expect(rows.map((r) => [r.task.title, r.group, r.unread])).toEqual([
      ['Woken', 'needs-you', true],
      ['Snoozed', 'idle', false]
    ])
  })

  it("each hub's own Needs you rules decide (absent: the default ones)", () => {
    const tasks = board(task('t', 'In Todo'), task('s', 'Started', { status: 'in_progress' }))
    const state = sessions({ 't:t': 'idle', 's:s': 'idle' })
    // Rules saved on home: an unstarted column only.
    const todoOnly: NeedsYouRules = {
      op: 'or',
      items: [{ field: 'column', op: 'is', values: ['unstarted'] }]
    }
    const rows = mergeHubAgents([
      feed(home, tasks, state, withRules(todoOnly)),
      feed(work, tasks, state)
    ])
    expect(rows.map((r) => [r.hubId, r.task.title, r.group])).toEqual([
      [home.id, 'In Todo', 'needs-you'],
      [work.id, 'Started', 'needs-you'],
      [home.id, 'Started', 'idle'],
      [work.id, 'In Todo', 'idle']
    ])
  })

  it("the rules read the hub's tags and who orchestrates whom", () => {
    const data = board(
      task('a', 'Tagged'),
      task('b', 'Untagged'),
      task('c', 'Orchestrated'),
      task('d', 'Not orchestrated')
    )
    data.taskTags = { a: ['urgent'] }
    const state = sessions({ 'a:a': 'idle', 'b:b': 'idle', 'c:c': 'idle', 'd:d': 'idle' })
    const rules: NeedsYouRules = {
      op: 'or',
      items: [
        { field: 'tags', op: 'is', values: ['urgent'] },
        { field: 'orchestrated', op: 'is', values: [] }
      ]
    }
    const f = feed(home, data, state, withRules(rules, ['c']))
    expect(mergeHubAgents([f]).map((r) => [r.task.title, r.group])).toEqual([
      ['Tagged', 'needs-you'],
      ['Orchestrated', 'needs-you'],
      ['Untagged', 'idle'],
      ['Not orchestrated', 'idle']
    ])
  })

  it('a started task with no agent at all needs you; a blocked one waits on its blocker', () => {
    const f = feed(
      home,
      board(
        task('n', 'No agent', { status: 'review' }),
        task('b', 'Blocked', { status: 'review', is_blocked: true })
      ),
      sessions({}),
      withRules(defaultNeedsYouRules())
    )
    const [none, blocked] = f.board.data?.tasks ?? []
    expect(taskGroupOf(f, none)).toBe('needs-you')
    expect(taskGroupOf(f, blocked)).toBe('none')
  })

  it("the push verdict reads the same rules: in, out, or held while the agent isn't live", () => {
    const f = feed(
      home,
      board(
        task('s', 'Started', { status: 'in_progress' }),
        task('t', 'In Todo'),
        task('h', 'Started, agent starting', { status: 'in_progress' })
      ),
      sessions({ 's:s': 'idle', 't:t': 'idle', 'h:h': 'starting' })
    )
    const [started, todo, starting] = f.board.data?.tasks ?? []
    expect(taskNeedsYouVerdict(f, started)).toBe('in')
    expect(taskNeedsYouVerdict(f, todo)).toBe('out')
    expect(taskNeedsYouVerdict(f, starting)).toBe('held')
  })

  it('a done task never needs you: its stopped agent reads idle', () => {
    const done = task('d', 'Done one', { status: 'done' })
    const f = feed(home, board(done), sessions({ 'd:d': 'idle' }))
    expect(mergeHubAgents([f])[0]).toMatchObject({ group: 'idle' })
    expect(taskGroupOf(f, done)).toBe('idle')
  })

  it('follows the MAIN agent: another tab running does not make the task run', () => {
    const rows = mergeHubAgents([
      feed(
        home,
        board(task('t', 'Two tabs', { status: 'in_progress' })),
        sessions({ 't:t': 'idle', 't:side': 'running' })
      )
    ])
    expect(rows[0]).toMatchObject({ group: 'needs-you', mainState: 'idle' })
  })

  it('a blocker on any session puts the task in needs you, whatever its state', () => {
    const rows = mergeHubAgents([
      feed(
        home,
        board(task('q', 'Asking'), task('p', 'Permission'), task('n', 'Notified only')),
        sessions(
          {
            'q:q': 'running',
            'p:p': 'idle',
            'p:side': 'running',
            'n:n': 'idle'
          },
          {
            waitingById: {
              'q:q': { awaitingUser: true },
              'p:side': {
                waitingOn: { permission: { toolName: 'Bash', since: 1 } }
              },
              // The last notification alone (a finished turn) is not a blocker.
              'n:n': {
                waitingOn: { lastNotification: { type: 'idle_prompt', at: 1 } }
              }
            }
          }
        )
      )
    ])
    expect(rows.map((r) => [r.task.title, r.group, r.blocked])).toEqual([
      ['Asking', 'needs-you', true],
      ['Permission', 'needs-you', true],
      ['Notified only', 'idle', false]
    ])
  })

  it('a blocked session blocks only its own hub’s task (hubs may share task ids)', () => {
    const rows = mergeHubAgents([
      feed(
        home,
        board(task('a', 'Asked')),
        sessions({ 'a:a': 'running' }, { waitingById: { 'a:a': { awaitingUser: true } } })
      ),
      feed(work, board(task('a', 'Same id elsewhere')), sessions({ 'a:a': 'running' }))
    ])
    expect(rows.map((r) => [r.key, r.group])).toEqual([
      [rowKey(home.id, 'a'), 'needs-you'],
      [rowKey(work.id, 'a'), 'running']
    ])
  })

  it("shows a task by its most active session (the main tab's on a tie)", () => {
    const rows = mergeHubAgents([
      feed(
        home,
        board(task('t', 'Two tabs')),
        sessions(
          { 't:t': 'idle', 't:side': 'running' },
          { workById: { 't:t': { jobs: 2 }, 't:side': { jobs: 1 } } }
        )
      )
    ])
    expect(rows).toHaveLength(1)
    expect(rows[0]).toMatchObject({ state: 'running', sessionId: 't:side', backgroundJobs: 3 })
  })

  it('skips sessions whose task is not on the board (yet)', () => {
    expect(
      mergeHubAgents([feed(home, board(task('a', 'A')), sessions({ 'gone:gone': 'running' }))])
    ).toEqual([])
  })
})

describe('sessions of one task', () => {
  it('lists the known sessions of a task with their state and jobs', () => {
    const state = sessions(
      { 't:t': 'running', 't:x': 'dead', 'u:u': 'idle' },
      { workById: { 't:t': { jobs: 1 } } }
    )
    expect(taskAgentSessions(state, 't')).toEqual([
      { sessionId: 't:t', tabId: 't', state: 'running', backgroundJobs: 1 },
      { sessionId: 't:x', tabId: 'x', state: 'dead', backgroundJobs: 0 }
    ])
    expect(tabIdOfSession('t:x')).toBe('x')
  })
})
