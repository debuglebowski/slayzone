import { useEffect, useSyncExternalStore } from 'react'
import {
  createStorageClientHost,
  type ClientHostEvent,
  type ClientHostEvents,
  type ClientHostMethod,
  type ClientHostMethods,
  type ClientSettingsSnapshot,
  type ElectronClientHost,
  type ShortcutOverrideMap,
  type UpdateStatus
} from '@slayzone/platform/client-host'
import { electronBootstrap } from './electron-bootstrap'
import { useStableCallback } from './useStableCallback'

/**
 * The typed client for THIS device's client host (`@slayzone/platform/client-host`):
 * theme mode, labs flags, shortcut overrides, app zoom, updates, and the native-menu
 * / accelerator events. Electron main over IPC on the desktop, the shell's own store
 * in the web and chromium shells — never a hub.
 *
 * Where the shell installed no host (unit tests, a partial host), an in-memory one
 * answers with the shells' defaults, so readers never branch on "is there a host".
 */
export interface ClientHost {
  call<K extends ClientHostMethod>(
    method: K,
    ...args: Parameters<ClientHostMethods[K]>
  ): Promise<Awaited<ReturnType<ClientHostMethods[K]>>>
  on<E extends ClientHostEvent>(
    event: E,
    listener: (payload: ClientHostEvents[E]) => void
  ): () => void
}

/**
 * The update status a later listener is given first: only a finished download (the
 * restart button). An error or "you're on the latest version" is a one-off toast and
 * must not reappear in a window opened later; a new download supersedes it.
 */
function nextStickyUpdate(prev: UpdateStatus | null, status: UpdateStatus): UpdateStatus | null {
  if (status.type === 'downloaded') return status
  if (status.type === 'downloading') return null
  return prev
}

let cached: { raw: ElectronClientHost; client: ClientHost } | null = null
let fallback: ElectronClientHost | null = null

