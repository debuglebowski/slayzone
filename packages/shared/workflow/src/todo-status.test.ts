import { describe, expect, test } from 'vitest'
import { getTodoStatus } from './columns'
import { DEFAULT_COLUMNS, type ColumnConfig } from './types'

describe('Back to Todo: the column it goes to', () => {
  test('the default columns: Todo', () => {
    expect(getTodoStatus(DEFAULT_COLUMNS)).toBe('todo')
    expect(getTodoStatus(null)).toBe('todo')
  })

  test("a project's own first Todo-kind column", () => {
    const own: ColumnConfig[] = [
      { id: 'ideas', label: 'Ideas', color: 'gray', position: 0, category: 'backlog' },
      { id: 'next', label: 'Next', color: 'blue', position: 1, category: 'unstarted' },
      { id: 'later', label: 'Later', color: 'blue', position: 2, category: 'unstarted' },
      { id: 'doing', label: 'Doing', color: 'yellow', position: 3, category: 'started' },
      { id: 'done', label: 'Done', color: 'green', position: 4, category: 'completed' }
    ]
    expect(getTodoStatus(own)).toBe('next')
  })

  test('none of that kind: the backlog, else where a new task lands', () => {
    const backlogOnly: ColumnConfig[] = [
      { id: 'ideas', label: 'Ideas', color: 'gray', position: 0, category: 'backlog' },
      { id: 'doing', label: 'Doing', color: 'yellow', position: 1, category: 'started' },
      { id: 'done', label: 'Done', color: 'green', position: 2, category: 'completed' }
    ]
    expect(getTodoStatus(backlogOnly)).toBe('ideas')
    const startedOnly: ColumnConfig[] = [
      { id: 'doing', label: 'Doing', color: 'yellow', position: 0, category: 'started' },
      { id: 'done', label: 'Done', color: 'green', position: 1, category: 'completed' }
    ]
    expect(getTodoStatus(startedOnly)).toBe('doing')
  })
})
