import type { AttentionPushData } from '@slayzone/push'
import { createPushController, type PushDevice, type PushHub } from './push-controller'

function fakeDevice(permission: 'granted' | 'denied' | 'undetermined' = 'granted') {
  const calls: string[] = []
  const device: PushDevice & { permissionNow: string; tokenNow: string } = {
    permissionNow: permission,
    tokenNow: 'ExponentPushToken[one]',
    permission: async () => device.permissionNow as 'granted',
    request: async () => {
      calls.push('request')
      device.permissionNow = 'granted'
      return true
    },
    token: async () => device.tokenNow,
    deviceId: async () => 'device-1'
  }
  return { device, calls }
}

/** What a hub's `push.register` throws: refused on purpose, or not reached. */
const PUSH_OFF = Object.assign(new Error('Push notifications are switched off on this hub'), {
  data: { code: 'FORBIDDEN', appCode: 'HUB_PUSH_DISABLED' }
})
const NO_PUSH = Object.assign(new Error('No procedure found on path "push.register"'), {
  data: { code: 'NOT_FOUND' }
})
const OFFLINE = new Error('WebSocket closed')

function fakeHub(address: string, fail: Error | null = null) {
  const sent: Array<{ op: string; input: unknown }> = []
  const state = { fail, allowed: true }
  const hub: PushHub = {
    hubId: `hub:${address}`,
    hubRef: address,
    pushAllowed: async () => state.allowed,
    register: async (input) => {
      sent.push({ op: 'register', input })
      if (state.fail) throw state.fail
    },
    unregister: async (input) => {
      sent.push({ op: 'unregister', input })
    }
  }
  return { hub, sent, state }
}

const data = (fields: Partial<AttentionPushData> = {}): AttentionPushData => ({
  kind: 'attention',
  state: 'ready',
  taskId: 't1',
  projectId: 'p1',
  hubRef: 'home.example',
  style: 'each',
  redacted: false,
  ...fields
})

test('registers the token with every hub, once each', async () => {
  const { device } = fakeDevice()
  const a = fakeHub('home.example')
  const b = fakeHub('work.example:8788')
  const c = createPushController(device)
  await c.sync([a.hub, b.hub])
  await c.sync([a.hub, b.hub])
  expect(a.sent).toEqual([
    {
      op: 'register',
      input: { deviceId: 'device-1', token: 'ExponentPushToken[one]', hubRef: 'home.example' }
    }
  ])
  expect(b.sent).toHaveLength(1)
})

test('asks for permission once when undetermined; denied registers nothing', async () => {
  const asked = fakeDevice('undetermined')
  const hub = fakeHub('home.example')
  await createPushController(asked.device).sync([hub.hub])
  expect(asked.calls).toEqual(['request'])
  expect(hub.sent).toHaveLength(1)

  const denied = fakeDevice('denied')
  const other = fakeHub('home.example')
  await createPushController(denied.device).sync([other.hub])
  expect(denied.calls).toEqual([])
  expect(other.sent).toEqual([])
})

test('a hub that refused (push off there, or older without push) is not asked again', async () => {
  const { device } = fakeDevice()
  const off = fakeHub('off.example', PUSH_OFF)
  const old = fakeHub('old.example', NO_PUSH)
  const c = createPushController(device)
  await expect(c.sync([off.hub, old.hub])).resolves.toBeUndefined()
  await c.sync([off.hub, old.hub])
  await c.sync([off.hub, old.hub])
  expect(off.sent).toHaveLength(1)
  expect(old.sent).toHaveLength(1)
})

test('a refused hub is asked again once its refusal is forgotten, or with a new token', async () => {
  const { device } = fakeDevice()
  const off = fakeHub('off.example', PUSH_OFF)
  const other = fakeHub('other.example', PUSH_OFF)
  const c = createPushController(device)
  await c.sync([off.hub, other.hub])
  c.forgetRefusals(off.hub.hubId)
  await c.sync([off.hub, other.hub])
  expect(off.sent).toHaveLength(2)
  expect(other.sent).toHaveLength(1)
  c.forgetRefusals()
  await c.sync([off.hub, other.hub])
  expect(other.sent).toHaveLength(2)
  device.tokenNow = 'ExponentPushToken[two]'
  await c.sync([off.hub, other.hub])
  expect(off.sent).toHaveLength(4)
  expect(other.sent).toHaveLength(3)
})

