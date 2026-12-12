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
  it("is desktop's dot: the main agent's state only", () => {
    expect(agentDotOf('idle')).toBe('idle')
    expect(agentDotOf('running')).toBe('running')
    expect(agentDotOf('starting')).toBe('running')
    // Only subagents left: the main agent stopped (they show in the background marker).
    expect(agentDotOf('background')).toBe('idle')
    expect(agentDotOf('error')).toBe('error')
    expect(agentDotOf('hibernated')).toBe('hibernated')
    expect(agentDotOf('dead')).toBeNull()
    expect(agentDotOf(undefined)).toBeNull()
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

  it("never turns amber for Needs you or unread: the main agent's state", () => {
    const waiting = taskOf('a', { acknowledged: false } as never)
    const seen = taskOf('b', {
      acknowledged: true,
      needs_attention: true
    } as never)
    const feed = feedOf(homeHub, boardOf({ projects: [project], tasks: [waiting, seen] }), {
      agents: agents({ 'a:a': 'idle', 'b:b': 'idle' })
    })
    expect(taskAgentDot(feed, waiting)).toBe('idle')
    // Unread is its own mark (the diamond after the title), not the agent's.
    expect(taskAgentDot(feed, seen)).toBe('idle')
    expect(cardModel(feed, seen, project).unread).toBe(true)
    expect(cardModel(feed, waiting, project).unread).toBe(false)
  })

  it('a blocker or an open ask does not change the dot', () => {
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
    expect(taskAgentDot(blocked, task)).toBe('running')
    const plain = feedOf(homeHub, boardOf({ projects: [project], tasks: [task] }), {
      agents: agents({ 'a:a': 'running' })
    })
    expect(taskAgentDot(plain, task)).toBe('running')
  })
})

describe('background marker', () => {
  it('counts subagents, monitors and jobs of the main session; dev servers not', () => {
    const task = taskOf('a')
    const feed = feedOf(homeHub, boardOf({ projects: [project], tasks: [task] }), {
      agents: {
        state: {
          ...EMPTY_TERMINAL_STATE,
          byId: { 'a:a': 'idle' },
          workById: { 'a:a': { jobs: 3, servers: 1, monitors: 1, subagents: 2 } }
        },
        loaded: true,
        error: null
      }
    })
    expect(cardModel(feed, task, project).background).toEqual({
      count: 4,
      label: '2 subagents working · 1 monitor · 1 background job'
    })
    const quiet = feedOf(homeHub, boardOf({ projects: [project], tasks: [task] }), {
      agents: {
        state: {
          ...EMPTY_TERMINAL_STATE,
          byId: { 'a:a': 'idle' },
          workById: { 'a:a': { jobs: 1, servers: 1 } }
        },
        loaded: true,
        error: null
      }
    })
    expect(cardModel(quiet, task, project).background).toBeNull()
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
    expect(projectWaitingCounts(list).get(`${homeHub.id}\np`)).toBe(1)
    // A session blocked on the user (agent state) puts a running task in Needs you.
    const [one] = list
    const blocked = [
      {
        ...one,
        agents: {
          ...one.agents,
          state: { ...one.agents.state, waitingById: { 'c:c': { awaitingUser: true } } }
        }
      }
    ]
    expect(waitingAgentCount(blocked)).toBe(2)
    expect(projectWaitingCounts(blocked).get(`${homeHub.id}\np`)).toBe(2)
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
      tasks: [taskOf('a', { task_size_estimate: 5 }), taskOf('b', { task_size_estimate: null })]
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
    background: null,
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
          dot: 'running',
          subtasks: { done: 1, total: 3 }
        },
        'Queued',
        '2026-10-30'
      )
    ).toBe('Fix, Queued, Medium, overdue Oct 1, blocked, 1 of 3 sub-tasks done, agent running')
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

  it('reads the background work', () => {
    expect(
      cardAccessibilityLabel(
        taskOf('t', { title: 'Bg', priority: 3 }),
        {
          ...model,
          dot: 'idle',
          background: { count: 3, label: '2 subagents working · 1 monitor' }
        },
        'Doing'
      )
    ).toBe('Bg, Doing, Medium, agent idle, 2 subagents working · 1 monitor')
  })
})
