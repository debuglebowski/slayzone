import { describe, expect, it } from 'vitest'
import type { Task } from '@slayzone/task-contracts'
import { applyFilters, groupTasksBy } from './kanban'
import { defaultFilterState, migrateFilterState, type FilterState } from './FilterState'

const t = (id: string, status: string): Task =>
  ({
    id,
    title: id,
    status,
    priority: 3,
    order: 0,
    due_date: null,
    parent_id: null,
    archived_at: null,
    is_temporary: 0,
    snoozed_until: null,
    assignee_user_id: null,
    created_at: '2026-01-01'
  }) as unknown as Task

// Default columns: `inbox` is the triage column.
const tasks = [t('new', 'inbox'), t('planned', 'backlog'), t('doing', 'in_progress')]

const withTriage = (show: boolean): FilterState => ({
  ...defaultFilterState,
  board: { ...defaultFilterState.board, showTriage: show },
  list: { ...defaultFilterState.list, showTriage: show }
})

describe('triage on the board', () => {
  it('is hidden by default', () => {
    expect(defaultFilterState.board.showTriage).toBe(false)
    expect(applyFilters(tasks, defaultFilterState, new Map(), null).map((x) => x.id)).toEqual([
      'planned',
      'doing'
    ])
  })

  it('shows with "Show triage"', () => {
    expect(applyFilters(tasks, withTriage(true), new Map(), null).map((x) => x.id)).toEqual([
      'new',
      'planned',
      'doing'
    ])
  })

  it('its column is left out unless shown', () => {
    const hidden = groupTasksBy(tasks, 'status', 'manual', null, {
      viewConfig: defaultFilterState.board
    })
    expect(hidden.map((c) => c.id)).not.toContain('inbox')
    const shown = groupTasksBy(tasks, 'status', 'manual', null, {
      viewConfig: withTriage(true).board
    })
    expect(shown.map((c) => c.id)[0]).toBe('inbox')
  })

  it('a board without display settings keeps every column (callers outside the board)', () => {
    expect(groupTasksBy(tasks, 'status', 'manual', null).map((c) => c.id)).toContain('inbox')
  })

  it('persists', () => {
    expect(migrateFilterState({ board: { showTriage: true } }).board.showTriage).toBe(true)
    expect(migrateFilterState({ board: {} }).board.showTriage).toBe(false)
  })
})
