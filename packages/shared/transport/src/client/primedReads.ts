/**
 * Primed reads: answers to single reads that arrived inside a bigger one.
 *
 * A bundled read (`task.openPage`: a task page's details, tabs, settings and its
 * agent's live state) answers what several components would each ask for on their
 * own, one after the other as they mount. The bundle primes each part here under
 * the read it stands for — same client, procedure path and input — and each
 * component's own read, wrapped in {@link readPrimedOr}, takes it instead of going
 * to the hub.
 *
 * - ONE USE. A primed answer replaces exactly one read; the next read of the same
 *   thing goes to the hub as before (a later refresh must see later state).
 * - SHORT-LIVED. Only an answer younger than its ttl is used, counted from when it
 *   arrived: priming happens when the user asks for the page, and the reads follow
 *   as it mounts. An unused one is dropped.
 * - PENDING IS FINE. A component that reads while the bundle is still in flight
 *   waits for it instead of sending the same read again.
 * - A MISS IS NOT AN ERROR. The bundle may not carry a part (an older hub, a refused
 *   section, a failed request): the read then runs as it always did.
 *
 * Keyed by the client object (one per hub), so the same ids on two hubs never mix.
 *
 * @module transport/client/primedReads
 */

/** How long a primed answer may stand in for a read, from when it arrived. */
export const PRIMED_READ_TTL_MS = 10_000

/** A primed answer: the value, or null when the bundle did not carry this part. */
export type PrimedAnswer<T> = { value: T } | null

interface Entry {
  answer: Promise<PrimedAnswer<unknown>>
  /** Unknown while pending; then when it may no longer be used. */
  expiresAt: number
}

// Clients are one per hub and live as long as the app; a client's map is dropped
// once it holds nothing (see `sweep`), so a closed hub's client is not kept.
const byClient = new Map<object, Map<string, Entry>>()

/** Drop answers whose time ran out (an unused prime), and empty client maps. */
function sweep(now: number): void {
  for (const [client, entries] of byClient) {
    for (const [key, entry] of entries) if (entry.expiresAt <= now) entries.delete(key)
    if (entries.size === 0) byClient.delete(client)
  }
}

function keyOf(path: string, input: unknown): string {
  return `${path}\u0000${stableJson(input)}`
}

function stableJson(value: unknown): string {
  if (value === undefined) return ''
  if (value === null || typeof value !== 'object') return JSON.stringify(value)
  if (Array.isArray(value)) return `[${value.map(stableJson).join(',')}]`
  const keys = Object.keys(value as Record<string, unknown>)
    .filter((k) => (value as Record<string, unknown>)[k] !== undefined)
    .sort()
  return `{${keys
    .map((k) => `${JSON.stringify(k)}:${stableJson((value as Record<string, unknown>)[k])}`)
    .join(',')}}`
}

/**
 * Prime the read `path(input)` on `client` with `answer` (pending or settled). A
 * rejected or null answer is a miss. Replaces an earlier primed answer.
 */
export function primeRead<T>(
  client: object,
  path: string,
  input: unknown,
  answer: PrimedAnswer<T> | Promise<PrimedAnswer<T>>,
  ttlMs: number = PRIMED_READ_TTL_MS
): void {
  sweep(Date.now())
  let entries = byClient.get(client)
  if (!entries) byClient.set(client, (entries = new Map()))
  const key = keyOf(path, input)
  const settled = Promise.resolve(answer).catch(() => null)
  const entry: Entry = { answer: settled, expiresAt: Number.POSITIVE_INFINITY }
  entries.set(key, entry)
  void settled.then(() => {
    entry.expiresAt = Date.now() + ttlMs
  })
}

/** Whether a usable primed answer waits for `path(input)` (does not take it). */
export function primedRead(client: object, path: string, input: unknown): boolean {
  const entry = byClient.get(client)?.get(keyOf(path, input))
  return entry !== undefined && entry.expiresAt > Date.now()
}

function take(client: object, path: string, input: unknown): Entry | null {
  const entries = byClient.get(client)
  if (!entries) return null
  const key = keyOf(path, input)
  const entry = entries.get(key)
  if (!entry) return null
  entries.delete(key)
  if (entries.size === 0) byClient.delete(client)
  return entry.expiresAt > Date.now() ? entry : null
}

/**
 * The primed answer for `path(input)` if one is waiting (taken: used once), else
 * `read()`. A miss runs `read()` too.
 */
export async function readPrimedOr<T>(
  client: object,
  path: string,
  input: unknown,
  read: () => Promise<T>
): Promise<T> {
  const entry = take(client, path, input)
  if (entry) {
    const answer = await entry.answer
    // Arrived, but only after its time ran out: not used.
    if (answer && entry.expiresAt > Date.now()) return answer.value as T
  }
  return read()
}

/**
 * A query's options (`trpc.x.queryOptions(...)`) whose read takes a primed answer
 * for `path(input)` first, else runs the query's own read (with its abort signal).
 * Options without a read (a disabled query's `skipToken`) are returned as they are.
 */
export function primedQuery<T extends { queryFn?: unknown }>(
  client: object,
  path: string,
  input: unknown,
  options: T
): T {
  const queryFn = options.queryFn
  if (typeof queryFn !== 'function') return options
  return {
    ...options,
    queryFn: (context: unknown) => readPrimedOr(client, path, input, () => queryFn(context))
  }
}

/** Drop every primed answer on `client` (e.g. its hub's socket reopened). */
export function clearPrimedReads(client: object): void {
  byClient.delete(client)
}

/** Test seam. */
export function __resetPrimedReadsForTest(): void {
  byClient.clear()
}
