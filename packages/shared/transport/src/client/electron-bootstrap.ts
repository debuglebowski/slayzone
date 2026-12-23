import type {
  ArtifactExportRequest,
  ArtifactExportResult,
  ElectronBootstrapAPI,
  ElectronBrowserHost,
  ElectronVoiceHost,
  HostSaveResult,
  SaveTargetOpenResult,
  SaveTargetRequest
} from '@slayzone/platform/electron-bootstrap-contract'
import type { ElectronClientHost } from '@slayzone/platform/client-host'
import type { HubEntry } from '@slayzone/platform/hub-registry'
import type {
  LocalComputerHubs,
  LocalComputerStatus
} from '@slayzone/platform/local-computer-status'

// The app-wide `ElectronAPI` type extends `ElectronBootstrapAPI` with no
// members of its own, so this and its own `Window.api` declaration are the
// identical type and merge cleanly.
declare global {
  interface Window {
    api: ElectronBootstrapAPI
  }
}

function api(): ElectronBootstrapAPI {
  return window.api
}

/**
 * Every call below is optional-chained against a FALLBACK, even though every
 * method is required on the `ElectronAPI` TYPE. The type is a promise about
 * what a real host implements; it is not runtime-enforced across the
 * `window.api` boundary, and a host can genuinely fall short of it — the
 * fork's `window-api-shim` degrades much of its surface, and a future or
 * partial web-shell build could too. Before this widening only `dataReady`/
 * `bootMark` were guarded; every other call was bare, so a missing method
 * threw an uncaught `TypeError` that could abort the very first data load
 * (`Terminal.tsx`'s bare `getPastePaths()` call is exactly this — it throws
 * on the fork today). A missing method degrading to a documented fallback,
 * the same way an explicit "not supported" `hubLogin` response already does,
 * is strictly better than a crash for a bootstrap-only, best-effort surface.
 *
 * Every fallback below is chosen to be exactly what a "not supported" answer
 * already looks like elsewhere in this same file (`{ok:false, error:...}`
 * for the methods with an error variant, an inert-but-valid empty value for
 * the read methods) — never a value a caller could mistake for success.
 */
const NOT_IMPLEMENTED = 'Not implemented by this host'
const SAVE_NOT_SUPPORTED = 'Saving files is not supported in this app'

/**
 * Query key for `electronBootstrap.getLocalComputerHubs()` — this device's computer
 * id on each hub it joined. One key, so every reader (Settings, the sidebar) shares
 * one cache entry.
 */
export const LOCAL_COMPUTER_HUBS_KEY = ['local-computer-hubs'] as const

