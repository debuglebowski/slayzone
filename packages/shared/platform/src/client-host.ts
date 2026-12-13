/**
 * The client host — the process on THIS device that owns what belongs to the device
 * and not to a hub: the theme mode, the labs flags, the keyboard-shortcut overrides,
 * the native menu and its accelerators, the app zoom and the auto-updater
 * (ARCHITECTURE.md, "client-local host work").
 *
 * The renderer reaches it directly — Electron main over preload IPC
 * (the preload's `clientHost`, app/src/main/client-host-ipc.ts), the web shell over
 * `localStorage`, the chromium shell over its Mojo key-value store
 * (`createStorageClientHost` below) — and never through a hub. A hub cannot answer
 * for a device it does not run on (a remote hub, a second machine), and a hub's
 * events must not drive this device's menu actions (a hostile hub could otherwise
 * trigger a screenshot of the active browser view or reload the app).
 *
 * Deliberately generic over the wire (`invoke(method, args)` + one event stream),
 * typed by `ClientHostMethods` / `ClientHostEvents` at both ends — the same shape as
 * the browser host (`ElectronBrowserHost`).
 *
 * Pure TypeScript, no Node or DOM imports: Electron main, both shells and the
 * renderer import it.
 */

export type ThemePreference = 'light' | 'dark' | 'system'
export type EffectiveTheme = 'dark' | 'light'
/** Every labs flag (Settings › Labs): this device's own, off unless turned on. */
export const LAB_FLAGS = ['testsPanel', 'loopMode', 'superSlay'] as const
export type LabFlag = (typeof LAB_FLAGS)[number]
export type ShortcutOverrideMap = Record<string, string | null>
export type ZoomCommand = 'in' | 'out' | 'reset'

/** Auto-updater progress (`update-status`). */
export type UpdateStatus =
  | { type: 'checking' }
  | { type: 'downloading'; percent: number }
  | { type: 'downloaded'; version: string }
  | { type: 'not-available' }
  | { type: 'error'; message: string }

/** How a browser sign-in ended (`oauth.loopback`). */
export type OAuthLoopbackResult =
  | { status: 'ok'; code: string; redirectUri: string }
  | { status: 'denied'; error: string }
  | { status: 'timeout' | 'cancelled' | 'unsupported' }

/** Everything the device keeps for itself, in one read. */
export interface ClientSettingsSnapshot {
  /** The stored theme mode ('system' = follow the OS). */
  theme: ThemePreference
  /** What the mode resolves to right now. */
  effectiveTheme: EffectiveTheme
  labs: Record<LabFlag, boolean>
  /** Shortcut overrides; `null` = explicitly unbound. */
  shortcuts: ShortcutOverrideMap
  /**
   * This device's map is authoritative: the one-time copy of the hub's overrides
   * happened, or the person edited shortcuts here (D1). Either way the hub's map
   * must never overwrite it again.
   */
  shortcutsOwnedByDevice: boolean
  /**
   * This device's region as a BCP 47 locale (`en-SE`): what dates and times format in
   * unless Settings › Date & time format picks one (`@slayzone/date-format`). Electron
   * main reads the OS region (macOS `AppleLocale`); null = the runtime's own default
   * (a browser shell's language already is the user's).
   */
  systemLocale: string | null
}

export interface ClientHostMethods {
  'settings.snapshot': () => ClientSettingsSnapshot
  /** Apply + persist the mode; returns what it resolves to. */
  'theme.set': (preference: ThemePreference) => EffectiveTheme
  'labs.set': (flag: LabFlag, on: boolean) => void
  /**
   * Replace the whole override map. `adoptedFromHub` (the one-time copy) or
   * `localEdit` (the person changed a shortcut here) also sets
   * `shortcutsOwnedByDevice`, in the same write. A plain write (load-time
   * normalization) leaves it as it is.
   */
  'shortcuts.set': (
    overrides: ShortcutOverrideMap,
    opts?: { adoptedFromHub?: boolean; localEdit?: boolean }
  ) => void
  'zoom.get': () => number
  'zoom.adjust': (command: ZoomCommand) => number
  'update.restart': () => void
  'update.check': () => void
  /**
   * Seconds since the person last used this computer (keyboard, mouse); null where the
   * shell cannot tell (web, chromium). SuperSlay's rest log counts long idle as away.
   */
  'idle.seconds': () => number | null
  /**
   * Sign in through the person's browser, back to a loopback on this computer (OAuth
   * for desktop apps, RFC 8252): opens `authorizeUrl` (https) with `redirect_uri` set
   * to that loopback, and resolves with the code it receives. The URL's `state` must
   * come back unchanged. `unsupported`: this shell cannot (web, chromium).
   */
  'oauth.loopback': (authorizeUrl: string) => OAuthLoopbackResult
}
export type ClientHostMethod = keyof ClientHostMethods

