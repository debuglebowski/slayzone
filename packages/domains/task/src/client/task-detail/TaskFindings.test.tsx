// @vitest-environment jsdom
/**
 * The findings card: one row per finding with its actions, a header only with two or
 * more, ✕ dismisses, Let agent decide hands them to the agent, Link to task links a PR.
 */
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, renderHook, screen, waitFor } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import type React from 'react'
import type { TaskFinding } from '@slayzone/task-contracts'

const dismiss = vi.fn()
const delegate = vi.fn()
const switchBack = vi.fn()
const moveToWorktree = vi.fn()
const resolve = vi.fn()
const listForTask = vi.fn()
const record = vi.fn()
let changed: { path: string; status: string }[] = []
// The hub's 'task-findings' feature (`useHubHasFeature`): an older hub has no findings.*.
let hubHasFindings: boolean | undefined = true
vi.mock('../useHubHasFeature', () => ({
  useHubHasFeature: (feature: string) => (feature === 'task-findings' ? hubHasFindings : true)
}))
const mutation = (fn: typeof dismiss) => ({
  mutationOptions: (opts: object = {}) => ({
    ...opts,
    mutationFn: async (input: unknown) => {
      fn(input)
      return { delivered: true, deliveryError: null }
    }
  })
})
vi.mock('../trpc', () => ({
  useTRPC: () => ({
    findings: {
      listForTask: {
        queryFilter: () => ({ queryKey: ['findings'] }),
        queryOptions: (input: unknown, opts: object = {}) => ({
          ...opts,
          queryKey: ['findings', input],
          queryFn: async () => {
            listForTask(input)
            return [pr(1)]
          }
        })
      },
      record: mutation(record),
      dismiss: mutation(dismiss),
      delegate: mutation(delegate),
      switchBack: mutation(switchBack),
      moveToWorktree: mutation(moveToWorktree),
      resolve: mutation(resolve),
      changedFiles: {
        queryOptions: (input: unknown) => ({
          queryKey: ['changed', input],
          queryFn: async () => changed
        })
      }
    }
  })
}))

const { TaskFindingsCard, TaskFindingsBadge, useTaskFindings } = await import('./TaskFindings')

const pr = (n: number, state: TaskFinding['state'] = 'open'): TaskFinding => ({
  id: `f${n}`,
  taskId: 't1',
  kind: 'pr',
  key: `https://github.com/acme/app/pull/${n}`,
  source: 'hook',
  state,
  createdAt: '',
  updatedAt: '',
  payload: {
    url: `https://github.com/acme/app/pull/${n}`,
    number: n,
    repo: 'acme/app',
    title: `PR ${n}`
  }
})

const onLinkWorktree = vi.fn(async () => {})
const onLinkIssue = vi.fn(async () => {})
const onOpenUrl = vi.fn()
const renderCard = (findings: TaskFinding[], onLinkPr = vi.fn(async () => {})) => {
  const onClose = vi.fn()
  render(
    <QueryClientProvider client={new QueryClient()}>
      <TaskFindingsCard
        taskId="t1"
        findings={findings}
        summary="x"
        onClose={onClose}
        onLinkPr={onLinkPr}
        onLinkWorktree={onLinkWorktree}
        onLinkIssue={onLinkIssue}
        onOpenUrl={onOpenUrl}
      />
    </QueryClientProvider>
  )
  return { onClose, onLinkPr }
}

afterEach(() => {
  cleanup()
  dismiss.mockReset()
  delegate.mockReset()
  switchBack.mockReset()
  moveToWorktree.mockReset()
  changed = []
})

const sw = (): TaskFinding => ({
  id: 'b1',
  taskId: 't1',
  kind: 'branch_switch',
  key: 'feat/x',
  source: 'hook',
  state: 'open',
  createdAt: '',
  updatedAt: '',
  payload: { branch: 'feat/x', from: 'main', folder: '/p' }
})

