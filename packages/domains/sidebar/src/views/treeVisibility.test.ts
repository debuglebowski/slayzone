import { describe, expect, test } from 'vitest'
import type { Task } from '@slayzone/task-contracts'
import {
  DEFAULT_TREE_DISPLAY,
  condition,
  legacyTreeFilter,
  type TasksSubtasks,
  type TreeFilterDisplay
} from '@slayzone/tabs-state'
import { computeVisibleTaskIds } from './__fixtures__/legacyTreeVisibility'
import { visibleTreeTaskIds } from './treeVisibility'

const task = (id: string, extra: Partial<Task> = {}): Task =>
  ({
    id,
    project_id: 'p1',
    title: id,
    status: 'todo',
    priority: 3,
    order: 0,
    archived_at: null,
    parent_id: null,
    ...extra
  }) as Task

const now = new Date('2026-06-01T00:00:00Z')
const tasks = [
  task('todo'),
  task('wip', { status: 'in_progress', priority: 1 }),
  task('done', { status: 'done' }),
  task('arch', { status: 'in_progress', archived_at: '2026-01-01' }),
  task('tmp', { status: 'in_progress', is_temporary: true }),
  task('blocked', { status: 'in_progress', is_blocked: true, priority: 2 }),
  task('snoozed', { status: 'todo', snoozed_until: '2027-01-01T00:00:00Z' }),
  task('woke', { status: 'in_progress', snoozed_until: '2026-01-01T00:00:00Z' }),
  task('pinned', { status: 'done', priority: 5 }),
  task('session', { status: 'backlog' }),
  task('tab', { status: 'done', is_temporary: true }),
  task('parent', { status: 'backlog', priority: 5 }),
  task('child', { status: 'in_progress', parent_id: 'parent' }),
  task('grandchild', { status: 'todo', parent_id: 'child', priority: 1 }),
  task('child-done', { status: 'done', parent_id: 'parent' }),
  task('under-done', { status: 'todo', parent_id: 'child-done' }),
  task('child-pinned', { status: 'backlog', parent_id: 'wip' }),
  task('child-blocked', { status: 'todo', parent_id: 'wip', is_blocked: true })
]
const pinnedIds = new Set(['pinned', 'child-pinned'])
const sessionTaskIds = new Set(['session'])
const openTabTaskIds = new Set(['tab'])
const doneTaskIds = new Set(['done', 'pinned', 'tab', 'child-done'])

const input = {
  tasks,
  stateOf: () => undefined,
  pinnedIds,
  sessionTaskIds,
  openTabSet: openTabTaskIds,
  doneTaskIds,
  activeProjectIds: new Set<string>(),
  now
}

const sorted = (s: Set<string>) => [...s].sort()

function legacy(display: TreeFilterDisplay): string[] {
  return sorted(
    computeVisibleTaskIds({
      tasks,
      display,
      pinnedIds,
      sessionTaskIds,
      openTabTaskIds,
      doneTaskIds,
      now
    })
  )
}

const shown = (display: TreeFilterDisplay): string[] =>
  sorted(visibleTreeTaskIds({ ...input, ...legacyTreeFilter(display) }))

describe('the project tree saved before conditions shows the same tasks', () => {
  const bools = [false, true]
  const cases: TreeFilterDisplay[] = []
  for (const treeStatusFilter of [[], ['in_progress'], ['todo', 'done'], ['backlog']])
    for (const treePriorityFilter of [[1, 2, 3, 4, 5], [], [1, 2], [5]])
      for (const treeShowSubtasks of bools)
        for (const treeShowOnlyActive of bools)
          for (const treeShowClosedTemporary of bools)
            for (const treeShowBlocked of bools)
              for (const treeShowSnoozed of bools)
                for (const treeShowAllOpen of bools)
                  cases.push({
                    ...DEFAULT_TREE_DISPLAY,
                    treeStatusFilter,
                    treePriorityFilter,
                    treeShowSubtasks,
                    treeShowOnlyActive,
                    treeShowClosedTemporary,
                    treeShowBlocked,
                    treeShowSnoozed,
                    treeShowAllOpen
                  })

  test(`every filter, include flag and sub-task setting (${cases.length} combinations)`, () => {
    for (const d of cases) expect(shown(d), JSON.stringify(d)).toEqual(legacy(d))
  })

  test('as shipped', () => {
    expect(shown(DEFAULT_TREE_DISPLAY)).toEqual(legacy(DEFAULT_TREE_DISPLAY))
    expect(shown(DEFAULT_TREE_DISPLAY)).toEqual(
      sorted(
        new Set([
          'wip',
          'blocked',
          'woke',
          'pinned',
          'session',
          'tab',
          'parent',
          'child',
          'child-pinned'
        ])
      )
    )
  })
})

describe('sub-tasks', () => {
  const inProgress = { op: 'and' as const, items: [condition('status', 'is', ['in_progress'])] }
  const ids = (subtasks: TasksSubtasks) =>
    sorted(visibleTreeTaskIds({ ...input, conditions: inProgress, subtasks }))

  test('none: matching top-level tasks only, no parents pulled in', () => {
    expect(ids('none')).toEqual(['blocked', 'tmp', 'wip', 'woke'])
  })

  test('matching: matching tasks and their parents', () => {
    expect(ids('matching')).toEqual(['blocked', 'child', 'parent', 'tmp', 'wip', 'woke'])
  })

  test('all: every descendant of a matching task, done ones too', () => {
    expect(ids('all')).toEqual(
      sorted(
        new Set([
          'blocked',
          'tmp',
          'wip',
          'woke',
          'parent',
          'child',
          'grandchild',
          'child-pinned',
          'child-blocked'
        ])
      )
    )
  })

  test('undone: a done sub-task stays out, and what is under it', () => {
    const parentMatches = {
      op: 'and' as const,
      items: [condition('status', 'is', ['backlog']), condition('pinned', 'not')]
    }
    const undone = sorted(
      visibleTreeTaskIds({ ...input, conditions: parentMatches, subtasks: 'undone' })
    )
    expect(undone).toContain('grandchild')
    expect(undone).not.toContain('child-done')
    expect(undone).not.toContain('under-done')
    const all = sorted(visibleTreeTaskIds({ ...input, conditions: parentMatches, subtasks: 'all' }))
    expect(all).toContain('under-done')
  })

  test('archived tasks never show', () => {
    const everything = { op: 'and' as const, items: [] }
    expect(visibleTreeTaskIds({ ...input, conditions: everything, subtasks: 'all' })).not.toContain(
      'arch'
    )
  })
})
