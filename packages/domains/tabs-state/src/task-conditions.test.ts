import { describe, expect, test } from 'vitest'
import {
  condition,
  countConditions,
  legacyTasksFilter,
  legacyTreeFilter,
  parseConditions,
  pickedValues,
  type ConditionGroup
} from './task-conditions'
import { DEFAULT_TREE_DISPLAY, type TreeDisplay } from './tree-display'

const legacy = (raw: Record<string, unknown>, display: Partial<TreeDisplay> = {}) =>
  legacyTasksFilter({ ...raw, display: { ...DEFAULT_TREE_DISPLAY, ...display } })

const ALWAYS = [condition('pinned'), condition('live'), condition('open')]

describe('saved conditions', () => {
  test('unknown fields, ops and values are dropped; flags hold no values', () => {
    const parsed = parseConditions({
      op: 'or',
      items: [
        { field: 'status', op: 'not', values: ['todo', 4, 'todo'] },
        { field: 'priority', values: ['1', '7', 2] },
        { field: 'agent', values: ['running', 'sleeping'] },
        { field: 'pinned', op: 'bogus', values: ['x'] },
        { field: 'colour', values: ['red'] },
        'junk',
        { op: 'and', items: [{ field: 'done', op: 'not' }] }
      ]
    })
    expect(parsed).toEqual({
      op: 'or',
      items: [
        { field: 'status', op: 'not', values: ['todo'] },
        { field: 'priority', op: 'is', values: ['1'] },
        { field: 'agent', op: 'is', values: ['running'] },
        { field: 'pinned', op: 'is', values: [] },
        { op: 'and', items: [{ field: 'done', op: 'not', values: [] }] }
      ]
    })
    expect(parseConditions(null)).toEqual({ op: 'and', items: [] })
  })

  test('the retired Paused agent group: dropped from saved values; a condition left empty goes', () => {
    // Paused is no group any more (a paused agent is a stopped one: Needs you or Idle).
    expect(
      parseConditions({
        op: 'and',
        items: [
          { field: 'agent', values: ['paused', 'idle'] },
          { field: 'agent', op: 'not', values: ['paused'] },
          { op: 'or', items: [{ field: 'agent', values: ['paused'] }, { field: 'pinned' }] }
        ]
      })
    ).toEqual({
      op: 'and',
      items: [
        { field: 'agent', op: 'is', values: ['idle'] },
        { op: 'or', items: [{ field: 'pinned', op: 'is', values: [] }] }
      ]
    })
    // An agent condition saved with no values stays (it is being edited).
    expect(parseConditions({ op: 'and', items: [{ field: 'agent', values: [] }] }).items).toEqual([
      { field: 'agent', op: 'is', values: [] }
    ])
  })

  test('nesting is capped', () => {
    let raw: Record<string, unknown> = { field: 'pinned' }
    for (let i = 0; i < 10; i++) raw = { op: 'and', items: [raw] }
    expect(countConditions(parseConditions(raw))).toBe(0)
  })

  test('picked values: every value named by an "is" condition, anywhere; none named = null', () => {
    const g = (op: 'and' | 'or', ...items: ConditionGroup['items']): ConditionGroup => ({
      op,
      items
    })
    const status = condition('status', 'is', ['todo'])
    expect(pickedValues(g('and', status, condition('pinned')), 'status')).toEqual(['todo'])
    expect(
      pickedValues(
        g('or', g('and', status), g('and', condition('status', 'is', ['review', 'todo']))),
        'status'
      )
    ).toEqual(['todo', 'review'])
    expect(pickedValues(g('and', condition('status', 'not', ['todo'])), 'status')).toBeNull()
    expect(pickedValues(g('and', condition('status', 'is', [])), 'status')).toBeNull()
    expect(pickedValues(g('and', condition('project', 'is', [])), 'project')).toEqual([])
  })
})

