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
/** `hub.describe`'s `switches.enablePush` (undefined: a hub older than the switch). */
const mockDescribe: { enablePush?: boolean } = {}
/** One client per hub, as `clientFor` gives (`hub.describe` answers are kept per client). */
const mockClients = new Map<string, object>()
interface MockTask {
  id: string
  status: string
  project_id: string
  needs_attention: boolean
  snoozed_until: string | null
  archived_at: string | null
}
let mockFeeds: Array<{
  hub: { id: string }
  board: { data?: { tasks: MockTask[]; projects: []; taskTags: Record<string, string[]> } }
  agents: { loaded: boolean; state: { byId: Record<string, string>; waitingById?: object } }
  connection?: { status: 'idle' | 'connecting' | 'open' }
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
    clientFor: (hubId: string) => {
      let client = mockClients.get(hubId)
      if (!client) {
        client = {
          hub: {
            describe: {
              query: async () => ({
                switches: mockDescribe.enablePush === undefined ? undefined : { ...mockDescribe }
              })
            }
          },
          push: {
            register: {
              mutate: async (input: unknown) => {
                mockSent.push({ hub: hubId, op: 'register', input })
                if (mockRefuse.register)
                  throw Object.assign(
                    new Error('Push notifications are switched off on this hub'),
                    {
                      data: { code: 'FORBIDDEN', appCode: 'HUB_PUSH_DISABLED' }
                    }
                  )
              }
            },
            unregister: {
              mutate: async (input: unknown) =>
                void mockSent.push({ hub: hubId, op: 'unregister', input })
            }
          }
        }
        mockClients.set(hubId, client)
      }
      return client
    }
  })
}))

const home = hubEntryOf('home.example')
const demo = hubEntryOf('demo.local')

let tray: Array<{ id: string; data: unknown }> = []
const applied: TrayPlan[] = []

function fakeNative() {
  let tap: ((data: unknown) => void) | null = null
  let tokenListener: (() => void) | null = null
  const native: PushNative & { tap(data: unknown): void; tokenChanged(): void } = {
    permission: async () => 'granted',
    request: async () => true,
    token: async () => 'ExponentPushToken[x]',
    deviceId: async () => 'dev',
    onTokenChange: (l) => {
      tokenListener = l
      return () => undefined
    },
    onTap: (l) => {
      tap = l
      return () => undefined
    },
    setForegroundFilter: () => undefined,
    presented: async () => tray,
    apply: async (plan) => void applied.push(plan),
    tap: (data) => tap?.(data),
    tokenChanged: () => tokenListener?.()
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
  delete mockDescribe.enablePush
  mockClients.clear()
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
    status: 'in_progress',
    project_id: 'p',
    needs_attention: false,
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
          taskTags: {},
          tasks: [
            // Back to Todo: outside the Needs you rules, left it.
            row('t1', { status: 'todo' }),
            // Opened on desktop (read), still in progress: still Needs you.
            row('t2'),
            // Its agent blocked on the user (a question in its session): Needs you.
            row('t3', { status: 'todo' }),
            // Snoozed: left it.
            row('t4', { snoozed_until: '2099-01-01T00:00:00.000Z' })
          ]
        }
      },
      agents: {
        loaded: true,
        state: {
          byId: { 't1:t1': 'idle', 't2:t2': 'idle', 't3:t3': 'running', 't4:t4': 'idle' },
          waitingById: { 't3:t3': { awaitingUser: true } }
        }
      }
    }
  ]
  await render(
    <PushProvider device={fakeNative()}>
      <Text>app</Text>
    </PushProvider>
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
          taskTags: {},
          tasks: [
            {
              id: 't1',
              status: 'in_progress',
              project_id: 'p',
              needs_attention: false,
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

const registers = () => mockSent.filter((s) => s.op === 'register').length

let restoreAppState: (() => void) | null = null
afterEach(() => {
  restoreAppState?.()
  restoreAppState = null
})

function captureAppState() {
  const listeners: Array<(state: string) => void> = []
  // Swapped, not spied: jest-expo's AppState is a mock already, and restoring a spy on
  // a mock leaves it answering undefined for the tests after.
  const original = AppState.addEventListener
  AppState.addEventListener = ((_type: string, listener: (state: string) => void) => {
    listeners.push(listener)
    return { remove: () => undefined }
  }) as unknown as typeof AppState.addEventListener
  const go = async (state: string) => {
    await act(async () => listeners.at(-1)?.(state))
    await flush()
  }
  restoreAppState = () => {
    AppState.addEventListener = original
  }
  return { go }
}

test('a hub that refused registration (push off there) is asked again only after the app was in the background', async () => {
  const app = captureAppState()
  mockRefuse.register = true
  await render(
    <PushProvider device={fakeNative()}>
      <Text>app</Text>
    </PushProvider>
  )
  await flush()
  expect(registers()).toBe(1)
  mockRefuse.register = false
  // A dialog or Control Center (inactive → active): the refusal still stands.
  await app.go('inactive')
  await app.go('active')
  expect(registers()).toBe(1)
  // Back from the background: asked again, and takes it.
  await app.go('background')
  await app.go('active')
  expect(registers()).toBe(2)
  // Registered now: coming back again asks nothing more.
  await app.go('background')
  await app.go('active')
  expect(registers()).toBe(2)
})

test('a token event with no new token registers nothing more', async () => {
  const native = fakeNative()
  await render(
    <PushProvider device={native}>
      <Text>app</Text>
    </PushProvider>
  )
  await flush()
  expect(registers()).toBe(1)
  for (let i = 0; i < 5; i++) {
    await act(async () => native.tokenChanged())
    await flush()
  }
  expect(registers()).toBe(1)
})

test('a hub whose describe says push is off is never asked', async () => {
  const app = captureAppState()
  mockDescribe.enablePush = false
  await render(
    <PushProvider device={fakeNative()}>
      <Text>app</Text>
    </PushProvider>
  )
  await flush()
  await app.go('background')
  await app.go('active')
  expect(registers()).toBe(0)
})

test('a refused hub is asked again when it reconnects', async () => {
  const feed = (status: 'connecting' | 'open') => ({
    hub: { id: home.id },
    board: {},
    agents: { loaded: false, state: { byId: {} } },
    connection: { status }
  })
  mockFeeds = [feed('open')]
  mockRefuse.register = true
  const native = fakeNative()
  // A new element each time, so the provider renders again with the new feeds.
  const ui = () => (
    <PushProvider device={native}>
      <Text>app</Text>
    </PushProvider>
  )
  const screen = await render(ui())
  await flush()
  expect(registers()).toBe(1)
  // Re-rendered with the socket still open: nothing new.
  mockFeeds = [feed('open')]
  await screen.rerender(ui())
  await flush()
  expect(registers()).toBe(1)
  mockRefuse.register = false
  mockFeeds = [feed('connecting')]
  await screen.rerender(ui())
  await flush()
  expect(registers()).toBe(1)
  mockFeeds = [feed('open')]
  await screen.rerender(ui())
  await flush()
  expect(registers()).toBe(2)
})
