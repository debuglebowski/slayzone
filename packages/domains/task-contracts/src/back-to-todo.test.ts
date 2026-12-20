import { describe, expect, it } from 'vitest'
import type { ColumnConfig } from '@slayzone/workflow'
import { backToTodoTarget } from './back-to-todo'

const custom: ColumnConfig[] = [
  { id: 'later', label: 'Later', color: 'gray', position: 0, category: 'backlog' },
  { id: 'queued', label: 'Queued', color: 'blue', position: 1, category: 'unstarted' },
  { id: 'doing', label: 'Doing', color: 'yellow', position: 2, category: 'started' },
  { id: 'shipped', label: 'Shipped', color: 'green', position: 3, category: 'completed' }
]

describe('backToTodoTarget', () => {
  it('a started task: its Todo column, by name', () => {
    expect(backToTodoTarget('in_progress', null)).toEqual({ status: 'todo', label: 'Todo' })
    expect(backToTodoTarget('review', null)).toEqual({ status: 'todo', label: 'Todo' })
    expect(backToTodoTarget('doing', custom)).toEqual({ status: 'queued', label: 'Queued' })
  })

  it('no unstarted column: the backlog', () => {
    const noTodo = custom.filter((c) => c.category !== 'unstarted')
    expect(backToTodoTarget('doing', noTodo)).toEqual({ status: 'later', label: 'Later' })
  })

  it('not started (triage, todo, backlog, done, canceled): none', () => {
    for (const status of ['inbox', 'todo', 'backlog', 'done', 'canceled'])
      expect(backToTodoTarget(status, null)).toBeNull()
    expect(backToTodoTarget('shipped', custom)).toBeNull()
  })
})
