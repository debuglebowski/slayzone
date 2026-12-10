import type { TerminalState } from '@slayzone/terminal-contracts'
import { EMPTY_TERMINAL_STATE, type TerminalStateData } from '@slayzone/terminal/terminal-state'
import type { BoardData, BoardTask, HubFeed } from '../hub-board'
import { rowKey } from '../hub-board'
import { hubEntryOf } from '../hub-session'
import { mergeHubAgents, tabIdOfSession, taskAgentSessions, taskGroupOf } from './hub-agents'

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

function feed(hub: typeof home, data: BoardData, state: TerminalStateData): HubFeed {
  return {
    hub,
    connection: { status: 'open', error: null },
    stalled: false,
    board: { data, pending: false, error: null, refreshing: false },
    agents: { state, loaded: true, error: null }
  }
}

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
    const rows = mergeHubAgents([
      feed(
        home,
        board(
          task('done', 'Done one'),
          task('run', 'Running one'),
          task('wait', 'Finished one', { acknowledged: false }),
          task('err', 'Broken one', { acknowledged: false }),
          task('seen', 'Seen one', { acknowledged: true }),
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
      ['Seen one', 'idle'],
      ['Paused one', 'idle'],
      ['Done one', 'none']
    ])
  })

  it('unread is only the dot: it never decides the group', () => {
    const rows = mergeHubAgents([
      feed(
        home,
        board(
          task('a', 'Acked but unread', {
            acknowledged: true,
            needs_attention: true
          }),
          task('b', 'Read, not acked', {
            acknowledged: false,
            needs_attention: false
          })
        ),
        sessions({ 'a:a': 'idle', 'b:b': 'idle' })
      )
    ])
    expect(rows.map((r) => [r.task.title, r.group, r.unread])).toEqual([
      ['Read, not acked', 'needs-you', false],
      ['Acked but unread', 'idle', true]
    ])
  })

  it('a snoozed task is just snoozed: not unread, not Needs you, blocked or not', () => {
    const snoozed = {
      acknowledged: false,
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

  it('an older hub (no acknowledged field) groups by unread, as before', () => {
    const rows = mergeHubAgents([
      feed(
        home,
        board(task('u', 'Unread', { needs_attention: true }), task('r', 'Read')),
        sessions({ 'u:u': 'idle', 'r:r': 'idle' })
      )
    ])
    expect(rows.map((r) => [r.task.title, r.group])).toEqual([
      ['Unread', 'needs-you'],
      ['Read', 'idle']
    ])
  })

  it('a done task never needs you: its stopped, unacknowledged agent reads idle', () => {
    const done = task('d', 'Done one', { status: 'done', acknowledged: false })
    const f = feed(home, board(done), sessions({ 'd:d': 'idle' }))
    expect(mergeHubAgents([f])[0]).toMatchObject({ group: 'idle' })
    expect(taskGroupOf(f, done)).toBe('idle')
  })

  it('follows the MAIN agent: another tab running does not make the task run', () => {
    const rows = mergeHubAgents([
      feed(
        home,
        board(task('t', 'Two tabs', { acknowledged: false })),
        sessions({ 't:t': 'idle', 't:side': 'running' })
      )
    ])
    expect(rows[0]).toMatchObject({ group: 'needs-you', mainState: 'idle' })
  })

  it('a blocker on any session puts the task in needs you, whatever its state', () => {
    const rows = mergeHubAgents([
      feed(
        home,
        board(
          task('q', 'Asking', { acknowledged: true }),
          task('p', 'Permission', { acknowledged: true }),
          task('n', 'Notified only', { acknowledged: true })
        ),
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
        board(task('a', 'Asked', { acknowledged: true })),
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
