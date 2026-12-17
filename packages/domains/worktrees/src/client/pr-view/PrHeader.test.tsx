// @vitest-environment jsdom
// Pins the PR header's actions: an Auto merge switch beside the merge button, a draft
// offering "Ready for review" instead of merging, GitHub and review inside the ⋯ menu,
// and app tooltips on the controls.
import type React from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  cleanup,
  fireEvent,
  render as rtlRender,
  screen,
  type RenderOptions
} from '@testing-library/react'
import { TooltipProvider } from '@slayzone/ui'
import type { GhPrDetail, GhPullRequest } from '../../shared/types'
import type { PrViewActions } from './usePrView'

const render = (ui: React.ReactElement, options?: RenderOptions) =>
  rtlRender(ui, { wrapper: TooltipProvider, ...options })

vi.stubGlobal(
  'ResizeObserver',
  class {
    observe() {}
    unobserve() {}
    disconnect() {}
  }
)

const openExternal = vi.fn()
// A current hub: it has Watch PR ('pr-watch'). PrViewHubFeatures.test.tsx covers an older one.
vi.mock('../useHubFeature', () => ({ useHubFeature: () => true }))
vi.mock('../trpc', () => ({
  useTRPC: () => ({
    app: { shell: { openExternal: { mutationOptions: () => ({ kind: 'openExternal' }) } } },
    worktrees: {
      getPrWatch: { queryOptions: () => ({}) },
      setPrWatch: { mutationOptions: () => ({ kind: 'setPrWatch' }) }
    }
  })
}))
// The code reads the query hooks through the pane-aware wrappers: the same stubs.
vi.mock('@slayzone/transport/client/pane-queries', async () => {
  const stubbed = await import('@tanstack/react-query')
  return { useQuery: stubbed.useQuery }
})
vi.mock('@tanstack/react-query', () => ({
  useQuery: () => ({ data: { enabled: false }, refetch: vi.fn() }),
  useMutation: (opts: { kind?: string }) => ({
    mutate: opts.kind === 'openExternal' ? openExternal : vi.fn(),
    isPending: false
  })
}))

const { PrHeader } = await import('./PrHeader')

afterEach(() => {
  cleanup()
  openExternal.mockReset()
})

const pr = (over: Partial<GhPullRequest> = {}): GhPullRequest =>
  ({
    number: 194,
    title: 'Bogus',
    url: 'https://github.com/o/r/pull/194',
    state: 'OPEN',
    isDraft: false,
    author: 'kalle',
    headRefName: 'feat',
    baseRefName: 'main',
    createdAt: '2026-12-01T00:00:00Z',
    ...over
  }) as GhPullRequest

const detail = (over: Partial<GhPrDetail> = {}): GhPrDetail =>
  ({
    number: 194,
    url: 'https://github.com/o/r/pull/194',
    state: 'OPEN',
    isDraft: false,
    mergeable: 'MERGEABLE',
    mergeStateStatus: 'BLOCKED',
    reviewDecision: 'REVIEW_REQUIRED',
    checks: [],
    commits: [],
    changedFiles: 0,
    additions: 1,
    deletions: 0,
    autoMerge: null,
    author: 'kalle',
    viewerLogin: 'kalle',
    headRefName: 'feat',
    baseRefName: 'main',
    ...over
  }) as GhPrDetail

const actions = () =>
  ({
    refresh: vi.fn(),
    review: vi.fn(),
    merge: vi.fn(),
    setAutoMerge: vi.fn(),
    markReady: vi.fn()
  }) as unknown as PrViewActions & { markReady: ReturnType<typeof vi.fn> }

const header = (d: GhPrDetail, a = actions(), p: GhPullRequest = pr({ isDraft: d.isDraft })) => {
  render(
    <PrHeader
      pr={p}
      detail={d}
      tab="overview"
      onTab={() => {}}
      unresolved={0}
      foldControl={null}
      actions={a}
      pending={{ merge: false, review: false, autoMerge: false, markReady: false }}
      taskId="t1"
    />
  )
  return a
}

