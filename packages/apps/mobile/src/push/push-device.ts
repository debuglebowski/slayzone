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

/** The native events `PushProvider` listens to; tests pass their own. */
export interface PushNative extends PushDevice {
  onTokenChange(listener: () => void): () => void
  /** A notification was tapped (also the one that launched the app, once). */
  onTap(listener: (data: unknown) => void): () => void
  /** Decides, per notification arriving while the app is open, whether it shows. */
  setForegroundFilter(show: (data: unknown) => boolean): void
}

const DEVICE_ID_KEY = 'push-device-id'

let deviceIdOnce: Promise<string> | null = null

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
    return (await Notifications.getExpoPushTokenAsync({ projectId: projectId() })).data
  },
  deviceId: readDeviceId,
  onTokenChange(listener) {
    const sub = Notifications.addPushTokenListener(() => listener())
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