describe('a branch switch', () => {
  it('Switch back to main', async () => {
    renderCard([sw()])
    fireEvent.click(screen.getByText('Switch back to main'))
    await vi.waitFor(() => expect(switchBack).toHaveBeenCalledWith({ taskId: 't1', id: 'b1' }))
  })

  it('Move with a clean folder moves at once', async () => {
    renderCard([sw()])
    fireEvent.click(screen.getByText('Move to task worktree'))
    await vi.waitFor(() =>
      expect(moveToWorktree).toHaveBeenCalledWith({ taskId: 't1', id: 'b1', files: [] })
    )
  })

  it('Move with unsaved edits: the user ticks which go along', async () => {
    changed = [
      { path: 'a.ts', status: 'M' },
      { path: 'b.ts', status: '??' }
    ]
    renderCard([sw()])
    fireEvent.click(screen.getByText('Move to task worktree'))
    await screen.findByTestId('task-finding-move-picker')
    expect(screen.getByText('Move without them')).toBeTruthy()
    fireEvent.click(screen.getByText('b.ts'))
    fireEvent.click(screen.getByText('Move with 1 file'))
    await vi.waitFor(() =>
      expect(moveToWorktree).toHaveBeenCalledWith({ taskId: 't1', id: 'b1', files: ['b.ts'] })
    )
  })
})

describe('TaskFindingsCard', () => {
  it('one finding: just its row, no header', () => {
    renderCard([pr(1)])
    expect(screen.getAllByTestId('task-finding')).toHaveLength(1)
    expect(screen.queryByText(/not linked to this task/)).toBeNull()
  })

  it('two or more: a header that hands them all to the agent and closes', async () => {
    const { onClose } = renderCard([pr(1), pr(2)])
    expect(screen.getByText(/not linked to this task/)).toBeTruthy()
    // The header's Let agent decide is the first one on the card.
    fireEvent.click(screen.getAllByText('Let agent decide')[0])
    await vi.waitFor(() => expect(delegate).toHaveBeenCalledWith({ taskId: 't1' }))
    fireEvent.click(screen.getByLabelText('Close (the badge reopens it)'))
    expect(onClose).toHaveBeenCalled()
  })

  it('Link to task links the PR; ✕ dismisses; a row’s agent button hands just it', async () => {
    const { onLinkPr } = renderCard([pr(7)])
    fireEvent.click(screen.getByText('Link to task'))
    expect(onLinkPr).toHaveBeenCalledWith('https://github.com/acme/app/pull/7')
    fireEvent.click(screen.getByLabelText('Dismiss: never suggested again'))
    await vi.waitFor(() => expect(dismiss).toHaveBeenCalledWith({ taskId: 't1', ids: ['f7'] }))
    fireEvent.click(screen.getByText('Let agent decide'))
    await vi.waitFor(() => expect(delegate).toHaveBeenCalledWith({ taskId: 't1', ids: ['f7'] }))
  })

  it('a finding the agent is deciding shows so, without actions', () => {
    renderCard([pr(3, 'delegated')])
    expect(screen.getByText('Agent deciding…')).toBeTruthy()
    expect(screen.queryByText('Link to task')).toBeNull()
  })
})

describe('TaskFindingsBadge', () => {
  it('says what was found; nothing when nothing is', () => {
    const onToggle = vi.fn()
    const { rerender, container } = render(
      <TaskFindingsBadge summary="PR · 2 links" urgent={false} open={false} onToggle={onToggle} />
    )
    fireEvent.click(screen.getByTestId('task-header-findings'))
    expect(screen.getByText('PR · 2 links found')).toBeTruthy()
    expect(onToggle).toHaveBeenCalled()
    rerender(<TaskFindingsBadge summary="" urgent={false} open={false} onToggle={onToggle} />)
    expect(container.innerHTML).toBe('')
  })
})

describe('a worktree', () => {
  it('Use as task worktree links it with its parent branch', () => {
    renderCard([
      {
        id: 'w1',
        taskId: 't1',
        kind: 'worktree',
        key: '/wt/x',
        source: 'hook',
        state: 'open',
        createdAt: '',
        updatedAt: '',
        payload: { path: '/wt/x', branch: 'x', parent: 'main' }
      }
    ])
    fireEvent.click(screen.getByText('Use as task worktree'))
    expect(onLinkWorktree).toHaveBeenCalledWith('/wt/x', 'main')
  })
})

