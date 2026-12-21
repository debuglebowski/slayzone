import { describe, expect, test } from 'vitest'
import { DEFAULT_COLUMNS, type ColumnConfig } from '@slayzone/workflow'
import {
  columnKindOf,
  defaultNeedsYouRules,
  needsYouScope,
  parseNeedsYouRules,
  taskNeedsYouScope,
  usesOrchestrated,
  type NeedsYouContext,
  type NeedsYouFacts,
  type NeedsYouRules
} from './needs-you-rules'

const facts = (over: Partial<NeedsYouFacts> = {}): NeedsYouFacts => ({
  column: 'started',
  projectId: 'p1',
  priority: 3,
  tagIds: [],
  orchestrated: false,
  subtask: false,
  ...over
})

describe('default Needs you rules', () => {
  const rules = defaultNeedsYouRules()

  test('a started column (In progress, Review) needs you when its agent stops', () => {
    expect(needsYouScope(rules, facts({ column: 'started' })).stopped).toBe(true)
  })

  test('other columns do not, unless an agent asks', () => {
    for (const column of ['triage', 'backlog', 'unstarted', 'completed', 'canceled'] as const) {
      expect(needsYouScope(rules, facts({ column })), column).toEqual({
        stopped: false,
        asking: true
      })
    }
  })

  test('an agent asking needs you in any column', () => {
    expect(needsYouScope(rules, facts({ column: null })).asking).toBe(true)
  })
})

describe('custom rules', () => {
  const notOrchestrated: NeedsYouRules = {
    op: 'and',
    items: [
      {
        op: 'or',
        items: [
          { field: 'column', op: 'is', values: ['started'] },
          { field: 'asks', op: 'is', values: [] }
        ]
      },
      { field: 'orchestrated', op: 'not', values: [] }
    ]
  }

  test('"and not orchestrated" keeps orchestrated tasks out, asking or not', () => {
    expect(needsYouScope(notOrchestrated, facts({ orchestrated: true }))).toEqual({
      stopped: false,
      asking: false
    })
    expect(needsYouScope(notOrchestrated, facts())).toEqual({ stopped: true, asking: true })
  })

  test('project, priority, tags and sub-task conditions read the facts', () => {
    const rules: NeedsYouRules = {
      op: 'and',
      items: [
        { field: 'project', op: 'is', values: ['p2'] },
        { field: 'priority', op: 'not', values: ['5'] },
        { field: 'tags', op: 'is', values: ['t1'] },
        { field: 'subtask', op: 'not', values: [] }
      ]
    }
    const ok = facts({ projectId: 'p2', priority: 1, tagIds: ['t1', 't2'] })
    expect(needsYouScope(rules, ok).stopped).toBe(true)
    expect(needsYouScope(rules, { ...ok, projectId: 'p1' }).stopped).toBe(false)
    expect(needsYouScope(rules, { ...ok, priority: 5 }).stopped).toBe(false)
    expect(needsYouScope(rules, { ...ok, tagIds: ['t2'] }).stopped).toBe(false)
    expect(needsYouScope(rules, { ...ok, subtask: true }).stopped).toBe(false)
  })

  test('a list condition with no values constrains nothing', () => {
    const rules: NeedsYouRules = { op: 'and', items: [{ field: 'tags', op: 'is', values: [] }] }
    expect(needsYouScope(rules, facts()).stopped).toBe(true)
  })

  test('no conditions at all: every task', () => {
    expect(needsYouScope({ op: 'and', items: [] }, facts({ column: 'backlog' }))).toEqual({
      stopped: true,
      asking: true
    })
  })

  test('usesOrchestrated: only when a condition names it', () => {
    expect(usesOrchestrated(defaultNeedsYouRules())).toBe(false)
    expect(usesOrchestrated(notOrchestrated)).toBe(true)
  })
})

describe('parseNeedsYouRules', () => {
  test('unset or unreadable: the default', () => {
    expect(parseNeedsYouRules(null)).toEqual(defaultNeedsYouRules())
    expect(parseNeedsYouRules(undefined)).toEqual(defaultNeedsYouRules())
    expect(parseNeedsYouRules('not json')).toEqual(defaultNeedsYouRules())
    expect(parseNeedsYouRules('[1]')).toEqual(defaultNeedsYouRules())
  })

  test('saved rules, checked: unknown fields and column kinds dropped', () => {
    const saved = JSON.stringify({
      op: 'or',
      items: [
        { field: 'column', op: 'is', values: ['started', 'bogus'] },
        { field: 'agent', op: 'is', values: ['needs-you'] },
        { field: 'priority', op: 'is', values: ['9', '2'] },
        { field: 'asks', op: 'is', values: ['x'] }
      ]
    })
    expect(parseNeedsYouRules(saved)).toEqual({
      op: 'or',
      items: [
        { field: 'column', op: 'is', values: ['started'] },
        { field: 'priority', op: 'is', values: ['2'] },
        { field: 'asks', op: 'is', values: [] }
      ]
    })
  })

  test('an emptied set stays empty (every task), not the default', () => {
    expect(parseNeedsYouRules('{"op":"and","items":[]}')).toEqual({ op: 'and', items: [] })
  })
})

describe('taskNeedsYouScope', () => {
  const custom: ColumnConfig[] = [
    { id: 'qa', label: 'QA', color: 'blue', position: 0, category: 'started' },
    { id: 'later', label: 'Later', color: 'gray', position: 1, category: 'backlog' },
    { id: 'shipped', label: 'Shipped', color: 'green', position: 2, category: 'completed' }
  ]
  const ctx = (over: Partial<NeedsYouContext> = {}): NeedsYouContext => ({
    rules: defaultNeedsYouRules(),
    columnsOf: (projectId) => (projectId === 'custom' ? custom : null),
    tagsOf: () => [],
    isOrchestrated: () => false,
    ...over
  })
  const task = (status: string, projectId = 'p1') => ({
    id: 't1',
    project_id: projectId,
    status,
    priority: 3,
    parent_id: null
  })

  test('the column kind comes from the task project columns (custom ones too)', () => {
    expect(taskNeedsYouScope(task('in_progress'), ctx()).stopped).toBe(true)
    expect(taskNeedsYouScope(task('review'), ctx()).stopped).toBe(true)
    expect(taskNeedsYouScope(task('todo'), ctx()).stopped).toBe(false)
    expect(taskNeedsYouScope(task('qa', 'custom'), ctx()).stopped).toBe(true)
    expect(taskNeedsYouScope(task('later', 'custom'), ctx()).stopped).toBe(false)
  })

  test('tags and orchestration come from the context', () => {
    const rules: NeedsYouRules = {
      op: 'and',
      items: [
        { field: 'tags', op: 'not', values: ['quiet'] },
        { field: 'orchestrated', op: 'not', values: [] }
      ]
    }
    expect(taskNeedsYouScope(task('todo'), ctx({ rules })).stopped).toBe(true)
    expect(taskNeedsYouScope(task('todo'), ctx({ rules, tagsOf: () => ['quiet'] })).stopped).toBe(
      false
    )
    expect(
      taskNeedsYouScope(task('todo'), ctx({ rules, isOrchestrated: () => true })).stopped
    ).toBe(false)
  })

  test('columnKindOf: unknown status → null', () => {
    expect(columnKindOf('in_progress', DEFAULT_COLUMNS)).toBe('started')
    expect(columnKindOf('nope', DEFAULT_COLUMNS)).toBe(null)
  })
})
