// cap-shell-2 — constant returns + no-op subscriptions so the renderer's
// app.* calls resolve. TODO(cap-shell-7): read version from package.json,
// wire zoom-factor change observer, hook menu-invoked on* callbacks to
// native accelerator -> shell-side shortcut dispatch.
//
// cap-migrate-all-tests (2026-04-23) — the core-windowing spec batch
// (57-cmd-w-close, 66-tab-store) reaches the renderer's onClose*/onOpen*
// handlers that were previously triggered from Electron main via
// webContents.send(channel). In shell mode we listen on `window` for a
// matching CustomEvent and invoke the callback. Tests drive the flow via
// the existing `__testEmit(channel, data)` hook (dispatches a CustomEvent).
// Production menu accelerator dispatch is unchanged (still deferred).

import type { LocalComputerHubs, LocalComputerStatus } from '@slayzone/types'
import { resolveServerUrl, CHROMIUM_WINDOW_ID } from '../server-url'

const noopUnsub = (): void => undefined
const noopSub = (_cb: unknown): (() => void) => noopUnsub

type VoidSub = (cb: () => void) => () => void
type PayloadSub<P> = (cb: (payload: P) => void) => () => void

function voidEventSub(channel: string): VoidSub {
  return (cb) => {
    const handler = (): void => {
      try {
        cb()
      } catch {
        /* ignore throwing subscriber */
      }
    }
    window.addEventListener(channel, handler)
    return () => window.removeEventListener(channel, handler)
  }
}

function payloadEventSub<P = unknown>(channel: string): PayloadSub<P> {
  return (cb) => {
    const handler = (evt: Event): void => {
      const detail = (evt as CustomEvent<P>).detail
      try {
        cb(detail)
      } catch {
        /* ignore throwing subscriber */
      }
    }
    window.addEventListener(channel, handler)
    return () => window.removeEventListener(channel, handler)
  }
}