const link = (
  id: string,
  url: string,
  category: 'local' | 'issue' | 'pr' | 'other'
): TaskFinding => ({
  id,
  taskId: 't1',
  kind: 'url',
  key: url,
  source: 'hook',
  state: 'open',
  createdAt: '',
  updatedAt: '',
  payload: { url, category }
})

describe('links', () => {
  it('an issue: Link to task links it; Open opens it without resolving', () => {
    renderCard([link('u1', 'https://github.com/acme/app/issues/4', 'issue')])
    fireEvent.click(screen.getByText('Link to task'))
    expect(onLinkIssue).toHaveBeenCalledWith('https://github.com/acme/app/issues/4')
    fireEvent.click(screen.getByText('Open'))
    expect(onOpenUrl).toHaveBeenCalledWith('https://github.com/acme/app/issues/4')
    expect(resolve).not.toHaveBeenCalled()
  })

  it('a local server: Open in browser opens it and resolves it', async () => {
    renderCard([link('u2', 'http://localhost:5173', 'local')])
    fireEvent.click(screen.getByText('Open in browser'))
    expect(onOpenUrl).toHaveBeenCalledWith('http://localhost:5173')
    await vi.waitFor(() => expect(resolve).toHaveBeenCalledWith({ taskId: 't1', ids: ['u2'] }))
  })

  it('other links sit collapsed after everything else, and dismiss together', async () => {
    renderCard([
      link('o1', 'https://react.dev/a', 'other'),
      link('o2', 'https://react.dev/b', 'other'),
      pr(1)
    ])
    const rows = screen.getAllByTestId('task-finding')
    expect(rows.map((r) => r.dataset.kind)).toEqual(['pr'])
    fireEvent.click(screen.getByText('2 other links'))
    expect(screen.getAllByTestId('task-finding')).toHaveLength(3)
    fireEvent.click(screen.getByTitle('Dismiss all other links: never suggested again'))
    await vi.waitFor(() =>
      expect(dismiss).toHaveBeenCalledWith({ taskId: 't1', ids: ['o1', 'o2'] })
    )
  })
})

describe('the issue chip', () => {
  it('names the issue by number or key', async () => {
    const { issueLabel } = await import('./TaskIssueChip')
    expect(issueLabel('https://github.com/acme/app/issues/4')).toBe('#4')
    expect(issueLabel('https://linear.app/acme/issue/eng-12/fix')).toBe('ENG-12')
    expect(issueLabel('https://acme.atlassian.net/browse/PROJ-42')).toBe('PROJ-42')
    expect(issueLabel('https://tracker.dev/x')).toBe('Issue')
  })
})

const PR_PAYLOAD = { url: 'https://github.com/acme/app/pull/9', number: 9, repo: 'acme/app' }

describe('useTaskFindings on a hub without findings', () => {
  const wrapper = ({ children }: { children: React.ReactNode }) => (
    <QueryClientProvider client={new QueryClient()}>{children}</QueryClientProvider>
  )
  afterEach(() => {
    hubHasFindings = true
    listForTask.mockClear()
    record.mockClear()
  })

  it('a hub with findings: lists them and records one', async () => {
    const { result } = renderHook(() => useTaskFindings('t1', true), { wrapper })
    await waitFor(() => expect(result.current.findings).toHaveLength(1))
    result.current.record({ kind: 'pr', source: 'branch', payload: PR_PAYLOAD })
    await waitFor(() => expect(record).toHaveBeenCalledTimes(1))
  })

  it('an older hub: no findings.* call, no card', async () => {
    hubHasFindings = false
    const { result } = renderHook(() => useTaskFindings('t1', true), { wrapper })
    result.current.record({ kind: 'pr', source: 'branch', payload: PR_PAYLOAD })
    await new Promise((r) => setTimeout(r, 20))
    expect(listForTask).not.toHaveBeenCalled()
    expect(record).not.toHaveBeenCalled()
    expect(result.current.summary).toBe('')
  })

  it('while the hub has not answered: no call yet', async () => {
    hubHasFindings = undefined
    renderHook(() => useTaskFindings('t1', true), { wrapper })
    await new Promise((r) => setTimeout(r, 20))
    expect(listForTask).not.toHaveBeenCalled()
  })
})
