import { type HubSocketClose, hubSocketCloseMeaning } from '@slayzone/transport/client'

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
 * this app made shows the code and reason it closed with (`socketCloseCodes.ts`), and
 * says so when the hub never confirmed it. A close this app did not make is the hub's
 * when it sent a close frame, else the hub's or the network's (`1006`: nothing said why).
 */
export function describeHubSocketCloses(
  closes: readonly HubSocketClose[],
  hubLabel: (hubId: string) => string | null
): HubSocketCloseRow[] {
  return [...closes].reverse().map((c) => {
    const code = c.closedBy === 'app' && c.appCode !== null ? c.appCode : c.code
    const meaning = hubSocketCloseMeaning(code)
    const reason = c.closedBy === 'app' && c.appCode !== null ? c.appReason : c.reason
    return {
      key: `${c.closedAt}:${c.openedAt}`,
      at: c.closedAt,
      hub: (c.hubId ? hubLabel(c.hubId) : null) ?? hostOf(c.url),
      code: meaning ? `${code} ${meaning}` : String(code),
      reason: c.synthetic ? [reason, 'close never confirmed'].filter(Boolean).join(' · ') : reason,
      lived: lived(c.durationMs),
      by: c.closedBy === 'app' ? 'this app' : c.wasClean ? 'hub' : 'hub or network'
    }
  })
}