describe('a Tasks block saved before conditions', () => {
  test('All tasks, as shipped: not done and not temporary, or pinned, a live agent, an open tab', () => {
    expect(legacy({ show: 'all' })).toEqual({
      conditions: {
        op: 'or',
        items: [
          { op: 'and', items: [condition('done', 'not'), condition('temporary', 'not')] },
          ...ALWAYS
        ]
      },
      subtasks: 'matching',
      sort: 'manual',
      sortDir: 'asc'
    })
  })

  test('All tasks: picked statuses, the include flags; priority, tags and projects hold everywhere', () => {
    const { conditions } = legacy(
      { show: 'all', status: ['todo'], priority: [1], tagIds: ['bug'], projects: 'active' },
      {
        treeShowClosedTemporary: true,
        treeShowBlocked: false,
        treeShowSnoozed: false,
        treeShowAllOpen: false
      }
    )
    const everywhere = [
      condition('priority', 'is', ['1']),
      condition('tags', 'is', ['bug']),
      condition('project', 'is', ['@active'])
    ]
    expect(conditions).toEqual({
      op: 'or',
      items: [
        {
          op: 'and',
          items: [
            condition('status', 'is', ['todo']),
            condition('priority', 'is', ['1']),
            condition('blocked', 'not'),
            condition('snoozed', 'not'),
            condition('tags', 'is', ['bug']),
            condition('project', 'is', ['@active'])
          ]
        },
        { op: 'and', items: [ALWAYS[0], ...everywhere] },
        { op: 'and', items: [ALWAYS[1], ...everywhere] }
      ]
    })
  })

  test('All tasks, only active: just what always showed', () => {
    expect(legacy({ show: 'all' }, { treeShowOnlyActive: true }).conditions).toEqual({
      op: 'or',
      items: ALWAYS
    })
  })

  test('sub-tasks: none, every one, every undone one, else the matching ones', () => {
    const sub = (d: Partial<TreeDisplay>) => legacy({ show: 'all' }, d).subtasks
    expect(sub({ treeShowSubtasks: false, treeShowAllSubtasks: true })).toBe('none')
    expect(sub({ treeShowAllSubtasks: true, treeShowAllUndoneSubtasks: true })).toBe('all')
    expect(sub({ treeShowAllUndoneSubtasks: true })).toBe('undone')
    expect(sub({ treeShowAllSubtasks: true, treeShowOnlyActive: true })).toBe('matching')
    expect(sub({})).toBe('matching')
    // The other lists always listed sub-tasks.
    expect(legacy({ show: 'running' }, { treeShowSubtasks: false }).subtasks).toBe('matching')
  })

  test('Needs me: agents waiting on you, not done, by when each started waiting', () => {
    const needs = (arrivals?: string) => legacy({ show: 'needs', arrivals })
    expect(needs()).toEqual({
      conditions: {
        op: 'and',
        items: [condition('agent', 'is', ['needs-you']), condition('done', 'not')]
      },
      subtasks: 'matching',
      sort: 'waiting',
      sortDir: 'desc'
    })
    expect(needs('bottom')).toMatchObject({ sort: 'waiting', sortDir: 'asc' })
    expect(needs('in-place')).toMatchObject({ sort: 'manual', sortDir: 'asc' })
    // Another order stays.
    expect(legacy({ show: 'needs', sort: 'title', sortDir: 'desc' })).toMatchObject({
      sort: 'title',
      sortDir: 'desc'
    })
  })

  test('every priority picked filters nothing: no priority condition', () => {
    expect(legacy({ show: 'running', priority: [1, 2, 3, 4, 5] }).conditions).toEqual({
      op: 'and',
      items: [condition('agent', 'is', ['running'])]
    })
    expect(
      legacy({ show: 'all', priority: [5, 4, 3, 2, 1] }, { treeShowOnlyActive: true }).conditions
    ).toEqual({
      op: 'or',
      items: ALWAYS
    })
  })

  test('Running / Pinned / Open tabs: those tasks, narrowed by every filter; their own orders', () => {
    expect(legacy({ show: 'running', status: ['todo'], priority: [2, 3] })).toMatchObject({
      conditions: {
        op: 'and',
        items: [
          condition('agent', 'is', ['running']),
          condition('status', 'is', ['todo']),
          condition('priority', 'is', ['2', '3'])
        ]
      },
      sort: 'manual'
    })
    expect(legacy({ show: 'pinned', projects: ['p1'] })).toMatchObject({
      conditions: { op: 'and', items: [condition('pinned'), condition('project', 'is', ['p1'])] },
      sort: 'pinned'
    })
    expect(legacy({ show: 'open', sortDir: 'desc' })).toMatchObject({
      conditions: { op: 'and', items: [condition('open')] },
      sort: 'tab',
      sortDir: 'asc'
    })
    // No projects picked lists nothing, as before.
    expect(legacy({ show: 'open', projects: [] }).conditions.items).toContainEqual(
      condition('project', 'is', [])
    )
  })
})

describe('a project tree saved before conditions', () => {
  const tree = (d: Partial<TreeDisplay> = {}) => legacyTreeFilter({ ...DEFAULT_TREE_DISPLAY, ...d })

  test('as shipped: in progress and not temporary, or pinned, a live agent, an open tab', () => {
    expect(tree()).toEqual({
      conditions: {
        op: 'or',
        items: [
          {
            op: 'and',
            items: [condition('status', 'is', ['in_progress']), condition('temporary', 'not')]
          },
          ...ALWAYS
        ]
      },
      subtasks: 'matching'
    })
  })

  test('no status picked: only what always shows; priority holds for every branch', () => {
    expect(tree({ treeStatusFilter: [], treePriorityFilter: [1, 2] }).conditions).toEqual({
      op: 'or',
      items: ALWAYS.map((c) => ({
        op: 'and',
        items: [c, condition('priority', 'is', ['1', '2'])]
      }))
    })
  })

  test('include flags and open tabs', () => {
    expect(
      tree({
        treeShowClosedTemporary: true,
        treeShowBlocked: false,
        treeShowSnoozed: false,
        treeShowAllOpen: false
      }).conditions
    ).toEqual({
      op: 'or',
      items: [
        {
          op: 'and',
          items: [
            condition('status', 'is', ['in_progress']),
            condition('blocked', 'not'),
            condition('snoozed', 'not')
          ]
        },
        ALWAYS[0],
        ALWAYS[1]
      ]
    })
  })

  test('only active: just what always shows, its sub-tasks the matching ones', () => {
    expect(tree({ treeShowOnlyActive: true, treeShowAllSubtasks: true })).toEqual({
      conditions: { op: 'or', items: ALWAYS },
      subtasks: 'matching'
    })
  })

  test('sub-tasks: none, every one, every undone one, else the matching ones', () => {
    expect(tree({ treeShowSubtasks: false, treeShowAllSubtasks: true }).subtasks).toBe('none')
    expect(tree({ treeShowAllSubtasks: true }).subtasks).toBe('all')
    expect(tree({ treeShowAllUndoneSubtasks: true }).subtasks).toBe('undone')
    expect(tree().subtasks).toBe('matching')
  })
})
