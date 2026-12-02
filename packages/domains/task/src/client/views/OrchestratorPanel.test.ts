import { describe, expect, it } from 'vitest'
import type { Task } from '@slayzone/task-contracts'
import { orchestratorCandidates } from './OrchestratorPanel'

const task = (id: string, over: Partial<Task> = {}): Task =>
  ({
    id,
    title: `Task ${id}`,
    project_id: 'p1',
    status: 'todo',
    archived_at: null,
    is_temporary: false,
    ...over
  }) as Task

describe('orchestratorCandidates', () => {
  it('orchestrators first with how many they control, then open tasks', () => {
    const all = [
      task('o1'),
      task('o2', { status: 'done' }),
      task('k1'),
      task('k2'),
      task('free'),
      task('done', { status: 'done' }),
      task('gone', { archived_at: '2026-11-01T00:00:00Z' }),
      task('scratch', { is_temporary: true })
    ]
    const c = orchestratorCandidates(
      all,
      [],
      [
        { taskId: 'k1', controllerId: 'o1' },
        { taskId: 'k2', controllerId: 'o1' },
        { taskId: 'free', controllerId: 'o2' }
      ]
    )
    expect(c.orchestrators.map((o) => [o.task.id, o.controls])).toEqual([
      ['o1', 2],
      // An orchestrator stays one, whatever its status.
      ['o2', 1]
    ])
    expect(c.others.map((t) => t.id)).toEqual(['k1', 'k2', 'free'])
  })

  it('a custom done status counts as done', () => {
    const c = orchestratorCandidates(
      [task('x', { project_id: 'p9', status: 'shipped' }), task('y', { project_id: 'p9' })],
      [
        {
          id: 'p9',
          columns_config: [
            { id: 'todo', label: 'Todo', color: 'gray', position: 0, category: 'unstarted' },
            { id: 'shipped', label: 'Shipped', color: 'green', position: 1, category: 'completed' }
          ]
        }
      ] as never,
      []
    )
    expect(c.others.map((t) => t.id)).toEqual(['y'])
  })
})
