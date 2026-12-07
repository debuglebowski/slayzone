// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { useDialogStore, type CompletionChoice, type CompletionRequest } from '@slayzone/dialogs'
import { CompleteTaskDialog } from './CompleteTaskDialog'

const rows: CompletionRequest['subtasks'] = [
  { id: 'a', rootId: 'p', title: 'Write spec', status: 'todo', depth: 1, selectable: true },
  { id: 'b', rootId: 'p', title: 'Shipped bit', status: 'done', depth: 1, selectable: false },
  { id: 'b1', rootId: 'p', title: 'Follow-up', status: 'in_progress', depth: 2, selectable: true }
]

function ask(over: Partial<Omit<CompletionRequest, 'id' | 'resolve'>> = {}) {
  const setDefaultBehavior = vi.fn()
  const setEnterAction = vi.fn()
  let answer: Promise<CompletionChoice> = Promise.resolve({ kind: 'cancel' })
  act(() => {
    answer = useDialogStore.getState().requestCompletion({
      tasks: [{ id: 'p', title: 'Parent' }],
      subtasks: rows,
      closesTab: false,
      defaultBehavior: 'ask',
      setDefaultBehavior,
      enterAction: 'with',
      setEnterAction,
      pinnedTaskIds: [],
      pinnedBehavior: 'ask',
      setPinnedBehavior: vi.fn(),
      ...over
    })
  })
  return { answer, setDefaultBehavior, setEnterAction }
}

const checkboxOf = (id: string) =>
  screen.getByTestId(`complete-subtask-${id}`).querySelector('[role="checkbox"]') as HTMLElement
const main = () => screen.getByTestId('complete-task-main')
/** Radix opens a dropdown on keyboard Enter (jsdom has no pointer events). */
const openMenu = () => fireEvent.keyDown(screen.getByTestId('complete-task-menu'), { key: 'Enter' })

beforeEach(() => {
  useDialogStore.setState({ completionRequest: null })
  render(<CompleteTaskDialog />)
})
afterEach(cleanup)

describe('CompleteTaskDialog', () => {
  it('lists the open subtasks checked, closed parents without a checkbox', () => {
    ask()
    expect(screen.getByText('Complete “Parent”?')).toBeTruthy()
    expect(screen.getByText('Open subtasks')).toBeTruthy()
    expect(screen.getByText('2 of 2')).toBeTruthy()
    expect(screen.getByText('Shipped bit')).toBeTruthy()
    expect(checkboxOf('a')).toBeTruthy()
    expect(screen.queryByTestId('complete-subtask-b')).toBeNull()
    expect(main().textContent).toBe('Complete + 2')
  })

  it('the main button completes with the picked subtasks only', async () => {
    const { answer } = ask()
    fireEvent.click(checkboxOf('a'))
    expect(screen.getByText('1 of 2')).toBeTruthy()
    expect(main().textContent).toBe('Complete + 1')
    fireEvent.click(main())
    await expect(answer).resolves.toEqual({ kind: 'complete', subtaskIds: ['b1'], unpin: false })
  })

  it('⌥Enter runs the other action: the task alone', async () => {
    const { answer } = ask()
    fireEvent.keyDown(main(), { key: 'Enter', altKey: true })
    await expect(answer).resolves.toEqual({ kind: 'complete', subtaskIds: [], unpin: false })
  })

  it('Enter set to "the task only": the main button completes the task alone', async () => {
    const { answer } = ask({ enterAction: 'only' })
    expect(main().textContent).toBe('Complete')
    fireEvent.click(main())
    await expect(answer).resolves.toEqual({ kind: 'complete', subtaskIds: [], unpin: false })
  })

  it('with Enter on "task only", ⌥Enter completes with the subtasks', async () => {
    const { answer } = ask({ enterAction: 'only' })
    fireEvent.keyDown(main(), { key: 'Enter', altKey: true })
    await expect(answer).resolves.toEqual({
      kind: 'complete',
      subtaskIds: ['a', 'b1'],
      unpin: false
    })
  })

  it('the menu runs either action', async () => {
    const { answer } = ask()
    openMenu()
    fireEvent.click(await screen.findByTestId('complete-task-only'))
    await expect(answer).resolves.toEqual({ kind: 'complete', subtaskIds: [], unpin: false })
  })

  it('Settings changes what Enter does, and the defaults', async () => {
    const { setEnterAction, setDefaultBehavior } = ask()
    fireEvent.click(screen.getByTestId('complete-settings'))
    fireEvent.click(await screen.findByTestId('complete-enter-only'))
    expect(setEnterAction).toHaveBeenCalledWith('only')
    expect(main().textContent).toBe('Complete')
    fireEvent.click(screen.getByTestId('complete-default-all'))
    expect(setDefaultBehavior).toHaveBeenCalledWith('all')
  })

  it('a pinned task: unpins by default, or keeps the pin', async () => {
    const first = ask({ pinnedTaskIds: ['p'] })
    expect(screen.getByText('This task is pinned')).toBeTruthy()
    fireEvent.click(main())
    await expect(first.answer).resolves.toEqual({
      kind: 'complete',
      subtaskIds: ['a', 'b1'],
      unpin: true
    })
    const second = ask({ pinnedTaskIds: ['p'] })
    fireEvent.click(screen.getByTestId('complete-pin-keep'))
    fireEvent.click(main())
    await expect(second.answer).resolves.toEqual({
      kind: 'complete',
      subtaskIds: ['a', 'b1'],
      unpin: false
    })
  })

  it('"Keep pinned" as the default starts on Keep; "Task only" starts with none picked', () => {
    ask({ pinnedTaskIds: ['p'], pinnedBehavior: 'keep', defaultBehavior: 'task' })
    expect(screen.getByTestId('complete-pin-keep').getAttribute('aria-checked')).toBe('true')
    expect(screen.getByText('0 of 2')).toBeTruthy()
    expect(main().textContent).toBe('Complete')
  })

  it('none picked: the main button completes the task alone', async () => {
    const { answer } = ask()
    fireEvent.click(screen.getByTestId('complete-subtasks-all'))
    expect(screen.getByText('0 of 2')).toBeTruthy()
    expect(main().textContent).toBe('Complete')
    fireEvent.click(main())
    await expect(answer).resolves.toEqual({ kind: 'complete', subtaskIds: [], unpin: false })
  })

  it('Cancel answers cancel', async () => {
    const { answer } = ask()
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))
    await expect(answer).resolves.toEqual({ kind: 'cancel' })
    expect(useDialogStore.getState().completionRequest).toBeNull()
  })

  it('Complete & Close without open subtasks: a plain confirm that says the tab closes', async () => {
    const { answer } = ask({ subtasks: [], closesTab: true })
    expect(screen.getByText('Its tab closes.')).toBeTruthy()
    expect(screen.queryByTestId('complete-subtasks-default')).toBeNull()
    expect(screen.queryByTestId('complete-task-menu')).toBeNull()
    fireEvent.click(main())
    await expect(answer).resolves.toEqual({ kind: 'complete', subtaskIds: [], unpin: false })
  })

  it('a new question replaces an open one, which is cancelled', async () => {
    const first = ask()
    const second = ask({ tasks: [{ id: 'q', title: 'Other' }], subtasks: [], closesTab: true })
    await expect(first.answer).resolves.toEqual({ kind: 'cancel' })
    expect(screen.getByText('Complete “Other”?')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))
    await expect(second.answer).resolves.toEqual({ kind: 'cancel' })
  })
})
