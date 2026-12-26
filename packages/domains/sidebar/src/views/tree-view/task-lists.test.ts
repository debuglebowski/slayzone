import { describe, expect, test } from 'vitest'
import type { Task } from '@slayzone/task-contracts'
import type { TaskSection } from '@slayzone/tabs-state'
import { sectionRows } from './task-lists'

const task = (id: string): Task => ({ id }) as Task

describe('sectionRows', () => {
  test('flat: every task at depth 0, no guides', () => {
    const s: TaskSection = { key: 's', kind: 'all', label: null, tasks: [task('a'), task('b')] }
    expect(sectionRows(s, new Map())).toEqual([
      { task: task('a'), depth: 0, ancestorFlags: [] },
      { task: task('b'), depth: 0, ancestorFlags: [] }
    ])
  })

  test('nested: top-level rows at depth 1, sub-tasks walked under them with sibling flags', () => {
    const [p, a, b, leaf, q] = ['p', 'a', 'b', 'leaf', 'q'].map(task)
    const s: TaskSection = {
      key: 's',
      kind: 'agent',
      label: 'S',
      tasks: [p, a, b, leaf, q],
      roots: [p, q]
    }
    const children = new Map([
      ['p', [a, b]],
      ['a', [leaf]]
    ])
    expect(sectionRows(s, children).map((r) => [r.task.id, r.depth, r.ancestorFlags])).toEqual([
      ['p', 1, [false]],
      ['a', 2, [false, true]],
      ['leaf', 3, [false, true, false]],
      ['b', 2, [false, false]],
      ['q', 1, [false]]
    ])
  })
})
