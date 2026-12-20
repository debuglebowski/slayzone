// @vitest-environment jsdom
// The task context menu's Mark as unread (the dot only, whenever the task isn't unread).
// Acknowledge is gone: whether a task needs you is the Needs you rules' to say.
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import type { Task } from '@slayzone/task-contracts'
import type { TerminalState } from '@slayzone/terminal-contracts'
import { useTerminalStateStore } from '@slayzone/terminal'

const { TaskContextMenu } = await import('./TaskContextMenu')

const base = { id: 't1', title: 'Ship it', status: 'in_progress', priority: 3 } as Task

function open(task: Partial<Task>, state?: TerminalState) {
  useTerminalStateStore.setState({ byId: state ? { 't1:t1': state } : {} })
  const onUpdateTask = vi.fn()
  render(
    <QueryClientProvider client={new QueryClient()}>
      <TaskContextMenu
        task={{ ...base, ...task }}
        projects={[]}
        onUpdateTask={onUpdateTask}
        onArchiveTask={vi.fn()}
        onDeleteTask={vi.fn(async () => undefined)}
      >
        <div>Ship it row</div>
      </TaskContextMenu>
    </QueryClientProvider>
  )
  fireEvent.contextMenu(screen.getByText('Ship it row'))
  return onUpdateTask
}

beforeEach(() => vi.clearAllMocks())
afterEach(cleanup)

it('no Acknowledge item, whatever its agent does', () => {
  for (const state of ['idle', 'running', undefined] as const) {
    open({ needs_attention: true }, state)
    expect(screen.queryByTestId('task-actions-acknowledge')).toBeNull()
    cleanup()
  }
})

it('read: Mark as unread sets the dot only', () => {
  const onUpdateTask = open({ needs_attention: false }, 'idle')
  fireEvent.click(screen.getByTestId('task-actions-mark-unread'))
  const [, patch] = onUpdateTask.mock.calls[0]
  expect(patch).toMatchObject({ needs_attention: true })
  expect(patch).not.toHaveProperty('acknowledged')
})

it('a running agent: Mark as unread whatever the state', () => {
  open({ needs_attention: false }, 'running')
  expect(screen.getByTestId('task-actions-mark-unread')).toBeTruthy()
})

it('unread: no Mark as unread', () => {
  open({ needs_attention: true })
  expect(screen.queryByTestId('task-actions-mark-unread')).toBeNull()
})

it('snoozed: not unread, and no Mark as unread', () => {
  open({ needs_attention: true, snoozed_until: '2099-01-01T00:00:00Z' }, 'idle')
  expect(screen.queryByTestId('task-actions-mark-unread')).toBeNull()
})
