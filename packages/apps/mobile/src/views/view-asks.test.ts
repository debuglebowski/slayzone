/**
 * What one view shows of the agents' questions: every hub's in one list (keyed by hub
 * and id), cut by the view's project and its "Show" filter — derived from the boards and
 * agent sessions the app already has — dealt one card at a time, and who answered.
 */
import type { TerminalState } from '@slayzone/terminal-contracts'
import { EMPTY_TERMINAL_STATE } from '@slayzone/terminal/terminal-state'
import type { HubFeed } from '../hub-board'
import { boardOf, feedOf, homeHub, projectOf, taskOf, workHub } from '../hubs/testing'
import type { PhoneView } from './phone-views'
import {
  askKey,
  asksForView,
  askTaskOf,
  cardQueue,
  type HubAsk,
  type HubAsks,
  holderOf,
  mergeAsks,
  phoneBadgeCount,
  viewCount,
  waitedFor,
  whoAnswered
} from './view-asks'

function askOf(id: string, fields: Partial<HubAsk> = {}): HubAsk {
  return {
    id,
    taskId: 't1',
    question: `Question ${id}?`,
    context: null,
    options: [],
    artifacts: [],
    author: { type: 'agent', id: 'claude-code' },
    createdAt: '2026-12-01T10:00:00.000Z',
    answer: null,
    forwardedAt: null,
    source: null,
    handedTo: null,
    taskTitle: 'Task',
    projectId: 'p',
    controllerId: null,
    controllerTitle: null,
    handedToTitle: null,
    ...fields
  }
}

const loaded = (asks: HubAsk[]) => ({ asks, pending: false, error: null })
const none = { asks: undefined, pending: true, error: null }

function hubAsks(hub: HubAsks['hub'], open: HubAsk[], answered: HubAsk[] = []): HubAsks {
  return { hub, open: loaded(open), answered: loaded(answered), people: null }
}

function viewOf(fields: Partial<PhoneView> = {}): PhoneView {
  return {
    id: 'v',
    name: 'View',
    icon: 'inbox',
    projectIds: [],
    taskFilters: [],
    badge: 'asks',
    phone: true,
    ...fields
  }
}

const agents = (byId: Record<string, TerminalState>) => ({
  state: { ...EMPTY_TERMINAL_STATE, byId },
  loaded: true,
  error: null
})

/** Home: project p (default columns) with t1 (running, Review), t2 (tagged Bug), t3 (done). */
function homeFeed(): HubFeed {
  const board = boardOf({
    projects: [projectOf('p', { name: 'Site' })],
    tasks: [
      taskOf('t1', { status: 'review' }),
      taskOf('t2', { status: 'todo' }),
      taskOf('t3', { status: 'done' })
    ]
  })
  board.tags = [{ id: 'tag-bug', name: ' Bug ' }] as never
  board.taskTags = { t2: ['tag-bug'] }
  return feedOf(homeHub, board, { agents: agents({ 't1:t1': 'running', 't2:t2': 'idle' }) })
}

/** Work: project q with a custom "In review" column and a done "Reviewed" one. */
function workFeed(): HubFeed {
  // A workflow tone (a token, not a colour the app paints).
  const tone = 'slate'
  const columns = [
    { id: 'doing', label: 'Doing', color: tone, position: 0, category: 'started' },
    { id: 'check', label: 'In review', color: tone, position: 1, category: 'started' },
    { id: 'reviewed', label: 'Reviewed', color: tone, position: 2, category: 'completed' }
  ]
  return feedOf(
    workHub,
    boardOf({
      projects: [projectOf('q', { name: 'API', columns_config: columns } as never)],
      tasks: [
        taskOf('w1', { project_id: 'q', status: 'check' }),
        taskOf('w2', { project_id: 'q', status: 'reviewed' })
      ]
    })
  )
}

