/**
 * `SUBSCRIPTION_SHARING` (transport/shared/subscription-sharing.ts) is a static map
 * with no router import; this is where it is cross-checked against the LIVE
 * `appRouter`. A subscription added without a sharing decision fails here by name,
 * and so does an entry whose procedure is gone (or is no longer a subscription).
 */
import { describe, expect, test } from 'vitest'
import { appRouter } from './router'
import { SUBSCRIPTION_SHARING } from '@slayzone/transport/subscription-sharing'

const PROCS = appRouter._def.procedures as unknown as Record<string, { _def: { type: string } }>
const LIVE_SUBSCRIPTIONS = Object.keys(PROCS)
  .filter((path) => PROCS[path]?._def.type === 'subscription')
  .sort()
const CLASSIFIED = Object.keys(SUBSCRIPTION_SHARING).sort()

describe('SUBSCRIPTION_SHARING exhaustiveness', () => {
  test('every live subscription is classified', () => {
    const missing = LIVE_SUBSCRIPTIONS.filter((p) => !CLASSIFIED.includes(p))
    expect(
      missing,
      `unclassified subscriptions (add to SUBSCRIPTION_SHARING): ${missing.join(', ')}`
    ).toEqual([])
  })

  test('no entry names a path that is not a live subscription', () => {
    const stale = CLASSIFIED.filter((p) => !LIVE_SUBSCRIPTIONS.includes(p))
    expect(stale, `stale entries (remove from SUBSCRIPTION_SHARING): ${stale.join(', ')}`).toEqual(
      []
    )
  })
})

describe('SUBSCRIPTION_SHARING — classifications that must not drift', () => {
  test('streams that send their full state on subscribe replay it to a late consumer', () => {
    for (const p of ['pty.onUnattachedChange', 'pty.onAgentStarts', 'rest.onState'])
      expect(SUBSCRIPTION_SHARING[p], p).toBe('latest')
  })

  test('a subscription that registers one host per subscriber is never shared', () => {
    expect(SUBSCRIPTION_SHARING['app.browserRelay.serve']).toBe('own')
  })
})