export const CLIENT_HOST_METHODS = [
  'settings.snapshot',
  'theme.set',
  'labs.set',
  'shortcuts.set',
  'zoom.get',
  'zoom.adjust',
  'update.restart',
  'update.check',
  'idle.seconds',
  'oauth.loopback'
] as const satisfies readonly ClientHostMethod[]

/** Event → payload (`undefined` = a bare signal). */
export interface ClientHostEvents {
  'go-home': undefined
  /** Back / forward through the window's places — a trackpad swipe (`nav-history.ts`). */
  'navigate-back': undefined
  'navigate-forward': undefined
  'toggle-global-agent-panel': undefined
  'toggle-agent-status-panel': undefined
  'open-settings': undefined
  'open-project-settings': undefined
  'new-temporary-task': undefined
  'screenshot-trigger': undefined
  'close-current-focus': undefined
  'close-active-task': undefined
  'sync-session-id': undefined
  'reload-browser': undefined
  'reload-app': undefined
  'zoom-factor-changed': number
  /** Sticky: the host replays the last one to a renderer that subscribes later. */
  'update-status': UpdateStatus
  /** A `slayzone://task/<id>` link opened on this device. */
  'open-task': { taskId: string; background?: boolean }
  /** Theme, labs or shortcuts changed (any window, or the OS dark/light toggle). */
  'settings-changed': ClientSettingsSnapshot
  /**
   * This window is being dragged (by its title bar or a drag region, whose presses the
   * page never sees): once as a drag starts (macOS, Windows), as it moves (Linux). Only
   * the dragged window's renderers get it (`CLIENT_HOST_WINDOW_EVENTS`).
   */
  'window-will-move': undefined
}
export type ClientHostEvent = keyof ClientHostEvents

export const CLIENT_HOST_EVENTS = [
  'go-home',
  'navigate-back',
  'navigate-forward',
  'toggle-global-agent-panel',
  'toggle-agent-status-panel',
  'open-settings',
  'open-project-settings',
  'new-temporary-task',
  'screenshot-trigger',
  'close-current-focus',
  'close-active-task',
  'sync-session-id',
  'reload-browser',
  'reload-app',
  'zoom-factor-changed',
  'update-status',
  'open-task',
  'settings-changed',
  'window-will-move'
] as const satisfies readonly ClientHostEvent[]

/** The events of one window, sent to its own renderers only — never broadcast. */
export const CLIENT_HOST_WINDOW_EVENTS = [
  'window-will-move'
] as const satisfies readonly ClientHostEvent[]
export type ClientHostWindowEvent = (typeof CLIENT_HOST_WINDOW_EVENTS)[number]

/** Electron-style listener args per event (for a `TypedEmitter`). */
export type ClientEventMap = {
  [E in ClientHostEvent]: ClientHostEvents[E] extends undefined ? [] : [ClientHostEvents[E]]
}

/**
 * The raw, untyped surface each shell installs as the `clientHost` of its `api` global.
 * `@slayzone/transport/client`'s `getClientHost()` is the typed reader.
 */
export interface ElectronClientHost {
  /** One `ClientHostMethods` call. */
  invoke: (method: string, args: unknown[]) => Promise<unknown>
  /** Every host event. The first listener subscribes this renderer; it then gets the
   *  last `update-status` (if any) before live events. */
  on: (listener: (event: string, payload: unknown) => void) => () => void
}

// ── storage-backed host (web shell, chromium shell) ─────────────────────────────

/** A string key-value store, sync (`localStorage`) or async (Mojo KV). */
export interface ClientHostKv {
  get: (key: string) => string | null | Promise<string | null>
  set: (key: string, value: string) => void | Promise<void>
}

const KEY = {
  theme: 'slayzone:client:theme',
  labs: 'slayzone:client:labs',
  shortcuts: 'slayzone:client:shortcuts',
  adopted: 'slayzone:client:shortcuts-owned-by-device'
} as const

const parseJson = (raw: string | null): unknown => {
  if (raw === null) return null
  try {
    return JSON.parse(raw)
  } catch {
    return null
  }
}

const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v)

const asTheme = (v: unknown): ThemePreference =>
  v === 'light' || v === 'dark' || v === 'system' ? v : 'system'

/**
 * A client host over a key-value store, for a shell with no native process of its
 * own to hold device settings. Theme, labs and shortcuts persist in the store;
 * there is no native menu, app zoom (the browser owns it) or updater, so those are
 * inert. Events are local to this page: `settings-changed` after each write.
 *
 * Defaults match what those shells showed before: theme 'system', labs off.
 */
