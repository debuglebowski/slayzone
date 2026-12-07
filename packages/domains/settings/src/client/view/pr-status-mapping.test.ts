import { describe, expect, it } from 'vitest'
import { DEFAULT_COLUMNS, type ColumnConfig } from '@slayzone/projects-contracts'
import { DEFAULT_PR_STATUS_MAPPING } from '@slayzone/task-contracts'
import { prTargetOptions, prTargetSelectValue, withPrTarget } from './pr-status-mapping'

const custom: ColumnConfig[] = [
  { id: 'todo', label: 'Todo', color: 'blue', position: 0, category: 'unstarted' },
  { id: 'doing', label: 'In Progress', color: 'yellow', position: 1, category: 'started' },
  { id: 'shipped', label: 'Shipped', color: 'green', position: 2, category: 'completed' }
]

describe('PR → status mapping editor model', () => {
  it('offers stay, the done column and every column of the board', () => {
    const onBoard = { ...DEFAULT_PR_STATUS_MAPPING, ready: 'doing' }
    expect(prTargetOptions(custom, onBoard)).toEqual([
      { value: 'stay', label: "Don't move" },
      { value: 'done', label: 'Done column' },
      { value: 'todo', label: 'Todo' },
      { value: 'doing', label: 'In Progress' },
      { value: 'shipped', label: 'Shipped' }
    ])
  })

  it('without a board (hub-wide) offers the default columns', () => {
    expect(prTargetOptions(null, DEFAULT_PR_STATUS_MAPPING).map((o) => o.value)).toEqual([
      'stay',
      'done',
      ...DEFAULT_COLUMNS.map((c) => c.id)
    ])
  })

  it('shows a target by the column it resolves to on this board', () => {
    expect(prTargetSelectValue('in_progress', custom)).toBe('doing')
    expect(prTargetSelectValue('stay', custom)).toBe('stay')
    expect(prTargetSelectValue('done', custom)).toBe('done')
  })

  it('a target the board lacks is still offered, marked, so nothing silently changes', () => {
    expect(prTargetSelectValue('review', custom)).toBe('review')
    const withMissing = prTargetOptions(custom, DEFAULT_PR_STATUS_MAPPING)
    expect(withMissing.at(-1)).toEqual({ value: 'review', label: 'review (not on this board)' })
  })

  it('an edit returns the whole mapping with one phase changed', () => {
    expect(withPrTarget(DEFAULT_PR_STATUS_MAPPING, 'closed', 'canceled')).toEqual({
      ...DEFAULT_PR_STATUS_MAPPING,
      closed: 'canceled'
    })
  })
})
