import { z } from 'zod'
import type { TypedEmitter } from '@slayzone/platform/events'
import {
  CLIENT_HOST_EVENTS,
  CLIENT_HOST_METHODS,
  CLIENT_HOST_WINDOW_EVENTS,
  LAB_FLAGS,
  type ClientEventMap,
  type ClientHostEvent,
  type ClientHostMethod,
  type ClientHostMethods,
  type ClientHostWindowEvent,
  type UpdateStatus
} from '@slayzone/platform/client-host'

/**
 * The client host over Electron IPC (ARCHITECTURE.md, "client-local host work"):
 * THIS device's renderers reach Electron main directly for what the device owns —
 * theme mode, labs flags, keyboard-shortcut overrides, app zoom, the updater — and
 * hear its native-menu / accelerator / updater events. Never through a hub: a hub
 * cannot answer for a device it does not run on, and a hub must not be able to
 * drive this device's menu actions.
 *
 * Two channels, mirrored by the preload's `window.api.clientHost`:
 *   `client-host:invoke` (method, args) → one `ClientHostMethods` call.
 *   `client-host:event`  (event, payload) ← pushed to every subscribed renderer; a
 *                        renderer subscribes with `client-host:subscribe` and first
 *                        gets the last DOWNLOADED `update-status`, if any (an update
 *                        that finished before the window subscribed — or before it
 *                        reloaded — still shows its restart button). Errors and
 *                        "latest version" are one-off toasts and are not replayed.
 *                        A window's own events (`CLIENT_HOST_WINDOW_EVENTS`: it is
 *                        being dragged) go to that window's renderers only
 *                        (`emitToWindow`), never on the bus.
 *
 * Senders are checked (`isAllowedSender`: the app's own windows and the floating
 * agent panel — never a browser-panel web view or an extension page), methods are
 * allowlisted and every input is validated.
 *
 * Electron-free (the ipc object is injected) so it is unit-tested directly.
 */

export type ClientHostImpl = {
  [K in ClientHostMethod]: (
    ...args: Parameters<ClientHostMethods[K]>
  ) => ReturnType<ClientHostMethods[K]> | Promise<ReturnType<ClientHostMethods[K]>>
}

export interface ClientHostSender {
  id: number
  isDestroyed: () => boolean
  send: (channel: string, ...args: unknown[]) => void
  once: (event: 'destroyed', listener: () => void) => void
}

type IpcEvent<S> = { sender: S }

export interface ClientHostIpcDeps<S extends ClientHostSender> {
  ipc: {
    on: (channel: string, listener: (e: IpcEvent<S>, ...args: unknown[]) => void) => void
    handle: (channel: string, handler: (e: IpcEvent<S>, ...args: unknown[]) => unknown) => void
  }
  impl: ClientHostImpl
  /** Main's client event bus: native menu, accelerators, updater, zoom, deep links. */
  events: Pick<TypedEmitter<ClientEventMap>, 'on'>
  isAllowedSender: (sender: S) => boolean
  /** Registers `client-host:test-emit` (e2e drives the menu events through it). */
  isPlaywright: boolean
}

const theme = z.enum(['light', 'dark', 'system'])
const overrides = z.record(z.string(), z.string().nullable())

/** Each method's argument tuple. */
const ARGS: { [K in ClientHostMethod]: z.ZodType<Parameters<ClientHostMethods[K]>> } = {
  'settings.snapshot': z.tuple([]),
  'theme.set': z.tuple([theme]),
  'labs.set': z.tuple([z.enum(LAB_FLAGS), z.boolean()]),
  'shortcuts.set': z.union([
    z.tuple([overrides]),
    z.tuple([
      overrides,
      z
        .object({ adoptedFromHub: z.boolean().optional(), localEdit: z.boolean().optional() })
        .optional()
    ])
  ]) as z.ZodType<Parameters<ClientHostMethods['shortcuts.set']>>,
  'zoom.get': z.tuple([]),
  'zoom.adjust': z.tuple([z.enum(['in', 'out', 'reset'])]),
  'update.restart': z.tuple([]),
  'update.check': z.tuple([]),
  'idle.seconds': z.tuple([]),
  'oauth.loopback': z.tuple([z.url({ protocol: /^https$/ }).max(4000)])
}