export const electronBootstrap = {
  getServerUrl: () =>
    api().app.getServerUrl?.() ?? Promise.resolve({ mode: 'local' as const, url: '' }),
  // Pre-boot config not backed by the settings DB (computer/multi-hub — decided at boot).
  getBootConfig: () => api().app.getBootConfig?.() ?? Promise.resolve({ multiHub: false }),
  // Resolved multi-hub registry (local always first + present when multiHub on).
  getHubRegistry: () =>
    api().app.getHubRegistry?.() ?? Promise.resolve({ hubs: [] as HubEntry[], defaultHubId: '' }),
  // Per-hub bearer tokens (safeStorage-decrypted in main) for authed remote hubs.
  getHubTokens: () => api().app.getHubTokens?.() ?? Promise.resolve({}),
  // A host without token events (web shell, fork shim) never changes them under a window.
  onHubTokensChanged: (listener: (hubId: string) => void): (() => void) =>
    api().app.onHubTokensChanged?.(listener) ?? (() => undefined),
  /** The host's wake events, or null where it has none (ticker fallback, hostResume.ts). */
  hostWakeBridge: (): ((listener: () => void) => () => void) | null => {
    const onHostWake = api().app.onHostWake
    return onHostWake ? (listener) => onHostWake(listener) : null
  },
  /** The host's local-hub events, or null where it runs none (localHubUp.ts). */
  localHubUpBridge: (): ((listener: (port: number) => void) => () => void) | null => {
    const onLocalHubUp = api().app.onLocalHubUp
    return onLocalHubUp ? (listener) => onLocalHubUp(listener) : null
  },
  // A host without the check (a main/preload from before it) cannot say whether a
  // bearer is stored, so `unreachable` (unknown), never `none` (no bearer). Hosts with
  // no bearer store at all (web shell, fork shim) implement it and answer `none`.
  checkHubSession: (payload: { hubId: string; url: string }) =>
    api().app.checkHubSession?.(payload) ?? Promise.resolve({ state: 'unreachable' as const }),
  setHubToken: (payload: { hubId: string; token: string }) =>
    api().app.setHubToken?.(payload) ?? Promise.resolve({ ok: true as const }),
  hubLogin: (payload: { hubId: string; url: string; email: string; password: string }) =>
    api().app.hubLogin?.(payload) ??
    Promise.resolve({ ok: false as const, error: NOT_IMPLEMENTED }),
  // Entra hubs (T-14): device sign-in through the system browser.
  hubDeviceLoginStart: (payload: { hubId: string; url: string }) =>
    api().app.hubDeviceLoginStart?.(payload) ??
    Promise.resolve({ ok: false as const, error: NOT_IMPLEMENTED }),
  hubDeviceLoginWait: (payload: { flowId: string }) =>
    api().app.hubDeviceLoginWait?.(payload) ??
    Promise.resolve({ ok: false as const, error: NOT_IMPLEMENTED }),
  hubDeviceLoginCancel: (payload: { flowId: string }) =>
    api().app.hubDeviceLoginCancel?.(payload) ?? Promise.resolve({ ok: true as const }),
  getWindowId: () => api().app.getWindowId?.() ?? Promise.resolve(null),
  // No app icon outside Electron — a no-op elsewhere.
  setAppBadge: (badge: { text: string; count: number; overlayPng: string | null }) =>
    api().app.setAppBadge?.(badge) ?? Promise.resolve(),
  // Only the desktop app quits as a whole; elsewhere nothing to guard.
  setQuitGuard: (guard: { message: string } | null) =>
    api().app.setQuitGuard?.(guard) ?? Promise.resolve(),
  setBootSettings: (payload: {
    server_mode?: 'local' | 'remote'
    remote_server_url?: string
    multi_hub?: boolean
    hubs?: HubEntry[]
    default_hub_id?: string
  }) => api().app.setBootSettings?.(payload) ?? Promise.resolve({ ok: true as const }),
  probeServerHealth: (url: string) =>
    api().app.probeServerHealth?.(url) ??
    Promise.resolve({ ok: false as const, error: NOT_IMPLEMENTED }),
  /** Outside the desktop app nothing can ask: null = the hub cannot say. */
  probeSocketStatus: (request: { hubId: string | null; wsUrl: string; sid: string }) =>
    api().app.probeSocketStatus?.(request) ?? Promise.resolve(null),
  /** The floating agent window could not boot: the host makes room for its message. */
  floatingAgentBootFailed: () => api().app.floatingAgentBootFailed?.() ?? Promise.resolve(),
  /** Direct link: may this document open a socket to `address` from hub `hubId` now? */
  prepareDirectLink: (address: string, hubId: string) =>
    api().app.prepareDirectLink?.(address, hubId) ??
    Promise.resolve({ ok: false as const, reason: 'unsupported' as const }),
  /** Render + save an artifact export on this device (desktop: Electron, web: browser). */
  exportArtifact: (request: ArtifactExportRequest): Promise<ArtifactExportResult> =>
    api().app.exportArtifact?.(request) ??
    Promise.resolve({ ok: false as const, error: 'Export is not supported in this app' }),
  artifactDevicePreview: () =>
    (typeof window !== 'undefined' ? window.api?.app.configureArtifactDevicePreview : undefined) ??
    null,
  /** Open a streaming save target on this device (desktop: dialogs + disk; web: download). */
  saveTargetOpen: (request: SaveTargetRequest): Promise<SaveTargetOpenResult> =>
    api().app.saveTargetOpen?.(request) ??
    Promise.resolve({ ok: false as const, error: SAVE_NOT_SUPPORTED }),
  saveTargetWrite: (
    targetId: string,
    path: string,
    data: Uint8Array,
    size?: number
  ): Promise<void> =>
    api().app.saveTargetWrite?.(targetId, path, data, size) ??
    Promise.reject(new Error(SAVE_NOT_SUPPORTED)),
  saveTargetMkdir: (targetId: string, path: string): Promise<void> =>
    api().app.saveTargetMkdir?.(targetId, path) ?? Promise.reject(new Error(SAVE_NOT_SUPPORTED)),
  saveTargetClose: (targetId: string): Promise<HostSaveResult> =>
    api().app.saveTargetClose?.(targetId) ??
    Promise.resolve({ ok: false as const, error: SAVE_NOT_SUPPORTED }),
  saveTargetAbort: (targetId: string): Promise<void> =>
    api().app.saveTargetAbort?.(targetId) ?? Promise.resolve(),
  relaunch: () => api().app.relaunch?.() ?? Promise.resolve(),
  restartSidecar: () =>
    api().app.restartSidecar?.() ?? Promise.resolve({ ok: false as const, error: NOT_IMPLEMENTED }),
  restartLocalComputer: () =>
    api().app.restartLocalComputer?.() ??
    Promise.resolve({ ok: false as const, error: NOT_IMPLEMENTED }),
  // No supervised computer outside Electron — nothing to report.
  getLocalComputerStatus: () =>
    api().app.getLocalComputerStatus?.() ?? Promise.resolve<LocalComputerStatus | null>(null),
  getLocalComputerHubs: () =>
    api().app.getLocalComputerHubs?.() ?? Promise.resolve<LocalComputerHubs>({}),
  // Boot instrumentation is pure timing telemetry — optional outside Electron
  // (e.g. the Chromium-fork window.api shim need not implement it). Optional-
  // chain so a missing host method is a no-op, not a TypeError that aborts the
  // first data load. No-op under Electron too (the method exists there).
  dataReady: () => api().app.dataReady?.() ?? Promise.resolve(),
  bootMark: (label: string) => api().app.bootMark?.(label),
  isPlaywright: () => api().app.isPlaywright ?? false,
  getDropPaths: () => api().files.getDropPaths?.() ?? [],
  getPastePaths: () => api().files.getPastePaths?.() ?? [],
  // The client-local browser host (web views on THIS device), or null where there is
  // none — `window.api` itself is absent in the web shell. `@slayzone/task-browser`'s
  // typed client is the only intended reader.
  browserHost: (): ElectronBrowserHost | null =>
    (typeof window !== 'undefined' ? window.api?.browserHost : undefined) ?? null,
  // This device's client host (theme, labs, shortcuts, zoom, updates, native-menu
  // events), or null where the shell installed none. `./client-host.ts`'s
  // `getClientHost()` is the only intended reader.
  clientHost: (): ElectronClientHost | null =>
    (typeof window !== 'undefined' ? window.api?.clientHost : undefined) ?? null,
  // The client-local voice engine, or null where there is none (web shell).
  // `@slayzone/voice/client` is the only intended reader.
  voiceHost: (): ElectronVoiceHost | null =>
    (typeof window !== 'undefined' ? window.api?.voiceHost : undefined) ?? null
}
