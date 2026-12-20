/**
 * attention-push: when a task enters Needs you (the hub's `needs-you-watch.ts`: a turn
 * ended where the Needs you rules hold, or a blocker), the phones of the person whose agent it is get
 * one notification through the push service; as it leaves Needs you they are told to
 * drop it. Tested against the in-memory harness DB and a fake push client.
 */
import crypto from 'node:crypto'
import { beforeEach, expect, test } from 'vitest'
import { createTestHarness } from '../../../../shared/test-utils/ipc-harness.js'
import type { AttentionPushData } from '../index.js'
import type { NeedsYouNoticeKind } from '@slayzone/task-contracts'
import { createAttentionPush, type AttentionPush } from './attention-push.js'
import { registerDevice, setDevicePrefs } from './device-store.js'
import type {
  ExpoPushClient,
  ExpoPushMessage,
  ExpoPushReceipt,
  ExpoPushTicket
} from './expo-client.js'

const h = await createTestHarness()
const db = h.slayDb
const token = (n: string) => `ExponentPushToken[${n}]`

interface Fake extends ExpoPushClient {
  sent: ExpoPushMessage[][]
  tickets: (m: ExpoPushMessage) => ExpoPushTicket
  receiptOf: Record<string, ExpoPushReceipt>
}
let client: Fake
let scheduled: Array<() => void> = []
let enabled = true
let redacted = false
const events: Array<{ event: string; payload?: unknown }> = []
let ticketN = 0

/** Timers the test fires by hand (the settle before a push goes out). */
let timers: Array<{ fn: () => void; ms: number; cancelled: boolean }> = []
const fireTimers = async (): Promise<void> => {
  for (const t of timers.splice(0)) if (!t.cancelled) t.fn()
  await new Promise((r) => setTimeout(r, 0))
}

const push = () =>
  createAttentionPush({
    db,
    client,
    enabled: () => enabled,
    redacted: () => redacted,
    settleMs: 3_000,
    setTimer: (fn, ms) => {
      const t = { fn, ms, cancelled: false }
      timers.push(t)
      return () => {
        t.cancelled = true
      }
    },
    schedule: (fn) => {
      scheduled.push(fn)
    },
    record: (e) => events.push(e)
  })

/** The task entered Needs you and stayed through the settle: the push went out. */
async function enter(
  p: AttentionPush,
  taskId: string,
  tabId = taskId,
  kind: NeedsYouNoticeKind = 'ready'
): Promise<void> {
  const sent = p.onEntered({ taskId, tabId, kind })
  await fireTimers()
  await sent
}

function newProject(owner: string | null): string {
  const id = crypto.randomUUID()
  h.db
    .prepare('INSERT INTO projects (id, name, color, owner_user_id) VALUES (?, ?, ?, ?)')
    .run(id, 'Website', '#000', owner)
  return id
}
function newTask(projectId: string, title = 'Fix login bug'): string {
  const id = crypto.randomUUID()
  h.db
    .prepare(
      'INSERT INTO tasks (id, project_id, title, status, priority, "order") VALUES (?, ?, ?, ?, ?, ?)'
    )
    .run(id, projectId, title, 'in_progress', 3, 0)
  return id
}
function newTab(taskId: string, tabId: string, owner: string | null): void {
  h.db
    .prepare(
      'INSERT INTO terminal_tabs (id, task_id, mode, position, owner_user_id) VALUES (?, ?, ?, ?, ?)'
    )
    .run(tabId, taskId, 'claude-code', 0, owner)
}

beforeEach(() => {
  h.db.prepare('DELETE FROM push_devices').run()
  ticketN = 0
  client = {
    sent: [],
    receiptOf: {},
    tickets: () => ({ status: 'ok', id: `ticket-${++ticketN}` }),
    async send(messages) {
      this.sent.push([...messages])
      return messages.map((m) => this.tickets(m))
    },
    async receipts(ids) {
      return Object.fromEntries(
        ids.filter((id) => this.receiptOf[id]).map((id) => [id, this.receiptOf[id]])
      )
    }
  }
  scheduled = []
  timers = []
  enabled = true
  redacted = false
  events.length = 0
})

