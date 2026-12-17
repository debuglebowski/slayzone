import { recordClientEvent } from '@slayzone/diagnostics/client'
import type { TasksTrpcClient } from './trpc'

/**
 * Why the client reloaded a whole board (`task.loadBoardData`, every task — MBs), not
 * a patch. Recorded as the `board.full_load` diagnostic so the hub's traffic can be
 * traced to its cause: a load nothing explains here is a path that still needs one.
 * - `boot`: the first load of a hub's board.
 * - `unscoped-event`: a `tasks-changed` that named no rows.
 * - `reconnect`: the hub's socket dropped and reopened (its pushes were missed) and the
 *   hub keeps no board revisions (0.48.0 and older), so the whole board reloads.
 * - `reconnect:<why>`: a hub with board revisions could not answer the catch-up as a
 *   delta (`epoch`: it restarted, `too-old`, `unscoped`, `access`, `too-many-rows`,
 *   `delta-failed`, `unplaceable`).
 * - `refresh`: an explicit refresh-everything (`__slayzone_refreshData`).
 * - `sharing`: the user gained or lost a shared project or task.
 * - `patch-fallback:<why>` / `parts-fallback:<why>`: a patch that could not vouch for
 *   its result.
 */
export type BoardLoadReason =
  | 'boot'
  | 'unscoped-event'
  | 'reconnect'
  | `reconnect:${string}`
  | 'refresh'
  | 'sharing'
  | `patch-fallback:${string}`
  | `parts-fallback:${string}`

/**
 * The payload of a `board.full_load`: the reason as one boolean key (`patch-fallback:
 * unplaceable` → `patchFallback_unplaceable: true`) and `extraHub`. Booleans because a
 * renderer diagnostic keeps no free-text string (chat privacy, diagnostics
 * `chat-privacy.ts`), and these carry nothing but the cause.
 */
export function boardLoadPayload(
  hub: 'default' | 'extra',
  reason: BoardLoadReason
): Record<string, boolean> {
  const [kind, why] = reason.split(':')
  const camel = (kind ?? '').replace(/-([a-z])/g, (_, c: string) => c.toUpperCase())
  const key = why ? `${camel}_${why.replace(/[^A-Za-z0-9]+/g, '_')}` : camel
  return { extraHub: hub === 'extra', [key]: true }
}

/** Best-effort: a hub that cannot take it (or an older one) just misses the record. */
export function reportBoardLoad(
  client: TasksTrpcClient,
  hub: 'default' | 'extra',
  reason: BoardLoadReason
): void {
  record(client, 'board.full_load', boardLoadPayload(hub, reason))
}

function record(client: TasksTrpcClient, event: string, payload: Record<string, unknown>): void {
  try {
    recordClientEvent(client, { event, level: 'info', payload })
  } catch {
    /* no diagnostics router on this client */
  }
}

/**
 * The payload of a `board.full_load_size`: the size of a whole board that landed, as
 * sent (`bytes`: its JSON length, before decoding) and in rows.
 */
export function boardSizePayload(
  hub: 'default' | 'extra',
  raw: unknown,
  rows: number
): Record<string, boolean | number> {
  let bytes = 0
  try {
    bytes = JSON.stringify(raw)?.length ?? 0
  } catch {
    /* not serializable: size unknown */
  }
  return { extraHub: hub === 'extra', bytes, rows }
}

/** Recorded on the hub that answered the board, so each hub counts its own loads. */
export function reportBoardSize(
  client: TasksTrpcClient,
  hub: 'default' | 'extra',
  raw: unknown,
  rows: number
): void {
  record(client, 'board.full_load_size', boardSizePayload(hub, raw, rows))
}

/** The payload of a `board.delta_load`: a catch-up that patched instead of reloading. */
export function boardDeltaPayload(
  hub: 'default' | 'extra',
  delta: { taskIds: readonly string[]; tasks: readonly unknown[]; parts: readonly string[] }
): Record<string, boolean | number> {
  return {
    extraHub: hub === 'extra',
    rows: delta.tasks.length,
    gone: Math.max(0, delta.taskIds.length - delta.tasks.length),
    lists: delta.parts.length
  }
}

export function reportBoardDelta(
  client: TasksTrpcClient,
  hub: 'default' | 'extra',
  delta: { taskIds: readonly string[]; tasks: readonly unknown[]; parts: readonly string[] }
): void {
  record(client, 'board.delta_load', boardDeltaPayload(hub, delta))
}
