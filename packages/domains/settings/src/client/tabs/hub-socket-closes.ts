import type { HubSocketClose } from '@slayzone/transport/client'

/** One row of Settings → Diagnostics → Hub connections. */
export interface HubSocketCloseRow {
  key: string
  /** When it closed (epoch ms). */
  at: number
  hub: string
  /** The close code and what it means. */
  code: string
  reason: string
  /** How long the socket was open. */
  lived: string
  by: 'this app' | 'hub' | 'hub or network'
}

/** What a close code says (RFC 6455, and the hub's own `4401`). */
const CODE_MEANING: Record<number, string> = {
  1000: 'normal',
  1001: 'going away',
  1005: 'no code',
  1006: 'lost (no close frame)',
  1011: 'hub error',
  1012: 'hub restarting',
  4401: 'signed out'
}

function lived(ms: number): string {
  if (ms < 10_000) return `${(ms / 1000).toFixed(1)}s`
  const sec = Math.floor(ms / 1000)
  if (sec < 3600) return `${Math.floor(sec / 60)}m ${sec % 60}s`
  return `${Math.floor(sec / 3600)}h ${Math.floor((sec % 3600) / 60)}m`
}

function hostOf(url: string): string {
  try {
    return new URL(url).host
  } catch {
    return url
  }
}

/**
 * The hub socket closes of this window (`hubSocketCloses()`), newest first. A close
 * this app did not make is the hub's when it sent a close frame, else the hub's or the
 * network's (`1006`: nothing said why).
 */
export function describeHubSocketCloses(
  closes: readonly HubSocketClose[],
  hubLabel: (hubId: string) => string | null
): HubSocketCloseRow[] {
  return [...closes].reverse().map((c) => {
    const meaning = CODE_MEANING[c.code]
    return {
      key: `${c.closedAt}:${c.openedAt}`,
      at: c.closedAt,
      hub: (c.hubId ? hubLabel(c.hubId) : null) ?? hostOf(c.url),
      code: meaning ? `${c.code} ${meaning}` : String(c.code),
      reason: c.reason,
      lived: lived(c.durationMs),
      by: c.closedBy === 'app' ? 'this app' : c.wasClean ? 'hub' : 'hub or network'
    }
  })
}