test('a hub that was not reached (offline) is retried at the next sync', async () => {
  const { device } = fakeDevice()
  const down = fakeHub('down.example', OFFLINE)
  const c = createPushController(device)
  await expect(c.sync([down.hub])).resolves.toBeUndefined()
  down.state.fail = null
  await c.sync([down.hub])
  await c.sync([down.hub])
  expect(down.sent).toHaveLength(2)
})

test('a hub that says push is off is not asked at all, until it says on', async () => {
  const { device } = fakeDevice()
  const off = fakeHub('off.example')
  off.state.allowed = false
  const c = createPushController(device)
  await c.sync([off.hub])
  await c.sync([off.hub])
  expect(off.sent).toEqual([])
  off.state.allowed = true
  await c.sync([off.hub])
  expect(off.sent).toHaveLength(1)
})

test('a new token registers again everywhere', async () => {
  const { device } = fakeDevice()
  const a = fakeHub('home.example')
  const c = createPushController(device)
  await c.sync([a.hub])
  device.tokenNow = 'ExponentPushToken[two]'
  await c.sync([a.hub])
  expect(a.sent.map((s) => (s.input as { token: string }).token)).toEqual([
    'ExponentPushToken[one]',
    'ExponentPushToken[two]'
  ])
})

test('unregister tells the hub it was registered with, and is forgotten', async () => {
  const { device } = fakeDevice()
  const a = fakeHub('home.example')
  const c = createPushController(device)
  await c.unregister(a.hub)
  expect(a.sent).toEqual([])
  await c.sync([a.hub])
  await c.unregister(a.hub)
  expect(a.sent.at(-1)).toEqual({ op: 'unregister', input: { deviceId: 'device-1' } })
  await c.sync([a.hub])
  expect(a.sent.filter((s) => s.op === 'register')).toHaveLength(2)
})

test('a tap opens the task in the Board tab, only for a signed-in hub', () => {
  const c = createPushController(fakeDevice().device)
  expect(c.linkOf(data(), ['home.example'])).toBe('/(tabs)/(board)/task/home.example/t1')
  expect(c.linkOf(data({ hubRef: 'work.example:8788' }), ['work.example:8788'])).toBe(
    '/(tabs)/(board)/task/work.example%3A8788/t1'
  )
  expect(c.linkOf(data({ hubRef: 'gone.example' }), ['home.example'])).toBeNull()
  expect(c.linkOf({ kind: 'other' }, ['home.example'])).toBeNull()
})

test('no banner while that task is on screen', () => {
  const c = createPushController(fakeDevice().device)
  expect(c.showWhileOpen(data(), '/task/home.example/t1')).toBe(false)
  expect(c.showWhileOpen(data(), '/task/home.example/t2')).toBe(true)
  expect(c.showWhileOpen(data(), '/')).toBe(true)
  const port = data({ hubRef: 'work.example:8788' })
  expect(c.showWhileOpen(port, '/task/work.example:8788/t1')).toBe(false)
  expect(c.showWhileOpen(port, '/task/work.example%3A8788/t1')).toBe(false)
  expect(c.showWhileOpen({ kind: 'other' }, '/task/home.example/t1')).toBe(true)
})

test("a summary of several agents opens the 🔔 sheet; the app's own rewrite never shows a banner", () => {
  const c = createPushController(fakeDevice().device)
  const tasks = [
    { hubRef: 'home.example', taskId: 't1', state: 'ready' },
    { hubRef: 'work.example', taskId: 't2', state: 'ready' }
  ]
  expect(c.linkOf({ ...data({ style: 'summary' }), tasks }, ['home.example'])).toBe(
    '/?sheet=attention'
  )
  expect(c.linkOf({ ...data({ style: 'summary' }), tasks: [tasks[0]] }, ['home.example'])).toBe(
    '/(tabs)/(board)/task/home.example/t1'
  )
  expect(c.showWhileOpen({ ...data(), quiet: true }, '/')).toBe(false)
})
