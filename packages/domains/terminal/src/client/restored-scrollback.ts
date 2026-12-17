/**
 * What a terminal found in the scrollback it restored, for the page around it.
 *
 * A task page surfaces a dev-server URL its main agent printed before the page was up
 * (task/client/task-detail/useDevServerDetection.ts). The page's main terminal reads
 * the session's whole scrollback anyway as it mounts (`pty.attach`), so it notes the
 * last URL in it here, and the page reads the buffer itself (`pty.getBuffer`) only
 * when no terminal restores it: no terminal for that session on the page, or one that
 * re-adopted its cached xterm (no text read).
 *
 * @module terminal/client/restored-scrollback
 */
import { DEV_SERVER_URL_PATTERN } from '@slayzone/terminal-contracts'

/** How long a page waits for its terminal's restore before reading the buffer itself. */
export const RESTORE_WAIT_MS = 3_000
/** A restore older than this says nothing about a page opening now. */
const RESTORE_TTL_MS = 10_000

/** `{ url }`: restored, with its last URL (or none). null: not known here. */
export type RestoredDevServerUrl = { url: string | null } | null

const restores = new Map<string, { answer: RestoredDevServerUrl; at: number }>()
const waiters = new Map<string, Set<(answer: RestoredDevServerUrl) => void>>()

/** The last dev-server URL in `text` (0.0.0.0 read as localhost), or null. */
export function lastDevServerUrl(text: string): string | null {
  DEV_SERVER_URL_PATTERN.lastIndex = 0
  const matches = text.match(DEV_SERVER_URL_PATTERN)
  return matches ? matches[matches.length - 1].replace('0.0.0.0', 'localhost') : null
}

/**
 * A terminal restored `sessionId`: the scrollback it wrote (whole), or null when it
 * restored without reading it (its cached xterm).
 */
export function noteScrollbackRestored(sessionId: string, text: string | null): void {
  const now = Date.now()
  for (const [id, entry] of restores) if (now - entry.at > RESTORE_TTL_MS) restores.delete(id)
  const answer: RestoredDevServerUrl = text === null ? null : { url: lastDevServerUrl(text) }
  restores.set(sessionId, { answer, at: now })
  const pending = waiters.get(sessionId)
  waiters.delete(sessionId)
  for (const resolve of pending ?? []) resolve(answer)
}

/**
 * The last dev-server URL in `sessionId`'s scrollback, from its terminal's restore
 * (one that just happened, or one within `waitMs`). null: not known here.
 */
export function devServerUrlFromRestore(
  sessionId: string,
  waitMs: number = RESTORE_WAIT_MS
): Promise<RestoredDevServerUrl> {
  const entry = restores.get(sessionId)
  if (entry && Date.now() - entry.at <= RESTORE_TTL_MS) return Promise.resolve(entry.answer)
  return new Promise((resolve) => {
    let set = waiters.get(sessionId)
    if (!set) waiters.set(sessionId, (set = new Set()))
    const done = (answer: RestoredDevServerUrl): void => {
      clearTimeout(timer)
      resolve(answer)
    }
    const timer = setTimeout(() => {
      set.delete(done)
      if (set.size === 0 && waiters.get(sessionId) === set) waiters.delete(sessionId)
      resolve(null)
    }, waitMs)
    set.add(done)
  })
}

/** Test seam. */
export function __resetRestoredScrollbackForTest(): void {
  restores.clear()
  waiters.clear()
}
