// react-native-safe-area-context renders nothing until its native view reports the
// window's insets, which never happens in Node. Its own jest mock provides them.
// biome-ignore lint/correctness/noUndeclaredVariables: jest's global, in its setup file
jest.mock(
  'react-native-safe-area-context',
  () => require('react-native-safe-area-context/jest/mock').default
)

// react-native-webview needs its native half (a TurboModule) as soon as it is imported,
// and any suite that mounts the routes imports it. Every suite gets the test stand-in,
// a host view that keeps every prop (src/artifacts/webview-mock.tsx).
// biome-ignore lint/correctness/noUndeclaredVariables: jest's global, in its setup file
jest.mock('react-native-webview', () => require('./src/artifacts/webview-mock'))

// react-native-webrtc needs its native half as soon as it is imported. Suites get a
// stand-in peer that never connects (the direct link then uses the relay); the
// WebRTC path itself is tested in the transport and computer packages.
// biome-ignore lint/correctness/noUndeclaredVariables: jest's global, in its setup file
jest.mock('react-native-webrtc', () => ({
  RTCPeerConnection: class {
    constructor(config) {
      this.config = config
    }
    close() {
      this.closed = true
    }
  }
}))

// expo-notifications needs its native half as soon as it is imported (the tabs layout
// imports it through PushProvider). Suites get a phone that never allowed
// notifications; push logic itself is tested with its own fake device.
// biome-ignore lint/correctness/noUndeclaredVariables: jest's global, in its setup file
jest.mock('expo-notifications', () => ({
  getPermissionsAsync: async () => ({ status: 'denied', granted: false }),
  requestPermissionsAsync: async () => ({ status: 'denied', granted: false }),
  getExpoPushTokenAsync: async () => ({ type: 'expo', data: 'ExponentPushToken[test]' }),
  addPushTokenListener: () => ({ remove: () => undefined }),
  addNotificationResponseReceivedListener: () => ({ remove: () => undefined }),
  getLastNotificationResponse: () => null,
  clearLastNotificationResponse: () => undefined,
  setNotificationHandler: () => undefined,
  getPresentedNotificationsAsync: async () => [],
  dismissNotificationAsync: async () => undefined,
  scheduleNotificationAsync: async () => 'local',
  setBadgeCountAsync: async () => true,
  registerTaskAsync: async () => null,
  BackgroundNotificationTaskResult: { NewData: 0, NoData: 1, Failed: 2 }
}))
// biome-ignore lint/correctness/noUndeclaredVariables: jest's global, in its setup file
jest.mock('expo-task-manager', () => ({ defineTask: () => undefined }))

// expo-updates needs its native half as soon as it is imported (Settings, the root
// layout). Suites run as a development build: no over-the-air updates.
// biome-ignore lint/correctness/noUndeclaredVariables: jest's global, in its setup file
jest.mock('expo-updates', () => ({
  isEnabled: false,
  checkForUpdateAsync: async () => ({ isAvailable: false }),
  fetchUpdateAsync: async () => ({ isNew: false }),
  reloadAsync: async () => undefined,
  useUpdates: () => ({
    currentlyRunning: { isEmbeddedLaunch: true, isEmergencyLaunch: false },
    isUpdatePending: false,
    isRestarting: false
  })
}))
