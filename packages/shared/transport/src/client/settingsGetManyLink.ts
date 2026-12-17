import type { Operation, TRPCLink } from '@trpc/client'
import type { AnyTRPCRouter } from '@trpc/server'
import { observable, type Observer } from '@trpc/server/observable'

export interface SettingsGetManyLinkOpts {
  /** Does this hub serve `settings.getMany` (feature `settings-get-many`)? */
  hubHasGetMany: () => Promise<boolean>
}

/** The most keys one `settings.getMany` carries (the hub's `SETTINGS_GET_MANY_MAX`). */
const MAX_KEYS = 64

type Envelope = { result?: { data?: unknown } }
// biome-ignore lint/suspicious/noExplicitAny: a link forwards whatever envelope it is given
type AnyObserver = Observer<any, any>

interface Waiter {
  op: Operation
  observer: AnyObserver
  done: boolean
}

/**
 * One read for the settings a window asks for together. Components read settings one
 * key at a time (`settings.get`) as they mount — a task page a dozen in the same
 * moment. The reads made in the same tick go as ONE `settings.getMany`, and each
 * caller gets its own key's value back, as `settings.get` would have answered it:
 *
 * - A lone read, and every read to a hub without `getMany` (older than the feature),
 *   goes as itself, as before.
 * - The same key read twice in a tick is read once.
 * - A failed `getMany` (refused, e.g. one key's project not readable) falls back to
 *   the single reads, so each caller gets exactly what its own read gets.
 *
 * Placed after the device-settings link: a device key answered on this device never
 * reaches it.
 */
export function settingsGetManyLink<TRouter extends AnyTRPCRouter>(
  opts: SettingsGetManyLinkOpts
): TRPCLink<TRouter> {
  return () => {
    let batch: Map<string, Waiter[]> | null = null

    return ({ op, next }) => {
      const key = (op.input as { key?: unknown } | undefined)?.key
      if (op.path !== 'settings.get' || op.type !== 'query' || typeof key !== 'string') {
        return next(op)
      }
      return observable((observer) => {
        const waiter: Waiter = { op, observer, done: false }
        if (!batch) {
          const current = new Map<string, Waiter[]>()
          batch = current
          queueMicrotask(() => {
            batch = null
            flush(current)
          })
        }
        const waiters = batch.get(key)
        if (waiters) waiters.push(waiter)
        else batch.set(key, [waiter])
        return () => {
          waiter.done = true
        }
      })

      function flush(current: Map<string, Waiter[]>): void {
        const live = [...current].filter(([, ws]) => ws.some((w) => !w.done))
        if (live.length === 1) return readEach(live)
        void opts
          .hubHasGetMany()
          .catch(() => false)
          .then((supported) => {
            if (!supported) return readEach(live)
            for (let i = 0; i < live.length; i += MAX_KEYS) readMany(live.slice(i, i + MAX_KEYS))
          })
      }

      /** Each key as its own `settings.get` (shared by the key's callers). */
      function readEach(keys: Array<[string, Waiter[]]>): void {
        for (const [, waiters] of keys) {
          const first = waiters[0]
          // One caller: its own read, untouched (its abort cancels it).
          const read = waiters.length === 1 ? first.op : { ...first.op, signal: null }
          next(read).subscribe({
            next: (value) => each(waiters, (o) => o.next(value)),
            error: (err) => each(waiters, (o) => o.error(err)),
            complete: () => each(waiters, (o) => o.complete())
          })
        }
      }

      function readMany(keys: Array<[string, Waiter[]]>): void {
        const first = keys[0][1][0]
        let answered = false
        next({
          ...first.op,
          path: 'settings.getMany',
          input: { keys: keys.map(([k]) => k) },
          signal: null
        }).subscribe({
          next: (value) => {
            const data = (value as Envelope).result?.data as Record<string, unknown> | undefined
            if (!data || typeof data !== 'object') return
            answered = true
            for (const [k, waiters] of keys) {
              const result = {
                ...(value as object),
                result: { type: 'data', data: data[k] ?? null }
              }
              each(waiters, (o) => {
                o.next(result)
                o.complete()
              })
            }
          },
          error: () => {
            if (!answered) readEach(keys)
          },
          complete: () => {
            if (!answered) readEach(keys)
          }
        })
      }
    }
  }
}

function each(waiters: Waiter[], fn: (observer: AnyObserver) => void): void {
  for (const w of waiters) if (!w.done) fn(w.observer)
}