const ALLOWED = new Set<string>(CLIENT_HOST_METHODS)
const WINDOW_EVENTS = new Set<string>(CLIENT_HOST_WINDOW_EVENTS)

export interface ClientHostIpc {
  /** One window's own event, to the renderers of that window (its webContents) only. */
  emitToWindow: (webContentsId: number, event: ClientHostWindowEvent) => void
}

/** Events e2e may fire through `client-host:test-emit` (the bare menu signals and a
 *  deep-link open; not `settings-changed` / `update-status`, which carry state). */
const TEST_EMITTABLE = new Set<string>(
  CLIENT_HOST_EVENTS.filter((e) => e !== 'settings-changed' && e !== 'update-status')
)

export function registerClientHostIpc<S extends ClientHostSender>(
  deps: ClientHostIpcDeps<S>
): ClientHostIpc {
  const subscribers = new Set<S>()
  // Sticky: the last finished download, until a new download supersedes it.
  let downloadedUpdate: UpdateStatus | null = null

  const send = (event: ClientHostEvent, payload: unknown): void => {
    for (const wc of subscribers) {
      if (wc.isDestroyed()) {
        subscribers.delete(wc)
        continue
      }
      wc.send('client-host:event', event, payload)
    }
  }

  for (const event of CLIENT_HOST_EVENTS) {
    // A window's own event is never everyone's.
    if (WINDOW_EVENTS.has(event)) continue
    deps.events.on(event, ((payload?: unknown) => {
      if (event === 'update-status') {
        const status = payload as UpdateStatus
        if (status.type === 'downloaded') downloadedUpdate = status
        else if (status.type === 'downloading') downloadedUpdate = null
      }
      send(event, payload)
    }) as never)
  }

  deps.ipc.on('client-host:subscribe', (e) => {
    const wc = e.sender
    if (!deps.isAllowedSender(wc)) return
    // A reload keeps the webContents: its new preload subscribes again. Still one
    // delivery per event (a Set), but the replay runs again for the fresh page.
    if (!subscribers.has(wc)) {
      subscribers.add(wc)
      wc.once('destroyed', () => subscribers.delete(wc))
    }
    if (downloadedUpdate) wc.send('client-host:event', 'update-status', downloadedUpdate)
  })

  deps.ipc.handle('client-host:invoke', (e, method: unknown, args: unknown) => {
    if (!deps.isAllowedSender(e.sender)) throw new Error('client host: not an app renderer')
    if (typeof method !== 'string' || !ALLOWED.has(method)) {
      throw new Error(`client host: unknown method ${String(method)}`)
    }
    const m = method as ClientHostMethod
    const parsed = ARGS[m].safeParse(Array.isArray(args) ? args : [])
    if (!parsed.success) throw new Error(`client host: invalid arguments for ${m}`)
    const fn = deps.impl[m] as (...a: unknown[]) => unknown
    return fn(...(parsed.data as unknown[]))
  })

  if (deps.isPlaywright) {
    deps.ipc.handle('client-host:test-emit', (_e, event: unknown, payload: unknown) => {
      if (typeof event !== 'string' || !TEST_EMITTABLE.has(event)) {
        throw new Error(`client host: cannot test-emit ${String(event)}`)
      }
      send(event as ClientHostEvent, payload)
    })
  }

  return {
    emitToWindow: (webContentsId, event) => {
      for (const wc of subscribers) {
        if (wc.id !== webContentsId) continue
        if (wc.isDestroyed()) subscribers.delete(wc)
        else wc.send('client-host:event', event, undefined)
      }
    }
  }
}
