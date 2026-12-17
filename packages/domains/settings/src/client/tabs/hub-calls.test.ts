import { describe, expect, it } from 'vitest'
import type { HubCallStatsRow } from '@slayzone/transport/client'
import { describeHubCalls } from './hub-calls'

const row = (over: Partial<HubCallStatsRow> = {}): HubCallStatsRow => ({
  path: 'task.list',
  type: 'query',
  calls: 1,
  errors: 0,
  responseChars: 100,
  events: 0,
  p50Ms: 8,
  p95Ms: 32,
  ...over
})

const hub = (rows: HubCallStatsRow[], over: Record<string, unknown> = {}) => ({
  hubId: 'h1',
  url: 'wss://hub.example/trpc',
  since: 0,
  otherChars: 0,
  rows,
  ...over
})

describe('describeHubCalls', () => {
  it('names each hub, totals it, and lists its procedures biggest first with calls, latency and size', () => {
    const [view] = describeHubCalls(
      [
        hub([
          row({ path: 'task.list', calls: 12, responseChars: 2_500_000, p50Ms: 45.25, p95Ms: 181 }),
          row({
            path: 'chat.events',
            type: 'subscription',
            calls: 2,
            events: 340,
            responseChars: 41_000,
            p50Ms: null,
            p95Ms: null
          }),
          row({ path: 'task.update', type: 'mutation', calls: 3, errors: 1, responseChars: 900 })
        ])
      ],
      (id) => (id === 'h1' ? 'Normain' : null),
      600_000
    )
    expect(view.hub).toBe('Normain')
    expect(view.summary).toBe('17 calls · 2.5M chars received · since 10m ago')
    expect(view.rows).toEqual([
      {
        key: 'task.list',
        path: 'task.list',
        calls: '12',
        latency: 'p50 ≤ 45ms · p95 ≤ 181ms',
        received: '2.5M chars'
      },
      {
        key: 'chat.events',
        path: 'chat.events',
        calls: '2 subs · 340 events',
        latency: '',
        received: '41K chars'
      },
      {
        key: 'task.update',
        path: 'task.update',
        calls: '3 · 1 failed',
        latency: 'p50 ≤ 8ms · p95 ≤ 32ms',
        received: '900 chars'
      }
    ])
  })

  it('keeps the busiest procedures too when many small ones exist, and skips hubs with no calls', () => {
    const many = Array.from({ length: 30 }, (_, i) =>
      row({ path: `p${i}`, calls: i === 29 ? 5_000 : 1, responseChars: 1_000 - i })
    )
    const views = describeHubCalls([hub(many), hub([], { hubId: 'h2' })], () => null, 0)
    expect(views).toHaveLength(1)
    expect(views[0].hub).toBe('hub.example')
    const paths = views[0].rows.map((r) => r.path)
    expect(paths).toHaveLength(11)
    expect(paths).toContain('p29')
  })
})
