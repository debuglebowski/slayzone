import { describe, expect, it } from 'vitest'
import type { ColumnConfig } from '@slayzone/workflow'
import { refineMoveUp, refineTasks, type RefineTaskRow } from './refine'

const row = (id: string, over: Partial<RefineTaskRow> = {}): RefineTaskRow => ({
  id,
  project_id: 'p',
  status: 'todo',
  priority: 3,
  order: 0,
  archived_at: null,
  snoozed_until: null,
  is_temporary: false,
  is_blocked: false,
  ...over
})
const NOW = new Date('2026-12-21T10:00:00Z')
const cols = new Map<string, ColumnConfig[] | null>([['p', null]])

describe('refineTasks: what Refine walks', () => {
  it('Todo first, then Backlog; each by priority (Urgent first), then board order', () => {
    const tasks = [
      row('b-low', { status: 'backlog', priority: 4 }),
      row('t-mid2', { priority: 3, order: 2 }),
      row('b-urgent', { status: 'backlog', priority: 1 }),
      row('t-mid1', { priority: 3, order: 1 }),
      row('t-high', { priority: 2 })
    ]
    expect(refineTasks(tasks, cols, NOW).map((t) => t.id)).toEqual([
      't-high',
      't-mid1',
      't-mid2',
      'b-urgent',
      'b-low'
    ])
  })

  it('leaves out other columns, archived, temporary, snoozed and blocked tasks', () => {
    const tasks = [
      row('ok'),
      row('started', { status: 'in_progress' }),
      row('triage', { status: 'inbox' }),
      row('done', { status: 'done' }),
      row('archived', { archived_at: '2026-12-01T00:00:00Z' }),
      row('temp', { is_temporary: 1 }),
      row('snoozed', { snoozed_until: '2026-12-22T00:00:00Z' }),
      row('woke', { snoozed_until: '2026-12-20T00:00:00Z' }),
      row('blocked', { is_blocked: true })
    ]
    expect(refineTasks(tasks, cols, NOW).map((t) => t.id)).toEqual(['ok', 'woke'])
  })

  it('only the projects given (empty: every one); not now ones last, in that order', () => {
    const more = new Map([...cols, ['q', null]])
    const tasks = [
      row('a', { priority: 1 }),
      row('b', { priority: 2 }),
      row('c', { project_id: 'q' })
    ]
    expect(refineTasks(tasks, more, NOW, { projectIds: ['p'] }).map((t) => t.id)).toEqual([
      'a',
      'b'
    ])
    expect(refineTasks(tasks, more, NOW, { notNow: ['a'] }).map((t) => t.id)).toEqual([
      'b',
      'c',
      'a'
    ])
  })
})

describe('refineMoveUp: one column up', () => {
  it('Backlog → Todo, Todo → In progress, by name', () => {
    expect(refineMoveUp('backlog', null)).toEqual({ status: 'todo', label: 'Todo' })
    expect(refineMoveUp('todo', null)).toEqual({ status: 'in_progress', label: 'In Progress' })
  })

  it('no Todo column: Backlog → In progress; started or other: none', () => {
    const noTodo: ColumnConfig[] = [
      { id: 'later', label: 'Later', color: 'slate', position: 0, category: 'backlog' },
      { id: 'doing', label: 'Doing', color: 'yellow', position: 1, category: 'started' },
      { id: 'done', label: 'Done', color: 'green', position: 2, category: 'completed' }
    ]
    expect(refineMoveUp('later', noTodo)).toEqual({ status: 'doing', label: 'Doing' })
    expect(refineMoveUp('doing', noTodo)).toBeNull()
    expect(refineMoveUp('done', noTodo)).toBeNull()
  })
})
