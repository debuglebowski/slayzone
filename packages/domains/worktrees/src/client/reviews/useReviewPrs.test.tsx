// @vitest-environment jsdom
/**
 * The review inbox across hubs: every hub asked (or the ones named), their PRs merged
 * once each, a hub too old or failing named without blocking the others.
 */
import { afterEach, expect, it, vi } from 'vitest'
import { act, cleanup, renderHook, waitFor } from '@testing-library/react'
import { createTrpcTest } from '@slayzone/transport/testing'
import type { ReviewPr, ReviewPrsResult } from '../../shared/review-prs'

const fed = vi.hoisted(() => ({
  value: null as null | {
    hubs: { id: string; url: string; label: string }[]
    defaultHubId: string
    resolve: (hubId: string) => { ws: { client: unknown } } | null
  }
}))
vi.mock('@slayzone/transport/client', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@slayzone/transport/client')>()),
  useFederationOrNull: () => fed.value
}))

// The candidate tasks' worktree paths (read from their computers in the app).
const paths = vi.hoisted(() => ({ value: new Map<string, string>() }))
vi.mock('@slayzone/task/client/useTaskPath', () => ({
  useTaskWorktreePaths: () => paths.value
}))

const { useReviewPrs } = await import('./useReviewPrs')

afterEach(() => {
  cleanup()
  fed.value = null
})

const pr = (n: number, over: Partial<ReviewPr> = {}): ReviewPr => ({
  url: `https://github.com/acme/web/pull/${n}`,
  number: n,
  title: `PR ${n}`,
  body: '',
  repository: 'acme/web',
  author: 'dana',
  isDraft: false,
  state: 'OPEN',
  mergedAt: null,
  updatedAt: '2026-12-01T00:00:00Z',
  headRefName: `feat/${n}`,
  baseRefName: 'main',
  isCrossRepository: false,
  additions: 1,
  deletions: 0,
  changedFiles: 1,
  reviewDecision: null,
  checks: { state: 'SUCCESS', failing: [], total: 1 },
  mergeQueuePosition: null,
  reviews: [],
  reviewRequests: [],
  viewerIsAuthor: false,
  requestedOfMe: 'direct',
  ...over
})

const answer = (viewer: string, computer: string, prs: ReviewPr[]): ReviewPrsResult => ({
  prs,
  viewer,
  syncedAt: '2026-12-01T10:00:00Z',
  computer: { id: computer, name: computer }
})

type Procedures = Record<string, (input: unknown) => unknown>
const REVIEWS = { features: ['reviews'] }
const OLD = { features: [] }
const links: Procedures = { 'reviews.projectRepos': () => [], 'reviews.taskLinks': () => [] }

let lastQueryClient: ReturnType<typeof createTrpcTest>['queryClient'] | null = null

/** The default hub (`local`, this component's) and a remote one. */
function twoHubs(local: Procedures, remote: Procedures) {
  const here = createTrpcTest({ procedures: { ...links, ...local } })
  lastQueryClient = here.queryClient
  const there = createTrpcTest({ procedures: { ...links, ...remote } })
  fed.value = {
    hubs: [
      { id: 'local', url: 'ws://local', label: 'Local' },
      { id: 'remote', url: 'wss://remote', label: 'Remote' }
    ],
    defaultHubId: 'local',
    resolve: (hubId) => (hubId === 'remote' ? { ws: { client: there.trpcClient } } : null)
  }
  return here.wrapper
}

it("a hub too old is named; the other hub's PRs show", async () => {
  const wrapper = twoHubs(
    { 'hub.describe': () => REVIEWS, 'reviews.list': () => answer('me', 'mac', [pr(1)]) },
    { 'hub.describe': () => OLD }
  )
  const { result } = renderHook(() => useReviewPrs(), { wrapper })
  await waitFor(() => expect(result.current.rows).toHaveLength(1))
  expect(result.current.unsupported).toBe(false)
  expect(result.current.tooOld).toEqual(['remote'])
  expect(result.current.rows[0]?.source).toEqual({ hubId: 'local', viewer: 'me' })
})

it('only the named hubs are asked: all of them too old → unsupported', async () => {
  let localReads = 0
  const wrapper = twoHubs(
    {
      'hub.describe': () => REVIEWS,
      'reviews.list': () => {
        localReads += 1
        return answer('me', 'mac', [pr(1)])
      }
    },
    { 'hub.describe': () => OLD }
  )
  const { result } = renderHook(() => useReviewPrs({ hubIds: ['remote'] }), { wrapper })
  await waitFor(() => expect(result.current.unsupported).toBe(true))
  expect(result.current.rows).toEqual([])
  expect(localReads).toBe(0)
})

