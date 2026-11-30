import { act, fireEvent, render, waitFor } from '@testing-library/react-native'
import { AppState, Pressable, Text } from 'react-native'
import { hubEntryOf } from '../hub-session'
import { PushProvider, useSignOutHub } from './PushProvider'
import type { PushNative } from './push-device'
import type { TrayPlan } from './tray'

const mockNavigate = jest.fn()
const mockSignOut = jest.fn()
const mockSent: Array<{ hub: string; op: string; input: unknown }> = []
const mockRefuse = { register: false }
let mockFeeds: Array<{
  hub: { id: string }
  board: { data?: { tasks: Array<{ id: string; needs_attention: boolean }> } }
}> = []
let mockSessions: Array<{
  entry: ReturnType<typeof hubEntryOf>
  token: string
  inProcess?: object
}> = []

jest.mock('expo-router', () => ({
  useRouter: () => ({ navigate: mockNavigate }),
  usePathname: () => '/'
}))
jest.mock('../hub-sessions', () => ({
  useHubSessions: () => ({ sessions: mockSessions, signOut: mockSignOut })
}))
jest.mock('../hub-connections', () => ({
  useHubFeeds: () => ({
    feeds: mockFeeds,
    clientFor: (hubId: string) => ({
      push: {
        register: {
          mutate: async (input: unknown) => {
            mockSent.push({ hub: hubId, op: 'register', input })
            if (mockRefuse.register)
              throw new Error('Push notifications are switched off on this hub')
          }
        },
        unregister: {
          mutate: async (input: unknown) =>
            void mockSent.push({ hub: hubId, op: 'unregister', input })
        }
      }
    })
  })
}))

const home = hubEntryOf('home.example')
const demo = hubEntryOf('demo.local')

let tray: Array<{ id: string; data: unknown }> = []
const applied: TrayPlan[] = []

function fakeNative() {
  let tap: ((data: unknown) => void) | null = null
  const native: PushNative & { tap(data: unknown): void } = {
    permission: async () => 'granted',
    request: async () => true,
    token: async () => 'ExponentPushToken[x]',
    deviceId: async () => 'dev',
    onTokenChange: () => () => undefined,
    onTap: (l) => {
      tap = l
      return () => undefined
    },
    setForegroundFilter: () => undefined,
    presented: async () => tray,
    apply: async (plan) => void applied.push(plan),
    tap: (data) => tap?.(data)
  }
  return native
}

function SignOutButton() {
  const signOut = useSignOutHub()
  return (
    <Pressable onPress={() => signOut(home.id)}>
      <Text>Sign out</Text>
    </Pressable>
  )
}

const flush = () => act(async () => new Promise((r) => setTimeout(r, 0)))

beforeEach(() => {
  mockSent.length = 0
  mockRefuse.register = false
  mockFeeds = []
  tray = []
  applied.length = 0
  mockNavigate.mockReset()
  mockSignOut.mockReset()
  mockSessions = [
    { entry: home, token: 't' },
    { entry: demo, token: '', inProcess: {} }
  ]
})

test('registers with each real hub (never the demo), unregisters before signing out', async () => {
  const screen = await render(
    <PushProvider device={fakeNative()}>
      <SignOutButton />
    </PushProvider>
  )
  await flush()
  expect(mockSent).toEqual([
    {
      hub: home.id,
      op: 'register',
      input: { deviceId: 'dev', token: 'ExponentPushToken[x]', hubRef: 'home.example' }
    }
  ])
  await fireEvent.press(screen.getByText('Sign out'))
  await flush()
  expect(mockSent.at(-1)).toEqual({ hub: home.id, op: 'unregister', input: { deviceId: 'dev' } })
  expect(mockSignOut).toHaveBeenCalledWith(home.id)
})

test('a tap opens the task on its hub; a tap for a hub not signed in does nothing', async () => {
  const native = fakeNative()
  await render(
    <PushProvider device={native}>
      <Text>app</Text>
    </PushProvider>
  )
  const data = {
    kind: 'attention',
    state: 'ready',
    taskId: 't1',
    projectId: 'p',
    hubRef: 'home.example'
  }
  await act(async () => native.tap(data))
  expect(mockNavigate).toHaveBeenCalledWith('/(tabs)/(board)/task/home.example/t1')
  await act(async () => native.tap({ ...data, hubRef: 'other.example' }))
  expect(mockNavigate).toHaveBeenCalledTimes(1)
})

test('the tray follows the boards: a task no longer waiting is dropped, the badge set', async () => {
  const attention = (taskId: string) => ({
    kind: 'attention',
    state: 'ready',
    style: 'each',
    redacted: false,
    taskId,
    projectId: 'p',
    hubRef: 'home.example',
    title: taskId
  })
  tray = [
    { id: 'n1', data: attention('t1') },
    { id: 'n2', data: attention('t2') }
  ]
  mockFeeds = [
    {
      hub: { id: home.id },
      board: {
        data: {
          tasks: [
            { id: 't1', needs_attention: false },
            { id: 't2', needs_attention: true }
          ]
        }
      }
    }
  ]
  await render(
    <PushProvider device={fakeNative()}>
      <Text>app</Text>
    </PushProvider>
  )
  await waitFor(() => expect(applied.at(-1)).toEqual({ dismiss: ['n1'], present: null, badge: 1 }))
})

test('a hub that refused registration (push off there) is asked again when the app comes back', async () => {
  let onChange: (state: string) => void = () => undefined
  const spy = jest.spyOn(AppState, 'addEventListener').mockImplementation((_type, listener) => {
    onChange = listener as (state: string) => void
    return { remove: () => undefined } as ReturnType<typeof AppState.addEventListener>
  })
  mockRefuse.register = true
  await render(
    <PushProvider device={fakeNative()}>
      <Text>app</Text>
    </PushProvider>
  )
  await flush()
  expect(mockSent.filter((s) => s.op === 'register')).toHaveLength(1)
  mockRefuse.register = false
  await act(async () => onChange('active'))
  await flush()
  expect(mockSent.filter((s) => s.op === 'register')).toHaveLength(2)
  // Registered now: coming back again asks nothing more.
  await act(async () => onChange('active'))
  await flush()
  expect(mockSent.filter((s) => s.op === 'register')).toHaveLength(2)
  spy.mockRestore()
})