export const appShim = {
  getVersion: async (): Promise<string> => '0.0.0-shell-2',
  getZoomFactor: async (): Promise<number> => 1,
  adjustZoom: async (_delta: number): Promise<number> => 1,
  onZoomFactorChanged: noopSub,
  // Boolean, NOT a function — the Electron preload + the ElectronAPI type both
  // expose this as a boolean. dialog.tsx reads `api.app.isPlaywright` as a value
  // (`!!...`), so a function ref (always truthy) made every fork dialog think it
  // was under Playwright and suppress outside-click dismissal.
  isPlaywright: false,
  isTestsPanelEnabled: async (): Promise<boolean> => false,
  isJiraIntegrationEnabled: async (): Promise<boolean> => false,
  isJiraIntegrationEnabledSync: (): boolean => false,
  isLoopModeEnabled: async (): Promise<boolean> => false,
  // Server-mode discovery: the renderer's transport bootstrap reads these to
  // build the tRPC-WS URL. Fork pins a fixed loopback port (see server-url.ts);
  // windowId is constant (single window). Boot instrumentation is a no-op here.
  getServerUrl: async (): Promise<{ mode: 'local' | 'remote'; url: string }> => resolveServerUrl(),
  // Multi-hub is a pre-boot decision for the Electron sidecar; the fork's
  // sidecar is external + single-hub, so it's always off from the shell.
  getBootConfig: async (): Promise<{ multiHub: boolean }> => ({
    multiHub: false
  }),
  // Fork is single-hub: the one local sidecar, at the fixed loopback url.
  getHubRegistry: async (): Promise<{
    hubs: Array<{ id: string; kind: 'local' | 'remote'; label: string; url?: string }>
    defaultHubId: string
  }> => ({
    hubs: [{ id: 'local', kind: 'local', label: 'Local', url: resolveServerUrl().url }],
    defaultHubId: 'local'
  }),
  // Fork is single-hub → no remote bearer tokens / login.
  getHubTokens: async (): Promise<Record<string, string>> => ({}),
  onHubTokensChanged: (): (() => void) => () => undefined,
  checkHubSession: async () => ({ state: 'none' as const }),
  setHubToken: async (): Promise<{ ok: true }> => ({ ok: true }),
  hubLogin: async (): Promise<{ ok: false; error: string }> => ({
    ok: false,
    error: 'Not supported in the Chromium shell'
  }),
  hubDeviceLoginStart: async (): Promise<{ ok: false; error: string }> => ({
    ok: false,
    error: 'Not supported in the Chromium shell'
  }),
  hubDeviceLoginWait: async (): Promise<{ ok: false; error: string }> => ({
    ok: false,
    error: 'Not supported in the Chromium shell'
  }),
  hubDeviceLoginCancel: async (): Promise<{ ok: true }> => ({ ok: true }),
  // The fork's sidecar is an external process the shell doesn't supervise.
  restartSidecar: async (): Promise<{ ok: boolean; error?: string }> => ({
    ok: false,
    error: 'Not supported in the Chromium shell'
  }),
  // Same for the computer: the fork does not spawn it, so it cannot cycle it.
  restartLocalComputer: async (): Promise<{ ok: boolean; error?: string }> => ({
    ok: false,
    error: 'Not supported in the Chromium shell'
  }),
  getLocalComputerStatus: async (): Promise<LocalComputerStatus | null> => null,
  getLocalComputerHubs: async (): Promise<LocalComputerHubs> => ({}),
  getWindowId: async (): Promise<number | null> => CHROMIUM_WINDOW_ID,
  // No app icon of its own in the Chromium shell.
  setAppBadge: async (): Promise<void> => undefined,
  // The Chromium shell's tabs close on their own: no app-wide quit to guard.
  setQuitGuard: async (): Promise<void> => undefined,
  bootMark: (_label: string): void => undefined,
  dataReady: (): Promise<void> => Promise.resolve(),
  cliStatus: async (): Promise<{ installed: boolean; path: string | null }> => ({
    installed: false,
    path: null
  }),
  installCli: async (): Promise<{ ok: boolean; error?: string }> => ({
    ok: false,
    error: 'cap-shell-2: CLI install deferred to cap-shell-6'
  }),
  restartForUpdate: (): Promise<void> => Promise.resolve(),
  onUpdateStatus: noopSub,
  onOpenTask: payloadEventSub<string>('app:open-task'),
  onCloseTask: payloadEventSub<string>('app:close-task'),
  onCloseCurrent: voidEventSub('app:close-current-focus'),
  onCloseActiveTask: voidEventSub('app:close-active-task'),
  onGoHome: voidEventSub('app:go-home'),
  onNewTemporaryTask: voidEventSub('app:new-temporary-task'),
  onOpenSettings: voidEventSub('app:open-settings'),
  onOpenProjectSettings: voidEventSub('app:open-project-settings'),
  onReloadApp: voidEventSub('app:reload-app'),
  onReloadBrowser: voidEventSub('app:reload-browser'),
  onToggleAgentPanel: voidEventSub('app:toggle-agent-panel'),
  onToggleAttentionPanel: voidEventSub('app:toggle-attention-panel'),
  // onBrowserEnsurePanelOpen / onOpenAsset carry two positional args in
  // preload (taskId + optional url / assetId). Shell shim keeps the two-arg
  // callback shape by unpacking a {0, 1} detail tuple from CustomEvent.
  onBrowserEnsurePanelOpen: (cb: (taskId: string, url?: string) => void) => {
    const handler = (evt: Event): void => {
      const d = (evt as CustomEvent<[string, string?]>).detail ?? ['']
      try {
        cb(d[0], d[1])
      } catch {
        /* ignore */
      }
    }
    window.addEventListener('app:browser-ensure-panel-open', handler)
    return () => window.removeEventListener('app:browser-ensure-panel-open', handler)
  },
  onOpenAsset: (cb: (taskId: string, assetId: string) => void) => {
    const handler = (evt: Event): void => {
      const d = (evt as CustomEvent<[string, string]>).detail ?? ['', '']
      try {
        cb(d[0], d[1])
      } catch {
        /* ignore */
      }
    }
    window.addEventListener('app:open-asset', handler)
    return () => window.removeEventListener('app:open-asset', handler)
  },
  onScreenshotTrigger: voidEventSub('app:screenshot-trigger'),
  onSyncSessionId: voidEventSub('app:sync-session-id'),
  getProtocolClientStatus: async (): Promise<{ registered: boolean }> => ({ registered: false })
}
