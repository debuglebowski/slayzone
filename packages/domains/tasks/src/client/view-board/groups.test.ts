/**
 * How a view's Tasks panel groups tasks across projects: merged status columns, one
 * group per project, and nested groups by orchestrator.
 * Run with: ELECTRON_RUN_AS_NODE=1 ./node_modules/.bin/electron node_modules/vitest/vitest.mjs run --config packages/shared/test-utils/vitest.harness.config.ts packages/domains/tasks/src/client/view-board/groups.test.ts
 */
import { describe, expect, it } from 'vitest'
import type { Task } from '@slayzone/task-contracts'
import { DEFAULT_COLUMNS, type ColumnConfig } from '@slayzone/workflow'
import {
  controlIndex,
  descendantsOf,
  mergeStatusColumns,
  orchestratorGroups,
  projectGroups,
  UNCONTROLLED_GROUP_ID
} from './groups'

const task = (id: string, extra: Partial<Task> = {}): Task =>
  ({
    id,
    title: id.toUpperCase(),
    project_id: 'p1',
    status: 'todo',
    priority: 3,
    order: 0,
    created_at: '2026-12-01T00:00:00Z',
    ...extra
  }) as Task

describe('mergeStatusColumns', () => {
  it('one project: exactly its columns', () => {
    expect(mergeStatusColumns([null]).map((c) => c.id)).toEqual(DEFAULT_COLUMNS.map((c) => c.id))
  })

  it("a status shared is one column; another project's own follows its category", () => {
    const custom: ColumnConfig[] = [
      { id: 'todo', label: 'To do', color: 'blue', position: 0, category: 'unstarted' },
      { id: 'doing', label: 'Doing', color: 'yellow', position: 1, category: 'started' },
      { id: 'shipped', label: 'Shipped', color: 'green', position: 2, category: 'completed' }
    ]
    const merged = mergeStatusColumns([null, custom])
    expect(merged.map((c) => c.id)).toEqual([
      'inbox',
      'backlog',
      'todo',
      'in_progress',
      'review',
      'doing',
      'done',
      'shipped',
      'canceled'
    ])
    // The first project's label wins for a shared id.
    expect(merged.find((c) => c.id === 'todo')?.label).toBe('Todo')
    expect(merged.map((c) => c.position)).toEqual(merged.map((_, i) => i))
  })
})

describe('projectGroups', () => {
  it('one group per project, in order, with its colour', () => {
    const groups = projectGroups(
      [task('a', { project_id: 'p2' }), task('b'), task('c', { project_id: 'p2' })],
      [
        { id: 'p1', name: 'One', color: '#111111' },
        { id: 'p2', name: 'Two', color: '#222222' }
      ],
      'manual'
    )
    expect(groups.map((g) => [g.id, g.title, g.color, g.tasks.map((t) => t.id)])).toEqual([
      ['p1', 'One', '#111111', ['b']],
      ['p2', 'Two', '#222222', ['a', 'c']]
    ])
  })
})

describe('orchestratorGroups', () => {
  // o1 controls a, o2; o2 controls b, c; d is on its own.
  const links = [
    { taskId: 'a', controllerId: 'o1' },
    { taskId: 'o2', controllerId: 'o1' },
    { taskId: 'b', controllerId: 'o2' },
    { taskId: 'c', controllerId: 'o2' }
  ]
  const all = ['o1', 'o2', 'a', 'b', 'c', 'd'].map((id, order) => task(id, { order }))
  const titleOf = (id: string): string | undefined => all.find((t) => t.id === id)?.title
  const index = controlIndex(links)

  it('indexes who controls whom, both ways', () => {
    expect(index.controllerOf.get('b')).toBe('o2')
    expect(index.controlled.get('o1')).toEqual(['a', 'o2'])
    expect(descendantsOf(index, 'o1').sort()).toEqual(['a', 'b', 'c', 'o2'])
  })

  it('each orchestrator, nested under its own, then Not controlled', () => {
    const groups = orchestratorGroups(all, all, index, titleOf, 'manual')
    expect(groups.map((g) => [g.id, g.nesting ?? null, g.tasks.map((t) => t.id)])).toEqual([
      ['orch:o1', 0, ['o2', 'a']],
      ['orch:o2', 1, ['b', 'c']],
      [UNCONTROLLED_GROUP_ID, null, ['o1', 'd']]
    ])
    expect(groups[0]).toMatchObject({ title: 'O1', kind: 'orchestrator', taskId: 'o1' })
  })

  it('a filter empties a group but keeps it; an orchestrator of nothing in scope is left out', () => {
    const scoped = all.filter((t) => t.id !== 'a')
    const shown = scoped.filter((t) => t.id !== 'b' && t.id !== 'c')
    const groups = orchestratorGroups(shown, scoped, index, titleOf, 'manual')
    expect(groups.map((g) => [g.id, g.tasks.map((t) => t.id)])).toEqual([
      ['orch:o1', ['o2']],
      ['orch:o2', []],
      [UNCONTROLLED_GROUP_ID, ['o1', 'd']]
    ])
    // Only d in scope: nobody orchestrates anything shown.
    const lone = orchestratorGroups([all[5]], [all[5]], index, titleOf, 'manual')
    expect(lone.map((g) => g.id)).toEqual([UNCONTROLLED_GROUP_ID])
  })

  it('an orchestrator outside the board still groups the tasks it controls', () => {
    const board = all.filter((t) => t.id === 'b' || t.id === 'c' || t.id === 'd')
    const groups = orchestratorGroups(board, board, index, titleOf, 'manual')
    expect(groups.map((g) => [g.id, g.nesting ?? null, g.tasks.map((t) => t.id)])).toEqual([
      ['orch:o1', 0, []],
      ['orch:o2', 1, ['b', 'c']],
      [UNCONTROLLED_GROUP_ID, null, ['d']]
    ])
  })

  it('an orchestrator nobody can name leaves its tasks uncontrolled', () => {
    const groups = orchestratorGroups(
      all,
      all,
      index,
      (id) => (id === 'o1' ? undefined : titleOf(id)),
      'manual'
    )
    expect(groups.map((g) => [g.id, g.nesting ?? null, g.tasks.map((t) => t.id)])).toEqual([
      ['orch:o2', 0, ['b', 'c']],
      [UNCONTROLLED_GROUP_ID, null, ['o1', 'o2', 'a', 'd']]
    ])
  })
})
