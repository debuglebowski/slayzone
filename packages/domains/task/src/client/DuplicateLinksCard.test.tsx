// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import type { Task } from '@slayzone/task-contracts'

const openTask = vi.fn()
let boardTasks: Partial<Task>[] = []

vi.mock('@slayzone/tabs-state', () => ({
  useTabStore: { getState: () => ({ openTask }) }
}))
vi.mock('./useBoardTasks', () => ({
  useBoardTasksAndProjects: () => ({ tasks: boardTasks, projects: [] })
}))

const { DuplicateLinksCard } = await import('./DuplicateLinksCard')

const task = (id: string, title: string, duplicate_of_id: string | null = null) =>
  ({ id, title, duplicate_of_id }) as Task

afterEach(() => {
  cleanup()
  openTask.mockReset()
})

describe('DuplicateLinksCard', () => {
  it('nothing when the task has no duplicate links', () => {
    boardTasks = [task('a', 'A'), task('b', 'B')]
    const { container } = render(<DuplicateLinksCard task={boardTasks[0] as Task} />)
    expect(container.innerHTML).toBe('')
  })

  it('a duplicate shows its original; a click opens it', () => {
    boardTasks = [task('a', 'Original'), task('b', 'Copy', 'a')]
    render(<DuplicateLinksCard task={boardTasks[1] as Task} />)
    expect(screen.getByText('Duplicate of')).toBeTruthy()
    fireEvent.click(screen.getByTestId('duplicate-link-a'))
    expect(openTask).toHaveBeenCalledWith('a')
  })

  it('an original lists its duplicates', () => {
    boardTasks = [task('a', 'Original'), task('b', 'Copy 1', 'a'), task('c', 'Copy 2', 'a')]
    render(<DuplicateLinksCard task={boardTasks[0] as Task} />)
    expect(screen.getByText('Duplicates')).toBeTruthy()
    expect(screen.getByTestId('duplicate-link-b').textContent).toContain('Copy 1')
    expect(screen.getByTestId('duplicate-link-c').textContent).toContain('Copy 2')
  })

  it('an original not on this board: its short id, not a link', () => {
    boardTasks = [task('b', 'Copy', '1234567890ab')]
    render(<DuplicateLinksCard task={boardTasks[0] as Task} />)
    expect(screen.getByTestId('duplicate-missing').textContent).toContain('12345678')
  })
})
