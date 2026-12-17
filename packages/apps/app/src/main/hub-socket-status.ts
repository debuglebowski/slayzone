/**
 * Ask a hub about one of a window's `/trpc` sockets (`GET /api/trpc-sockets/status`,
 * `@slayzone/trpc-server/socket-status`), for the renderer's slow-call and wake checks
 * (transport `socketLiveness.ts`). In MAIN because it holds each hub's bearer and the
 * renderer cannot fetch the hub (CSP allows only ws(s) connects; no CORS).
 *
 * The bearer goes only to the hub it belongs to: the url asked about must be that hub's
 * registered url. The boot client's hub (no hub id) is asked only on loopback, with no
 * bearer — the desktop's own hub, login off.
 *
 * Null whenever the hub cannot say: an older hub (no such route: 404), a refusal, no
 * answer in time. The renderer then never closes a socket for a slow call.
 */
import type { HubTransport } from '@slayzone/hub-auth/client'
import { isLoopbackAuthority } from '@slayzone/platform'
import {
  type HubSocketStatus,
  isSocketId,
  parseHubSocketStatus,
  SOCKET_ID_QUERY,
  SOCKET_STATUS_PATH
} from '@slayzone/trpc-server/socket-status'
import { normalizeRemoteUrl, toHubOrigin } from './boot-config'

/** A status answer comes back in one round trip; past this the hub cannot say in time. */
const STATUS_TIMEOUT_MS = 2_000

export interface HubSocketStatusDeps {
  transport: HubTransport
  /** The stored bearer of a hub (main's token store). */
  tokenOf: (hubId: string) => Promise<string | null>
  /** The url a hub id is registered under (the hub registry), or null. */
  registeredUrl: (hubId: string) => string | null
  timeoutMs?: number
}

export async function probeHubSocketStatus(
  request: { hubId: string | null; wsUrl: string; sid: string },
  deps: HubSocketStatusDeps
): Promise<HubSocketStatus | null> {
  if (!isSocketId(request.sid)) return null
  const wsUrl = normalizeRemoteUrl(request.wsUrl)
  if (!wsUrl) return null
  let token: string | null = null
  if (request.hubId === null) {
    if (!isLoopbackAuthority(new URL(wsUrl).host)) return null
  } else {
    const registered = deps.registeredUrl(request.hubId)
    if (!registered || normalizeRemoteUrl(registered) !== wsUrl) return null
    token = await deps.tokenOf(request.hubId)
  }
  const url = `${toHubOrigin(wsUrl)}${SOCKET_STATUS_PATH}?${SOCKET_ID_QUERY}=${encodeURIComponent(request.sid)}`
  try {
    const res = await deps.transport({
      method: 'GET',
      url,
      headers: token ? { authorization: `Bearer ${token}` } : {},
      timeoutMs: deps.timeoutMs ?? STATUS_TIMEOUT_MS,
      maxResponseChars: 1_024
    })
    if (res.status !== 200) return null
    return parseHubSocketStatus(JSON.parse(res.text))
  } catch {
    return null
  }
}
