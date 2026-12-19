import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native'
import type { ReactNode } from 'react'
import { createFakeHubs, homeHub, workHub } from '../hubs/testing'
import type { HubSession } from '../hub-session'
import { NotificationSettings } from './NotificationSettings'
import type { PushPermission } from './push-controller'

const mockHubs = createFakeHubs()
jest.mock('@slayzone/transport/client', () => ({
  ...jest.requireActual('@slayzone/transport/client'),
  HubScope: (props: { hubId: string; fallback?: ReactNode; children: ReactNode }) =>
    mockHubs.HubScope(props)
}))
const mockStyleWrites: Array<{ hub: string; input: unknown }> = []
jest.mock('../hub-connections', () => ({
  useHubFeeds: () => ({
    clientFor: (hubId: string) => ({
      push: {
        setPrefs: {
          mutate: async (input: unknown) => void mockStyleWrites.push({ hub: hubId, input })
        }
      }
    })
  })
}))
const mockPermission: { now: PushPermission } = { now: 'granted' }
const mockResync = jest.fn()
jest.mock('./PushProvider', () => ({
  usePushSettings: () => ({
    resync: mockResync,
    device: {
      permission: async () => mockPermission.now,
      request: async () => {
        mockPermission.now = 'granted'
        return true
      },
      deviceId: async () => 'dev'
    }
  })
}))

const session = (entry: typeof homeHub): HubSession => ({ entry, token: 't' })
const status =
  (device: object | null, enabled = true) =>
  () => ({ enabled, device })

beforeEach(() => {
  mockStyleWrites.length = 0
  mockPermission.now = 'granted'
  mockResync.mockReset()
})

test('per hub: its two kinds as switches; turning one off writes it to that hub', async () => {
  const writes: unknown[] = []
  const prefs = { ready: true, errors: true, style: 'summary' }
  mockHubs.serve(homeHub.id, {
    procedures: {
      'push.status': () => ({ enabled: true, device: { ...prefs } }),
      'push.setPrefs': (input) => {
        writes.push(input)
        Object.assign(prefs, { ...(input as object), deviceId: undefined })
      }
    }
  })
  await render(<NotificationSettings sessions={[session(homeHub)]} />)
  const errors = await screen.findByTestId(`push-errors-${homeHub.id}`)
  expect(errors.props.value).toBe(true)
  // The hub's style shows as the choice.
  expect(screen.getByTestId('push-style-summary').props.accessibilityState).toMatchObject({
    selected: true
  })
  await fireEvent(errors, 'valueChange', false)
  // The fake hub can record the write before React renders the query cache update.
  await waitFor(() => {
    expect(writes).toEqual([{ deviceId: 'dev', errors: false }])
    expect(screen.getByTestId(`push-errors-${homeHub.id}`).props.value).toBe(false)
  })
})

test("the style is the phone's: written to every hub", async () => {
  mockHubs.serve(homeHub.id, {
    procedures: { 'push.status': status({ ready: true, errors: true, style: 'each' }) }
  })
  mockHubs.serve(workHub.id, {
    procedures: { 'push.status': status({ ready: true, errors: true, style: 'each' }) }
  })
  await render(<NotificationSettings sessions={[session(homeHub), session(workHub)]} />)
  await screen.findByTestId(`push-ready-${workHub.id}`)
  await act(async () => fireEvent.press(screen.getByTestId('push-style-summary')))
  expect(mockStyleWrites).toEqual([
    { hub: homeHub.id, input: { deviceId: 'dev', style: 'summary' } },
    { hub: workHub.id, input: { deviceId: 'dev', style: 'summary' } }
  ])
  expect(screen.getByTestId('push-style-summary').props.accessibilityState).toMatchObject({
    selected: true
  })
})

test('a hub with push off, or too old to know it, says so', async () => {
  mockHubs.serve(homeHub.id, { procedures: { 'push.status': status(null, false) } })
  mockHubs.serve(workHub.id, { procedures: {} })
  await render(<NotificationSettings sessions={[session(homeHub), session(workHub)]} />)
  await screen.findByText('Notifications are turned off on this hub.')
  await screen.findByText("This hub can't send notifications yet: update SlayZone on it.")
})

test('not allowed yet: Allow asks iOS, then registers with the hubs', async () => {
  mockPermission.now = 'undetermined'
  mockHubs.serve(homeHub.id, { procedures: { 'push.status': status(null) } })
  await render(<NotificationSettings sessions={[session(homeHub)]} />)
  await act(async () => fireEvent.press(await screen.findByText('Allow')))
  expect(mockResync).toHaveBeenCalled()
  expect(screen.queryByText('Allow')).toBeNull()
})

test('denied: points to iOS Settings', async () => {
  mockPermission.now = 'denied'
  mockHubs.serve(homeHub.id, { procedures: { 'push.status': status(null) } })
  await render(<NotificationSettings sessions={[session(homeHub)]} />)
  await screen.findByText('Notifications are off for SlayZone in iOS Settings.')
  expect(screen.getByText('Open Settings')).toBeTruthy()
})
