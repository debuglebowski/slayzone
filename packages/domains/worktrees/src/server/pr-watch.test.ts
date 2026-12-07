import { describe, expect, it } from 'vitest'
import {
  decidePrWatch,
  formatPrWatchMessage,
  type PrWatchCheck,
  type PrWatchDetail,
  type PrWatchFeedback,
  type PrWatchSnapshot
} from './pr-watch'

const URL = 'https://github.com/acme/app/pull/7'
const check = (name: string, bucket: PrWatchCheck['bucket'], over: Partial<PrWatchCheck> = {}) =>
  ({
    key: `${name}#1`,
    name,
    bucket,
    required: true,
    link: `https://github.com/acme/app/actions/runs/99/job/${name}`,
    runId: 99,
    ...over
  }) satisfies PrWatchCheck
const review = (id: string, author: string | null, over: Partial<PrWatchFeedback> = {}) =>
  ({
    id,
    kind: 'review',
    author,
    state: 'COMMENTED',
    body: 'looks off',
    url: `${URL}#${id}`,
    ...over
  }) satisfies PrWatchFeedback
const detail = (over: Partial<PrWatchDetail> = {}): PrWatchDetail => ({
  url: URL,
  number: 7,
  repo: 'acme/app',
  state: 'OPEN',
  baseRefName: 'main',
  headRefOid: 'abc1234def',
  mergeable: 'MERGEABLE',
  viewer: 'me',
  checks: [check('build', 'pending')],
  feedback: [],
  ...over
})
/** The snapshot the baseline of `d` gives. */
const base = (d: PrWatchDetail): PrWatchSnapshot => decidePrWatch(null, d).next

