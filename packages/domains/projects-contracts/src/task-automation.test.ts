import { describe, expect, it } from 'vitest'
import type { ColumnConfig } from '@slayzone/workflow'
import { prepareProjectCreate } from './create-project'
import { autoMoveTarget, defaultTaskAutomationConfig } from './task-automation'

const CUSTOM: ColumnConfig[] = [
  { id: 'todo', label: 'Todo', color: 'blue', position: 0, category: 'unstarted' },
  { id: 'qa', label: 'QA', color: 'gray', position: 1, category: 'started' },
  { id: 'doing', label: 'Doing', color: 'yellow', position: 2, category: 'started' },
  { id: 'shipped', label: 'Shipped', color: 'green', position: 3, category: 'completed' }
]

describe('defaultTaskAutomationConfig: a new project moves a task its agent starts on', () => {
  it('to the first started column (default columns: In progress)', () => {
    expect(defaultTaskAutomationConfig(null)).toEqual({
      on_terminal_active: 'in_progress',
      on_terminal_idle: null
    })
    expect(defaultTaskAutomationConfig(CUSTOM)?.on_terminal_active).toBe('qa')
  })

  it('no started column: nowhere to move', () => {
    const none = CUSTOM.filter((c) => c.category !== 'started')
    expect(defaultTaskAutomationConfig(none)).toBeNull()
  })
})

describe('autoMoveTarget: where an agent starting work moves its task', () => {
  const cfg = { on_terminal_active: 'in_progress', on_terminal_idle: null }

  it('from every column but Done and Canceled by default, Review included', () => {
    for (const status of ['inbox', 'backlog', 'todo', 'review'])
      expect(autoMoveTarget(cfg, status, null), status).toBe('in_progress')
    expect(autoMoveTarget(cfg, 'done', null)).toBeNull()
    expect(autoMoveTarget(cfg, 'canceled', null)).toBeNull()
  })

  it('already there, or "Do nothing": no move', () => {
    expect(autoMoveTarget(cfg, 'in_progress', null)).toBeNull()
    expect(autoMoveTarget(null, 'todo', null)).toBeNull()
    expect(autoMoveTarget({ ...cfg, on_terminal_active: null }, 'todo', null)).toBeNull()
  })

  it('"Move from" leaves columns out', () => {
    const fromTodo = { ...cfg, move_from: ['todo'] }
    expect(autoMoveTarget(fromTodo, 'todo', null)).toBe('in_progress')
    expect(autoMoveTarget(fromTodo, 'review', null)).toBeNull()
    expect(autoMoveTarget({ ...cfg, move_from: [] }, 'todo', null)).toBeNull()
  })

  it('never out of a terminal column, even one listed', () => {
    expect(autoMoveTarget({ ...cfg, move_from: ['done'] }, 'done', null)).toBeNull()
    expect(
      autoMoveTarget({ on_terminal_active: 'doing', on_terminal_idle: null }, 'shipped', CUSTOM)
    ).toBeNull()
  })

  it('a target the columns no longer have: no move', () => {
    expect(
      autoMoveTarget({ on_terminal_active: 'gone', on_terminal_idle: null }, 'todo', CUSTOM)
    ).toBeNull()
  })
})

describe('prepareProjectCreate: a new project starts with the move on', () => {
  it('to its first started column', () => {
    const p = prepareProjectCreate({ name: 'P', color: '#000000' })
    expect(JSON.parse(p.taskAutomationConfigJson!)).toEqual({
      on_terminal_active: 'in_progress',
      on_terminal_idle: null
    })
    const custom = prepareProjectCreate({ name: 'P', color: '#000000', columnsConfig: CUSTOM })
    expect(JSON.parse(custom.taskAutomationConfigJson!).on_terminal_active).toBe('qa')
  })
})
