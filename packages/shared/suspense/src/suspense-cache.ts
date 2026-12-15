import { use, useCallback, useSyncExternalStore } from 'react'

// `never[]` params keep the constraint contravariance-safe: a concrete
// `(id: string) => Promise<T>` is assignable to it, which `unknown[]` would
// reject under strictFunctionTypes.
type Fetcher = (...args: never[]) => Promise<unknown>
type Fetchers = Record<string, Fetcher>
type FetcherReturn<F> = F extends (...args: never[]) => Promise<infer R> ? R : never
type FetcherArgs<F> = F extends (...args: infer A) => unknown ? A : never

interface CacheEntry {
  promise: Promise<unknown>
  value?: unknown
  error?: unknown
  settled: boolean
}

/**
 * React-aware Suspense cache for async data fetching.
 *
 * - Caches promises by key+args, deduplicates in-flight requests
 * - Integrates with React via useSyncExternalStore — a change to an entry re-renders
 *   only that entry's readers (one open task tab per entry must not wake the others)
 * - Components use the `useData` hook which calls React 19's `use()` internally
 * - Tracks resolved values so prefetched data returns synchronously (no Suspense delay)
 * - Eviction prevents unbounded memory growth
 */
export interface SuspenseCache<F extends Fetchers> {
  /**
   * React hook: returns resolved data, suspends if pending, throws if rejected.
   * Must be called inside a <Suspense> boundary.
   * If data was prefetched and resolved, returns synchronously without suspending.
   */
  useData<K extends keyof F & string>(key: K, ...args: FetcherArgs<F[K]>): FetcherReturn<F[K]>

  /**
   * React hook: returns undefined while pending and throws on failure. A mounted
   * placeholder can update when data arrives without waiting for a Suspense retry.
   */
  useDataWhenReady<K extends keyof F & string>(
    key: K,
    ...args: FetcherArgs<F[K]>
  ): FetcherReturn<F[K]> | undefined

  /**
   * Start fetching data without suspending. Warms the cache so useData resolves instantly.
   * The returned promise settles (never rejects) once the entry has: from then on
   * useData returns — or throws — synchronously.
   */
  prefetch<K extends keyof F & string>(key: K, ...args: FetcherArgs<F[K]>): Promise<void>

  /**
   * Seed a resolved entry from data the caller already holds, so the first
   * useData returns synchronously instead of suspending on a fetch. Never
   * clobbers: an existing entry (in flight or settled) came from the fetcher,
   * which is the source of truth, so it wins over a client-side snapshot.
   */
  prime<K extends keyof F & string>(
    key: K,
    args: FetcherArgs<F[K]>,
    value: FetcherReturn<F[K]>
  ): void

  /**
   * The entry's value when it has resolved; undefined while in flight, failed, or
   * absent. Never fetches. For non-React callers that must decide on the data a
   * reader will get (e.g. after `prefetch` settled).
   */
  peek<K extends keyof F & string>(
    key: K,
    ...args: FetcherArgs<F[K]>
  ): FetcherReturn<F[K]> | undefined

  /** Invalidate a specific cache entry. Triggers re-render → re-suspend. */
  invalidate<K extends keyof F & string>(key: K, ...args: FetcherArgs<F[K]>): void

  /** Invalidate all entries for a given fetcher key. */
  invalidateAll<K extends keyof F & string>(key: K): void

  /** Remove a specific cache entry without triggering re-renders. Use on cleanup. */
  evict<K extends keyof F & string>(key: K, ...args: FetcherArgs<F[K]>): void
}

