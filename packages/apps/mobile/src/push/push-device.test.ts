/**
 * `expoPushDevice.onTokenChange` against expo-notifications as iOS runs it: every token
 * read (`getDevicePushTokenAsync` → `registerForRemoteNotifications`) also sends
 * `onDevicePushToken` to every push token listener, the token unchanged. Only a token
 * that really changed may reach the listener — else the listener's sync reads the token
 * again, which sends the event again: a loop (≈3 `push.register` a second, 2026-12-16).
 */
const mockListeners = new Set<(token: { data: string; type: string }) => void>()
const mockApns = { token: 'apns-1' }
const mockEmit = (data: string) => {
  for (const listener of [...mockListeners]) listener({ data, type: 'ios' })
}

jest.mock('expo-notifications', () => ({
  addPushTokenListener: (listener: (token: { data: string; type: string }) => void) => {
    mockListeners.add(listener)
    return { remove: () => mockListeners.delete(listener) }
  },
  getDevicePushTokenAsync: async () => {
    const data = mockApns.token
    // `didRegister`: resolves the call, then sends the event too.
    setTimeout(() => mockEmit(data), 0)
    return { data, type: 'ios' }
  },
  getExpoPushTokenAsync: async (opts: { devicePushToken?: { data: string } }) => {
    const device = opts.devicePushToken?.data ?? mockApns.token
    if (!opts.devicePushToken) setTimeout(() => mockEmit(device), 0)
    return { data: `ExponentPushToken[${device}]`, type: 'expo' }
  }
}))
jest.mock('expo-constants', () => ({ expoConfig: { extra: { eas: { projectId: 'p' } } } }))
jest.mock('expo-secure-store', () => ({
  getItemAsync: async () => 'dev',
  setItemAsync: async () => undefined
}))
jest.mock('expo-crypto', () => ({ randomUUID: () => 'dev' }))

import { expoPushDevice } from './push-device'

const settle = () => new Promise((resolve) => setTimeout(resolve, 5))

beforeEach(() => {
  mockListeners.clear()
  mockApns.token = 'apns-1'
})

test('reading the token does not report a token change', async () => {
  const changed = jest.fn()
  const stop = expoPushDevice.onTokenChange(changed)
  expect(await expoPushDevice.token()).toBe('ExponentPushToken[apns-1]')
  await settle()
  await expoPushDevice.token()
  await settle()
  expect(changed).not.toHaveBeenCalled()
  stop()
})

test('a token the system rolled is reported once', async () => {
  const changed = jest.fn()
  const stop = expoPushDevice.onTokenChange(changed)
  await expoPushDevice.token()
  await settle()
  mockApns.token = 'apns-2'
  mockEmit('apns-2')
  mockEmit('apns-2')
  await settle()
  expect(changed).toHaveBeenCalledTimes(1)
  // Reading the new token reports nothing more.
  expect(await expoPushDevice.token()).toBe('ExponentPushToken[apns-2]')
  await settle()
  expect(changed).toHaveBeenCalledTimes(1)
  stop()
})