test("a finished turn notifies the tab owner's phones, with what a tap needs", async () => {
  const projectId = newProject('owner')
  const taskId = newTask(projectId)
  newTab(taskId, 'tab-2', 'alice')
  await registerDevice(db, 'alice', { deviceId: 'p', token: token('alice'), hubRef: 'hub-a' })
  await registerDevice(db, 'owner', { deviceId: 'p', token: token('owner'), hubRef: 'hub-a' })

  await enter(push(), taskId, 'tab-2')

  expect(client.sent).toHaveLength(1)
  const [msg] = client.sent[0]
  expect(msg).toMatchObject({
    to: token('alice'),
    title: 'Fix login bug',
    body: 'Website · Ready for review',
    sound: 'default'
  })
  expect(msg.data).toEqual({
    kind: 'attention',
    state: 'ready',
    taskId,
    projectId,
    hubRef: 'hub-a',
    style: 'each',
    title: 'Fix login bug',
    redacted: false
  } satisfies AttentionPushData)
})

test('an error says so, and only reaches phones that want errors', async () => {
  const taskId = newTask(newProject('owner'))
  newTab(taskId, 'tab', 'alice')
  await registerDevice(db, 'alice', { deviceId: 'p1', token: token('1'), hubRef: 'h' })
  await registerDevice(db, 'alice', { deviceId: 'p2', token: token('2'), hubRef: 'h' })
  await setDevicePrefs(db, 'alice', 'p2', { errors: false })

  await enter(push(), taskId, 'tab', 'error')

  expect(client.sent[0].map((m) => m.to)).toEqual([token('1')])
  expect(client.sent[0][0].body).toBe('Website · Error')
  expect((client.sent[0][0].data as AttentionPushData).state).toBe('error')
})

test('the main tab (no row yet) falls back to the project owner', async () => {
  const taskId = newTask(newProject('owner'))
  await registerDevice(db, 'owner', { deviceId: 'p', token: token('owner'), hubRef: 'h' })
  await enter(push(), taskId)
  expect(client.sent[0].map((m) => m.to)).toEqual([token('owner')])
})

test('phones registered on a hub without login (user "") are always told', async () => {
  const taskId = newTask(newProject(null))
  await registerDevice(db, '', { deviceId: 'p', token: token('solo'), hubRef: 'h' })
  await enter(push(), taskId)
  expect(client.sent[0].map((m) => m.to)).toEqual([token('solo')])
})

test('a blocker (question, permission, ask) says it needs your input, on the ready toggle', async () => {
  const taskId = newTask(newProject('owner'))
  await registerDevice(db, 'owner', { deviceId: 'p1', token: token('1'), hubRef: 'h' })
  await registerDevice(db, 'owner', { deviceId: 'p2', token: token('2'), hubRef: 'h' })
  await setDevicePrefs(db, 'owner', 'p2', { ready: false })
  await enter(push(), taskId, taskId, 'asks')
  expect(client.sent[0].map((m) => m.to)).toEqual([token('1')])
  expect(client.sent[0][0].body).toBe('Website · Needs your input')
  expect((client.sent[0][0].data as AttentionPushData).state).toBe('ready')
  // The phone's extension rewrites summaries from the data: it must know it asks.
  expect((client.sent[0][0].data as AttentionPushData).asks).toBe(true)
})

test('a blip (in and out within the settle) never buzzes the phone', async () => {
  const taskId = newTask(newProject('owner'))
  await registerDevice(db, 'owner', { deviceId: 'p', token: token('o'), hubRef: 'h' })
  const p = push()
  const sent = p.onEntered({ taskId, tabId: taskId, kind: 'ready' })
  expect(timers.map((t) => t.ms)).toEqual([3_000])
  await p.onLeft(taskId)
  await fireTimers()
  await sent
  expect(client.sent).toHaveLength(0)
})

test('nothing is sent with the switch off, or with no phone to tell', async () => {
  const taskId = newTask(newProject('owner'))
  await enter(push(), taskId)
  expect(client.sent).toHaveLength(0)
  await registerDevice(db, 'owner', { deviceId: 'p', token: token('o'), hubRef: 'h' })
  enabled = false
  await enter(push(), taskId)
  expect(client.sent).toHaveLength(0)
})

test('a phone Expo calls unregistered is forgotten, from the ticket or the receipt', async () => {
  const taskId = newTask(newProject('owner'))
  await registerDevice(db, 'owner', { deviceId: 'gone', token: token('gone'), hubRef: 'h' })
  await registerDevice(db, 'owner', { deviceId: 'late', token: token('late'), hubRef: 'h' })
  client.tickets = (m) =>
    m.to === token('gone')
      ? { status: 'error', message: 'gone', details: { error: 'DeviceNotRegistered' } }
      : { status: 'ok', id: 'ticket-late' }
  client.receiptOf['ticket-late'] = {
    status: 'error',
    message: 'uninstalled',
    details: { error: 'DeviceNotRegistered' }
  }

  await enter(push(), taskId)
  const left = () =>
    (
      h.db.prepare('SELECT device_id FROM push_devices ORDER BY device_id').all() as {
        device_id: string
      }[]
    ).map((r) => r.device_id)
  expect(left()).toEqual(['late'])
  expect(scheduled).toHaveLength(1)
  scheduled[0]()
  await new Promise((r) => setTimeout(r, 0))
  expect(left()).toEqual([])
})

