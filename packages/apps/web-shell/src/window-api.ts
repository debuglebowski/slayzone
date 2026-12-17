// The web shell's `window.api` — the bootstrap-only preload contract
// (`@slayzone/types`' `ElectronAPI`, 17 `app.*` methods + 2 `files.*`) that
// `electronBootstrap` (@slayzone/transport/client) reads. Everything domain/
// backend goes over tRPC; this is ONLY the handful of methods a client needs
// before (or instead of) a tRPC connection exists.
//
// Deliberately NOT `@slayzone/window-api-shim`: that package's barrel pulls in
// every shim namespace down to `transport/mojo.ts` (mojo-bindings), most of
// which routes to the sidecar's `jsonRpcCall` dispatch — a hard switch over
// exactly 3 methods, `default: -32601` for everything else. The web shell has
// no such dispatch to route to at all, so importing that dead weight would
// buy nothing. This file implements ONLY the real typed contract, and nothing
// beyond it is silently stubbed — see the Proxy at the bottom.
import type { ElectronAPI, HubEntry } from '@slayzone/types'
import { createStorageClientHost } from '@slayzone/platform/client-host'
import { resolveServerUrl, resolveWindowId } from './server-url'
import { exportArtifactInBrowser } from './artifact-export'
import { createBrowserSaveTargets } from './client-save'

const NOT_SUPPORTED = 'Not supported in the browser'

/** The single conceptual "hub" a web session ever talks to: itself, same-origin. */
const LOCAL_HUB_ID = 'local'

async function hubLogin(payload: {
  hubId: string
  url: string
  email: string
  password: string
}): Promise<{ ok: true } | { ok: false; error: string }> {
  try {
    const res = await fetch('/api/auth/web-login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'same-origin',
      body: JSON.stringify({ email: payload.email, password: payload.password })
    })
    const body = (await res.json().catch(() => null)) as
      | { ok: true }
      | { ok: false; error: string }
      | null
    if (!res.ok || !body || !body.ok) {
      const error = (body && !body.ok && body.error) || `Sign-in failed (${res.status})`
      return { ok: false, error }
    }
    // The session is the HttpOnly cookie the response set — the only place it lives
    // (T-13, web-session-storage.ts). Nothing to store here.
    return { ok: true }
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : 'Network error' }
  }
}

const saveTargets = createBrowserSaveTargets()

const webApiTarget: ElectronAPI = {
  app: {
    getServerUrl: async () => resolveServerUrl(),
    // No multi-hub concept for a browser session — it only ever talks to the
    // one hub that served it.
    getBootConfig: async () => ({ multiHub: false }),
    getHubRegistry: async () => {
      const hubs: HubEntry[] = [{ id: LOCAL_HUB_ID, kind: 'local', label: 'This hub' }]
      return { hubs, defaultHubId: LOCAL_HUB_ID }
    },
    // Always empty: the web shell holds no token a script can read (T-13). Its session
    // is the hub's HttpOnly cookie, which rides the `/trpc` upgrade on its own.
    getHubTokens: async (): Promise<Record<string, string>> => ({}),
    onHubTokensChanged: (): (() => void) => () => undefined,
    checkHubSession: async () => ({ state: 'none' as const }),
    // No-op, for the same reason. Accepted rather than rejected — its return type has
    // no error variant (`Promise<{ok:true}>`), and desktop's own multi-hub UI calling
    // this against a browser session should degrade silently, not throw.
    setHubToken: async () => ({ ok: true }),
    hubLogin,
    // Device sign-in is for clients without the hub's browser session (T-14); a page
    // the hub serves has one, so there is nothing to do here.
    hubDeviceLoginStart: async () => ({ ok: false, error: NOT_SUPPORTED }),
    hubDeviceLoginWait: async () => ({ ok: false, error: NOT_SUPPORTED }),
    hubDeviceLoginCancel: async () => ({ ok: true }),
    getWindowId: async () => resolveWindowId(),
    // A browser tab has no app icon to badge.
    setAppBadge: async () => undefined,
    // A browser tab has no app-wide quit to guard.
    setQuitGuard: async () => undefined,
    relaunch: async () => {
      window.location.reload()
    },
    setBootSettings: async () => ({ ok: true }),
    probeServerHealth: async () => ({ ok: false, error: NOT_SUPPORTED }),
    // No bearer-holding main here: the hub cannot be asked, so a slow call never closes.
    probeSocketStatus: async () => null,
    // Rendered by this browser (print dialog / canvas / download) — see artifact-export.ts.
    exportArtifact: (request) => exportArtifactInBrowser(request),
    // Downloads stream into browser downloads (a folder as one zip) — see client-save.ts.
    saveTargetOpen: (request) => saveTargets.open(request),
    saveTargetWrite: (id, path, data, size) => saveTargets.write(id, path, data, size),
    saveTargetMkdir: (id, path) => saveTargets.mkdir(id, path),
    saveTargetClose: (id) => saveTargets.close(id),
    saveTargetAbort: (id) => saveTargets.abort(id),
    restartSidecar: async () => ({ ok: false, error: NOT_SUPPORTED }),
    restartLocalComputer: async () => ({ ok: false, error: NOT_SUPPORTED }),
    // A browser tab supervises no computer.
    getLocalComputerStatus: async () => null,
    getLocalComputerHubs: async () => ({}),
    // A plain boolean, NOT a function — `electron-bootstrap.ts` wraps it as
    // `() => api().app.isPlaywright`, and a function reference here would make
    // every truthiness check on it (`if (api().app.isPlaywright)`) pass, which
    // is exactly the bug `window-api-shim/src/shims/app.ts` documents having
    // fixed once already.
    isPlaywright: false,
    // Pure boot-timing telemetry (desktop's main process times its own
    // window-show latency off these calls) — nothing to measure for a
    // browser tab, so both are deliberate no-ops.
    dataReady: () => {
      /* no boot-timing telemetry to record for a browser tab */
    },
    bootMark: () => {
      /* no boot-timing telemetry to record for a browser tab */
    }
  },
  files: {
    // No native drag/drop or paste-file bridge on the web — the browser's own
    // File/DataTransfer APIs (already used by whatever calls these) are the
    // real path; these two exist only so electron-bootstrap's bare calls
    // (e.g. Terminal.tsx's getPastePaths()) don't throw.
    getDropPaths: () => [],
    getPastePaths: () => []
  }
}