export function createSuspenseCache<F extends Fetchers>(fetchers: F): SuspenseCache<F> {
  const cache = new Map<string, CacheEntry>()
  // Per entry key: its readers, and a version useSyncExternalStore compares.
  const listeners = new Map<string, Set<() => void>>()
  const versions = new Map<string, number>()

  function subscribe(k: string, listener: () => void): () => void {
    let set = listeners.get(k)
    if (!set) listeners.set(k, (set = new Set()))
    set.add(listener)
    return () => {
      set.delete(listener)
      if (set.size === 0 && listeners.get(k) === set) listeners.delete(k)
    }
  }

  function notify(k: string): void {
    versions.set(k, (versions.get(k) ?? 0) + 1)
    listeners.get(k)?.forEach((l) => l())
  }

  function cacheKey(key: string, args: unknown[]): string {
    return args.length === 0 ? key : `${key}:${JSON.stringify(args)}`
  }

  function getOrFetch(key: string, args: unknown[]): CacheEntry {
    const k = cacheKey(key, args)
    let entry = cache.get(k)
    if (!entry) {
      // Keyed by plain string here, so the concrete fetcher's parameter types
      // are unrecoverable — arg correctness is enforced by the public
      // useData/prefetch signatures, which carry FetcherArgs<F[K]>.
      const fetcher = fetchers[key] as (...args: unknown[]) => Promise<unknown>
      const promise = fetcher(...args)
      entry = { promise, settled: false }
      const e = entry
      promise.then(
        (value) => {
          e.value = value
          e.settled = true
          notify(k)
        },
        (error) => {
          e.error = error
          e.settled = true
          notify(k)
        }
      )
      // Prevent unhandled rejection warnings. The original promise still rejects —
      // use() will re-throw into the error boundary. Failed entries stay in cache
      // until explicitly invalidated (allows error boundary to catch and display).
      promise.catch(() => {
        // Body is empty on purpose: this handler exists only to mark the
        // rejection handled, never to consume it — use() re-throws the same
        // rejection into the error boundary.
      })
      cache.set(k, entry)
    }
    return entry
  }

  function useEntry(key: string, args: unknown[]): CacheEntry {
    const k = cacheKey(key, args)
    const subscribeEntry = useCallback((listener: () => void) => subscribe(k, listener), [k])
    const getVersion = useCallback(() => versions.get(k) ?? 0, [k])
    useSyncExternalStore(subscribeEntry, getVersion, getVersion)
    return getOrFetch(key, args)
  }

  return {
    useData(key, ...args) {
      const entry = useEntry(key, args)
      // Entries are stored untyped (one string-keyed map for every fetcher);
      // the public signature is what ties a key back to its fetcher's return.
      type Data = FetcherReturn<F[typeof key]>
      if (entry.settled) {
        // Data already resolved — return synchronously, bypassing use() scheduling delay
        if (entry.error !== undefined) throw entry.error
        return entry.value as Data
      }
      // Not yet resolved — fall through to use() which will suspend
      return use(entry.promise) as Data
    },

    useDataWhenReady(key, ...args) {
      const entry = useEntry(key, args)
      if (entry.error !== undefined) throw entry.error
      return entry.value as FetcherReturn<F[typeof key]> | undefined
    },

    prefetch(key, ...args) {
      const entry = getOrFetch(key, args)
      return entry.promise.then(
        () => undefined,
        () => undefined
      )
    },

    peek(key, ...args) {
      const entry = cache.get(cacheKey(key, args))
      if (!entry?.settled || entry.error !== undefined) return undefined
      return entry.value as FetcherReturn<F[typeof key]>
    },

    prime(key, args, value) {
      const k = cacheKey(key, args)
      if (cache.has(k)) return
      cache.set(k, { promise: Promise.resolve(value), value, settled: true })
      notify(k)
    },

    invalidate(key, ...args) {
      const k = cacheKey(key, args)
      if (cache.delete(k)) notify(k)
    },

    invalidateAll(key) {
      const prefix = `${key}:`
      for (const k of [...cache.keys()]) {
        if (k === key || k.startsWith(prefix)) {
          cache.delete(k)
          notify(k)
        }
      }
    },

    evict(key, ...args) {
      cache.delete(cacheKey(key, args))
    }
  }
}
