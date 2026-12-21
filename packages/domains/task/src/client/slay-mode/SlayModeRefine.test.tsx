// @vitest-environment jsdom
// Refine mode: Todo, then Backlog, by priority, one at a time; Move up one column (U),
// Snooze (H), Not now (N), Done (D) — each into Slay Mode's history, where Z undoes it.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import type { ReactNode } from 'react'
import type { Task } from '@slayzone/task-contracts'
import { getSlayModeState, setSlayModeState } from './slayModeStore'

const write = vi.fn(async (tasks: Task[], action: { kind: string }) => ({
  changes: tasks.map((t) => ({ kind: action.kind, taskId: t.id, before: {}, after: { x: 1 } })),
  landed: new Set(tasks.map((t) => t.id)),
  failed: 0
}))
vi.mock('./slayModeTaskWrites', () => ({ writeSlayModeTasks: write }))
const logSlayModeBatch = vi.fn(() => 'entry')
const undoSlayMode = vi.fn(async () => undefined)
vi.mock('./slayModeHistory', () => ({
  logSlayModeBatch,
  undoSlayMode,
  redoSlayMode: vi.fn()
}))
const showSlayModeToast = vi.fn()
vi.mock('./slayModeToast', () => ({
  showSlayModeToast,
  slayModeChangeText: () => 'did it',
  slayModeToastTitle: (t: string) => `"${t}"`
}))
vi.mock('./TaskHubScope', () => ({
  TaskHubScope: ({ children }: { children: ReactNode }) => children
}))
vi.mock('./TaskDescriptionPreview', () => ({ TaskDescriptionPreview: () => null }))
vi.mock('../SnoozeDialog', () => ({
  SnoozeDialog: ({ open, onSnooze }: { open: boolean; onSnooze: (until: string) => void }) =>
    open ? (
      <button
        type="button"
        data-testid="snooze-pick"
        onClick={() => onSnooze('2026-12-22T08:00:00Z')}
      >
        pick
      </button>
    ) : null
}))

const { SlayModeRefine } = await import('./SlayModeRefine')

const task = (id: string, status: string, priority = 3) =>
  ({ id, title: id.toUpperCase(), status, priority, project_id: 'p', order: 0 }) as Task
const board = { tasks: [], projects: [{ id: 'p', name: 'P', color: '#000', columns_config: null }] }

function mount(tasks: Task[], extra: { auto?: boolean } = {}) {
  const onExit = vi.fn()
  const onOpen = vi.fn()
  const confirm = vi.fn(async () => true)
  render(
    <SlayModeRefine
      tasks={tasks}
      board={board as never}
      auto={extra.auto ?? false}
      confirm={confirm}
      onOpen={onOpen}
      onExit={onExit}
    />
  )
  const press = (key: string, init: KeyboardEventInit = {}) =>
    act(() => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, ...init }))
    })
  return { onExit, onOpen, confirm, press }
}

beforeEach(() =>
  setSlayModeState({
    open: true,
    refining: 'key',
    refineNotNow: [],
    session: { id: 's1', startedAt: 0, extendedMs: 0, tally: null }
  })
)
afterEach(() => {
  cleanup()
  vi.clearAllMocks()
  setSlayModeState({ refining: null, refineId: null, refineNotNow: [], session: null })
})

describe('SlayModeRefine', () => {
  it('shows the first task; Move up names where it goes (Todo → In Progress)', () => {
    mount([task('a', 'todo'), task('b', 'backlog')])
    expect(screen.getByTestId('slay-mode-refine-title').textContent).toBe('A')
    expect(screen.getByTestId('slay-mode-refine-up').textContent).toContain('In Progress')
    expect(getSlayModeState().refineId).toBe('a')
  })

  it('U moves it up into the history, with Undo on its toast; then the next one', async () => {
    const { press } = mount([task('a', 'backlog'), task('b', 'backlog')])
    expect(screen.getByTestId('slay-mode-refine-up').textContent).toContain('Todo')
    press('u')
    await act(async () => {})
    expect(write).toHaveBeenCalledWith(
      [expect.objectContaining({ id: 'a' })],
      { kind: 'edit', field: 'status', value: 'todo', label: 'Todo' },
      expect.anything()
    )
    expect(logSlayModeBatch).toHaveBeenCalledWith(expect.any(Array), 's1')
    expect(showSlayModeToast).toHaveBeenCalledWith(
      'did it',
      expect.objectContaining({ undo: expect.any(Function) })
    )
  })

  it('N sets it aside: walked last this session', () => {
    const { press } = mount([task('a', 'todo'), task('b', 'todo')])
    press('n')
    expect(getSlayModeState().refineNotNow).toEqual(['a'])
  })

  it('D marks it done (asking as Slay Mode does); H snoozes through its dialog', async () => {
    const { press, confirm } = mount([task('a', 'todo')])
    press('d')
    await act(async () => {})
    const [, action, opts] = write.mock.calls[0] as unknown as [
      Task[],
      { kind: string },
      { confirmDone: () => Promise<boolean> }
    ]
    expect(action).toEqual({ kind: 'done' })
    await opts.confirmDone()
    expect(confirm).toHaveBeenCalledWith('done', [expect.objectContaining({ id: 'a' })])
    press('h')
    fireEvent.click(screen.getByTestId('snooze-pick'))
    await act(async () => {})
    expect(write).toHaveBeenLastCalledWith(
      [expect.objectContaining({ id: 'a' })],
      { kind: 'snooze', until: '2026-12-22T08:00:00Z' },
      expect.anything()
    )
  })

  it('F or Esc goes back to the queue; Z undoes', () => {
    const { press, onExit } = mount([task('a', 'todo')])
    press('z')
    expect(undoSlayMode).toHaveBeenCalled()
    press('f')
    press('Escape')
    expect(onExit).toHaveBeenCalledTimes(2)
  })

  it('nothing to refine: says so', () => {
    mount([])
    expect(screen.getByTestId('slay-mode-refine-empty')).toBeTruthy()
  })
})
