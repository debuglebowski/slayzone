import { addDaysISO, todayISO } from '@slayzone/tasks/board'
import type { TerminalState } from '@slayzone/terminal-contracts'
import { EMPTY_TERMINAL_STATE } from '@slayzone/terminal/terminal-state'
import { boardOf, feedOf, homeHub, projectOf, taskOf, workHub } from '../hubs/testing'
import {
  agentDotOf,
  aliveTaskIds,
  cardAccessibilityLabel,
  cardModel,
  projectWaitingCounts,
  statusCategoryOf,
  taskAgentDot,
  waitingAgentCount
} from './card-model'

const agents = (byId: Record<string, TerminalState>) => ({
  state: { ...EMPTY_TERMINAL_STATE, byId },
  loaded: true,
  error: null
})

const project = projectOf('p')

describe('agentDotOf', () => {
  it("is desktop's dot: amber when the task needs you, else its state", () => {
    expect(agentDotOf('idle', true)).toBe('attention')
    expect(agentDotOf('idle', false)).toBe('idle')
    // Blocked while running (a question from a subagent): it needs you.
    expect(agentDotOf('running', true)).toBe('attention')
    expect(agentDotOf('running', false)).toBe('running')
    expect(agentDotOf('starting', false)).toBe('running')
    expect(agentDotOf('background', false)).toBe('background')
    expect(agentDotOf('error', false)).toBe('error')
    expect(agentDotOf('hibernated', false)).toBe('hibernated')
    expect(agentDotOf('dead', false)).toBeNull()
    expect(agentDotOf(undefined, true)).toBeNull()
  })
})

describe('taskAgentDot', () => {
  it("shows the task's most active session", () => {
    const task = taskOf('a', { needs_attention: false } as never)
    const feed = feedOf(homeHub, boardOf({ projects: [project], tasks: [task] }), {
      agents: agents({ 'a:a': 'idle', 'a:t2': 'running', 'b:b': 'error' })
    })
    expect(taskAgentDot(feed, task)).toBe('running')
    expect(taskAgentDot(feed, taskOf('c'))).toBeNull()
  })

  it('is amber while the task is in Needs you (the main agent stopped, not acknowledged)', () => {
    const waiting = taskOf('a', { acknowledged: false } as never)
    const seen = taskOf('b', {
      acknowledged: true,
      needs_attention: true
    } as never)
    const feed = feedOf(homeHub, boardOf({ projects: [project], tasks: [waiting, seen] }), {
      agents: agents({ 'a:a': 'idle', 'b:b': 'idle' })
    })
    expect(taskAgentDot(feed, waiting)).toBe('attention')
    // Acknowledged: unread is only the dot beside the title, not the agent's.
    expect(taskAgentDot(feed, seen)).toBe('idle')
    expect(cardModel(feed, seen, project).unread).toBe(true)
    expect(cardModel(feed, waiting, project).unread).toBe(false)
  })

  it('is amber when an agent is blocked or an ask is open', () => {
    const task = taskOf('a', { acknowledged: true } as never)
    const blocked = feedOf(homeHub, boardOf({ projects: [project], tasks: [task] }), {
      agents: {
        state: {
          ...EMPTY_TERMINAL_STATE,
          byId: { 'a:a': 'running' },
          waitingById: { 'a:a': { awaitingUser: true } }
        },
        loaded: true,
        error: null
      }
    })
    expect(taskAgentDot(blocked, task)).toBe('attention')
    const plain = feedOf(homeHub, boardOf({ projects: [project], tasks: [task] }), {
      agents: agents({ 'a:a': 'running' })
    })
    expect(taskAgentDot(plain, task)).toBe('running')
    expect(taskAgentDot(plain, task, new Set([`${homeHub.id}\na`]))).toBe('attention')
  })
})

describe('aliveTaskIds', () => {
  it("is desktop's Activity set: tasks with a running, background or idle session", () => {
    const feed = feedOf(homeHub, boardOf({ projects: [project] }), {
      agents: agents({
        'a:t2': 'idle',
        'b:b': 'running',
        'c:c': 'background',
        'd:d': 'error',
        'e:e': 'hibernated'
      })
    })
    expect([...aliveTaskIds(feed)].sort()).toEqual(['a', 'b', 'c'])
  })
})

describe('cardModel', () => {
  it('counts subtasks (done = completed column), resolves tags, blocked and overdue', () => {
    const yesterday = addDaysISO(todayISO(), -1)
    const data = boardOf({
      projects: [project],
      tasks: [
        taskOf('a', { due_date: yesterday }),
        taskOf('a1', { parent_id: 'a', status: 'done' }),
        taskOf('a2', { parent_id: 'a', status: 'todo' }),
        taskOf('b', { status: 'done', due_date: yesterday })
      ]
    })
    data.tags = [
      { id: 't1', name: 'design', color: 'c1', text_color: 'c2' },
      { id: 't2', name: 'web', color: 'c3', text_color: 'c4' }
    ] as never
    data.taskTags = { a: ['t2', 't1', 'gone'] }
    data.blockedTaskIds = ['a']
    const feed = feedOf(homeHub, data)
    const a = cardModel(feed, data.tasks[0], project)
    expect(a.subtasks).toEqual({ done: 1, total: 2 })
    expect(a.tags.map((t) => t.name)).toEqual(['web', 'design'])
    expect(a.tags[0]).toMatchObject({ color: 'c3', textColor: 'c4' })
    expect(a.blocked).toBe(true)
    expect(a.overdue).toBe(true)
    const b = cardModel(feed, data.tasks[3], project)
    // A finished task is never overdue.
    expect(b).toMatchObject({ subtasks: null, tags: [], blocked: false, overdue: false })
  })
})