describe('mergeAsks', () => {
  it('lists every hub’s open questions, the longest waiting first, keyed by hub', () => {
    const rows = mergeAsks(
      [
        hubAsks(homeHub, [askOf('same', { createdAt: '2026-12-01T10:05:00.000Z' })]),
        hubAsks(workHub, [askOf('same', { createdAt: '2026-12-01T10:01:00.000Z' })])
      ],
      'open'
    )
    expect(rows.map((r) => r.hubId)).toEqual([workHub.id, homeHub.id])
    expect(rows.map((r) => r.key)).toEqual([askKey(workHub.id, 'same'), askKey(homeHub.id, 'same')])
  })

  it('lists answered ones the newest answer first; a hub not loaded adds nothing', () => {
    const answer = (at: string) => ({
      text: 'Yes',
      author: { type: 'user' as const, id: null },
      createdAt: at
    })
    const rows = mergeAsks(
      [
        hubAsks(homeHub, [], [askOf('old', { answer: answer('2026-12-01T09:00:00.000Z') })]),
        hubAsks(workHub, [], [askOf('new', { answer: answer('2026-12-01T11:00:00.000Z') })]),
        { hub: homeHub, open: none, answered: none, people: null }
      ],
      'answered'
    )
    expect(rows.map((r) => r.ask.id)).toEqual(['new', 'old'])
  })
})

describe('holderOf', () => {
  it('is the agent a question was handed to, else the orchestrator until it forwards', () => {
    expect(holderOf(askOf('a'))).toBeNull()
    expect(holderOf(askOf('a', { handedTo: 'x', handedToTitle: 'Helper' }))).toBe('Helper')
    expect(holderOf(askOf('a', { handedTo: 'x' }))).toBe('an agent')
    expect(holderOf(askOf('a', { controllerId: 'o', controllerTitle: 'Orchestrator' }))).toBe(
      'Orchestrator'
    )
    expect(
      holderOf(
        askOf('a', {
          controllerId: 'o',
          controllerTitle: 'Orchestrator',
          forwardedAt: '2026-12-01T10:10:00.000Z'
        })
      )
    ).toBeNull()
  })
})

describe('askTaskOf', () => {
  it('derives running, in review and bug from the board and agent sessions', () => {
    expect(askTaskOf(homeFeed(), 't1')).toMatchObject({ running: true, inReview: true, bug: false })
    expect(askTaskOf(homeFeed(), 't2')).toMatchObject({
      running: false,
      inReview: false,
      bug: true
    })
    expect(askTaskOf(workFeed(), 'w1')).toMatchObject({ inReview: true })
    // A done column named for review is not "in review".
    expect(askTaskOf(workFeed(), 'w2')).toMatchObject({ inReview: false })
  })

  it('knows nothing of a task not on the board', () => {
    expect(askTaskOf(homeFeed(), 'gone')).toEqual({
      task: undefined,
      project: undefined,
      running: false,
      inReview: false,
      bug: false
    })
    expect(askTaskOf(undefined, 't1').task).toBeUndefined()
  })
})

describe('asksForView', () => {
  const feeds = [homeFeed(), workFeed()]
  const open = mergeAsks(
    [
      hubAsks(homeHub, [
        askOf('run', { taskId: 't1' }),
        askOf('bug', { taskId: 't2', controllerId: 'o', controllerTitle: 'Orchestrator' }),
        askOf('unknown', { taskId: 'not-on-board' })
      ]),
      hubAsks(workHub, [askOf('rev', { taskId: 'w1', projectId: 'q' })])
    ],
    'open'
  )
  const ids = (view: Partial<PhoneView>, state: 'open' | 'answered' = 'open') =>
    asksForView(viewOf(view), open, feeds, state).map((r) => r.ask.id)

  it('keeps the view’s projects only', () => {
    expect(ids({})).toEqual(['run', 'bug', 'unknown', 'rev'])
    expect(ids({ projectIds: ['q'] })).toEqual(['rev'])
    expect(ids({ projectIds: ['p'] })).toEqual(['run', 'bug', 'unknown'])
    expect(ids({ projectIds: ['p', 'q'] })).toEqual(['run', 'bug', 'unknown', 'rev'])
  })

  it('applies each task filter, and any of several', () => {
    expect(ids({ taskFilters: ['running', 'bugs'] })).toEqual(['run', 'bug'])
    expect(ids({ taskFilters: ['needs'] })).toEqual(['run', 'unknown', 'rev'])
    expect(ids({ taskFilters: ['running'] })).toEqual(['run'])
    expect(ids({ taskFilters: ['review'] })).toEqual(['run', 'rev'])
    expect(ids({ taskFilters: ['bugs'] })).toEqual(['bug'])
    expect(ids({ taskFilters: ['bugs'], projectIds: ['q'] })).toEqual([])
  })

  it('keeps every answered question under Needs me (it is about open ones)', () => {
    expect(ids({ taskFilters: ['needs'] }, 'answered')).toEqual(['run', 'bug', 'unknown', 'rev'])
  })
})

