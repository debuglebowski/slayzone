/**
 * Push notifications on the phone (`plans/mobile-push-notifications.md`), as plain
 * logic: register this phone's Expo token with every signed-in hub, unregister at
 * sign-out, turn a tapped notification into the task's link, and keep the banner off
 * while that task is already on screen. The native side (`push-device.ts`) and the
 * React glue (`PushProvider.tsx`) sit around it.
 *
 * Permission is asked once, the first time a hub is signed in (iOS shows the dialog
 * once; afterwards only Settings changes it). Denied: nothing is registered.
 *
 * A hub is asked only when it may take the phone: not one whose `hub.describe` says push
 * is off, and not one that refused this token already (push off, or older without
 * `push`) until that refusal is forgotten — the app back from the background, the hub
 * reconnected, the user turning notifications on (`PushProvider`). A hub that was not
 * reached (offline) is asked again at the next sync.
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
  /** May this hub take push at all (`hubPermitsPush`: its switch as `hub.describe` says)? */
  pushAllowed(): Promise<boolean>
  register(input: { deviceId: string; token: string; hubRef: string }): Promise<unknown>
  unregister(input: { deviceId: string }): Promise<unknown>
}

export interface PushController {
  /**
   * Register with every hub that has not this token yet (a new token: every hub again),
   * skipping a hub that refused it. Never throws.
   */
  sync(hubs: readonly PushHub[]): Promise<void>
  /** Ask a hub that refused (one hub, or all) again at the next sync. */
  forgetRefusals(hubId?: string): void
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

/**
 * Did the hub refuse on purpose — push switched off there (`HUB_PUSH_DISABLED`), or a
 * hub older than `push` (`NOT_FOUND`)? Anything else (offline, a timeout) was not an
 * answer.
 */
function isRefusal(err: unknown): boolean {
  const data = (err as { data?: { code?: unknown; appCode?: unknown } } | null)?.data
  return data?.appCode === 'HUB_PUSH_DISABLED' || data?.code === 'NOT_FOUND'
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
  /** hubId → the token it refused. */
  const refused = new Map<string, string>()
  let running: Promise<void> = Promise.resolve()

  const syncNow = async (hubs: readonly PushHub[]): Promise<void> => {
    if (hubs.length === 0) return
    let permission = await device.permission()
    if (permission === 'undetermined') permission = (await device.request()) ? 'granted' : 'denied'
    if (permission !== 'granted') return
    const [token, deviceId] = await Promise.all([device.token(), device.deviceId()])
    await Promise.all(
      hubs
        .filter((hub) => registered.get(hub.hubId) !== token && refused.get(hub.hubId) !== token)
        .map(async (hub) => {
          if (!(await hub.pushAllowed().catch(() => true))) return
          await hub.register({ deviceId, token, hubRef: hub.hubRef }).then(
            () => {
              registered.set(hub.hubId, token)
              refused.delete(hub.hubId)
            },
            // Refused: not again for this token. Offline: next sync.
            (err: unknown) => void (isRefusal(err) && refused.set(hub.hubId, token))
          )
        })
    )
  }

  return {
    sync(hubs) {
      // One at a time: two overlapping syncs would ask twice.
      running = running.then(() => syncNow(hubs)).catch(() => undefined)
      return running
    },
    forgetRefusals(hubId) {
      if (hubId === undefined) refused.clear()
      else refused.delete(hubId)
    },
    async unregister(hub) {
      refused.delete(hub.hubId)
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
