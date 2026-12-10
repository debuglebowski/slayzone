import { act, fireEvent, render, waitFor } from '@testing-library/react-native'
import { AppState, Pressable, Text } from 'react-native'
import { rowKey } from '../hub-board'
import { hubEntryOf } from '../hub-session'
import { OpenAsksContext } from '../views/open-asks'
import { PushProvider, useSignOutHub } from './PushProvider'
import type { PushNative } from './push-device'
import type { TrayPlan } from './tray'

const mockNavigate = jest.fn()
const mockSignOut = jest.fn()
const mockSent: Array<{ hub: string; op: string; input: unknown }> = []
const mockRefuse = { register: false }
interface MockTask {
  id: string
  needs_attention: boolean
  acknowledged: boolean
  snoozed_until: string | null
  archived_at: string | null
}
let mockFeeds: Array<{
  hub: { id: string }
  board: { data?: { tasks: MockTask[]; projects: [] } }
  agents: { loaded: boolean; state: { byId: Record<string, string>; waitingById?: object } }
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

test('the tray follows Needs you: a task that left it is dropped, one only opened is kept', async () => {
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
  tray = ['t1', 't2', 't3', 't4'].map((t, i) => ({ id: `n${i + 1}`, data: attention(t) }))
  const row = (id: string, extra: Partial<MockTask> = {}): MockTask => ({
    id,
    needs_attention: false,
    acknowledged: true,
    snoozed_until: null,
    archived_at: null,
    ...extra
  })
  mockFeeds = [
    {
      hub: { id: home.id },
      board: {
        data: {
          projects: [],
          tasks: [
            // Acknowledged: left Needs you.
            row('t1'),
            // Opened on desktop (read), not acknowledged: still Needs you.
            row('t2', { acknowledged: false }),
            // An open ask: Needs you.
            row('t3'),
            // Snoozed: left it.
            row('t4', { acknowledged: false, snoozed_until: '2099-01-01T00:00:00.000Z' })
          ]
        }
      },
      agents: {
        loaded: true,
        state: { byId: { 't1:t1': 'idle', 't2:t2': 'idle', 't3:t3': 'running', 't4:t4': 'idle' } }
      }
    }
  ]
  await render(
    <OpenAsksContext.Provider value={new Set([rowKey(home.id, 't3')])}>
      <PushProvider device={fakeNative()}>
        <Text>app</Text>
      </PushProvider>
    </OpenAsksContext.Provider>
  )
  await waitFor(() =>
    expect(applied.at(-1)).toEqual({ dismiss: ['n1', 'n4'], present: null, badge: 2 })
  )
})

test('the tray keeps what it cannot judge yet: a hub whose agents have not loaded', async () => {
  tray = [
    {
      id: 'n1',
      data: { kind: 'attention', state: 'ready', taskId: 't1', hubRef: 'home.example' }
    }
  ]
  mockFeeds = [
    {
      hub: { id: home.id },
      board: {
        data: {
          projects: [],
          tasks: [
            {
              id: 't1',
              needs_attention: false,
              acknowledged: false,
              snoozed_until: null,
              archived_at: null
            }
          ]
        }
      },
      agents: { loaded: false, state: { byId: {} } }
    }
  ]
  await render(
    <PushProvider device={fakeNative()}>
      <Text>app</Text>
    </PushProvider>
  )
  await waitFor(() => expect(applied.at(-1)).toEqual({ dismiss: [], present: null, badge: 1 }))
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
