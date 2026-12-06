/**
 * The review inbox's pure rules: which section a PR is in (`sectionOf`), the tabs,
 * "hide until it changes", and a remote url's GitHub repo.
 */
import { describe, expect, it } from 'vitest'
import {
  ACTIONABLE_REVIEW_SECTIONS,
  REVIEW_HIDDEN_MAX,
  REVIEW_SECTIONS,
  REVIEW_TABS,
  githubRepoOfRemote,
  isReviewPrHidden,
  localMidnight,
  pruneReviewHidden,
  reviewTabOf,
  sectionOf,
  type ReviewPr
} from './review-prs'

/** Local noon, 6 Dec 2026: local midnight is 12 h before, whatever the time zone. */
const NOW = new Date(2026, 11, 6, 12, 0, 0)
const iso = (d: Date) => d.toISOString()

function pr(o: Partial<ReviewPr> = {}): ReviewPr {
  return {
    url: 'https://github.com/acme/widgets/pull/1',
    number: 1,
    title: 't',
    body: '',
    repository: 'acme/widgets',
    author: 'me',
    isDraft: false,
    state: 'OPEN',
    mergedAt: null,
    updatedAt: '2026-12-06T09:00:00Z',
    headRefName: 'feat/x',
    baseRefName: 'main',
    isCrossRepository: false,
    additions: 0,
    deletions: 0,
    changedFiles: 0,
    reviewDecision: null,
    checks: { state: null, failing: [], total: 0 },
    mergeQueuePosition: null,
    reviews: [],
    reviewRequests: [],
    viewerIsAuthor: true,
    requestedOfMe: null,
    ...o
  }
}

describe('sectionOf', () => {
  it('needs: open, not mine, asked of me or my team', () => {
    const theirs = { viewerIsAuthor: false, author: 'philip' }
    expect(sectionOf(pr({ ...theirs, requestedOfMe: 'direct' }), NOW)).toBe('needs')
    expect(sectionOf(pr({ ...theirs, requestedOfMe: 'team' }), NOW)).toBe('needs')
    // Whatever its verdict or queue place: it is still mine to review.
    expect(
      sectionOf(
        pr({
          ...theirs,
          requestedOfMe: 'direct',
          reviewDecision: 'APPROVED',
          mergeQueuePosition: 1
        }),
        NOW
      )
    ).toBe('needs')
    expect(sectionOf(pr({ ...theirs, requestedOfMe: null }), NOW)).toBeNull()
    expect(sectionOf(pr({ ...theirs, requestedOfMe: 'direct', state: 'CLOSED' }), NOW)).toBeNull()
  })

  it('ret: mine, changes requested (a draft too)', () => {
    expect(sectionOf(pr({ reviewDecision: 'CHANGES_REQUESTED' }), NOW)).toBe('ret')
    expect(sectionOf(pr({ reviewDecision: 'CHANGES_REQUESTED', isDraft: true }), NOW)).toBe('ret')
  })

  it('ready: mine, approved, not queued', () => {
    expect(sectionOf(pr({ reviewDecision: 'APPROVED' }), NOW)).toBe('ready')
  })

  it('merging: mine in the merge queue, or merged since local midnight', () => {
    expect(sectionOf(pr({ reviewDecision: 'APPROVED', mergeQueuePosition: 2 }), NOW)).toBe(
      'merging'
    )
    const merged = (at: Date) => pr({ state: 'MERGED', mergedAt: iso(at) })
    expect(sectionOf(merged(new Date(2026, 11, 6, 0, 0, 1)), NOW)).toBe('merging')
    expect(sectionOf(merged(new Date(2026, 11, 5, 23, 59, 59)), NOW)).toBeNull()
    // Someone else's merged PR is not "mine merged today".
    expect(
      sectionOf(pr({ ...merged(NOW), viewerIsAuthor: false, requestedOfMe: 'direct' }), NOW)
    ).toBeNull()
    expect(sectionOf(pr({ state: 'MERGED', mergedAt: null }), NOW)).toBeNull()
  })

  it('drafts: mine, a draft, no verdict', () => {
    expect(sectionOf(pr({ isDraft: true }), NOW)).toBe('drafts')
    expect(sectionOf(pr({ isDraft: true, reviewDecision: 'REVIEW_REQUIRED' }), NOW)).toBe('drafts')
  })

  it('wait: mine, not a draft, review required or no verdict yet', () => {
    expect(sectionOf(pr({ reviewDecision: 'REVIEW_REQUIRED' }), NOW)).toBe('wait')
    expect(sectionOf(pr({ reviewDecision: null }), NOW)).toBe('wait')
  })

  it('a closed PR of mine is in no section', () => {
    expect(sectionOf(pr({ state: 'CLOSED' }), NOW)).toBeNull()
  })
})

