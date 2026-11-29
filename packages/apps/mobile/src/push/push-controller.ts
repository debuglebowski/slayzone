/**
 * Push notifications on the phone (`plans/mobile-push-notifications.md`), as plain
 * logic: register this phone's Expo token with every signed-in hub, unregister at
 * sign-out, turn a tapped notification into the task's link, and keep the banner off
 * while that task is already on screen. The native side (`push-device.ts`) and the
 * React glue (`PushProvider.tsx`) sit around it.
 *
 * Permission is asked once, the first time a hub is signed in (iOS shows the dialog
 * once; afterwards only Settings changes it). Denied: nothing is registered.
 */
import type { AttentionPushData } from '@slayzone/push'
import { tabPathOfLink } from '../deep-links'
import { taskHref } from '../routes'

/** The Board tab with the 🔔 sheet open (`app/(tabs)/(board)/index.tsx`). */
export const ATTENTION_SHEET = '/?sheet=attention'

export type PushPermission = 'granted' | 'denied' | 'undetermined'

/** The phone's notification system (`expoPushDevice`); tests pass their own. */
export interface PushDevice {
  permission(): Promise<PushPermission>
  /** Shows iOS's dialog; true when allowed. */
  request(): Promise<boolean>
  /** This phone's Expo push token. */
  token(): Promise<string>
  /** A stable id for this phone, kept on the device. */
  deviceId(): Promise<string>
}

/** One signed-in hub, as push needs it. */
export interface PushHub {
  hubId: string
  /** The hub's address as this app names it (`taskHref`): echoed in each notification. */
  hubRef: string
  register(input: { deviceId: string; token: string; hubRef: string }): Promise<unknown>
  unregister(input: { deviceId: string }): Promise<unknown>
}

export interface PushController {
  /** Register with every hub not registered yet. Never throws. */
  sync(hubs: readonly PushHub[]): Promise<void>
  /** The token changed: every hub gets it at the next sync. */
  tokenChanged(): void
  /** Signing out of a hub: tell it to stop (best effort). */
  unregister(hub: PushHub): Promise<void>
  /** The link a tapped notification opens; null when not ours or its hub is not signed in. */
  linkOf(data: unknown, signedInRefs: readonly string[]): string | null
  /** Show a notification that arrives while the app is open, at this path? */
  showWhileOpen(data: unknown, pathname: string): boolean
}

function attentionData(data: unknown): AttentionPushData | null {
  const d = data as Partial<AttentionPushData> | null | undefined
  return d?.kind === 'attention' && typeof d.taskId === 'string' && typeof d.hubRef === 'string'
    ? (d as AttentionPushData)
    : null
}

function safeDecode(path: string): string {
  try {
    return decodeURIComponent(path)
  } catch {
    return path
  }
}

export function createPushController(device: PushDevice): PushController {
  /** hubId → the token it was given. */
  const registered = new Map<string, string>()
  let running: Promise<void> = Promise.resolve()

  const syncNow = async (hubs: readonly PushHub[]): Promise<void> => {
    if (hubs.length === 0) return
    let permission = await device.permission()
    if (permission === 'undetermined') permission = (await device.request()) ? 'granted' : 'denied'
    if (permission !== 'granted') return
    const [token, deviceId] = await Promise.all([device.token(), device.deviceId()])
    await Promise.all(
      hubs
        .filter((hub) => registered.get(hub.hubId) !== token)
        .map((hub) =>
          hub
            .register({ deviceId, token, hubRef: hub.hubRef })
            .then(() => void registered.set(hub.hubId, token))
            // An older hub (no `push`), push switched off there, or offline: next sync.
            .catch(() => undefined)
        )
    )
  }

  return {
    sync(hubs) {
      // One at a time: two overlapping syncs would ask twice.
      running = running.then(() => syncNow(hubs)).catch(() => undefined)
      return running
    },
    tokenChanged() {
      registered.clear()
    },
    async unregister(hub) {
      if (!registered.delete(hub.hubId)) return
      const deviceId = await device.deviceId().catch(() => null)
      if (deviceId) await hub.unregister({ deviceId }).catch(() => undefined)
    },
    linkOf(data, signedInRefs) {
      const d = attentionData(data)
      if (!d) return null
      // A summary of several agents opens the 🔔 sheet, which lists them.
      const tasks = (data as { tasks?: unknown }).tasks
      if (d.style === 'summary' && Array.isArray(tasks) && tasks.length > 1) return ATTENTION_SHEET
      if (!signedInRefs.includes(d.hubRef)) return null
      return tabPathOfLink(taskHref(d.hubRef, d.taskId))
    },
    showWhileOpen(data, pathname) {
      // A summary the app rewrote itself restates what is already in the tray.
      if ((data as { quiet?: unknown } | null)?.quiet === true) return false
      const d = attentionData(data)
      if (!d) return true
      // Expo Router's pathname may come decoded (`host:port`) or not.
      const open = new Set([pathname, safeDecode(pathname)])
      return !open.has(taskHref(d.hubRef, d.taskId)) && !open.has(`/task/${d.hubRef}/${d.taskId}`)
    }
  }
}
