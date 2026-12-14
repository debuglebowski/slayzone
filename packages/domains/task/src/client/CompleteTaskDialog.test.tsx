// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { useDialogStore, type CompletionChoice, type CompletionRequest } from '@slayzone/dialogs'
import type {
  CompletionLinks,
  CompletionPrLink,
  CompletionWorktreeLink
} from '@slayzone/task-contracts'
import { CompleteTaskDialog } from './CompleteTaskDialog'

const rows: CompletionRequest['subtasks'] = [
  { id: 'a', rootId: 'p', title: 'Write spec', status: 'todo', depth: 1, selectable: true },
  { id: 'b', rootId: 'p', title: 'Shipped bit', status: 'done', depth: 1, selectable: false },
  { id: 'b1', rootId: 'p', title: 'Follow-up', status: 'in_progress', depth: 2, selectable: true }
]

type AskInput = Parameters<ReturnType<typeof useDialogStore.getState>['requestCompletion']>[0]

function ask(over: Partial<AskInput> = {}) {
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
      links: null,
      worktreeBehavior: 'ask',
      setWorktreeBehavior: vi.fn(),
      prBehavior: 'keep',
      setPrBehavior: vi.fn(),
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
    await expect(answer).resolves.toEqual({
      kind: 'complete',
      subtaskIds: ['b1'],
      unpin: false,
      linked: [],
      mergeStrategy: 'squash'
    })
  })

  it('⌥Enter runs the other action: the task alone', async () => {
    const { answer } = ask()
    fireEvent.keyDown(main(), { key: 'Enter', altKey: true })
    await expect(answer).resolves.toEqual({
      kind: 'complete',
      subtaskIds: [],
      unpin: false,
      linked: [],
      mergeStrategy: 'squash'
    })
  })

  it('Enter set to "the task only": the main button completes the task alone', async () => {
    const { answer } = ask({ enterAction: 'only' })
    expect(main().textContent).toBe('Complete')
    fireEvent.click(main())
    await expect(answer).resolves.toEqual({
      kind: 'complete',
      subtaskIds: [],
      unpin: false,
      linked: [],
      mergeStrategy: 'squash'
    })
  })

  it('with Enter on "task only", ⌥Enter completes with the subtasks', async () => {
    const { answer } = ask({ enterAction: 'only' })
    fireEvent.keyDown(main(), { key: 'Enter', altKey: true })
    await expect(answer).resolves.toEqual({
      kind: 'complete',
      subtaskIds: ['a', 'b1'],
      unpin: false,
      linked: [],
      mergeStrategy: 'squash'
    })
  })

  it('the menu runs either action', async () => {
    const { answer } = ask()
    openMenu()
    fireEvent.click(await screen.findByTestId('complete-task-only'))
    await expect(answer).resolves.toEqual({
      kind: 'complete',
      subtaskIds: [],
      unpin: false,
      linked: [],
      mergeStrategy: 'squash'
    })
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
      unpin: true,
      linked: [],
      mergeStrategy: 'squash'
    })
    const second = ask({ pinnedTaskIds: ['p'] })
    fireEvent.click(screen.getByTestId('complete-pin-keep'))
    fireEvent.click(main())
    await expect(second.answer).resolves.toEqual({
      kind: 'complete',
      subtaskIds: ['a', 'b1'],
      unpin: false,
      linked: [],
      mergeStrategy: 'squash'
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
    await expect(answer).resolves.toEqual({
      kind: 'complete',
      subtaskIds: [],
      unpin: false,
      linked: [],
      mergeStrategy: 'squash'
    })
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
    await expect(answer).resolves.toEqual({
      kind: 'complete',
      subtaskIds: [],
      unpin: false,
      linked: [],
      mergeStrategy: 'squash'
    })
  })

  it('a new question replaces an open one, which is cancelled', async () => {
    const first = ask()
    const second = ask({ tasks: [{ id: 'q', title: 'Other' }], subtasks: [], closesTab: true })
    await expect(first.answer).resolves.toEqual({ kind: 'cancel' })
    expect(screen.getByText('Complete “Other”?')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))
    await expect(second.answer).resolves.toEqual({ kind: 'cancel' })
  })

  describe('what is linked', () => {
    const wt = (over: Partial<CompletionWorktreeLink> = {}): CompletionWorktreeLink => ({
      path: '/wt/p',
      exists: true,
      shared: false,
      branch: 'feat-x',
      uncommitted: { staged: 0, unstaged: 0, untracked: 0, files: [] },
      unreachableCommits: 0,
      unpushedCommits: 0,
      unmergedCommits: 0,
      defaultBranch: 'main',
      ...over
    })
    const pr = (over: Partial<CompletionPrLink> = {}): CompletionPrLink => ({
      url: 'https://github.com/o/r/pull/7',
      number: 7,
      title: 'Fix it',
      state: 'OPEN',
      isDraft: false,
      mergeable: 'MERGEABLE',
      checks: { total: 2, passed: 2, failed: 0, pending: 0 },
      source: 'linked',
      ...over
    })
    const links = (
      w: CompletionWorktreeLink | null,
      p: CompletionPrLink | null
    ): CompletionLinks[] => [{ taskId: 'p', worktree: w, pr: p }]
    const picked = (prefix: string, v: string) =>
      screen.getByTestId(`${prefix}-${v}`).getAttribute('aria-checked')
    const status = (testId: string) => screen.getByTestId(testId).textContent

    it('a clean worktree: removed by default; an open PR: kept by default', async () => {
      const { answer } = ask({ subtasks: [], links: links(wt(), pr()) })
      expect(picked('complete-worktree-choice-p', 'remove')).toBe('true')
      expect(picked('complete-pr-choice-p', 'keep')).toBe('true')
      expect(screen.getByTestId('complete-worktree-p').textContent).toContain('Worktreep')
      expect(status('complete-worktree-status-p')).toBe('Cleanfeat-x')
      expect(screen.getByTestId('complete-pr-p').textContent).toContain('#7')
      expect(status('complete-pr-status-p')).toBe('Open2')
      fireEvent.click(main())
      await expect(answer).resolves.toEqual({
        kind: 'complete',
        subtaskIds: [],
        unpin: false,
        linked: [{ taskId: 'p', removeWorktree: true, discardChanges: false, pr: 'keep' }],
        mergeStrategy: 'squash'
      })
    })

    it('a worktree that loses work: off, says what is lost; ticking it discards', async () => {
      const { answer } = ask({
        subtasks: [],
        links: links(
          wt({
            uncommitted: { staged: 1, unstaged: 0, untracked: 2, files: ['a.ts'] },
            unreachableCommits: 1
          }),
          null
        )
      })
      expect(picked('complete-worktree-choice-p', 'keep')).toBe('true')
      expect(status('complete-worktree-status-p')).toBe('Uncommitted workfeat-x')
      expect(screen.getByTestId('complete-worktree-loss-p').textContent).toMatch(
        /3 uncommitted files, 1 commit on no branch: kept unless you remove it/
      )
      fireEvent.click(screen.getByTestId('complete-worktree-choice-p-remove'))
      expect(screen.getByTestId('complete-worktree-loss-p').textContent).toMatch(
        /Removing it deletes 3 uncommitted/
      )
      fireEvent.click(main())
      await expect(answer).resolves.toMatchObject({
        linked: [{ taskId: 'p', removeWorktree: true, discardChanges: true, pr: 'keep' }]
      })
    })

    it('a folder named after its branch shows the name once', () => {
      ask({ subtasks: [], links: links(wt({ path: '/wt/feat-x' }), null) })
      expect(status('complete-worktree-status-p')).toBe('Clean')
    })

    it('a shared worktree cannot be removed; a draft PR says so', () => {
      ask({
        subtasks: [],
        links: links(
          wt({ shared: true }),
          pr({ isDraft: true, checks: { total: 0, passed: 0, failed: 0, pending: 0 } })
        )
      })
      expect(
        (screen.getByTestId('complete-worktree-choice-p-remove') as HTMLButtonElement).disabled
      ).toBe(true)
      expect(status('complete-worktree-status-p')).toBe('Used by another open taskfeat-x')
      expect(status('complete-pr-status-p')).toBe('DraftNo checks')
      expect((screen.getByTestId('complete-pr-choice-p-merge') as HTMLButtonElement).disabled).toBe(
        true
      )
    })

    it('merge is offered only for a mergeable PR', () => {
      ask({ subtasks: [], links: links(null, pr({ mergeable: 'CONFLICTING' })) })
      expect((screen.getByTestId('complete-pr-choice-p-merge') as HTMLButtonElement).disabled).toBe(
        true
      )
      expect((screen.getByTestId('complete-pr-choice-p-close') as HTMLButtonElement).disabled).toBe(
        false
      )
    })

    it('Merge picks a strategy; "Don\'t ask again" saves the choices', async () => {
      const setWorktreeBehavior = vi.fn()
      const setPrBehavior = vi.fn()
      const { answer } = ask({
        subtasks: [],
        links: links(wt(), pr()),
        setWorktreeBehavior,
        setPrBehavior
      })
      expect(screen.queryByTestId('complete-merge-strategy-p-rebase')).toBeNull()
      fireEvent.click(screen.getByTestId('complete-pr-choice-p-merge'))
      fireEvent.click(screen.getByTestId('complete-merge-strategy-p-rebase'))
      fireEvent.click(screen.getByTestId('complete-linked-remember'))
      fireEvent.click(main())
      await expect(answer).resolves.toMatchObject({
        linked: [{ taskId: 'p', removeWorktree: true, pr: 'merge' }],
        mergeStrategy: 'rebase'
      })
      expect(setWorktreeBehavior).toHaveBeenCalledWith('remove')
      expect(setPrBehavior).toHaveBeenCalledWith('merge')
    })

    it('still reading: shows it, touches nothing', async () => {
      const { answer } = ask({ subtasks: [], links: new Promise<CompletionLinks[]>(() => {}) })
      expect(screen.getByTestId('complete-linked-loading')).toBeTruthy()
      fireEvent.click(main())
      await expect(answer).resolves.toMatchObject({ linked: [] })
    })
  })
})
