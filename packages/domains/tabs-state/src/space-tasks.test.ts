/**
 * Which tasks a space holds: every task its blocks list. Slay Mode takes the space's tasks
 * that need you, and triages and refines the space's others.
 */
import { describe, expect, it } from 'vitest'
import type { Task } from '@slayzone/task-contracts'
import { newBlock, type Space, type SpaceBlock } from './spaces'
import { condition } from './task-conditions'
import {
  activeProjectIds,
  spaceTaskIds,
  spaceTaskOrder,
  type SpaceOrderInput,
  type SpaceTasksInput
} from './space-tasks'

const task = (id: string, over: Partial<Task> = {}): Task =>
  ({
    id,
    project_id: 'p1',
    title: id,
    status: 'in_progress',
    priority: 3,
    order: 0,
    archived_at: null,
    parent_id: null,
    snoozed_until: null,
    created_at: '2026-01-01T00:00:00Z',
    ...over
  }) as Task

const space = (...blocks: SpaceBlock[]): Space => ({
  id: 's',
  name: 'S',
  icon: 'sun',
  builtin: null,
  hidden: false,
  blocks
})

const input = (tasks: Task[], over: Partial<SpaceTasksInput> = {}): SpaceTasksInput => ({
  tasks,
  stateOf: () => 'idle',
  pinnedIds: new Set(),
  doneTaskIds: new Set(),
  activeProjectIds: new Set(),
  now: new Date('2026-06-01T00:00:00Z'),
  ...over
})

const ids = (s: ReadonlySet<string> | null): string[] | null => s && [...s].sort()
const both = [task('a'), task('b', { project_id: 'p2' })]

describe('spaceTaskIds', () => {
  it("a Tasks block's conditions pick the tasks", () => {
    const block = newBlock('tasks', {
      config: { conditions: { op: 'and', items: [condition('project', 'is', ['p1'])] } }
    })
    expect(ids(spaceTaskIds(space(block), input(both)))).toEqual(['a'])
  })

  it("a block's limit only shortens its list", () => {
    const block = newBlock('tasks', { config: { limit: 1 } })
    expect(ids(spaceTaskIds(space(block), input(both)))).toEqual(['a', 'b'])
  })

  it('a Projects block: its projects, its conditions', () => {
    const tasks = [...both, task('c', { priority: 1 })]
    const conditions = { op: 'and' as const, items: [condition('priority', 'is', ['3'])] }
    const of = (projects: 'all' | 'active' | string[]) =>
      ids(
        spaceTaskIds(
          space(newBlock('projects', { config: { projects, conditions } })),
          input(tasks, { activeProjectIds: new Set(['p2']) })
        )
      )
    expect(of('all')).toEqual(['a', 'b'])
    expect(of('active')).toEqual(['b'])
    expect(of(['p1'])).toEqual(['a'])
    expect(of([])).toEqual([])
  })

  it('every block adds its own; a Triage block its tasks in triage', () => {
    const tasks = [...both, task('t', { project_id: 'p2', status: 'inbox' })]
    const first = newBlock('tasks', {
      config: { conditions: { op: 'and', items: [condition('project', 'is', ['p1'])] } }
    })
    const all = space(first, newBlock('heading'), newBlock('triage'))
    expect(ids(spaceTaskIds(all, input(tasks)))).toEqual(['a', 't'])
  })

  it('no block that lists tasks: the space says nothing of tasks', () => {
    expect(spaceTaskIds(space(newBlock('views'), newBlock('reviews')), input(both))).toBeNull()
  })

  it('needsYou: judged as the tasks would stand once they need you', () => {
    const block = newBlock('tasks', {
      config: {
        conditions: {
          op: 'and',
          items: [condition('agent', 'is', ['needs-you']), condition('snoozed', 'not')]
        }
      }
    })
    const tasks = [task('run'), task('zzz', { snoozed_until: '2099-01-01T00:00:00Z' })]
    const running = input(tasks, { stateOf: () => 'running' })
    expect(ids(spaceTaskIds(space(block), running))).toEqual([])
    expect(ids(spaceTaskIds(space(block), running, { needsYou: true }))).toEqual(['run', 'zzz'])
  })
})

describe('tasks not started yet', () => {
  const tasks = [
    task('wip'),
    task('review', { status: 'review' }),
    task('new', { status: 'inbox' }),
    task('todo', { status: 'todo' }),
    task('later', { status: 'backlog' }),
    task('done', { status: 'done' }),
    task('other', { status: 'todo', project_id: 'p2' })
  ]
  const doneTaskIds = new Set(['done'])

  it("the default project tree lists In progress ones; its Todo and new ones are the space's too", () => {
    const tree = space(newBlock('projects', { config: { projects: ['p1'] } }))
    const board = input(tasks, { stateOf: () => undefined, doneTaskIds })
    expect(ids(spaceTaskIds(tree, board))).toEqual(['wip'])
    expect(ids(spaceTaskIds(tree, board, { needsYou: true }))).toEqual([
      'later',
      'new',
      'todo',
      'wip'
    ])
  })

  it('what else the space asks of a task still holds', () => {
    const block = newBlock('tasks', {
      config: {
        conditions: {
          op: 'and',
          items: [condition('status', 'is', ['in_progress']), condition('priority', 'is', ['1'])]
        }
      }
    })
    const board = input([
      task('low', { status: 'todo' }),
      task('hi', { status: 'todo', priority: 1 })
    ])
    expect(ids(spaceTaskIds(space(block), board, { needsYou: true }))).toEqual(['hi'])
  })
})

