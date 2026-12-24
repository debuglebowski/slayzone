import type { Page } from '@playwright/test'

export interface TrpcSend {
  path: string
  input: unknown
}

export interface TrpcSendRecorder {
  /** Every tRPC call sent since the recorder started, oldest first. */
  sent: () => TrpcSend[]
  stop: () => Promise<void>
}

/**
 * Record the tRPC calls (paths + inputs) `page` sends over its hub sockets from now on.
 * Read off the wire (CDP), so it sees sockets that were already open: each of those holds
 * its own `send` (`identifySocket`, @slayzone/transport), which patching
 * `WebSocket.prototype` in the page no longer reaches.
 */
export async function recordTrpcSends(page: Page): Promise<TrpcSendRecorder> {
  const calls: TrpcSend[] = []
  const cdp = await page.context().newCDPSession(page)
  cdp.on('Network.webSocketFrameSent', ({ response }) => {
    let parsed: unknown
    try {
      parsed = JSON.parse(response.payloadData)
    } catch {
      return // not a tRPC frame
    }
    for (const m of Array.isArray(parsed) ? parsed : [parsed]) {
      const p = (m as { params?: { path?: string; input?: { json?: unknown } } } | null)?.params
      if (p?.path) calls.push({ path: p.path, input: p.input?.json ?? p.input })
    }
  })
  await cdp.send('Network.enable')
  return {
    sent: () => [...calls],
    stop: () => cdp.detach().catch(() => {}) // the page may be gone already
  }
}