/** Electron wraps a host error as "Error invoking remote method '…': Error: <message>". */
function withoutIpcPrefix(err: unknown): Error {
  const message = err instanceof Error ? err.message : String(err)
  return new Error(message.replace(/^Error invoking remote method '[^']*': (?:\w*Error: )?/, ''))
}

function memoryFallback(): ElectronClientHost {
  if (!fallback) {
    const data = new Map<string, string>()
    fallback = createStorageClientHost({
      kv: { get: (k) => data.get(k) ?? null, set: (k, v) => void data.set(k, v) },
      systemTheme: () =>
        typeof matchMedia === 'function' && !matchMedia('(prefers-color-scheme: dark)').matches
          ? 'light'
          : 'dark'
    })
  }
  return fallback
}

function wrap(raw: ElectronClientHost): ClientHost {
  let stickyUpdate: UpdateStatus | null = null
  // One raw subscription for the whole renderer, so sticky values are seen even
  // before anyone listens to them.
  const listeners = new Set<(event: string, payload: unknown) => void>()
  let subscribed = false
  const ensureSubscribed = (): void => {
    if (subscribed) return
    subscribed = true
    raw.on((event, payload) => {
      if (event === 'update-status') {
        stickyUpdate = nextStickyUpdate(stickyUpdate, payload as UpdateStatus)
      }
      for (const l of [...listeners]) l(event, payload)
    })
  }
  return {
    call: (method, ...args) =>
      (
        raw.invoke(method, args) as Promise<Awaited<ReturnType<ClientHostMethods[typeof method]>>>
      ).catch((err: unknown) => {
        throw withoutIpcPrefix(err)
      }),
    on: (event, listener) => {
      ensureSubscribed()
      const l = (name: string, payload: unknown): void => {
        if (name === event) listener(payload as ClientHostEvents[typeof event])
      }
      listeners.add(l)
      if (event === 'update-status' && stickyUpdate) {
        listener(stickyUpdate as ClientHostEvents[typeof event])
      }
      return () => {
        listeners.delete(l)
      }
    }
  }
}

export function getClientHost(): ClientHost {
  const raw = electronBootstrap.clientHost() ?? memoryFallback()
  if (cached?.raw === raw) return cached.client
  cached = { raw, client: wrap(raw) }
  return cached.client
}

/** Tests only: forget the cached host (a new `window.api` per test). */
export function __resetClientHostForTests(): void {
  cached = null
  fallback = null
  snapshot = null
  snapshotLoading = null
}

/**
 * Listen to one client-host event for the component's lifetime. The handler may
 * change between renders without re-subscribing; `enabled: false` pauses it.
 */
export function useClientHostEvent<E extends ClientHostEvent>(
  event: E,
  handler: (payload: ClientHostEvents[E]) => void,
  opts: { enabled?: boolean } = {}
): void {
  const enabled = opts.enabled !== false
  const stable = useStableCallback(handler)
  useEffect(() => {
    if (!enabled) return
    return getClientHost().on(event, stable)
  }, [event, enabled, stable])
}

// ── the settings snapshot, shared by every reader in this renderer ──────────────

let snapshot: ClientSettingsSnapshot | null = null
let snapshotLoading: Promise<ClientSettingsSnapshot> | null = null
const snapshotListeners = new Set<() => void>()
let snapshotWired: ClientHost | null = null

const setSnapshot = (next: ClientSettingsSnapshot): void => {
  snapshot = next
  for (const l of [...snapshotListeners]) l()
}

/** Read (once) and keep current this device's client settings. */
export function loadClientSettings(): Promise<ClientSettingsSnapshot> {
  const host = getClientHost()
  if (snapshotWired !== host) {
    snapshotWired = host
    host.on('settings-changed', setSnapshot)
    snapshotLoading = null
  }
  if (snapshot && snapshotLoading) return Promise.resolve(snapshot)
  snapshotLoading ??= host.call('settings.snapshot').then((s) => {
    setSnapshot(s)
    return s
  })
  return snapshotLoading
}

/** This device's theme / labs / shortcuts; null until the first read lands. */
export function useClientSettings(): ClientSettingsSnapshot | null {
  return useSyncExternalStore(
    (onChange) => {
      snapshotListeners.add(onChange)
      void loadClientSettings().catch(() => undefined)
      return () => {
        snapshotListeners.delete(onChange)
      }
    },
    () => snapshot,
    () => null
  )
}

// ── keyboard shortcuts (`@slayzone/ui`'s `ShortcutBackend`, structurally) ─────────

export interface ClientHostShortcutBackend {
  load: () => Promise<ShortcutOverrideMap | null>
  /** `userEdit`: the person changed a shortcut — the device's map now wins over the
   *  hub's for good (a later adoption skips). Load-time normalization is not one. */
  save: (overrides: ShortcutOverrideMap, opts?: { userEdit?: boolean }) => Promise<void>
  onChanged: (listener: (overrides: ShortcutOverrideMap) => void) => () => void
}

/**
 * The shortcut store's persistence on this device's client host (D1). `mirror`
 * copies each USER EDIT to the default hub as best effort (older app versions on the
 * same hub, and a new device's one-time adoption, read it there); its failure is
 * logged, never surfaced. Never a load-time normalization write: before the one-time
 * adoption succeeded, that map is the stale pre-0.36 copy, and mirroring it would
 * overwrite the hub's real map — which the next boot's adoption would copy back.
 * `ready` (the one-time adoption) is awaited before the first load, so the store never
 * shows the pre-adoption map.
 *
 * `readHubMap` (the hub's map, normalized): a user edit made while the adoption has
 * not succeeded yet (the hub was unreachable, or not signed in, at boot) is shown at
 * once but NOT claimed for the device — the map under it is that stale copy. The
 * edited keys are kept, and once the hub's map can be read they are laid over it,
 * written as the device's own and mirrored: the hub's other overrides survive.
 * Retried every `retryMs` (doubling, to 5 min) for the session; an app quit before
 * then leaves the next boot's adoption to copy the hub's map (that one edit is lost,
 * never the whole map). Without `readHubMap`, such an edit claims the map at once.
 */
export function clientHostShortcutBackend(opts: {
  host?: ClientHost
  mirror?: (json: string) => Promise<unknown>
  ready?: Promise<unknown>
  readHubMap?: () => Promise<ShortcutOverrideMap>
  retryMs?: number
}): ClientHostShortcutBackend {
  const host = (): ClientHost => opts.host ?? getClientHost()
  const mirror = (overrides: ShortcutOverrideMap): void => {
    opts.mirror?.(JSON.stringify(overrides)).catch((err: unknown) => {
      console.warn('[shortcuts] mirror to the hub failed:', err)
    })
  }
  // Edits made before the adoption: key → value (`null` = disabled), or removed.
  const pendingSet = new Map<string, string | null>()
  const pendingRemoved = new Set<string>()
  let pendingVersion = 0
  let reconciling: Promise<void> | null = null
  let retryTimer: ReturnType<typeof setTimeout> | null = null
  const firstRetryMs = opts.retryMs ?? 2_000
  let retryMs = firstRetryMs

  const overlayPending = (base: ShortcutOverrideMap): ShortcutOverrideMap => {
    const next = { ...base }
    for (const k of pendingRemoved) delete next[k]
    for (const [k, v] of pendingSet) next[k] = v
    return next
  }

  const reconcile = (): Promise<void> => {
    reconciling ??= (async () => {
      const version = pendingVersion
      const snap = await host().call('settings.snapshot')
      // Another window adopted (or edited) meanwhile: its map is the base now.
      const base = snap.shortcutsOwnedByDevice ? snap.shortcuts : await opts.readHubMap!()
      const next = overlayPending(base)
      await host().call('shortcuts.set', next, { localEdit: true })
      retryMs = firstRetryMs
      // An edit that came in while the hub was being read is not in `next`: run again
      // (the device owns the map now, so that pass lays the pending keys over it).
      if (version !== pendingVersion) {
        queueMicrotask(() => void reconcile())
        return
      }
      pendingSet.clear()
      pendingRemoved.clear()
      mirror(next)
    })()
      .catch((err: unknown) => {
        console.warn('[shortcuts] cannot read the hub’s shortcuts yet; retrying:', err)
        retryTimer = setTimeout(() => {
          retryTimer = null
          void reconcile()
        }, retryMs)
        retryMs = Math.min(retryMs * 2, 5 * 60_000)
      })
      .finally(() => {
        reconciling = null
      })
    return reconciling
  }

  return {
    load: async () => {
      await opts.ready?.catch(() => undefined)
      return (await host().call('settings.snapshot')).shortcuts
    },
    save: async (overrides, saveOpts) => {
      if (!saveOpts?.userEdit) {
        await host().call('shortcuts.set', overrides)
        return
      }
      if (opts.readHubMap) {
        const before = await host().call('settings.snapshot')
        if (!before.shortcutsOwnedByDevice) {
          for (const k of new Set([...Object.keys(before.shortcuts), ...Object.keys(overrides)])) {
            const was = Object.hasOwn(before.shortcuts, k) ? before.shortcuts[k] : undefined
            const now = Object.hasOwn(overrides, k) ? overrides[k] : undefined
            if (was === now) continue
            if (now === undefined) {
              pendingSet.delete(k)
              pendingRemoved.add(k)
            } else {
              pendingRemoved.delete(k)
              pendingSet.set(k, now)
            }
          }
          pendingVersion++
          // Shown now; claimed (and mirrored) only on top of the hub's map.
          await host().call('shortcuts.set', overrides)
          if (!retryTimer) void reconcile()
          return
        }
      }
      await host().call('shortcuts.set', overrides, { localEdit: true })
      mirror(overrides)
    },
    onChanged: (listener) => host().on('settings-changed', (s) => listener(s.shortcuts))
  }
}
