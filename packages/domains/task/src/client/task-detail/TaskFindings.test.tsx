// @vitest-environment jsdom
/**
 * The findings card: one row per finding with its actions, a header only with two or
 * more, ✕ dismisses, Let agent decide hands them to the agent, Link to task links a PR.
 */
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import type { TaskFinding } from '@slayzone/task-contracts'

const dismiss = vi.fn()
const delegate = vi.fn()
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
      listForTask: { queryFilter: () => ({ queryKey: ['findings'] }) },
      dismiss: mutation(dismiss),
      delegate: mutation(delegate)
    }
  })
}))

const { TaskFindingsCard, TaskFindingsBadge } = await import('./TaskFindings')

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
      />
    </QueryClientProvider>
  )
  return { onClose, onLinkPr }
}

afterEach(() => {
  cleanup()
  dismiss.mockReset()
  delegate.mockReset()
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
