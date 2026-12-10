// Status lookups run per task, per render (the palette's "Blocked by" list, the app
// badge, SuperSlay's queue): resolving a project's columns must not re-validate (clone,
// sort, check) the same config on every call. Results stay fresh copies, as before.
import { afterEach, describe, expect, test, vi } from 'vitest'
import {
  getColumnById,
  getDefaultStatus,
  isCompletedStatus,
  isKnownStatus,
  isTerminalStatus,
  resolveColumns,
  resolveStatusId
} from './columns'
import type { ColumnConfig } from './types'

const custom: ColumnConfig[] = [
  { id: 'todo', label: 'To do', color: 'blue', position: 0, category: 'unstarted' },
  { id: 'doing', label: 'Doing', color: 'yellow', position: 1, category: 'started' },
  { id: 'done', label: 'Shipped', color: 'green', position: 2, category: 'completed' }
]

afterEach(() => vi.restoreAllMocks())

describe('column resolution is cached per config', () => {
  test('1000 lookups on one config validate it once', () => {
    const cfg = custom.map((c) => ({ ...c }))
    const sort = vi.spyOn(Array.prototype, 'sort')
    for (let i = 0; i < 1000; i++) {
      isTerminalStatus('done', cfg)
      isCompletedStatus('doing', cfg)
      getColumnById('todo', cfg)
      isKnownStatus('todo', cfg)
      getDefaultStatus(cfg)
      resolveStatusId('Doing', cfg)
    }
    expect(sort.mock.calls.length).toBeLessThanOrEqual(1)
  })

  test('unconfigured projects (null) never re-sort either', () => {
    isTerminalStatus('done', null)
    const sort = vi.spyOn(Array.prototype, 'sort')
    for (let i = 0; i < 100; i++) isTerminalStatus('done', null)
    expect(sort).not.toHaveBeenCalled()
  })

  test('results are fresh copies: mutating one does not leak into the next', () => {
    const a = resolveColumns(custom)
    a[0].label = 'MUTATED'
    a.pop()
    expect(resolveColumns(custom).map((c) => c.label)).toEqual(['To do', 'Doing', 'Shipped'])
    const col = getColumnById('todo', custom)!
    col.category = 'completed'
    expect(isTerminalStatus('todo', custom)).toBe(false)
  })

  test('same answers as before', () => {
    expect(isTerminalStatus('done', custom)).toBe(true)
    expect(isTerminalStatus('doing', custom)).toBe(false)
    expect(isTerminalStatus('done', null)).toBe(true)
    expect(isTerminalStatus('unknown', custom)).toBe(false)
    expect(resolveStatusId('shipped', custom)).toBe('done')
    expect(getDefaultStatus(custom)).toBe('todo')
  })
})