test('a push service failure is recorded, never thrown', async () => {
  const taskId = newTask(newProject('owner'))
  await registerDevice(db, 'owner', { deviceId: 'p', token: token('o'), hubRef: 'h' })
  client.send = async () => {
    throw new Error('503 from push service')
  }
  await expect(enter(push(), taskId)).resolves.toBeUndefined()
  expect(events.map((e) => e.event)).toContain('push.failed')
})

test('a phone that wants a summary is told so in the data', async () => {
  const taskId = newTask(newProject('owner'))
  await registerDevice(db, 'owner', { deviceId: 'p', token: token('o'), hubRef: 'h' })
  await setDevicePrefs(db, 'owner', 'p', { style: 'summary' })
  await enter(push(), taskId)
  expect((client.sent[0][0].data as AttentionPushData).style).toBe('summary')
})

test('redacted: no task or project name leaves the hub', async () => {
  const taskId = newTask(newProject('owner'), 'Secret merger plan')
  await registerDevice(db, 'owner', { deviceId: 'p', token: token('o'), hubRef: 'h' })
  redacted = true
  const p = push()
  await enter(p, taskId)
  const [msg] = client.sent[0]
  expect(msg.title).toBe('SlayZone')
  expect(msg.body).toBe('An agent is ready for review')
  expect(msg.data).not.toHaveProperty('title')
  expect((msg.data as AttentionPushData).redacted).toBe(true)
  expect(JSON.stringify(msg)).not.toMatch(/Secret|Website/)
  await p.onLeft(taskId)
  await enter(p, taskId, taskId, 'error')
  expect(client.sent[2][0].body).toBe('An agent hit an error')
  await p.onLeft(taskId)
  await enter(p, taskId, taskId, 'asks')
  expect(client.sent[4][0].body).toBe('An agent needs your input')
})

const cleared = (taskId: string, hubRef: string) => ({
  to: token('o'),
  data: { kind: 'attention-cleared', taskId, hubRef },
  _contentAvailable: true,
  priority: 'normal'
})

test('leaving Needs you tells the phones it reached to drop it, quietly; a new entry pushes again', async () => {
  const taskId = newTask(newProject('owner'))
  const other = newTask(newProject('owner'))
  await registerDevice(db, 'owner', { deviceId: 'p', token: token('o'), hubRef: 'hub-a' })
  const p = push()
  await enter(p, taskId)
  expect(client.sent).toHaveLength(1)

  // A task no phone was told about: nothing to withdraw.
  await p.onLeft(other)
  expect(client.sent).toHaveLength(1)

  await p.onLeft(taskId)
  expect(client.sent[1]).toEqual([cleared(taskId, 'hub-a')])
  await p.onLeft(taskId)
  expect(client.sent).toHaveLength(2)

  await enter(p, taskId)
  expect(client.sent).toHaveLength(3)
})

test('a leave while the push is still going out withdraws it once it is out', async () => {
  const taskId = newTask(newProject('owner'))
  await registerDevice(db, 'owner', { deviceId: 'p', token: token('o'), hubRef: 'h' })
  let release: () => void = () => undefined
  const gate = new Promise<void>((r) => (release = r))
  const send = client.send.bind(client)
  client.send = async (messages) => {
    await gate
    return send(messages)
  }
  const p = push()
  const sent = p.onEntered({ taskId, tabId: taskId, kind: 'ready' })
  await fireTimers()
  const left = p.onLeft(taskId)
  release()
  await Promise.all([sent, left])
  expect(client.sent.map((batch) => (batch[0].data as { kind: string }).kind)).toEqual([
    'attention',
    'attention-cleared'
  ])
})

test('after a hub restart, a task its phones may have been told about is withdrawn as it leaves', async () => {
  const taskId = newTask(newProject('owner'))
  await registerDevice(db, 'owner', { deviceId: 'p', token: token('o'), hubRef: 'hub-a' })
  const p = push()
  p.assumeTold([taskId])
  await p.onLeft(taskId)
  expect(client.sent).toEqual([[cleared(taskId, 'hub-a')]])
  await p.onLeft(taskId)
  expect(client.sent).toHaveLength(1)
})