const openMore = () =>
  fireEvent.pointerDown(screen.getByRole('button', { name: 'PR actions' }), {
    button: 0,
    ctrlKey: false
  })

describe('PrHeader actions', () => {
  it('an open PR: an Auto merge switch beside the merge button', () => {
    const a = header(detail())
    const sw = screen.getByRole('switch', { name: 'Auto merge' })
    expect(sw.getAttribute('aria-checked')).toBe('false')
    fireEvent.click(sw)
    expect(a.setAutoMerge).toHaveBeenCalledWith(true, 'squash')
    expect(screen.getByRole('button', { name: /Squash and merge/ })).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Merge options' })).toBeTruthy()
    expect(screen.queryByRole('button', { name: /Merge when ready/ })).toBeNull()
    expect(screen.queryByRole('button', { name: 'Ready for review' })).toBeNull()
  })

  it('the switch shows auto-merge on and turns it off', () => {
    const a = header(detail({ autoMerge: { method: 'rebase' } as GhPrDetail['autoMerge'] }))
    const sw = screen.getByRole('switch', { name: 'Auto merge' })
    expect(sw.getAttribute('aria-checked')).toBe('true')
    fireEvent.click(sw)
    expect(a.setAutoMerge).toHaveBeenCalledWith(false, 'rebase')
  })

  it('a draft offers Ready for review, no merging', () => {
    const a = header(detail({ isDraft: true }))
    fireEvent.click(screen.getByRole('button', { name: 'Ready for review' }))
    expect(a.markReady).toHaveBeenCalled()
    expect(screen.queryByRole('switch', { name: 'Auto merge' })).toBeNull()
    expect(screen.queryByRole('button', { name: 'Merge options' })).toBeNull()
    expect(screen.queryByRole('button', { name: /merge/i })).toBeNull()
  })

  it('GitHub and review live in the ⋯ menu, not as header buttons', () => {
    header(detail())
    expect(screen.queryByRole('button', { name: 'Open in GitHub' })).toBeNull()
    expect(screen.queryByRole('button', { name: 'Submit review' })).toBeNull()
    openMore()
    fireEvent.click(screen.getByRole('menuitem', { name: 'Open in GitHub' }))
    expect(openExternal).toHaveBeenCalledWith({ url: 'https://github.com/o/r/pull/194' })
    openMore()
    fireEvent.click(screen.getByRole('menuitem', { name: /Submit review/ }))
    expect(screen.getByPlaceholderText('Leave a comment')).toBeTruthy()
  })

  it('every ⋯ item leads with an icon (the menu grid aligns labels by it)', () => {
    header(detail(), actions(), pr())
    openMore()
    const items = screen.getAllByRole('menuitem')
    expect(items.length).toBeGreaterThan(5)
    for (const item of items) expect(item.firstElementChild?.tagName.toLowerCase()).toBe('svg')
  })

  it('⋯ is the rightmost header control', () => {
    for (const d of [detail(), detail({ isDraft: true })]) {
      header(d)
      const more = screen.getByRole('button', { name: 'PR actions' })
      const row = screen.getByTestId('pr-watch-toggle').closest('.flex.shrink-0') as HTMLElement
      expect(row.lastElementChild?.contains(more)).toBe(true)
      cleanup()
    }
  })

  it('controls carry app tooltips', async () => {
    header(detail())
    for (const name of ['PR actions', 'Merge options']) {
      fireEvent.focus(screen.getByRole('button', { name }))
      expect((await screen.findByRole('tooltip')).textContent).toContain(name)
      fireEvent.blur(screen.getByRole('button', { name }))
    }
    fireEvent.focus(screen.getByTestId('pr-watch-toggle'))
    expect((await screen.findByRole('tooltip')).textContent).toMatch(/agent/)
  })
})
