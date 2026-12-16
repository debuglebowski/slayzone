/**
 * The phone's notification system over `expo-notifications`: permission, the Expo
 * push token (for this app's EAS project, `app.json` `extra.eas.projectId`), a stable
 * device id in the keychain, taps, and what to show while the app is open.
 */
import Constants from 'expo-constants'
import { randomUUID } from 'expo-crypto'
import * as Notifications from 'expo-notifications'
import * as SecureStore from 'expo-secure-store'
import type { PushDevice, PushPermission } from './push-controller'
import type { TrayNotification, TrayPlan } from './tray'

/** The native events `PushProvider` listens to; tests pass their own. */
export interface PushNative extends PushDevice {
  /** The system gave this phone a new push token (never for a token `token()` read). */
  onTokenChange(listener: () => void): () => void
  /** A notification was tapped (also the one that launched the app, once). */
  onTap(listener: (data: unknown) => void): () => void
  /** Decides, per notification arriving while the app is open, whether it shows. */
  setForegroundFilter(show: (data: unknown) => boolean): void
  /** SlayZone's notifications in the tray now. */
  presented(): Promise<TrayNotification[]>
  /** Carries out a `planTray` plan: dismiss, show the new summary quietly, set the badge. */
  apply(plan: TrayPlan): Promise<void>
}

const DEVICE_ID_KEY = 'push-device-id'

let deviceIdOnce: Promise<string> | null = null

/**
 * The device (APNs) push token last seen, read or reported. iOS sends
 * `onDevicePushToken` on every token read (`getDevicePushTokenAsync` →
 * `registerForRemoteNotifications` → `didRegister`), the token unchanged; a listener
 * that read the token again on each would loop (expo-notifications warns of it). Only a
 * token that differs from a known one is a change.
 */
let knownDeviceToken: string | null = null

/** Note `token`; true when it replaces a different known one (the system rolled it). */
function noteDeviceToken(token: string): boolean {
  const changed = knownDeviceToken !== null && knownDeviceToken !== token
  knownDeviceToken = token
  return changed
}

function readDeviceId(): Promise<string> {
  deviceIdOnce ??= (async () => {
    const kept = await SecureStore.getItemAsync(DEVICE_ID_KEY)
    if (kept) return kept
    const id = randomUUID()
    await SecureStore.setItemAsync(DEVICE_ID_KEY, id)
    return id
  })().catch((err: unknown) => {
    deviceIdOnce = null
    throw err
  })
  return deviceIdOnce
}

function projectId(): string {
  const id = (Constants.expoConfig?.extra as { eas?: { projectId?: string } } | undefined)?.eas
    ?.projectId
  if (!id) throw new Error('app.json has no extra.eas.projectId')
  return id
}

export async function presentedNotifications(): Promise<TrayNotification[]> {
  const list = await Notifications.getPresentedNotificationsAsync()
  return list.map((n) => ({ id: n.request.identifier, data: n.request.content.data }))
}

export async function applyTrayPlan(plan: TrayPlan): Promise<void> {
  await Promise.all(plan.dismiss.map((id) => Notifications.dismissNotificationAsync(id)))
  if (plan.present) {
    await Notifications.scheduleNotificationAsync({
      content: {
        title: plan.present.title,
        body: plan.present.body,
        data: plan.present.data,
        sound: false,
        // Into the tray without a banner or sound: it only restates what is there.
        interruptionLevel: 'passive'
      },
      trigger: null
    })
  }
  await Notifications.setBadgeCountAsync(plan.badge)
}

export const expoPushDevice: PushNative = {
  async permission() {
    const { status } = await Notifications.getPermissionsAsync()
    return status as PushPermission
  },
  async request() {
    const { granted } = await Notifications.requestPermissionsAsync()
    return granted
  },
  async token() {
    // The device token first (one native call), noted before its echo event arrives.
    const devicePushToken = await Notifications.getDevicePushTokenAsync()
    noteDeviceToken(String(devicePushToken.data))
    return (await Notifications.getExpoPushTokenAsync({ projectId: projectId(), devicePushToken }))
      .data
  },
  deviceId: readDeviceId,
  onTokenChange(listener) {
    const sub = Notifications.addPushTokenListener((t) => {
      if (noteDeviceToken(String(t.data))) listener()
    })
    return () => sub.remove()
  },
  onTap(listener) {
    const data = (r: Notifications.NotificationResponse) => r.notification.request.content.data
    // The tap that launched the app arrived before anyone listened.
    const launch = Notifications.getLastNotificationResponse()
    if (launch) {
      Notifications.clearLastNotificationResponse()
      listener(data(launch))
    }
    const sub = Notifications.addNotificationResponseReceivedListener((r) => listener(data(r)))
    return () => sub.remove()
  },
  presented: presentedNotifications,
  apply: applyTrayPlan,
  setForegroundFilter(show) {
    Notifications.setNotificationHandler({
      handleNotification: async (n) => {
        const visible = show(n.request.content.data)
        return {
          shouldShowBanner: visible,
          shouldShowList: true,
          shouldPlaySound: visible,
          shouldSetBadge: false
        }
      }
    })
  }
}