describe('waiting counts', () => {
  const feeds = () => [
    feedOf(
      homeHub,
      boardOf({
        projects: [project, projectOf('q')],
        tasks: [
          taskOf('a', { needs_attention: true } as never),
          taskOf('b', { needs_attention: true, project_id: 'q' } as never),
          taskOf('c', { needs_attention: false } as never)
        ]
      }),
      { agents: agents({ 'a:a': 'idle', 'b:b': 'idle', 'c:c': 'idle' }) }
    ),
    feedOf(
      workHub,
      boardOf({ projects: [project], tasks: [taskOf('a', { needs_attention: true } as never)] }),
      { agents: agents({ 'a:a': 'running' }) }
    )
  ]

  it('counts agents waiting for the user, per project (keyed by hub + project)', () => {
    const counts = projectWaitingCounts(feeds())
    expect(counts.get(`${homeHub.id}\np`)).toBe(1)
    expect(counts.get(`${homeHub.id}\nq`)).toBe(1)
    expect(counts.get(`${workHub.id}\np`)).toBeUndefined()
    expect(waitingAgentCount(feeds())).toBe(2)
  })

  it('counts the Needs-you group: acknowledged stops do not count, open asks do', () => {
    const list = [
      feedOf(
        homeHub,
        boardOf({
          projects: [project],
          tasks: [
            taskOf('a', { acknowledged: true, needs_attention: true } as never),
            taskOf('b', { acknowledged: false } as never),
            taskOf('c', { acknowledged: true } as never)
          ]
        }),
        { agents: agents({ 'a:a': 'idle', 'b:b': 'error', 'c:c': 'running' }) }
      )
    ]
    expect(waitingAgentCount(list)).toBe(1)
    const asks = new Set([`${homeHub.id}\nc`])
    expect(waitingAgentCount(list, asks)).toBe(2)
    expect(projectWaitingCounts(list, asks).get(`${homeHub.id}\np`)).toBe(2)
  })
})

describe('statusCategoryOf', () => {
  it("is the project's column category and tone, else the default workflow's", () => {
    expect(statusCategoryOf('in_progress', project)).toEqual({
      label: 'In Progress',
      category: 'started',
      tone: 'yellow'
    })
    expect(statusCategoryOf('nope', project)).toEqual({
      label: 'nope',
      category: 'unstarted',
      tone: 'gray'
    })
  })
})

describe('cardModel estimate', () => {
  it("is the estimate on its project's scale; none while estimates are off", () => {
    const tee = { ...projectOf('p'), estimate_scale: 'tshirt' as const }
    const data = boardOf({
      projects: [tee],
      tasks: [taskOf('a', { estimate: 5 }), taskOf('b', { estimate: null })]
    })
    const feed = feedOf(homeHub, data)
    expect(cardModel(feed, data.tasks[0], tee).estimate).toBe('L')
    expect(cardModel(feed, data.tasks[1], tee).estimate).toBeNull()
    expect(cardModel(feed, data.tasks[0], projectOf('p')).estimate).toBeNull()
  })
})

describe('cardAccessibilityLabel', () => {
  const model = {
    dot: null,
    unread: false,
    assignee: null,
    subtasks: null,
    tags: [],
    blocked: false,
    overdue: false,
    estimate: null
  }

  it('reads the title, status, priority and due date', () => {
    expect(
      cardAccessibilityLabel(
        taskOf('t', { title: 'Ship it', priority: 1, due_date: '2026-10-31' }),
        model,
        'Doing',
        '2026-10-30'
      )
    ).toBe('Ship it, Doing, Urgent, due Tomorrow')
  })

  it('reads the estimate', () => {
    expect(
      cardAccessibilityLabel(
        taskOf('t', { title: 'Size', priority: 3 }),
        { ...model, estimate: 'M' },
        'Doing'
      )
    ).toBe('Size, Doing, Medium, estimate M')
  })

  it('adds overdue, blocked, subtasks and what its agent is doing', () => {
    expect(
      cardAccessibilityLabel(
        taskOf('t', { title: 'Fix', priority: 3, due_date: '2026-10-01' }),
        {
          ...model,
          overdue: true,
          blocked: true,
          dot: 'attention',
          subtasks: { done: 1, total: 3 }
        },
        'Queued',
        '2026-10-30'
      )
    ).toBe('Fix, Queued, Medium, overdue Oct 1, blocked, 1 of 3 sub-tasks done, agent needs you')
  })

  it('says unread apart from the agent', () => {
    expect(
      cardAccessibilityLabel(
        taskOf('t', { title: 'Seen', priority: 3 }),
        { ...model, dot: 'idle', unread: true },
        'Doing'
      )
    ).toBe('Seen, Doing, Medium, agent idle, unread')
  })
})
