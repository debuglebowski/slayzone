import type { HubCallStatsRow, HubCallStatsSnapshot } from '@slayzone/transport/client'

/** The biggest procedures by size, plus the busiest by calls (`describeHubCalls`). */
const TOP_BY_SIZE = 10
const TOP_BY_CALLS = 5

/** One procedure line of Settings → Diagnostics → Hub calls. */
export interface HubCallRowView {
  key: string
  path: string
  /** Calls (subscriptions: upstreams and events), and how many failed. */
  calls: string
  /** p50 / p95 upper bounds; empty for subscriptions. */
  latency: string
  received: string
}

export interface HubCallsView {
  key: string
  hub: string
  summary: string
  rows: HubCallRowView[]
}

function chars(n: number): string {
  if (n < 1_000) return `${n} chars`
  if (n < 10_000) return `${(n / 1_000).toFixed(1)}K chars`
  if (n < 1_000_000) return `${Math.round(n / 1_000)}K chars`
  if (n < 10_000_000) return `${(n / 1_000_000).toFixed(1)}M chars`
  return `${Math.round(n / 1_000_000)}M chars`
}

function ms(value: number): string {
  return value < 1_000 ? `${Math.round(value)}ms` : `${(value / 1_000).toFixed(1)}s`
}

function ago(elapsedMs: number): string {
  const sec = Math.max(0, Math.floor(elapsedMs / 1_000))
  if (sec < 60) return `${sec}s`
  const min = Math.floor(sec / 60)
  if (min < 60) return `${min}m`
  return `${Math.floor(min / 60)}h ${min % 60}m`
}

function hostOf(url: string): string {
  try {
    return new URL(url).host
  } catch {
    return url
  }
}

function rowView(row: HubCallStatsRow): HubCallRowView {
  const failed = row.errors > 0 ? ` · ${row.errors} failed` : ''
  const calls =
    row.type === 'subscription'
      ? `${row.calls} subs · ${row.events} events${failed}`
      : `${row.calls}${failed}`
  const latency =
    row.p50Ms === null || row.p95Ms === null
      ? ''
      : `p50 ≤ ${ms(row.p50Ms)} · p95 ≤ ${ms(row.p95Ms)}`
  return { key: row.path, path: row.path, calls, latency, received: chars(row.responseChars) }
}

/**
 * Each hub this window called (`hubCallStats()`), with the procedures that cost the
 * most: the biggest by what they sent back, plus the most-called, biggest first.
 * Latencies are bucket upper bounds (hubCallStats.ts), hence "≤".
 */
export function describeHubCalls(
  hubs: readonly HubCallStatsSnapshot[],
  hubLabel: (hubId: string) => string | null,
  now: number
): HubCallsView[] {
  return hubs
    .filter((hub) => hub.rows.length > 0)
    .map((hub) => {
      // `rows` come biggest first.
      const bySize = hub.rows.slice(0, TOP_BY_SIZE)
      const byCalls = [...hub.rows].sort((a, b) => b.calls - a.calls).slice(0, TOP_BY_CALLS)
      const shown = new Set([...bySize, ...byCalls])
      const calls = hub.rows.reduce((sum, row) => sum + row.calls, 0)
      const received = hub.rows.reduce((sum, row) => sum + row.responseChars, hub.otherChars)
      return {
        key: hub.hubId ?? hub.url,
        hub: (hub.hubId ? hubLabel(hub.hubId) : null) ?? hostOf(hub.url),
        summary: `${calls} calls · ${chars(received)} received · since ${ago(now - hub.since)} ago`,
        rows: hub.rows.filter((row) => shown.has(row)).map(rowView)
      }
    })
}
