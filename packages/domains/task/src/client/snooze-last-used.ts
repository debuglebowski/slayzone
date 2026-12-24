/**
 * The snooze used last, as it was said ("next week", "in 2 days"), not the moment it
 * meant: the Snooze dialog lists it first, read again from now. One for every place the
 * dialog opens from, and kept over restarts (localStorage; in memory where that fails).
 */
import { useMemo, useSyncExternalStore } from 'react'
import { z } from 'zod'

const lastSnoozeSchema = z.union([
  /** A preset, by id (`getSnoozePresets`). */
  z.object({ preset: z.string() }),
  /** A typed time, or a calendar pick as one ("2026-12-20 14:00"). */
  z.object({ text: z.string() })
])
export type LastSnooze = z.infer<typeof lastSnoozeSchema>

const KEY = 'slayzone:snooze-last-used'
const listeners = new Set<() => void>()
/** What could not be stored. */
let unsaved: string | null = null

function read(): string | null {
  if (unsaved !== null) return unsaved
  try {
    return window.localStorage.getItem(KEY)
  } catch {
    return null
  }
}

function write(raw: string | null): void {
  try {
    if (raw === null) window.localStorage.removeItem(KEY)
    else window.localStorage.setItem(KEY, raw)
    unsaved = null
  } catch {
    unsaved = raw
  }
  for (const changed of listeners) changed()
}

export const rememberSnooze = (used: LastSnooze): void => write(JSON.stringify(used))
export const forgetLastSnooze = (): void => write(null)

function subscribe(changed: () => void): () => void {
  // Another window's.
  const onStorage = (e: StorageEvent): void => {
    if (e.key === KEY || e.key === null) changed()
  }
  listeners.add(changed)
  window.addEventListener('storage', onStorage)
  return () => {
    listeners.delete(changed)
    window.removeEventListener('storage', onStorage)
  }
}

function parse(raw: string | null): LastSnooze | null {
  if (!raw) return null
  try {
    return lastSnoozeSchema.safeParse(JSON.parse(raw)).data ?? null
  } catch {
    return null
  }
}

/** The snooze used last, null before the first. */
export function useLastSnooze(): LastSnooze | null {
  const raw = useSyncExternalStore(subscribe, read)
  return useMemo(() => parse(raw), [raw])
}
