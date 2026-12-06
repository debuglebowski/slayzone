import { describe, expect, it } from 'vitest'
import { canonicalPrUrl, parsePrMergeMarksDone } from './pr-merge-done'

describe('parsePrMergeMarksDone', () => {
  it('is on by default (unset or empty)', () => {
    expect(parsePrMergeMarksDone(null)).toBe(true)
    expect(parsePrMergeMarksDone(undefined)).toBe(true)
    expect(parsePrMergeMarksDone('')).toBe(true)
  })

  it('is off only when switched off', () => {
    expect(parsePrMergeMarksDone('0')).toBe(false)
    expect(parsePrMergeMarksDone('false')).toBe(false)
    expect(parsePrMergeMarksDone('1')).toBe(true)
    expect(parsePrMergeMarksDone('true')).toBe(true)
  })
})

describe('canonicalPrUrl', () => {
  it('reduces a PR url to host/owner/repo/pull/number, lower-cased', () => {
    expect(canonicalPrUrl('https://github.com/Acme/Widgets/pull/12')).toBe(
      'https://github.com/acme/widgets/pull/12'
    )
    expect(canonicalPrUrl('https://github.com/acme/widgets/pull/12/files#diff')).toBe(
      'https://github.com/acme/widgets/pull/12'
    )
    expect(canonicalPrUrl('  https://GHE.example.com/a/b/pull/7/  ')).toBe(
      'https://ghe.example.com/a/b/pull/7'
    )
  })

  it('is null for anything that is not a PR url', () => {
    expect(canonicalPrUrl('https://github.com/acme/widgets/issues/12')).toBeNull()
    expect(canonicalPrUrl('not a url')).toBeNull()
    expect(canonicalPrUrl('')).toBeNull()
  })
})
