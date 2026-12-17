// @vitest-environment jsdom
// An app newer than its hub: the PR panel's reads and actions ('pr-detail') and Watch PR
// ('pr-watch') are procedures an older hub lacks. On such a hub the panel calls none of
// them: it shows the PR it already knows with a link to GitHub and asks to update the
// hub, and Watch PR is not offered.
import type React from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import type { GhPullRequest } from '../../shared/types'

const features: Record<string, boolean | undefined> = {}
vi.mock('../useHubFeature', () => ({
  useHubFeature: (feature: string) => features[feature]
}))

// The full panel, stubbed: it is what makes the 'pr-detail' calls (usePrView).
const panelRendered = vi.fn()
vi.mock('./PrViewPanel', () => ({
  PrViewPanel: () => {
    panelRendered()
    return <div data-testid="pr-view-panel" />
  }
}))

const watchReads: unknown[] = []
vi.mock('../trpc', () => ({
  useTRPC: () => ({
    worktrees: {
      getPrWatch: {
        queryOptions: (input: unknown) => {
          watchReads.push(input)
          return {}
        }
      },
      setPrWatch: { mutationOptions: (opts: unknown) => opts }
    },
    app: { shell: { openExternal: { mutationOptions: () => ({ kind: 'openExternal' }) } } }
  })
}))
const openExternal = vi.fn()
// The code reads the query hooks through the pane-aware wrappers: the same stubs.
vi.mock('@slayzone/transport/client/pane-queries', async () => {
  const stubbed = await import('@tanstack/react-query')
  return { useQuery: stubbed.useQuery }
})
vi.mock('@tanstack/react-query', () => ({
  useQuery: () => ({ data: undefined, refetch: vi.fn() }),
  useMutation: (opts: { kind?: string }) => ({
    mutate: opts?.kind === 'openExternal' ? openExternal : vi.fn(),
    isPending: false
  })
}))
vi.mock('@slayzone/ui', () => ({
  Button: (props: React.ButtonHTMLAttributes<HTMLButtonElement>) => <button {...props} />,
  cn: (...c: unknown[]) => c.filter(Boolean).join(' '),
  IconTip: ({ children }: { children: React.ReactNode }) => <>{children}</>
}))

const { PrView } = await import('./PrView')
const { WatchPrToggle } = await import('./WatchPrToggle')

const pr: GhPullRequest = {
  number: 42,
  title: 'Add thing',
  body: '',
  url: 'https://github.com/o/r/pull/42',
  state: 'OPEN',
  headRefName: 'feature',
  baseRefName: 'main',
  isCrossRepository: false,
  isDraft: false,
  author: 'alice',
  createdAt: '2026-12-01T08:00:00Z',
  reviewDecision: '',
  statusCheckRollup: ''
}
const view = () => (
  <PrView pr={pr} projectPath="/repo" visible onRefreshPr={async () => undefined} taskId="t1" />
)

beforeEach(() => {
  for (const k of Object.keys(features)) delete features[k]
  panelRendered.mockReset()
  openExternal.mockReset()
  watchReads.length = 0
})
afterEach(cleanup)

describe('PR panel on a hub without pr-detail', () => {
  it('makes no panel read: shows the PR it knows and asks to update the hub', () => {
    features['pr-detail'] = false
    render(view())
    expect(panelRendered).not.toHaveBeenCalled()
    expect(screen.getByTestId('pr-view-hub-update').textContent).toMatch(/update the hub/i)
    expect(screen.getByText(/Add thing/)).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: /open on github/i }))
    expect(openExternal).toHaveBeenCalledWith({ url: pr.url })
  })

  it('waits for the hub to answer before reading anything', () => {
    render(view())
    expect(panelRendered).not.toHaveBeenCalled()
    expect(screen.queryByTestId('pr-view-hub-update')).toBeNull()
  })

  it('a current hub gets the full panel', () => {
    features['pr-detail'] = true
    render(view())
    expect(panelRendered).toHaveBeenCalled()
    expect(screen.getByTestId('pr-view-panel')).toBeTruthy()
  })
})

describe('Watch PR on a hub without pr-watch', () => {
  it('is not offered, and its switch is not read', () => {
    features['pr-watch'] = false
    const { container } = render(<WatchPrToggle taskId="t1" />)
    expect(container.innerHTML).toBe('')
    expect(watchReads).toEqual([])
  })

  it('is offered on a current hub', () => {
    features['pr-watch'] = true
    render(<WatchPrToggle taskId="t1" />)
    expect(screen.getByTestId('pr-watch-toggle')).toBeTruthy()
    expect(watchReads).toEqual([{ taskId: 't1' }])
  })
})