function namedApiError(path: string): Error {
  return new Error(`[web-shell] window.api${path} is not implemented for the web shell`)
}

/**
 * Wrap a namespace object in a Proxy that throws a NAMED error for any key
 * outside the typed contract — e.g. a stray legacy `window.api.app.getX()`
 * left over from a removed method. A loud, specific failure beats the fork's
 * `makeStubNamespace` silence: `app`/`files` are a known-total contract here
 * (the 17+2 `ElectronAPI` methods), every key on them is expected to exist on
 * EVERY host, so a miss genuinely is a bug worth a named error naming it.
 */
function wrapNamespace<T extends object>(ns: T, prefix: string): T {
  return new Proxy(ns, {
    get(target, prop, receiver) {
      if (prop in target || typeof prop === 'symbol') return Reflect.get(target, prop, receiver)
      throw namedApiError(`${prefix}.${String(prop)}`)
    }
  })
}

/**
 * This browser's client host (D3, task 557ebb72): theme mode, labs flags and shortcut
 * overrides persist in `localStorage` — the device's own, like the desktop's
 * client.config.json. No native menu, app zoom or updater here: those are inert.
 * Tabs share the store: a change in one reaches the others (`storage` event), and a
 * shortcut save merges per key (`createStorageClientHost`).
 */
function createWebClientHost(): NonNullable<ElectronAPI['clientHost']> {
  return createStorageClientHost({
    kv: {
      get: (key) => {
        try {
          return window.localStorage.getItem(key)
        } catch {
          return null
        }
      },
      set: (key, value) => {
        try {
          window.localStorage.setItem(key, value)
        } catch {
          /* storage full or unavailable: the value lasts for this page */
        }
      }
    },
    systemTheme: () =>
      typeof matchMedia === 'function' && matchMedia('(prefers-color-scheme: light)').matches
        ? 'light'
        : 'dark',
    // Another tab of this hub wrote theme / labs / shortcuts: re-read and tell this
    // tab's windows (the `storage` event fires in every tab but the writer).
    watch: (onExternalChange) => {
      window.addEventListener('storage', (e) => {
        if (e.key === null || e.key.startsWith('slayzone:client:')) onExternalChange()
      })
    }
  })
}

export function setupWindowApi(): ElectronAPI {
  // Deliberately a PLAIN object at the top level, not itself Proxy-wrapped:
  // `browser-mojo-link.ts` / `embedded-tab-host.ts` (shared renderer-app code
  // this shell also mounts) do `window.api?.browser ?? null` as an intentional
  // feature-detect — `browser` is never part of `ElectronAPI` and is genuinely
  // absent on every host but the fork's own mojo-backed shim. A top-level
  // throwing Proxy would turn that existing, working optional-chain into an
  // uncaught exception instead of the `null` it expects. The per-namespace
  // Proxies below are the loud-failure layer; the object holding them plays by
  // ordinary JS property-access rules.
  return {
    app: wrapNamespace(webApiTarget.app, '.app'),
    files: wrapNamespace(webApiTarget.files, '.files'),
    clientHost: createWebClientHost()
  }
}
