import { describe, expect, it } from 'vitest'
import type { Task } from '@slayzone/task-contracts'
import { resolveTaskRef, taskChipState } from './TaskRefChip'

const task = (id: string, over: Partial<Task> = {}): Task =>
  ({
    id,
    title: `Task ${id.slice(0, 4)}`,
    project_id: 'p1',
    status: 'todo',
    archived_at: null,
    is_temporary: false,
    ...over
  }) as Task

const A = '1a2b3c4d-5e6f-4a1b-8c2d-3e4f5a6b7c8d'
const B = '1a2b9999-5e6f-4a1b-8c2d-3e4f5a6b7c8d'
const C = 'ffff0000-5e6f-4a1b-8c2d-3e4f5a6b7c8d'
const tasks = [task(A), task(B), task(C)]

describe('resolveTaskRef', () => {
  it('an exact id, else the one task a prefix picks out', () => {
    expect(resolveTaskRef(A, tasks)?.id).toBe(A)
    expect(resolveTaskRef(A.toUpperCase(), tasks)?.id).toBe(A)
    expect(resolveTaskRef('1a2b3c', tasks)?.id).toBe(A)
    expect(resolveTaskRef('ffff00', tasks)?.id).toBe(C)
  })

  it('nothing for an ambiguous prefix or an unknown id', () => {
    expect(resolveTaskRef('1a2b', tasks)).toBeNull()
    expect(resolveTaskRef('deadbeef', tasks)).toBeNull()
    expect(resolveTaskRef('00000000-0000-4000-8000-000000000000', tasks)).toBeNull()
  })
})

describe('taskChipState', () => {
  it('a question first, then the agent, then the status', () => {
    expect(taskChipState({ waiting: true, agent: 'running', done: true })).toBe('waiting')
    expect(taskChipState({ waiting: false, agent: 'running', done: true })).toBe('running')
    expect(taskChipState({ waiting: false, agent: 'starting', done: false })).toBe('running')
    expect(taskChipState({ waiting: false, agent: 'background', done: false })).toBe('running')
    expect(taskChipState({ waiting: false, agent: 'idle', done: true })).toBe('done')
    expect(taskChipState({ waiting: false, agent: undefined, done: false })).toBe('idle')
    expect(taskChipState({ waiting: false, agent: 'dead', done: false })).toBe('idle')
  })
})
