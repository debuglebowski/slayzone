/**
 * The review inbox's GitHub search: parsing gh's GraphQL answer into `ReviewPr`s
 * (fixture shaped like a recorded `gh api graphql` answer of REVIEW_PRS_QUERY), the
 * searches it sends, and the 60 s per-computer cache.
 */
import { afterEach, describe, expect, it, vi } from 'vitest'
import fixture from './__fixtures__/review-prs-search.json'
import { sectionOf } from '../shared/review-prs'
import { setGhAccountRoute, type GhAccountRoute } from './gh-cli'
import { clearGhHealth } from './gh-health'
import {
  REVIEW_PRS_CACHE_MS,
  REVIEW_PRS_QUERY,
  clearReviewPrsCache,
  parseReviewSearch,
  reviewSearchArgs,
  reviewSearchQueries,
  searchReviewPrs
} from './review-prs-gh'

const NOW = new Date(2026, 11, 6, 12, 0, 0)
const byNumber = (n: number) => {
  const pr = parseReviewSearch(fixture).prs.find((p) => p.number === n)
  if (!pr) throw new Error(`no #${n}`)
  return pr
}

describe('parseReviewSearch', () => {
  it('reads the viewer and every PR once, skipping empty nodes', () => {
    const { viewer, prs } = parseReviewSearch(fixture)
    expect(viewer).toBe('me-dev')
    expect(prs.map((p) => p.number)).toEqual([
      3399, 3398, 53, 192, 193, 194, 195, 196, 12, 190, 189
    ])
    expect(new Set(prs.map((p) => p.url)).size).toBe(prs.length)
  })

  it('maps the fields', () => {
    expect(byNumber(3399)).toEqual({
      url: 'https://github.com/acme/api/pull/3399',
      number: 3399,
      title: 'Sign invite links with a per-invite token',
      body: '## Why\nInvite links were signed with the session secret.',
      repository: 'acme/api',
      author: 'philip',
      isDraft: false,
      state: 'OPEN',
      mergedAt: null,
      updatedAt: '2026-12-06T09:00:00Z',
      headRefName: 'feat/x',
      baseRefName: 'main',
      isCrossRepository: false,
      additions: 10,
      deletions: 2,
      changedFiles: 3,
      reviewDecision: 'REVIEW_REQUIRED',
      checks: { state: 'SUCCESS', failing: [], total: 2 },
      mergeQueuePosition: null,
      reviews: [],
      reviewRequests: [
        { kind: 'user', login: 'me-dev', name: 'me-dev' },
        { kind: 'user', login: 'philip2', name: 'philip2' }
      ],
      viewerIsAuthor: false,
      requestedOfMe: 'direct'
    })
  })

  it('a review asked of my team is a team request, carrying the team', () => {
    const pr = byNumber(3398)
    expect(pr.requestedOfMe).toBe('team')
    expect(pr.reviewRequests).toEqual([{ kind: 'team', login: 'acme/platform', name: 'Platform' }])
  })

  it('no latest request named: direct when I am among the requested users', () => {
    expect(byNumber(53).requestedOfMe).toBe('direct')
  })

  it('my own PRs are never asked of me', () => {
    for (const n of [192, 193, 194, 195, 196, 12, 190]) expect(byNumber(n).requestedOfMe).toBeNull()
  })

  it('rolls checks up, naming failing check runs and statuses', () => {
    expect(byNumber(3398).checks).toEqual({
      state: 'FAILURE',
      failing: ['🧪 Integration Tests', 'ci/legacy'],
      total: 3
    })
    expect(byNumber(196).checks).toEqual({ state: 'PENDING', failing: [], total: 2 })
    expect(byNumber(53).checks).toEqual({ state: null, failing: [], total: 0 })
  })

  it('latest reviews, merge queue place, fork flag', () => {
    expect(byNumber(192).reviews).toEqual([
      { login: 'philip', state: 'CHANGES_REQUESTED', submittedAt: '2026-12-05T12:00:00Z' },
      { login: 'anna', state: 'APPROVED', submittedAt: '2026-12-05T11:00:00Z' }
    ])
    expect(byNumber(194).mergeQueuePosition).toBe(2)
    expect(byNumber(12).isCrossRepository).toBe(true)
  })

  it('sorts the fixture into every section', () => {
    const sections = Object.fromEntries(
      parseReviewSearch(fixture).prs.map((p) => [p.number, sectionOf(p, NOW)])
    )
    expect(sections).toEqual({
      3399: 'needs',
      3398: 'needs',
      53: 'needs',
      192: 'ret',
      193: 'ready',
      194: 'merging',
      195: 'drafts',
      196: 'wait',
      12: 'wait',
      190: 'merging',
      189: null
    })
  })

  it('a PR found by two searches keeps "asked of me"', () => {
    const node = fixture.data.needs.nodes[0]
    const { prs } = parseReviewSearch({
      data: {
        viewer: { login: 'me-dev' },
        needs: { nodes: [] },
        mine: { nodes: [node] },
        merged: { nodes: [] }
      }
    })
    expect(prs[0].requestedOfMe).toBeNull()
    const both = parseReviewSearch({
      data: { viewer: { login: 'me-dev' }, needs: { nodes: [node] }, mine: { nodes: [node] } }
    })
    expect(both.prs).toHaveLength(1)
    expect(both.prs[0].requestedOfMe).toBe('direct')
  })

  it("no data: throws with GitHub's errors", () => {
    expect(() => parseReviewSearch({ errors: [{ message: 'Bad credentials' }] })).toThrow(
      'GitHub search failed: Bad credentials'
    )
  })
})