it("every hub's PRs, each once (the default hub's answer first), with who sees it", async () => {
  const wrapper = twoHubs(
    {
      'hub.describe': () => REVIEWS,
      'reviews.list': () => answer('me', 'mac', [pr(1), pr(2)])
    },
    {
      'hub.describe': () => REVIEWS,
      'reviews.list': () =>
        answer('me-at-work', 'work-pc', [pr(2, { title: 'seen at work' }), pr(3)])
    }
  )
  const { result } = renderHook(() => useReviewPrs(), { wrapper })
  await waitFor(() => expect(result.current.rows).toHaveLength(3))
  const byNumber = new Map(result.current.rows.map((r) => [r.pr.number, r]))
  expect(byNumber.get(2)?.pr.title).toBe('PR 2')
  expect(byNumber.get(2)?.source?.viewer).toBe('me')
  expect(byNumber.get(3)?.source).toEqual({ hubId: 'remote', viewer: 'me-at-work' })
  expect(result.current.computerName).toBe('mac, work-pc')
  expect(result.current.answeredHubIds).toEqual(['local', 'remote'])
})

it('a failing hub is named; every hub failing is the error', async () => {
  const wrapper = twoHubs(
    {
      'hub.describe': () => REVIEWS,
      'reviews.list': () => answer('me', 'mac', [pr(1)])
    },
    {
      'hub.describe': () => REVIEWS,
      'reviews.list': () => {
        throw new Error('Connect a computer to this hub')
      }
    }
  )
  const { result } = renderHook(() => useReviewPrs(), { wrapper })
  await waitFor(() => expect(result.current.hubErrors).toHaveLength(1), { timeout: 8_000 })
  expect(result.current.hubErrors[0]).toMatchObject({ hubId: 'remote' })
  expect(result.current.error).toBeNull()
  expect(result.current.rows).toHaveLength(1)

  cleanup()
  const failing = twoHubs(
    { 'hub.describe': () => OLD },
    {
      'hub.describe': () => REVIEWS,
      'reviews.list': () => {
        throw new Error('Connect a computer to this hub')
      }
    }
  )
  const all = renderHook(() => useReviewPrs(), { wrapper: failing })
  await waitFor(() => expect(all.result.current.error).toMatch(/Connect a computer/), {
    timeout: 8_000
  })
  expect(all.result.current.loading).toBe(false)
}, 20_000)

it('refresh asks every hub past its cache', async () => {
  const forced: string[] = []
  const list = (hub: string) => (input: unknown) => {
    if ((input as { force?: boolean } | undefined)?.force) forced.push(hub)
    return answer('me', hub, [])
  }
  const wrapper = twoHubs(
    { 'hub.describe': () => REVIEWS, 'reviews.list': list('local') },
    { 'hub.describe': () => REVIEWS, 'reviews.list': list('remote') }
  )
  const { result } = renderHook(() => useReviewPrs(), { wrapper })
  await waitFor(() => expect(result.current.syncedAt).not.toBeNull())
  await act(() => result.current.refresh())
  expect(forced.sort()).toEqual(['local', 'remote'])
})

// A task's worktree branch is read with `git worktree list` (`detectWorktrees`) only
// when the answer could match differently — a branch PR of its repo came or went, a
// worktree path changed — not every 2 min.
it('a worktree probe is not polled; a new branch PR of its repo reads it again', async () => {
  let prs = [pr(1)]
  let probes = 0
  const wrapper = twoHubs(
    {
      'hub.describe': () => REVIEWS,
      'reviews.list': () => answer('me', 'mac', prs),
      'reviews.projectRepos': () => [{ projectId: 'web', repo: 'acme/web' }],
      'reviews.taskLinks': () => [
        {
          taskId: 't1',
          projectId: 'web',
          title: 'task one',
          status: 'in_progress',
          prUrl: null,
          hasWorktree: true,
          hasBaseDir: false,
          computerId: null,
          worktreeComputerId: null
        }
      ],
      'worktrees.detectWorktrees': () => {
        probes += 1
        return [{ path: '/wt/1', branch: 'feat/1', isMain: false }]
      }
    },
    { 'hub.describe': () => OLD }
  )
  paths.value = new Map([['t1', '/wt/1']])
  const { result } = renderHook(() => useReviewPrs(), { wrapper })
  await waitFor(() => expect(result.current.rows[0]?.task?.taskId).toBe('t1'))
  expect(probes).toBe(1)
  const probeQueries = lastQueryClient!
    .getQueryCache()
    .findAll({ queryKey: ['reviews', 'worktrees'] })
  expect(probeQueries).toHaveLength(1)
  expect(probeQueries[0].observers.map((o) => o.options.refetchInterval ?? false)).toEqual([false])
  // The same PRs again: no new probe.
  await act(() => result.current.refresh())
  expect(probes).toBe(1)
  // A new branch PR in the repo: probed again, the match kept meanwhile.
  prs = [pr(1), pr(2)]
  await act(() => result.current.refresh())
  await waitFor(() => expect(probes).toBe(2))
  expect(result.current.rows.find((r) => r.pr.number === 1)?.task?.taskId).toBe('t1')
})
