/**
 * Task findings: the input rules, what makes two findings the same, and what the badge says.
 */
import { describe, expect, test } from 'vitest'
import {
  classifyUrl,
  extractUrls,
  findingInput,
  findingKey,
  findingsSummary,
  parseFindingKindsOff,
  serializeFindingKindsOff,
  parseGithubPrUrl,
  type FindingKind,
  type FindingState
} from './findings'

const f = (kind: FindingKind, state: FindingState = 'open') => ({ kind, state })

describe('findingsSummary', () => {
  test('names what was found, pending only', () => {
    expect(findingsSummary([f('pr'), f('url'), f('url'), f('url', 'dismissed')])).toBe(
      'PR · 2 links'
    )
    expect(findingsSummary([f('branch_switch', 'delegated'), f('worktree')])).toBe(
      'branch switch · worktree'
    )
    expect(findingsSummary([f('pr'), f('pr'), f('url')])).toBe('2 PRs · link')
  })
  test('empty when nothing is pending', () => {
    expect(findingsSummary([f('pr', 'resolved'), f('url', 'dismissed')])).toBe('')
    expect(findingsSummary([])).toBe('')
  })
})

describe('parseGithubPrUrl', () => {
  test('reads repo and number, drops anything after', () => {
    expect(parseGithubPrUrl('https://github.com/acme/app/pull/1423')).toEqual({
      repo: 'acme/app',
      number: 1423,
      url: 'https://github.com/acme/app/pull/1423'
    })
    expect(parseGithubPrUrl('https://github.com/acme/app/pull/7/files')?.url).toBe(
      'https://github.com/acme/app/pull/7'
    )
  })
  test('anything else is not a PR', () => {
    expect(parseGithubPrUrl('https://github.com/acme/app/issues/7')).toBeNull()
    expect(parseGithubPrUrl('http://github.com/acme/app/pull/7')).toBeNull()
    expect(parseGithubPrUrl('see https://github.com/acme/app/pull/7')).toBeNull()
  })
})

describe('findingInput', () => {
  test('a PR finding is keyed by its URL', () => {
    const input = findingInput.parse({
      kind: 'pr',
      source: 'hook',
      payload: { url: 'https://github.com/acme/app/pull/3', number: 3, repo: 'acme/app' }
    })
    expect(findingKey(input)).toBe('https://github.com/acme/app/pull/3')
  })
  test('refuses an unknown kind and a non-http URL', () => {
    expect(findingInput.safeParse({ kind: 'nope', source: 'hook', payload: {} }).success).toBe(
      false
    )
    expect(
      findingInput.safeParse({
        kind: 'url',
        source: 'output',
        payload: { url: 'javascript:alert(1)', category: 'other' }
      }).success
    ).toBe(false)
  })
})

describe('classifyUrl', () => {
  test.each([
    ['http://localhost:5173/app', 'local'],
    ['http://127.0.0.1:3000', 'local'],
    ['http://api.localhost:8080', 'local'],
    ['https://github.com/o/r/pull/12', 'pr'],
    ['https://github.com/o/r/pull/12/files', 'pr'],
    ['https://gitlab.com/g/sub/p/-/merge_requests/3', 'pr'],
    ['https://bitbucket.org/o/r/pull-requests/4', 'pr'],
    ['https://github.com/o/r/issues/7', 'issue'],
    ['https://gitlab.com/g/p/-/issues/9', 'issue'],
    ['https://linear.app/acme/issue/ENG-12/fix-it', 'issue'],
    ['https://acme.atlassian.net/browse/PROJ-42', 'issue'],
    ['https://github.com/o/r', 'other'],
    ['https://github.com/o/r/issues', 'other'],
    ['https://react.dev/reference/react', 'other'],
    ['not a url', 'other']
  ])('%s → %s', (url, category) => {
    expect(classifyUrl(url)).toBe(category)
  })
})

describe('extractUrls', () => {
  test('finds each URL once, without the prose around it', () => {
    expect(
      extractUrls(
        'Opened https://github.com/o/r/pull/3. See (https://react.dev/learn) and `http://0.0.0.0:3000/`, again https://github.com/o/r/pull/3!'
      )
    ).toEqual(['https://github.com/o/r/pull/3', 'https://react.dev/learn', 'http://localhost:3000'])
  })
  test('keeps balanced brackets that belong to the URL', () => {
    expect(extractUrls('https://en.wikipedia.org/wiki/Foo_(bar))')).toEqual([
      'https://en.wikipedia.org/wiki/Foo_(bar)'
    ])
  })
  test('skips placeholders and hostless URLs', () => {
    expect(
      extractUrls('http://localhost:<port> https://example... http://foo https://{host}/x')
    ).toEqual([])
  })
  test('caps how many it returns', () => {
    const text = Array.from({ length: 10 }, (_, i) => `https://x${i}.dev`).join(' ')
    expect(extractUrls(text, 3)).toHaveLength(3)
  })
})

describe('kinds turned off', () => {
  test('round-trips, ignoring unknown kinds', () => {
    expect(parseFindingKindsOff(null)).toEqual([])
    expect(parseFindingKindsOff('url, pr,nope')).toEqual(['pr', 'url'])
    expect(serializeFindingKindsOff(['url', 'worktree'])).toBe('worktree,url')
  })
})
