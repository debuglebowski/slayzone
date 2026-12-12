// @vitest-environment jsdom
// The task context menu's Acknowledge (Needs you → Idle, unread cleared) and Mark as
// unread (the dot only, whenever the task isn't unread).
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import type { Task } from '@slayzone/task-contracts'
import type { TerminalState } from '@slayzone/terminal-contracts'
import { useTerminalStateStore } from '@slayzone/terminal'

const { TaskContextMenu } = await import('./TaskContextMenu')

const base = { id: 't1', title: 'Ship it', status: 'todo', priority: 3 } as Task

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

it('a stopped agent not yet acknowledged: Acknowledge sets it and clears unread', () => {
  const onUpdateTask = open({ acknowledged: false, needs_attention: false }, 'idle')
  fireEvent.click(screen.getByTestId('task-actions-acknowledge'))
  // The named action: its shared client function writes what Acknowledge means.
  expect(onUpdateTask).toHaveBeenCalledWith('t1', { action: { kind: 'acknowledge' } })
})

it('acknowledged and read: no Acknowledge; Mark as unread sets the dot only', () => {
  const onUpdateTask = open({ acknowledged: true, needs_attention: false }, 'idle')
  expect(screen.queryByTestId('task-actions-acknowledge')).toBeNull()
  fireEvent.click(screen.getByTestId('task-actions-mark-unread'))
  const [, patch] = onUpdateTask.mock.calls[0]
  expect(patch).toMatchObject({ needs_attention: true })
  expect(patch).not.toHaveProperty('acknowledged')
})

it('a running agent: no Acknowledge; Mark as unread whatever the state', () => {
  open({ acknowledged: false, needs_attention: false }, 'running')
  expect(screen.queryByTestId('task-actions-acknowledge')).toBeNull()
  expect(screen.getByTestId('task-actions-mark-unread')).toBeTruthy()
})

it('unread: Acknowledge offered (it clears the dot), Mark as unread not', () => {
  open({ acknowledged: true, needs_attention: true })
  expect(screen.getByTestId('task-actions-acknowledge')).toBeTruthy()
  expect(screen.queryByTestId('task-actions-mark-unread')).toBeNull()
})

it('snoozed: neither unread nor unacknowledged, so neither action is offered', () => {
  open(
    {
      acknowledged: false,
      needs_attention: true,
      snoozed_until: '2099-01-01T00:00:00Z'
    },
    'idle'
  )
  expect(screen.queryByTestId('task-actions-acknowledge')).toBeNull()
  expect(screen.queryByTestId('task-actions-mark-unread')).toBeNull()
})
