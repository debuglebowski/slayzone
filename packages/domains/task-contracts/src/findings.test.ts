/**
 * Task findings: the input rules, what makes two findings the same, and what the badge says.
 */
import { describe, expect, test } from 'vitest'
import {
  findingInput,
  findingKey,
  findingsSummary,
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
