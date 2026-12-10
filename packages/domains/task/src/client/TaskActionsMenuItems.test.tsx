// @vitest-environment jsdom
// Pins the task's actions in the task page's ⋮ menu: the list a task's right-click menu
// offers (Status › … Archive, Delete), rendered through the dropdown kit, after the
// panel items; each item calls its action; a view-only task offers copying alone.
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import type { Task } from '@slayzone/task-contracts'
import { dropdownMenuKit, TooltipProvider } from '@slayzone/ui'
import { TaskActionsMenuItems, type TaskActionsMenuItemsProps } from './TaskActionsMenuItems'
import { TaskMenu } from './layout/header/TaskMenu'
import { setSuperSlayState } from './superslay/superSlayStore'

const leftOut = vi.hoisted(() => ({ leftOut: false, setLeftOut: vi.fn() }))
vi.mock('./superslay/useSuperSlaySettings', () => ({ useSuperSlayLeftOut: () => leftOut }))

const task = {
  id: 't1',
  title: 'Fix it',
  project_id: 'p1',
  status: 'todo',
  priority: 3,
  is_blocked: false,
  blocked_comment: null,
  snoozed_until: null,
  archived_at: null
} as unknown as Task

function open(props: Partial<TaskActionsMenuItemsProps> = {}) {
  const handlers = {
    onStatusChange: vi.fn(),
    onPriorityChange: vi.fn(),
    onToggleBlocked: vi.fn(),
    onSetBlocker: vi.fn(),
    onBlockedComment: vi.fn(),
    onUnsnooze: vi.fn(),
    onOpenSnooze: vi.fn(),
    onTogglePin: vi.fn(),
    onCopyToProject: vi.fn(),
    onMoveToProject: vi.fn(),
    onDuplicate: vi.fn(),
    onCopyTitle: vi.fn(),
    onCopyLink: vi.fn(),
    onArchive: vi.fn(),
    onUnarchive: vi.fn(),
    onDelete: vi.fn()
  }
  render(
    <TooltipProvider>
      <TaskMenu
        taskActions={
          <TaskActionsMenuItems
            kit={dropdownMenuKit}
            task={task}
            moveTargets={[{ id: 'p1', name: 'One', color: '#000' }]}
            {...handlers}
            {...props}
          />
        }
      />
    </TooltipProvider>
  )
  fireEvent.pointerDown(screen.getByTestId('task-menu'), { button: 0, ctrlKey: false })
  return handlers
}

afterEach(() => {
  cleanup()
  setSuperSlayState({ available: false })
  leftOut.leftOut = false
})

describe('TaskActionsMenuItems in the ⋮ task menu', () => {
  it('offers the task actions, each calling its action', async () => {
    const h = open()
    for (const id of [
      'status',
      'priority',
      'blocked-by',
      'snooze',
      'pin',
      'copy-to-project',
      'move-to',
      'duplicate',
      'copy',
      'archive',
      'delete'
    ]) {
      expect(await screen.findByTestId(`task-actions-${id}`)).toBeTruthy()
    }
    fireEvent.click(screen.getByTestId('task-actions-blocked'))
    expect(h.onToggleBlocked).toHaveBeenCalled()
  })

  it.each([
    ['snooze', 'onOpenSnooze'],
    ['pin', 'onTogglePin'],
    ['copy-to-project', 'onCopyToProject'],
    ['duplicate', 'onDuplicate'],
    ['archive', 'onArchive'],
    ['delete', 'onDelete']
  ] as const)('%s calls %s', async (id, handler) => {
    const h = open()
    fireEvent.click(await screen.findByTestId(`task-actions-${id}`))
    expect(h[handler]).toHaveBeenCalled()
  })

  it('an archived task offers Unarchive in Archive’s place', async () => {
    const h = open({ task: { ...task, archived_at: '2026-01-01T00:00:00Z' } })
    fireEvent.click(await screen.findByTestId('task-actions-unarchive'))
    expect(h.onUnarchive).toHaveBeenCalled()
    expect(screen.queryByTestId('task-actions-archive')).toBeNull()
  })

  it('a view-only task offers copying alone', async () => {
    open({ readOnly: true })
    expect(await screen.findByTestId('task-actions-copy')).toBeTruthy()
    expect(screen.queryByTestId('task-actions-status')).toBeNull()
    expect(screen.queryByTestId('task-actions-delete')).toBeNull()
  })
  it('a task with a live agent offers Pause and Shut down, each calling its action', async () => {
    const onPauseAgent = vi.fn()
    const onShutdownAgent = vi.fn()
    open({ task: { ...task, agent_id: 'claude-chat' }, onPauseAgent, onShutdownAgent })
    fireEvent.click(await screen.findByTestId('task-actions-pause-agent'))
    expect(onPauseAgent).toHaveBeenCalled()
    cleanup()
    open({ task: { ...task, agent_id: 'claude-chat' }, onPauseAgent, onShutdownAgent })
    fireEvent.click(await screen.findByTestId('task-actions-shutdown-agent'))
    expect(onShutdownAgent).toHaveBeenCalled()
  })

  it('Leave out of SuperSlay, and back: offered where a shell hosts SuperSlay', async () => {
    open()
    await screen.findByTestId('task-actions-pin')
    expect(screen.queryByTestId('task-actions-superslay')).toBeNull()
    cleanup()
    setSuperSlayState({ available: true })
    open()
    const item = await screen.findByTestId('task-actions-superslay')
    expect(item.textContent).toContain('Leave out of SuperSlay')
    fireEvent.click(item)
    expect(leftOut.setLeftOut).toHaveBeenCalledWith()
    cleanup()
    leftOut.leftOut = true
    open()
    expect((await screen.findByTestId('task-actions-superslay')).textContent).toContain(
      'Bring back to SuperSlay'
    )
  })

  it('a plain-terminal task (nothing to resume) offers Shut down but not Pause', async () => {
    open({
      task: { ...task, agent_id: 'terminal' },
      onPauseAgent: vi.fn(),
      onShutdownAgent: vi.fn()
    })
    expect(await screen.findByTestId('task-actions-shutdown-agent')).toBeTruthy()
    expect(screen.queryByTestId('task-actions-pause-agent')).toBeNull()
  })
})
