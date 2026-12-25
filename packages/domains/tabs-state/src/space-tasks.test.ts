/**
 * Which tasks a space holds: every task its blocks list. Slay Mode takes the space's tasks
 * that need you, and triages and refines the space's others.
 */
import { describe, expect, it } from 'vitest'
import type { Task } from '@slayzone/task-contracts'
import { newBlock, type Space, type SpaceBlock } from './spaces'
import { condition } from './task-conditions'
import { activeProjectIds, spaceTaskIds, type SpaceTasksInput } from './space-tasks'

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