describe('decidePrWatch', () => {
  it('records a baseline and wakes for nothing on the first look', () => {
    const d = detail({
      checks: [check('build', 'fail')],
      feedback: [review('r1', 'alice')],
      mergeable: 'CONFLICTING'
    })
    const { events, next } = decidePrWatch(null, d)
    expect(events).toEqual([])
    expect(next).toMatchObject({
      prUrl: URL,
      state: 'OPEN',
      conflicting: true,
      failing: ['build#1'],
      seen: ['r1']
    })
  })

  it('starts over (baseline) when the task now has a different PR', () => {
    const prev = base(detail({ url: 'https://github.com/acme/app/pull/1' }))
    const { events } = decidePrWatch(prev, detail({ checks: [check('build', 'fail')] }))
    expect(events).toEqual([])
  })

  it('wakes once for a newly failing check, not again while it stays failed', () => {
    const prev = base(detail())
    const failed = detail({
      checks: [check('build', 'fail'), check('lint', 'pass')]
    })
    const first = decidePrWatch(prev, failed)
    expect(first.events).toEqual([{ kind: 'checks-failed', checks: [failed.checks[0]] }])
    expect(decidePrWatch(first.next, failed).events).toEqual([])
  })

  it('wakes again when a re-run of the check fails (a new run is a new key)', () => {
    const failed = detail({ checks: [check('build', 'fail')] })
    const prev = decidePrWatch(base(detail()), failed).next
    const rerun = detail({
      checks: [check('build', 'fail', { key: 'build#2' })]
    })
    expect(decidePrWatch(prev, rerun).events.map((e) => e.kind)).toEqual(['checks-failed'])
  })

  it('wakes once when every required check passed on the head commit', () => {
    const prev = base(detail())
    const green = detail({
      checks: [check('build', 'pass'), check('flaky', 'fail', { required: false })]
    })
    const first = decidePrWatch(prev, green)
    expect(first.events).toEqual([
      { kind: 'checks-failed', checks: [green.checks[1]] },
      { kind: 'checks-passed', required: true, headRefOid: 'abc1234def' }
    ])
    expect(decidePrWatch(first.next, green).events).toEqual([])
    // A new push that goes green again is a new event.
    const pushed = detail({
      headRefOid: 'fff0000',
      checks: [check('build', 'pass')]
    })
    expect(decidePrWatch(first.next, pushed).events).toEqual([
      { kind: 'checks-passed', required: true, headRefOid: 'fff0000' }
    ])
  })

  it('with no required checks, waits for every check to pass', () => {
    const prev = base(detail({ checks: [] }))
    const partial = detail({
      checks: [check('a', 'pass', { required: false }), check('b', 'pending', { required: false })]
    })
    expect(decidePrWatch(prev, partial).events).toEqual([])
    const all = detail({
      checks: [check('a', 'pass', { required: false }), check('b', 'skip', { required: false })]
    })
    expect(decidePrWatch(prev, all).events).toEqual([
      { kind: 'checks-passed', required: false, headRefOid: 'abc1234def' }
    ])
  })

  it('wakes for new reviews and comments from someone else, never for my own', () => {
    const prev = base(detail({ feedback: [review('r1', 'alice')] }))
    const d = detail({
      feedback: [
        review('r1', 'alice'),
        review('r2', 'Me'),
        review('c3', 'bob', { kind: 'comment', state: null })
      ]
    })
    const first = decidePrWatch(prev, d)
    expect(first.events).toEqual([{ kind: 'feedback', items: [d.feedback[2]] }])
    expect(first.next.seen).toEqual(['r1', 'r2', 'c3'])
    expect(decidePrWatch(first.next, d).events).toEqual([])
  })

  it('wakes once when the PR starts conflicting; UNKNOWN keeps what was known', () => {
    const prev = base(detail())
    const conflict = decidePrWatch(prev, detail({ mergeable: 'CONFLICTING' }))
    expect(conflict.events).toEqual([{ kind: 'conflict' }])
    const unknown = decidePrWatch(conflict.next, detail({ mergeable: 'UNKNOWN' }))
    expect(unknown.events).toEqual([])
    expect(unknown.next.conflicting).toBe(true)
    const resolved = decidePrWatch(unknown.next, detail())
    expect(resolved.next.conflicting).toBe(false)
    expect(decidePrWatch(resolved.next, detail({ mergeable: 'CONFLICTING' })).events).toEqual([
      { kind: 'conflict' }
    ])
  })

  it('wakes once when the PR is merged or closed, with no check news after it', () => {
    const prev = base(detail())
    const merged = decidePrWatch(
      prev,
      detail({
        state: 'MERGED',
        checks: [check('build', 'pass')],
        mergeable: 'CONFLICTING'
      })
    )
    expect(merged.events).toEqual([{ kind: 'merged' }])
    expect(decidePrWatch(merged.next, detail({ state: 'MERGED' })).events).toEqual([])
    expect(decidePrWatch(prev, detail({ state: 'CLOSED' })).events).toEqual([{ kind: 'closed' }])
  })

  it('bounds the remembered feedback ids', () => {
    const many = Array.from({ length: 600 }, (_, i) => review(`r${i}`, 'me'))
    expect(base(detail({ feedback: many })).seen).toHaveLength(500)
  })
})

describe('formatPrWatchMessage', () => {
  it('names each event and how to read it with gh, and leaves the decision to the agent', () => {
    const d = detail({ checks: [check('build', 'fail')] })
    const text = formatPrWatchMessage(d, [
      { kind: 'checks-failed', checks: d.checks },
      {
        kind: 'feedback',
        items: [review('r9', 'alice', { state: 'CHANGES_REQUESTED' })]
      },
      { kind: 'conflict' }
    ])
    expect(text).toContain('PR #7')
    expect(text).toContain(URL)
    expect(text).toContain('build')
    expect(text).toContain('gh run view 99 --repo acme/app --log-failed')
    expect(text).toContain('gh pr checks 7 --repo acme/app')
    expect(text).toContain('@alice')
    expect(text).toContain('CHANGES_REQUESTED')
    expect(text).toContain('gh api repos/acme/app/pulls/7/comments')
    expect(text).toContain('gh pr view 7 --repo acme/app --comments')
    expect(text).toContain('main')
    expect(text).toMatch(/nothing was pushed or merged/i)
  })

  it('says merged and closed plainly', () => {
    expect(formatPrWatchMessage(detail(), [{ kind: 'merged' }])).toMatch(/merged/i)
    expect(formatPrWatchMessage(detail(), [{ kind: 'closed' }])).toMatch(/closed without merging/i)
    expect(
      formatPrWatchMessage(detail(), [
        { kind: 'checks-passed', required: true, headRefOid: 'abc1234def' }
      ])
    ).toMatch(/required checks passed.*abc1234/i)
  })
})
