import { describe, expect, it } from 'vitest'
import type { Task } from '@slayzone/task-contracts'
import { applyFilters } from './kanban'
import { defaultFilterState, migrateFilterState, type FilterState } from './FilterState'

const t = (id: string, assignee_user_id: string | null): Task =>
  ({
    id,
    title: id,
    status: 'todo',
    priority: 3,
    order: 0,
    due_date: null,
    parent_id: null,
    archived_at: null,
    is_temporary: 0,
    snoozed_until: null,
    assignee_user_id
  }) as unknown as Task

const tasks = [t('mine', 'u_me'), t('theirs', 'u_other'), t('nobody', null)]
const ids = (filter: FilterState, viewer: { userId: string } | null) =>
  applyFilters(tasks, filter, new Map(), null, viewer).map((x) => x.id)

describe('assignee filter', () => {
  it('shows everyone by default', () => {
    expect(defaultFilterState.assignee).toBe('all')
    expect(ids(defaultFilterState, { userId: 'u_me' })).toEqual(['mine', 'theirs', 'nobody'])
  })

  it('"me" keeps the tasks assigned to the viewer', () => {
    expect(ids({ ...defaultFilterState, assignee: 'me' }, { userId: 'u_me' })).toEqual(['mine'])
  })

  it('"unassigned" keeps the tasks nobody is assigned to', () => {
    expect(ids({ ...defaultFilterState, assignee: 'unassigned' }, { userId: 'u_me' })).toEqual([
      'nobody'
    ])
  })

  it('a person keeps the tasks assigned to them', () => {
    expect(
      ids({ ...defaultFilterState, assignee: { userId: 'u_other' } }, { userId: 'u_me' })
    ).toEqual(['theirs'])
  })

  it('is ignored without sharing (no viewer): a hub without login has no people', () => {
    expect(ids({ ...defaultFilterState, assignee: 'me' }, null)).toEqual([
      'mine',
      'theirs',
      'nobody'
    ])
  })

  it('persists: valid values survive a reload, anything else falls back to all', () => {
    expect(migrateFilterState({ assignee: 'me' }).assignee).toBe('me')
    expect(migrateFilterState({ assignee: 'unassigned' }).assignee).toBe('unassigned')
    expect(migrateFilterState({ assignee: { userId: 'u_x' } }).assignee).toEqual({ userId: 'u_x' })
    expect(migrateFilterState({ assignee: 'bogus' }).assignee).toBe('all')
    expect(migrateFilterState({ assignee: { userId: '' } }).assignee).toBe('all')
    expect(migrateFilterState({}).assignee).toBe('all')
  })
})
