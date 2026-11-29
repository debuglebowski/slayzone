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

function fakeHub(address: string, fail = false) {
  const sent: Array<{ op: string; input: unknown }> = []
  const hub: PushHub = {
    hubId: `hub:${address}`,
    hubRef: address,
    register: async (input) => {
      sent.push({ op: 'register', input })
      if (fail) throw new Error('No procedure push.register')
    },
    unregister: async (input) => {
      sent.push({ op: 'unregister', input })
    }
  }
  return { hub, sent }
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

test('a hub that cannot take it (older, or push off) is retried at the next sync', async () => {
  const { device } = fakeDevice()
  const old = fakeHub('old.example', true)
  const c = createPushController(device)
  await expect(c.sync([old.hub])).resolves.toBeUndefined()
  await c.sync([old.hub])
  expect(old.sent).toHaveLength(2)
})

test('a new token registers again everywhere', async () => {
  const { device } = fakeDevice()
  const a = fakeHub('home.example')
  const c = createPushController(device)
  await c.sync([a.hub])
  device.tokenNow = 'ExponentPushToken[two]'
  c.tokenChanged()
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
