// @vitest-environment jsdom
// Pins the PR panel's Watch PR switch: off by default, shows the task's state, and
// flips it for that task.
import type React from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'

vi.mock('@slayzone/ui', () => ({
  Button: (props: React.ButtonHTMLAttributes<HTMLButtonElement>) => <button {...props} />,
  cn: (...c: unknown[]) => c.filter(Boolean).join(' '),
  IconTip: ({ label, children }: { label: string; children: React.ReactNode }) => (
    <span data-tip={label}>{children}</span>
  )
}))

let watchQuery: {
  data: { enabled: boolean } | undefined
  refetch: () => void
} = {
  data: undefined,
  refetch: vi.fn()
}
const queryInputs: unknown[] = []
const mutate = vi.fn()
// A current hub: it has Watch PR ('pr-watch'). PrViewHubFeatures.test.tsx covers an older one.
vi.mock('../useHubFeature', () => ({ useHubFeature: () => true }))
vi.mock('../trpc', () => ({
  useTRPC: () => ({
    worktrees: {
      getPrWatch: {
        queryOptions: (input: unknown) => {
          queryInputs.push(input)
          return {}
        }
      },
      setPrWatch: { mutationOptions: (opts: unknown) => opts }
    }
  })
}))
// The code reads the query hooks through the pane-aware wrappers: the same stubs.
vi.mock('@slayzone/transport/client/pane-queries', async () => {
  const stubbed = await import('@tanstack/react-query')
  return { useQuery: stubbed.useQuery }
})
vi.mock('@tanstack/react-query', () => ({
  useQuery: () => watchQuery,
  useMutation: () => ({ mutate, isPending: false })
}))

const { WatchPrToggle } = await import('./WatchPrToggle')

beforeEach(() => {
  mutate.mockReset()
  queryInputs.length = 0
})
afterEach(cleanup)

describe('WatchPrToggle', () => {
  it("reads the task's switch and shows it off by default", () => {
    watchQuery = { data: undefined, refetch: vi.fn() }
    render(<WatchPrToggle taskId="t1" />)
    expect(queryInputs).toEqual([{ taskId: 't1' }])
    const button = screen.getByTestId('pr-watch-toggle')
    expect(button.getAttribute('aria-pressed')).toBe('false')
    fireEvent.click(button)
    expect(mutate).toHaveBeenCalledWith({ taskId: 't1', enabled: true })
  })

  it('switches a watching task off', () => {
    watchQuery = { data: { enabled: true }, refetch: vi.fn() }
    render(<WatchPrToggle taskId="t1" />)
    const button = screen.getByTestId('pr-watch-toggle')
    expect(button.getAttribute('aria-pressed')).toBe('true')
    expect(button.parentElement?.getAttribute('data-tip')).toMatch(/watching/i)
    fireEvent.click(button)
    expect(mutate).toHaveBeenCalledWith({ taskId: 't1', enabled: false })
  })
})