describe('the searches', () => {
  it('asks needs (team requests too), mine, and merged since a day back (UTC)', () => {
    const q = reviewSearchQueries({ onlyDirect: false, now: new Date('2026-12-06T01:00:00Z') })
    expect(q).toEqual({
      needs: 'is:pr is:open review-requested:@me archived:false',
      mine: 'is:pr is:open author:@me archived:false',
      merged: 'is:pr author:@me is:merged merged:>=2026-12-05'
    })
    expect(reviewSearchQueries({ onlyDirect: true, now: NOW }).needs).toBe(
      'is:pr is:open user-review-requested:@me archived:false'
    )
  })

  it('is one `gh api graphql` call with the three searches as variables', () => {
    const args = reviewSearchArgs({ needs: 'N', mine: 'M', merged: 'G' })
    expect(args.slice(0, 2)).toEqual(['api', 'graphql'])
    expect(args).toContain(`query=${REVIEW_PRS_QUERY}`)
    expect(args).toEqual(expect.arrayContaining(['needs=N', 'mine=M', 'merged=G']))
  })
})

describe('searchReviewPrs', () => {
  afterEach(() => {
    setGhAccountRoute(null)
    clearReviewPrsCache()
    clearGhHealth()
  })

  type Candidates = Awaited<ReturnType<GhAccountRoute['candidates']>>
  const comet = { id: 'c1', name: 'golden-comet', isDefault: true, state: 'ok' as const }
  function route(
    answer: (computerId: string) => { status: number | null; stdout: string; stderr: string },
    candidates: () => Candidates = () => [comet]
  ) {
    const exec = vi.fn(async (computerId: string) => answer(computerId))
    const r: GhAccountRoute = { candidates: async () => candidates(), exec }
    setGhAccountRoute(r)
    return exec
  }
  const ok = () => ({ status: 0, stdout: JSON.stringify(fixture), stderr: '' })

  it('answers with the PRs, the viewer, when, and which computer', async () => {
    const exec = route(ok)
    let t = Date.parse('2026-12-06T11:00:00Z')
    const res = await searchReviewPrs({ now: () => t })
    expect(res.viewer).toBe('me-dev')
    expect(res.prs).toHaveLength(11)
    expect(res.computer).toEqual({ id: 'c1', name: 'golden-comet', fallbackFrom: null })
    expect(res.syncedAt).toBe('2026-12-06T11:00:00.000Z')
    // A poll is a background read: refused at once while that gh is known signed out.
    expect(exec).toHaveBeenCalledWith('c1', expect.arrayContaining(['api', 'graphql']), {
      timeout: 30_000,
      background: true
    })

    // Cached for 60 s per computer (and filter); `force` asks anew.
    t += REVIEW_PRS_CACHE_MS - 1
    expect((await searchReviewPrs({ now: () => t })).syncedAt).toBe(res.syncedAt)
    expect(exec).toHaveBeenCalledTimes(1)
    await searchReviewPrs({ now: () => t, onlyDirect: true })
    expect(exec).toHaveBeenCalledTimes(2)
    await searchReviewPrs({ now: () => t, force: true })
    expect(exec).toHaveBeenCalledTimes(3)
    expect(exec).toHaveBeenLastCalledWith('c1', expect.anything(), {
      timeout: 30_000,
      background: false
    })
    t += REVIEW_PRS_CACHE_MS
    await searchReviewPrs({ now: () => t })
    expect(exec).toHaveBeenCalledTimes(4)
  })

  it('concurrent askers share one gh call', async () => {
    const exec = route(ok)
    await Promise.all([searchReviewPrs(), searchReviewPrs(), searchReviewPrs()])
    expect(exec).toHaveBeenCalledTimes(1)
  })

  it('no computer connected: "connect a computer"', async () => {
    await expect(searchReviewPrs()).rejects.toThrow(/Connect a computer/)
  })

  it('gh failed: its stderr, named by computer; partial data is used', async () => {
    route(() => ({ status: 1, stdout: '', stderr: 'gh: rate limited' }))
    await expect(searchReviewPrs()).rejects.toThrow(
      'gh api graphql failed on golden-comet: gh: rate limited'
    )
    clearReviewPrsCache()
    route(() => ({
      status: 1,
      stdout: JSON.stringify({ ...fixture, errors: [{ message: 'merged: timeout' }] }),
      stderr: 'gh: merged: timeout'
    }))
    expect((await searchReviewPrs()).prs).toHaveLength(11)
  })

  const mac = { id: 'mac', name: 'mac', isDefault: false, state: 'ok' as const }

  it('the default computer predates gh.account: another one answers, and says which it passed over', async () => {
    const exec = route(ok, () => [{ ...comet, state: 'needs-update' }, mac])
    const res = await searchReviewPrs()
    expect(exec).toHaveBeenCalledTimes(1)
    expect(exec.mock.calls[0]![0]).toBe('mac')
    expect(res.computer).toEqual({
      id: 'mac',
      name: 'mac',
      fallbackFrom: { name: 'golden-comet', reason: 'needs-update' }
    })
  })

  it('learned on the first call (the default could not answer): asks the next one at once', async () => {
    let lacking = false
    const exec = route(
      (id) => {
        if (id === 'c1') {
          lacking = true
          throw new Error('older than this hub and cannot do this yet (gh.account)')
        }
        return ok()
      },
      () => [{ ...comet, state: lacking ? 'needs-update' : 'ok' }, mac]
    )
    const res = await searchReviewPrs()
    expect(exec.mock.calls.map((c) => c[0])).toEqual(['c1', 'mac'])
    expect(res.computer.id).toBe('mac')
  })

  it("the user's choice is asked, never passed over", async () => {
    const exec = route(ok, () => [comet, mac])
    const res = await searchReviewPrs({ chosenComputerId: 'mac' })
    expect(exec.mock.calls[0]![0]).toBe('mac')
    expect(res.computer.fallbackFrom).toBeNull()
  })

  it('gh not signed in: the typed refusal, then not asked again until a re-check is due', async () => {
    const exec = route(() => ({ status: 4, stdout: '', stderr: 'please run: gh auth login' }))
    await expect(searchReviewPrs()).rejects.toThrow(/not signed in on golden-comet/)
    clearReviewPrsCache()
    await expect(searchReviewPrs()).rejects.toThrow(/not signed in on golden-comet/)
    expect(exec).toHaveBeenCalledTimes(1)
    // ↻ (force) always asks gh.
    await expect(searchReviewPrs({ force: true })).rejects.toThrow(/gh auth login/)
    expect(exec).toHaveBeenCalledTimes(2)
  })
})
