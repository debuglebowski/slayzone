/**
 * Computer heartbeats on the hub (T5). A connected computer reports its health every
 * 15 s; writing each report to `computers` cost the single SQLite worker one write per
 * computer per beat. The latest beat now lives in memory; the row is written when a
 * computer's first beat of a connection arrives, at most every {@link
 * DEFAULT_PERSIST_EVERY_MS} after that, and once more when it goes away ({@link
 * HeartbeatPersister.flush}). Every store read of a computer row ({@link
 * withLatestHeartbeat}) takes the newer of the row and memory, so readers see each beat
 * as before.
 *
 * @module computers/server/heartbeats
 */
import type { SlayzoneDb } from '@slayzone/platform'

/** How often a connected computer's latest beat reaches the database at most. */
export const DEFAULT_PERSIST_EVERY_MS = 5 * 60_000

/** The heartbeat columns of a `computers` row. */
export interface HeartbeatColumns {
  last_seen_at: number | null
  health_json?: string | null
}

export interface HeartbeatPersister {
  /** A beat received at `receivedAt` (Unix ms). Never moves the latest back. */
  record(computerId: string, health: unknown, receivedAt: number): void
  /** Write the computer's latest beat if the row lacks it (it went away). Its next
   *  beat is the first of a new connection: written at once. */
  flush(computerId: string): Promise<void>
  /** {@link flush} every computer (the hub is stopping). */
  flushAll(): Promise<void>
  /** The latest beat in memory, or null before the first one. */
  latest(computerId: string): { last_seen_at: number; health_json: string } | null
  /** Settles once every write started so far has. */
  idle(): Promise<void>
}

interface Entry {
  at: number
  healthJson: string
  /** The `at` of the last beat written (null: none yet, or its write failed). */
  persistedAt: number | null
  /** The next beat starts a connection: written at once. */
  connecting: boolean
}

const SAVE_SQL =
  'UPDATE computers SET health_json=?, last_seen_at=? WHERE id=? AND revoked_at IS NULL AND (last_seen_at IS NULL OR last_seen_at<=?)'

export function createHeartbeatPersister(opts: {
  db: SlayzoneDb
  persistEveryMs?: number
  onError?: (err: unknown) => void
}): HeartbeatPersister {
  const every = opts.persistEveryMs ?? DEFAULT_PERSIST_EVERY_MS
  const onError =
    opts.onError ?? (() => console.error('[computer-health] could not save heartbeat'))
  const entries = new Map<string, Entry>()
  const inflight = new Set<Promise<void>>()

  const save = (computerId: string, entry: Entry): Promise<void> => {
    const at = entry.at
    entry.persistedAt = at
    entry.connecting = false
    const write = opts.db
      .run(SAVE_SQL, [entry.healthJson, at, computerId, at])
      .then(
        () => undefined,
        (err: unknown) => {
          // Not saved: the next beat tries again.
          if (entry.persistedAt === at) entry.persistedAt = null
          onError(err)
        }
      )
      .finally(() => inflight.delete(write))
    inflight.add(write)
    return write
  }

  const flush = async (computerId: string): Promise<void> => {
    const entry = entries.get(computerId)
    if (!entry) return
    if (entry.persistedAt === null || entry.persistedAt < entry.at) await save(computerId, entry)
    entry.connecting = true
  }

  return {
    record(computerId, health, receivedAt) {
      let entry = entries.get(computerId)
      if (entry && receivedAt < entry.at) return
      const healthJson = JSON.stringify(health)
      if (!entry) {
        entry = { at: receivedAt, healthJson, persistedAt: null, connecting: true }
        entries.set(computerId, entry)
      } else {
        entry.at = receivedAt
        entry.healthJson = healthJson
      }
      if (
        entry.connecting ||
        entry.persistedAt === null ||
        receivedAt - entry.persistedAt >= every
      ) {
        void save(computerId, entry)
      }
    },
    flush,
    async flushAll() {
      await Promise.all([...entries.keys()].map(flush))
    },
    latest(computerId) {
      const entry = entries.get(computerId)
      return entry ? { last_seen_at: entry.at, health_json: entry.healthJson } : null
    },
    async idle() {
      while (inflight.size > 0) await Promise.all([...inflight])
    }
  }
}

let current: HeartbeatPersister | null = null

/** The hub's persister, read by every store read of a computer row (null: rows as stored). */
export function setComputerHeartbeats(persister: HeartbeatPersister | null): void {
  current = persister
}

/**
 * The hub is stopping: every computer's latest beat into its row, and every write
 * already started finished — before the database closes (server.ts `stop`).
 */
export async function flushComputerHeartbeats(): Promise<void> {
  if (!current) return
  await current.flushAll()
  await current.idle()
}

/**
 * `row` with the newer of its stored heartbeat and the one in memory. A revoked
 * computer keeps its stored one: its beats are never saved either.
 */
export function withLatestHeartbeat<T extends HeartbeatColumns & { revoked_at?: number | null }>(
  computerId: string,
  row: T
): T {
  if (!current || (row.revoked_at !== undefined && row.revoked_at !== null)) return row
  const latest = current.latest(computerId)
  if (!latest || (row.last_seen_at !== null && row.last_seen_at >= latest.last_seen_at)) return row
  return { ...row, last_seen_at: latest.last_seen_at, health_json: latest.health_json }
}