export function createStorageClientHost(opts: {
  kv: ClientHostKv
  /** The OS scheme, for 'system' (`prefers-color-scheme`). */
  systemTheme: () => EffectiveTheme
  /**
   * Another page on the same store wrote it (web-shell tabs: the `storage` event).
   * Called once with the callback to run then; this host re-reads and emits
   * `settings-changed`.
   */
  watch?: (onExternalChange: () => void) => void
}): ElectronClientHost {
  const { kv } = opts
  const listeners = new Set<(event: string, payload: unknown) => void>()
  const emit = (event: ClientHostEvent, payload: unknown): void => {
    for (const l of [...listeners]) l(event, payload)
  }

  // The shortcut map this page last read. Several pages share one store (web-shell
  // tabs), and the store saves whole maps: a write applies only the keys THIS page
  // changed relative to what it saw, over the store's current map — so a stale page
  // never drops another page's edit.
  let seenShortcuts: ShortcutOverrideMap = {}

  const readShortcuts = async (): Promise<ShortcutOverrideMap> => {
    const s = parseJson(await kv.get(KEY.shortcuts))
    const map: ShortcutOverrideMap = {}
    if (isRecord(s)) {
      for (const [k, v] of Object.entries(s)) if (typeof v === 'string' || v === null) map[k] = v
    }
    return map
  }

  const snapshot = async (): Promise<ClientSettingsSnapshot> => {
    const [theme, labs, map, adopted] = await Promise.all([
      kv.get(KEY.theme),
      kv.get(KEY.labs),
      readShortcuts(),
      kv.get(KEY.adopted)
    ])
    const pref = asTheme(theme)
    const l = parseJson(labs)
    seenShortcuts = map
    return {
      theme: pref,
      effectiveTheme: pref === 'system' ? opts.systemTheme() : pref,
      labs: Object.fromEntries(LAB_FLAGS.map((f) => [f, isRecord(l) && l[f] === true])) as Record<
        LabFlag,
        boolean
      >,
      shortcuts: map,
      shortcutsOwnedByDevice: adopted === '1',
      systemLocale: null
    }
  }

  // Shortcut writes run one at a time, each re-reading the store, so the adoption's
  // check-and-set below is atomic within this page. (Pages on one store — web-shell
  // tabs — have no shared lock; the re-read still sees another page's marker.)
  let shortcutWrites: Promise<unknown> = Promise.resolve()
  const serialized = (fn: () => Promise<void>): Promise<void> => {
    const run = shortcutWrites.then(fn)
    shortcutWrites = run.catch(() => undefined)
    return run
  }

  const writeShortcuts = async (
    overrides: ShortcutOverrideMap,
    o?: { adoptedFromHub?: boolean; localEdit?: boolean }
  ): Promise<void> => {
    // The one-time adoption is compare-and-set: once the device owns the map (a
    // local edit, or an earlier adoption — in any page), it is a no-op.
    if (o?.adoptedFromHub && (await kv.get(KEY.adopted)) === '1') return
    const next = isRecord(overrides) ? overrides : {}
    const merged = await readShortcuts()
    for (const k of new Set([...Object.keys(seenShortcuts), ...Object.keys(next)])) {
      const was = Object.hasOwn(seenShortcuts, k) ? seenShortcuts[k] : undefined
      const now = Object.hasOwn(next, k) ? next[k] : undefined
      if (was === now) continue
      if (now === undefined) delete merged[k]
      else merged[k] = now
    }
    await kv.set(KEY.shortcuts, JSON.stringify(merged))
    if (o?.adoptedFromHub || o?.localEdit) await kv.set(KEY.adopted, '1')
    await changed()
  }

  const changed = async (): Promise<void> => emit('settings-changed', await snapshot())
  opts.watch?.(() => {
    void changed().catch(() => undefined)
  })

  const methods: { [K in ClientHostMethod]: (...args: never[]) => unknown } = {
    'settings.snapshot': () => snapshot(),
    'theme.set': async (pref: ThemePreference) => {
      const next = asTheme(pref)
      await kv.set(KEY.theme, next)
      await changed()
      return next === 'system' ? opts.systemTheme() : next
    },
    'labs.set': async (flag: LabFlag, on: boolean) => {
      const { labs } = await snapshot()
      await kv.set(KEY.labs, JSON.stringify({ ...labs, [flag]: on === true }))
      await changed()
    },
    'shortcuts.set': (
      overrides: ShortcutOverrideMap,
      o?: { adoptedFromHub?: boolean; localEdit?: boolean }
    ): Promise<void> => serialized(() => writeShortcuts(overrides, o)),
    'zoom.get': () => 1,
    'zoom.adjust': () => 1,
    'update.restart': () => undefined,
    'update.check': () => undefined,
    'idle.seconds': () => null,
    'oauth.loopback': () => ({ status: 'unsupported' as const })
  }

  return {
    invoke: async (method, args) => {
      const fn = (methods as unknown as Record<string, ((...a: unknown[]) => unknown) | undefined>)[
        method
      ]
      if (!Object.hasOwn(methods, method) || !fn) {
        throw new Error(`client host: unknown method ${method}`)
      }
      return await fn(...(Array.isArray(args) ? args : []))
    },
    on: (listener) => {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    }
  }
}
