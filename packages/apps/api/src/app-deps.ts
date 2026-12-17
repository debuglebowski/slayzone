// App-level dependencies that the routers need but cannot build themselves: the
// composition root injects the concrete instances at startup via the setters below.
// A server without one wired throws on the first call that reads it. (A domain that
// owns its router keeps that router's registry itself, e.g. terminal's
// `setPtyDeps`/`setChatDeps`.)

import type { HubSwitches } from '@slayzone/platform'
import type { DiagnosticsConfig } from '@slayzone/diagnostics/shared'
import type { HostCapabilities } from '@slayzone/host-capabilities/server'
import type { UsageHost } from '@slayzone/terminal/server'
import type { FloatingAgentHost } from '@slayzone/agent-panels/server'
import type { FederationHubCredential } from '@slayzone/platform/hub-registry'

// Backup ops — the registry lives with the `app.backup` router that reads it.
export { setBackupOps, getBackupOps, type BackupOps } from '@slayzone/settings/server'

// Floating global agent panel state — lives with the `app.floatingAgent` router.
export type { FloatingAgentState } from '@slayzone/agent-panels/server'

// Notify event bus (`notify.*`) — lives with the `notify` router.
export {
  setNotifyEvents,
  getNotifyEvents,
  emitSettingsChanged,
  emitTasksChanged,
  noteBoardAccessChanged,
  type NotifyEventMap,
  type SettingsChange
} from '@slayzone/notify/server'

// The hub's task/browser request bus (`menu.*`) — lives with the `menu` router.
export {
  setMenuEvents,
  getMenuEvents,
  type HubMenuEventMap
} from '@slayzone/host-capabilities/server'

// Auth-callback bus (`app.auth.onCallback`) — lives with the `app.auth` router.
export {
  setAuthEvents,
  getAuthEvents,
  type AuthEventMap
} from '@slayzone/host-capabilities/server'

// App-level ops — the grab-bag of main-process capabilities (backup, clipboard,
// screenshot, leaderboard, export/import, usage, …) that the `app` router wraps.
// Each is electron- or DB-coupled, so `import type` only here; the Electron-main
// host injects concrete impls via `setAppDeps()`. Same impls back the still-live
// IPC handlers (coexistence until slice 5). Signatures are Promise-typed because
// main's `SlayzoneDb` is async (worker_thread). A standalone server without these
// wired throws on the first app procedure call.
//
// The members the `app.*` routers wrap are declared by the package that owns each
// router (`HostCapabilities`, `UsageHost`, `FloatingAgentHost`),
// so router and host share one contract; this type is their union plus the members
// only api's own code reads. Member names are the capability bridge's wire contract
// (`capability-bridge.ts` forwards by name): never rename one.
export type AppDeps = HostCapabilities &
  UsageHost & {
    floatingAgent: FloatingAgentHost
  } & {
    /** Relaunch the desktop app. Used by backup restore, which overwrites the
     *  database file and must then restart everything pointing at it. */
    appRelaunch: () => void

    /**
     * Hand a saved diagnostics config to the desktop, which persists it to the
     * CLIENT store.
     *
     * Both processes record into the same machine-local diagnostics database but
     * hold separate copies of the config that gates it — the hub's in the shared
     * DB, the desktop's in the client store — and the Settings UI writes to the
     * hub. Without this the desktop keeps recording after the user turns
     * diagnostics off.
     */
    diagnosticsConfigChanged: (next: DiagnosticsConfig) => Promise<void>

    // Reveal + select an item in the OS file manager (Electron shell only) —
    // backs file-editor `showInFinder`. Forwarded over the capability bridge.
    shellShowItemInFolder: (absPath: string) => void

    // app metadata
    /**
     * OS downloads folder — the default directory for artifact save dialogs.
     * Async because the capability bridge forwards every call over the wire; a
     * sync signature here would type-check (the bridge proxy is cast to AppDeps)
     * and then hand callers a Promise at runtime.
     */
    appGetDownloadsDir: () => Promise<string>
    // Credential cipher — Electron `safeStorage`-backed, so host-only. The side-car
    // runs as ELECTRON_RUN_AS_NODE (no safeStorage), so its credential store
    // forwards encrypt/decrypt here over the bridge. Base64 strings on the wire
    // (superjson does not round-trip Buffer). Async — Electron's async safeStorage
    // API; `shouldReEncrypt` = OS key rotated, the side-car re-encrypts + persists.
    credentialCipher: {
      isEncryptionAvailable: () => Promise<boolean>
      encryptStringToB64: (secret: string) => Promise<string>
      decryptStringFromB64: (b64: string) => Promise<{ result: string; shouldReEncrypt: boolean }>
    }

    /**
     * Every hub the desktop app is connected to, with the app's sign-in for each —
     * what lets `slay` reach a project on another hub through this (the local) hub
     * (`/api/federation/*`, rest-api/federation.ts). Only the desktop app knows its
     * hubs and holds their sign-ins (main process, safeStorage), so it is a host
     * capability. A standalone hub has no app above it: an empty list.
     */
    federationHubs: () => Promise<FederationHubCredential[]>

    // Native save sheet, parented to the focused window host-side so the side-car
    // never needs a window handle. Backs every artifact download.
    dialogShowSaveDialog: (options: unknown) => Promise<{ canceled: boolean; filePath?: string }>
  }

let appDeps: AppDeps | null = null

export function setAppDeps(deps: AppDeps): void {
  appDeps = deps
}

export function getAppDeps(): AppDeps {
  if (!appDeps) throw new Error('appDeps not initialized — call setAppDeps() in main host first')
  return appDeps
}

// Computers deps (the live gateway, hub URL, account lookup) — lives with the
// `computers` router.
export {
  setComputersDeps,
  getComputersDeps,
  getComputersDepsOrNull,
  type ComputersDeps,
  type ComputerGateway
} from '@slayzone/computers/server'

/**
 * Multi-hub federation: the intrinsic facts a hub reports to a connecting client
 * via `hub.describe`. Both getters degrade to a safe default (login not required,
 * the desktop app's default switches) so the `hub.describe` query works with
 * multi-hub OFF. Deliberately separate from `ComputersDeps` (the computer-facing
 * `/computers` axis) — this is the client-facing `/trpc` axis.
 */
export type HubDescribeDeps = {
  /** Whether this hub enforces bearer auth on `/trpc` connections — the
   *  `SLAYZONE_HUB_REQUIRE_LOGIN` switch. */
  getAuthRequired: () => boolean
  /** Every per-hub switch (`REQUIRE_LOGIN`, `ENABLE_PASSWORD`, `ENABLE_SSO`,
   *  `ENABLE_PROCESSES`, `ENABLE_INTEGRATIONS`), so a client can show or hide what
   *  this hub does not offer. */
  getSwitches: () => HubSwitches
  /** Which data this hub serves (platform hub-data-generation.ts): changes only when a
   *  restore replaced it, so every client reloads. Opaque; read once at boot. */
  getDataGeneration?: () => string
}

let hubDescribeDeps: HubDescribeDeps | null = null

export function setHubDescribeDeps(deps: HubDescribeDeps | null): void {
  hubDescribeDeps = deps
}

/** Non-throwing read — `hub.describe` returns sane defaults when unwired. */
export function getHubDescribeDepsOrNull(): HubDescribeDeps | null {
  return hubDescribeDeps
}

// The multi-hub auth gate (`setAuthGate` / `getAuthGate`) lives in `@slayzone/trpc-server`
// (`auth-gate.ts`): every gate in the procedure chain reads it.
