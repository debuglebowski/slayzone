// @vitest-environment jsdom
/**
 * The Triage panel's list: triage tasks newest first, one key per action (A accept,
 * D decline with an optional reason, M mark duplicate, S snooze), J/K to move, Enter
 * to open.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import type { Task } from '@slayzone/task-contracts'
import type { Project } from '@slayzone/projects-contracts'
import { TriageList } from './TriageList'
import { selectTriageTask } from './selection'

const task = (id: string, over: Partial<Task> = {}): Task =>
  ({
    id,
    project_id: 'p1',
    title: `Task ${id}`,
    status: 'inbox',
    created_at: '2026-12-01 10:00:00',
    archived_at: null,
    snoozed_until: null,
    is_temporary: false,
    priority: 3,
    ...over
  }) as unknown as Task

const projects = [
  { id: 'p1', name: 'Alpha', color: '#f00', columns_config: null },
  { id: 'p2', name: 'Beta', color: '#00f', columns_config: null }
] as unknown as Project[]

const tasks = [
  task('old', { created_at: '2026-11-01 10:00:00' }),
  task('new', { created_at: '2026-12-06 10:00:00', project_id: 'p2' }),
  task('planned', { status: 'backlog', title: 'Planned work' })
]

const onTriage = vi.fn(async () => undefined)
const onOpenTask = vi.fn()

function renderList(projectIds: string[] = []) {
  render(
    <TriageList
      tasks={tasks}
      projects={projects}
      projectIds={projectIds}
      onTriage={onTriage}
      onOpenTask={onOpenTask}
    />
  )
  return screen.getByTestId('triage-keys')
}

const rowIds = () =>
  screen.queryAllByTestId('triage-row').map((r) => r.getAttribute('data-task-id'))

beforeEach(() => {
  onTriage.mockClear()
  onOpenTask.mockClear()
  selectTriageTask(null)
})
afterEach(cleanup)

describe('TriageList', () => {
  it('lists triage tasks newest first, with the count', () => {
    renderList()
    expect(rowIds()).toEqual(['new', 'old'])
    expect(screen.getByTestId('triage-count').textContent).toBe('2')
  })

  it("only the view's projects", () => {
    renderList(['p1'])
    expect(rowIds()).toEqual(['old'])
  })

  it('says so when empty', () => {
    renderList(['p9'])
    expect(screen.getByTestId('triage-empty')).toBeTruthy()
  })

  it('A accepts the picked task; J moves down first', async () => {
    const keys = renderList()
    fireEvent.keyDown(keys, { key: 'j' })
    fireEvent.keyDown(keys, { key: 'a' })
    await waitFor(() => expect(onTriage).toHaveBeenCalledTimes(1))
    expect(onTriage).toHaveBeenCalledWith(expect.objectContaining({ id: 'old' }), {
      action: 'accept'
    })
  })

  it('Enter opens the picked task', () => {
    const keys = renderList()
    fireEvent.keyDown(keys, { key: 'Enter' })
    expect(onOpenTask).toHaveBeenCalledWith('new')
  })

  it('D asks for an optional reason, then declines', async () => {
    const keys = renderList()
    fireEvent.keyDown(keys, { key: 'd' })
    const reason = await screen.findByTestId('triage-decline-reason')
    fireEvent.change(reason, { target: { value: 'Not for us' } })
    fireEvent.click(screen.getByTestId('triage-decline-confirm'))
    await waitFor(() =>
      expect(onTriage).toHaveBeenCalledWith(expect.objectContaining({ id: 'new' }), {
        action: 'decline',
        reason: 'Not for us'
      })
    )
  })

  it('M picks the original from the other tasks, then marks the duplicate', async () => {
    const keys = renderList()
    fireEvent.keyDown(keys, { key: 'm' })
    const search = await screen.findByTestId('triage-duplicate-search')
    fireEvent.change(search, { target: { value: 'planned' } })
    fireEvent.click(await screen.findByTestId('triage-duplicate-option-planned'))
    await waitFor(() =>
      expect(onTriage).toHaveBeenCalledWith(expect.objectContaining({ id: 'new' }), {
        action: 'duplicate',
        duplicateOfId: 'planned'
      })
    )
  })

  it('S offers snooze times; a pick snoozes until then', async () => {
    const keys = renderList()
    fireEvent.keyDown(keys, { key: 's' })
    fireEvent.click(await screen.findByTestId('snooze-option-next-morning'))
    await waitFor(() => expect(onTriage).toHaveBeenCalledTimes(1))
    const [, input] = onTriage.mock.calls[0] as unknown as [Task, { action: string; until: string }]
    expect(input.action).toBe('snooze')
    expect(Date.parse(input.until)).toBeGreaterThan(Date.now())
  })

  it('row buttons do the same as the keys', async () => {
    renderList()
    fireEvent.click(screen.getAllByTestId('triage-accept')[1])
    await waitFor(() =>
      expect(onTriage).toHaveBeenCalledWith(expect.objectContaining({ id: 'old' }), {
        action: 'accept'
      })
    )
  })
})