describe('counts', () => {
  const feeds = [homeFeed(), workFeed()]
  const open = mergeAsks(
    [
      hubAsks(homeHub, [askOf('run', { taskId: 't1' }), askOf('bug', { taskId: 't2' })]),
      hubAsks(workHub, [askOf('rev', { taskId: 'w1', projectId: 'q' })])
    ],
    'open'
  )

  it('counts a view’s open questions, none when its badge is off', () => {
    expect(viewCount(viewOf(), open, feeds)).toBe(3)
    expect(viewCount(viewOf({ taskFilters: ['bugs'] }), open, feeds)).toBe(1)
    expect(viewCount(viewOf({ badge: 'off' }), open, feeds)).toBeNull()
  })

  it('badges the tab with each question once, from the views on the phone with a badge', () => {
    const views = [
      viewOf({ id: 'all' }),
      viewOf({ id: 'bugs', taskFilters: ['bugs'] }),
      viewOf({ id: 'hidden', phone: false })
    ]
    expect(phoneBadgeCount(views, open, feeds)).toBe(3)
    expect(phoneBadgeCount([viewOf({ taskFilters: ['bugs'] })], open, feeds)).toBe(1)
    expect(phoneBadgeCount([viewOf({ phone: false }), viewOf({ badge: 'off' })], open, feeds)).toBe(
      0
    )
  })
})

describe('cardQueue', () => {
  const rows = mergeAsks(
    [
      hubAsks(homeHub, [
        askOf('a', { createdAt: '2026-12-01T10:00:00.000Z' }),
        askOf('b', { createdAt: '2026-12-01T10:01:00.000Z' }),
        askOf('c', { createdAt: '2026-12-01T10:02:00.000Z' })
      ])
    ],
    'open'
  )
  const key = (id: string) => askKey(homeHub.id, id)

  it('deals the open questions in order, skipped ones to the back in skip order', () => {
    expect(cardQueue(rows, []).map((r) => r.ask.id)).toEqual(['a', 'b', 'c'])
    expect(cardQueue(rows, [key('a')]).map((r) => r.ask.id)).toEqual(['b', 'c', 'a'])
    expect(cardQueue(rows, [key('b'), key('a')]).map((r) => r.ask.id)).toEqual(['c', 'b', 'a'])
    // A skipped question answered meanwhile is gone.
    expect(cardQueue(rows.slice(1), [key('a')]).map((r) => r.ask.id)).toEqual(['b', 'c'])
  })
})

describe('whoAnswered', () => {
  const people = { viewerId: 'me', names: new Map([['anna', 'Anna']]) }

  it('names the person on a hub with login, "You" on one without', () => {
    expect(whoAnswered({ type: 'user', id: null }, null)).toBe('You')
    expect(whoAnswered({ type: 'user', id: 'anyone' }, null)).toBe('You')
    expect(whoAnswered({ type: 'user', id: 'me' }, people)).toBe('You')
    expect(whoAnswered({ type: 'user', id: 'anna' }, people)).toBe('Anna')
    expect(whoAnswered({ type: 'user', id: 'left' }, people)).toBe('Someone')
    expect(whoAnswered({ type: 'user', id: null }, people)).toBe('Someone')
  })

  it('says when an agent or the agent’s own tool answered', () => {
    expect(whoAnswered({ type: 'agent', id: 'codex' }, people)).toBe('codex')
    expect(whoAnswered({ type: 'agent', id: null }, null)).toBe('An agent')
    expect(whoAnswered({ type: 'hook', id: null }, null)).toBe('In the agent')
  })
})

it('says how long a question has waited', () => {
  const at = Date.parse('2026-12-01T10:00:00.000Z')
  const asked = '2026-12-01T10:00:00.000Z'
  expect(waitedFor(asked, at + 4 * 60_000)).toBe('4m')
  expect(waitedFor(asked, at + 125 * 60_000)).toBe('2h 5m')
  expect(waitedFor(asked, at + (3 * 24 + 1) * 3_600_000)).toBe('3d 1h')
  expect(waitedFor(asked, at - 60_000)).toBe('0m')
  expect(waitedFor('not a time', at)).toBe('')
})