describe('activeProjectIds', () => {
  it('an open tab, a live agent, or starred', () => {
    const tasks = [...both, task('c', { project_id: 'p3' })]
    const projects = [{ id: 'p3' }, { id: 'p4', starred: true }]
    expect(ids(activeProjectIds(tasks, projects, ['a'], new Set(['b'])))).toEqual([
      'p1',
      'p2',
      'p4'
    ])
  })
})

describe('spaceTaskOrder', () => {
  const projects = [
    { id: 'p1', name: 'One', color: '#111' },
    { id: 'p2', name: 'Two', color: '#222' },
    { id: 'p3', name: 'Three', color: '#333' }
  ]
  const order = (s: Space, tasks: Task[], over: Partial<SpaceOrderInput> = {}): string[] | null =>
    spaceTaskOrder(s, { ...input(tasks), projects, openTabTaskIds: [], ...over })
  const all = { op: 'and' as const, items: [] }

  it('no block that lists tasks: none', () => {
    expect(order(space(newBlock('views')), both)).toBeNull()
  })

  it('block after block, each in its own order; a task listed twice keeps its first place', () => {
    const tasks = [
      task('low', { priority: 4 }),
      task('high', { priority: 1, order: 1 }),
      task('new', { status: 'inbox', order: 2 }),
      task('two', { project_id: 'p2', order: 3 })
    ]
    const first = newBlock('tasks', {
      config: {
        conditions: { op: 'and', items: [condition('project', 'is', ['p1'])] },
        sort: 'priority',
        limit: 1
      }
    })
    const rest = newBlock('tasks', { config: { conditions: all } })
    expect(order(space(newBlock('triage'), first, rest), tasks)).toEqual([
      'new',
      'high',
      'low',
      'two'
    ])
  })

  it('a Tasks block: its groups, in its group order', () => {
    const tasks = [task('a'), task('b', { project_id: 'p2' }), task('c', { order: 1 })]
    const grouped = (groupOrder = {}) =>
      space(newBlock('tasks', { config: { conditions: all, groupBy: 'project', groupOrder } }))
    expect(order(grouped(), tasks)).toEqual(['a', 'c', 'b'])
    expect(order(grouped({ project: ['p2', 'p1'] }), tasks)).toEqual(['b', 'a', 'c'])
  })

  it('a Tasks block in the waiting order: by when each started waiting on you', () => {
    const tasks = [
      task('early', { agent_state_at: 100 }),
      task('late', { agent_state_at: 200 }),
      task('mid', { agent_state_at: 150 })
    ]
    const by = (sortDir: 'asc' | 'desc') =>
      order(
        space(newBlock('tasks', { config: { conditions: all, sort: 'waiting', sortDir } })),
        tasks
      )
    expect(by('asc')).toEqual(['early', 'mid', 'late'])
    expect(by('desc')).toEqual(['late', 'mid', 'early'])
  })

  it('a Tasks block: arrivals and nested sub-tasks where the sidebar puts them', () => {
    const tasks = [
      task('a'),
      task('b', { order: 1 }),
      task('kid', { order: 2, parent_id: 'a' }),
      task('c', { order: 3 })
    ]
    const block = newBlock('tasks', {
      config: { conditions: all, arrivals: 'top', nestSubtasks: true }
    })
    expect(order(space(block), tasks)).toEqual(['a', 'kid', 'b', 'c'])
    const arrivals = { [block.id]: { all: { a: 0, b: 0, kid: 0, c: 500 } } }
    expect(order(space(block), tasks, { arrivals })).toEqual(['c', 'a', 'kid', 'b'])
  })

  it("a Projects block: its projects and folders, each project's groups, sub-tasks under parents", () => {
    const tasks = [
      task('one-low', { priority: 4 }),
      task('one-kid', { order: 1, parent_id: 'one-high' }),
      task('one-high', { order: 2, priority: 1 }),
      task('one-pin', { order: 3, priority: 5 }),
      task('two', { project_id: 'p2' }),
      task('three', { project_id: 'p3' })
    ]
    const block = newBlock('projects', {
      config: {
        projects: 'all',
        conditions: all,
        subtasks: 'matching',
        folders: [
          { id: 'f', name: 'F', color: null, collapsed: true, projectIds: ['p3'] }
        ] as never,
        order: ['f', 'p2', 'p1']
      }
    })
    const display = {
      ...(block.type === 'projects' ? block.config.display : null)!,
      treeGroupBy: 'none' as const,
      treeOrderBy: 'priority' as const,
      treeGroupPinned: true
    }
    const styled = { ...block, config: { ...block.config, display } } as SpaceBlock
    expect(order(space(styled), tasks, { pinnedIds: new Set(['one-pin']) })).toEqual([
      'three',
      'two',
      'one-pin',
      'one-high',
      'one-kid',
      'one-low'
    ])
  })

  it('holds the tasks `spaceTaskIds` holds, a parent cycle and an unknown project included', () => {
    const tasks = [
      task('x', { parent_id: 'y' }),
      task('y', { parent_id: 'x' }),
      task('gone', { project_id: 'nope' })
    ]
    for (const block of [
      newBlock('projects', {
        config: { projects: 'all', conditions: all, subtasks: 'matching' }
      }),
      newBlock('tasks', { config: { conditions: all, groupBy: 'project', nestSubtasks: true } })
    ])
      expect([...(order(space(block), tasks) ?? [])].sort()).toEqual(['gone', 'x', 'y'])
  })
})