describe('tabs', () => {
  it('every section is in exactly one tab, in display order', () => {
    const shown = REVIEW_TABS.flatMap((t) => t.sections)
    expect([...shown].sort()).toEqual([...REVIEW_SECTIONS].sort())
    expect(shown).toEqual(REVIEW_SECTIONS)
    for (const tab of REVIEW_TABS)
      for (const section of tab.sections) expect(reviewTabOf(section)).toBe(tab.id)
    expect(REVIEW_TABS.map((t) => t.label)).toEqual(['To review', 'Created'])
  })

  it('actionable: needs, returned, approved', () => {
    expect(ACTIONABLE_REVIEW_SECTIONS).toEqual(['needs', 'ret', 'ready'])
  })

  it('local midnight is the start of the local day', () => {
    expect(localMidnight(NOW)).toBe(new Date(2026, 11, 6).getTime())
  })
})

describe('hide until it changes', () => {
  const a = { url: 'u/a', updatedAt: 't1' }
  it('hidden while updatedAt is the one it was hidden at', () => {
    expect(isReviewPrHidden({ 'u/a': 't1' }, a)).toBe(true)
    expect(isReviewPrHidden({ 'u/a': 't1' }, { ...a, updatedAt: 't2' })).toBe(false)
    expect(isReviewPrHidden({}, a)).toBe(false)
  })

  it('prunes entries whose PR changed; keeps ones not in this answer (filtered out)', () => {
    const hidden = { 'u/a': 't1', 'u/b': 't1', 'u/c': 't1' }
    expect(pruneReviewHidden(hidden, [a, { url: 'u/b', updatedAt: 't2' }])).toEqual({
      'u/a': 't1',
      'u/c': 't1'
    })
    expect(pruneReviewHidden({ 'u/a': 't1', 'u/z': 't9' }, [a])).toBeNull()
  })

  it('keeps at most the newest REVIEW_HIDDEN_MAX', () => {
    const many = Object.fromEntries(
      Array.from({ length: REVIEW_HIDDEN_MAX + 2 }, (_, i) => [`u/${i}`, 't'])
    )
    const kept = pruneReviewHidden(many, [])
    expect(Object.keys(kept ?? {})).toHaveLength(REVIEW_HIDDEN_MAX)
    expect(kept).not.toHaveProperty('u/0')
    expect(kept).toHaveProperty(`u/${REVIEW_HIDDEN_MAX + 1}`)
  })
})

describe('githubRepoOfRemote', () => {
  it.each([
    ['https://github.com/Acme/Widgets.git', 'acme/widgets'],
    ['https://github.com/acme/widgets', 'acme/widgets'],
    ['https://token@github.com/acme/widgets.git', 'acme/widgets'],
    ['git@github.com:acme/widgets.git', 'acme/widgets'],
    ['ssh://git@github.com/acme/widgets.git', 'acme/widgets'],
    ['ssh://git@github.com:22/acme/my.repo.git', 'acme/my.repo'],
    ['https://github.com/acme/widgets/', 'acme/widgets']
  ])('%s → %s', (url, repo) => {
    expect(githubRepoOfRemote(url)).toBe(repo)
  })

  it.each([
    null,
    '',
    'https://gitlab.com/acme/widgets.git',
    '/srv/repos/widgets',
    'git@bitbucket.org:a/b.git'
  ])('%s → null', (url) => {
    expect(githubRepoOfRemote(url)).toBeNull()
  })
})
