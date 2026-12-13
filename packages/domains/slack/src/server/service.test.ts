/**
 * The Slack app's service against the in-memory harness DB, a fake Slack (Web API
 * over a fake fetch, envelopes over a fake socket) and fake hub deps: who may do
 * what, where a task goes, what a run's agent is told, and what its thread hears.
 */
import { beforeEach, expect, test } from 'vitest'
import { createTestHarness } from '../../../../shared/test-utils/ipc-harness.js'
import type { NeedsYouNoticeKind } from '@slayzone/task-contracts'
import { createSlackService, type SlackHubDeps, type SlackService } from './service.js'
import type { SocketLike } from './socket-mode.js'
import { findRun, getChannelProjectId, linkChannel, setMainProjectId } from './store.js'

const h = await createTestHarness()
const db = h.slayDb

// ── a fake Slack ────────────────────────────────────────────────────────────

interface Call {
  method: string
  form: Record<string, string>
}
let calls: Call[] = []
let responses: Array<{ url: string; body: { text: string; response_type: string } }> = []
let refuse: Record<string, string> = {}
const slackUsers: Record<string, { email?: string; name: string }> = {
  U_SARA: { email: 'sara@x.se', name: 'Sara' },
  U_MAX: { email: 'max@x.se', name: 'Max' },
  U_NOBODY: { email: 'ghost@x.se', name: 'Ghost' }
}
let thread: Array<{ ts: string; user?: string; text: string }> = []
let postTs = 0

const fetch = (async (url: string | URL | Request, init?: RequestInit) => {
  const href = String(url)
  if (href.startsWith('https://hooks.slack.com/')) {
    responses.push({ url: href, body: JSON.parse(String(init?.body)) })
    return new Response('ok')
  }
  const method = href.split('/api/')[1]
  const form = Object.fromEntries(new URLSearchParams(String(init?.body)))
  calls.push({ method, form })
  if (refuse[method]) return Response.json({ ok: false, error: refuse[method] })
  const ok = (body: object) => Response.json({ ok: true, ...body })
  switch (method) {
    case 'auth.test':
      return ok({ user_id: 'U_BOT', team_id: 'T1', url: 'https://acme.slack.com/' })
    case 'apps.connections.open':
      return ok({ url: 'wss://fake' })
    case 'users.info': {
      const u = slackUsers[form.user]
      return u
        ? ok({
            user: { id: form.user, name: u.name, profile: { email: u.email, display_name: u.name } }
          })
        : Response.json({ ok: false, error: 'user_not_found' })
    }
    case 'chat.postMessage':
      return ok({ channel: form.channel, ts: `9.${++postTs}` })
    case 'chat.getPermalink':
      return ok({
        permalink: `https://acme.slack.com/archives/${form.channel}/p${form.message_ts}`
      })
    case 'conversations.replies':
      return ok({ messages: thread })
    case 'conversations.info':
      return ok({ channel: { name: form.channel === 'C_DEV' ? 'dev' : 'general' } })
    default:
      return Response.json({ ok: false, error: 'unknown_method' })
  }
}) as typeof globalThis.fetch

let socketMessage: ((data: Buffer) => void) | null = null
let acks: unknown[] = []
const connect = (): SocketLike => ({
  on(event: string, fn: (arg: never) => void) {
    if (event === 'message') socketMessage = fn as unknown as (data: Buffer) => void
  },
  send: (data: string) => void acks.push(JSON.parse(data)),
  close() {}
})
let envelopeN = 0
const settle = () => new Promise((r) => setTimeout(r, 20))
async function deliver(type: string, payload: object): Promise<unknown> {
  const id = `e${++envelopeN}`
  socketMessage?.(Buffer.from(JSON.stringify({ type, envelope_id: id, payload })))
  await settle()
  return (
    acks.find((a) => (a as { envelope_id: string }).envelope_id === id) as { payload?: unknown }
  )?.payload
}
const slash = (user: string, channel: string, text: string) =>
  deliver('slash_commands', {
    user_id: user,
    channel_id: channel,
    text,
    response_url: 'https://hooks.slack.com/commands/T1/1/x'
  })
const mention = (user: string, channel: string, text: string, ts: string, threadTs?: string) =>
  deliver('events_api', {
    type: 'event_callback',
    event: { type: 'app_mention', user, channel, text: `<@U_BOT> ${text}`, ts, thread_ts: threadTs }
  })

// ── fake hub deps ───────────────────────────────────────────────────────────

const hubUsers: Record<string, { id: string; name: string; email: string }> = {
  'sara@x.se': { id: 'u-sara', name: 'Sara', email: 'sara@x.se' },
  'max@x.se': { id: 'u-max', name: 'Max', email: 'max@x.se' }
}
/** userId → projectId → the most they may do. */
let access: Record<string, Record<string, 'edit' | 'run' | 'manage'>> = {}
const RANK = { edit: 1, run: 2, manage: 3 }
let created: Array<Parameters<SlackHubDeps['createTask']>[1] & { userId: string; id: string }> = []
let started: Array<{ userId: string; taskId: string; prompt: string }> = []
let inNeedsYou = new Set<string>()
let unavailable: string | null = null
let replies: Record<string, string> = {}
const timers: Array<{ fn: () => void; cancelled: boolean }> = []
const fireTimers = async () => {
  for (const t of timers.splice(0)) if (!t.cancelled) t.fn()
  await settle()
}

let service: SlackService
let credentials: Map<string, string>

beforeEach(async () => {
  for (const table of ['slack_runs', 'slack_channel_projects', 'tasks', 'projects']) {
    await db.run(`DELETE FROM ${table}`)
  }
  await db.run(`DELETE FROM settings WHERE key LIKE 'slack:%'`)
  for (const [id, name] of [
    ['p-main', 'Main'],
    ['p-dev', 'SlayZone Deploy'],
    ['p-ops', 'Normain Ops']
  ]) {
    await db.run(`INSERT INTO projects (id, name, color, path) VALUES (?, ?, '#000', '/x')`, [
      id,
      name
    ])
  }
  calls = []
  responses = []
  refuse = {}
  thread = []
  acks = []
  created = []
  started = []
  postTs = 0
  inNeedsYou = new Set()
  unavailable = null
  replies = {}
  timers.length = 0
  access = {
    'u-sara': { 'p-main': 'manage', 'p-dev': 'run', 'p-ops': 'edit' },
    'u-max': { 'p-main': 'edit' }
  }
  credentials = new Map([
    ['slack:bot-token', 'xoxb-1'],
    ['slack:app-token', 'xapp-1']
  ])
  service = createSlackService({
    db,
    unavailableReason: () => unavailable,
    findUser: async (email) => hubUsers[email] ?? null,
    mayUseProject: async (userId, projectId, need) => {
      const has = access[userId]?.[projectId]
      return has !== undefined && RANK[has] >= RANK[need]
    },
    async createTask(userId, input) {
      const id = `t${created.length + 1}`
      await db.run('INSERT INTO tasks (id, project_id, title) VALUES (?, ?, ?)', [
        id,
        input.projectId,
        input.title
      ])
      created.push({ ...input, userId, id })
      return { id, title: input.title }
    },
    runAgentId: async () => 'claude-chat',
    async startAgent(userId, taskId, prompt) {
      started.push({ userId, taskId, prompt })
    },
    latestReply: async (taskId) => replies[taskId] ?? null,
    isInNeedsYou: (taskId) => inNeedsYou.has(taskId),
    taskLink: (taskId) => `slayzone://task/${taskId}`,
    credentials: {
      find: async (ref) => credentials.get(ref) ?? null,
      store: async (ref, secret) => void credentials.set(ref, secret),
      remove: async (ref) => void credentials.delete(ref)
    },
    fetch,
    connect,
    setTimer: (fn) => {
      const t = { fn, cancelled: false }
      timers.push(t)
      return () => {
        t.cancelled = true
      }
    }
  })
  await service.start()
  socketMessage?.(Buffer.from(JSON.stringify({ type: 'hello' })))
})

const posts = () => calls.filter((c) => c.method === 'chat.postMessage').map((c) => c.form)
const lastResponse = () => responses.at(-1)?.body.text ?? ''

// ── capture ─────────────────────────────────────────────────────────────────

test('/slay <title> lands in the main project, assigned to the sender, answered privately', async () => {
  await setMainProjectId(db, 'p-main')
  const ack = await slash('U_SARA', 'C_GEN', 'Fix the login\nFails on Safari')
  expect(ack).toBeUndefined()
  expect(created).toEqual([
    {
      id: 't1',
      userId: 'u-sara',
      projectId: 'p-main',
      title: 'Fix the login',
      description: 'Fails on Safari',
      temporary: false
    }
  ])
  expect(responses[0].body.response_type).toBe('ephemeral')
  expect(lastResponse()).toBe('Added <slayzone://task/t1|Fix the login> to the Inbox of Main.')
})

test('the project: -p, else the channel link, else the main project', async () => {
  await setMainProjectId(db, 'p-main')
  await linkChannel(db, {
    channelId: 'C_OPS',
    channelName: 'ops',
    projectId: 'p-ops',
    userId: null
  })
  await slash('U_SARA', 'C_OPS', 'from the channel')
  await slash('U_SARA', 'C_OPS', '-p "SlayZone Deploy" named')
  await slash('U_SARA', 'C_OPS', '-p slay prefix')
  await slash('U_SARA', 'C_GEN', 'elsewhere')
  expect(created.map((c) => c.projectId)).toEqual(['p-ops', 'p-dev', 'p-dev', 'p-main'])
})

test('refusals: no account, no project, no access, ambiguous, hub unavailable', async () => {
  await slash('U_NOBODY', 'C_GEN', 'x')
  expect(lastResponse()).toBe(
    'No SlayZone account on this hub uses ghost@x.se. Ask an admin to add you.'
  )
  await slash('U_SARA', 'C_GEN', 'x')
  expect(lastResponse()).toMatch(/^No project to use\./)
  await slash('U_MAX', 'C_GEN', '-p Normain x')
  expect(lastResponse()).toBe('You may not add tasks to Normain Ops.')
  await db.run(
    `INSERT INTO projects (id, name, color, path) VALUES ('p-n2', 'Normain', '#000', '/x')`
  )
  await slash('U_SARA', 'C_GEN', '-p Norm x')
  expect(lastResponse()).toBe('“Norm” matches 2 projects. Use more of the name.')
  unavailable = 'The Slack app needs a hub with sign-in.'
  await slash('U_SARA', 'C_GEN', '-p Main x')
  expect(lastResponse()).toBe('The Slack app needs a hub with sign-in.')
  expect(created).toEqual([])
})

test('help and malformed commands are answered in the ack', async () => {
  expect(await slash('U_SARA', 'C_GEN', 'help')).toMatchObject({ response_type: 'ephemeral' })
  expect(await slash('U_SARA', 'C_GEN', 'run')).toEqual({
    response_type: 'ephemeral',
    text: 'Say what the agent should do: `run <instruction>`.'
  })
})

test('the message shortcut turns a message into a task with its author and link', async () => {
  await setMainProjectId(db, 'p-main')
  await deliver('interactive', {
    type: 'message_action',
    callback_id: 'slayzone_create_task',
    user: { id: 'U_SARA' },
    channel: { id: 'C_GEN' },
    message: {
      ts: '5.5',
      user: 'U_MAX',
      text: 'Deploy is red &amp; <@U_SARA> knows why\nsecond line'
    },
    response_url: 'https://hooks.slack.com/actions/T1/2/y'
  })
  expect(created[0]).toMatchObject({
    title: 'Deploy is red & @Sara knows why',
    description:
      'Deploy is red & @Sara knows why\nsecond line\n\nMessage by @Max · From Slack: https://acme.slack.com/archives/C_GEN/p5.5'
  })
})

// ── run ─────────────────────────────────────────────────────────────────────

test('a run in a thread: temporary chat task, the agent gets the thread, the thread hears back', async () => {
  await setMainProjectId(db, 'p-main')
  thread = [
    { ts: '1.0', user: 'U_MAX', text: 'Prod alerts fire every 5 min' },
    { ts: '1.1', user: 'U_SARA', text: '<@U_BOT> run -p "SlayZone Deploy" find why' }
  ]
  await mention('U_SARA', 'C_DEV', 'run -p "SlayZone Deploy" find why', '1.1', '1.0')

  expect(created).toEqual([
    {
      id: 't1',
      userId: 'u-sara',
      projectId: 'p-dev',
      title: 'find why',
      temporary: true,
      agentId: 'claude-chat'
    }
  ])
  expect(await findRun(db, 't1')).toMatchObject({
    channelId: 'C_DEV',
    threadTs: '1.0',
    slackUserId: 'U_SARA'
  })
  const prompt = started[0].prompt
  expect(started[0]).toMatchObject({ userId: 'u-sara', taskId: 't1' })
  expect(prompt).toMatch(/^find why\n\n---\nAsked from Slack by Sara \(sara@x\.se\) in #dev, /)
  expect(prompt).toContain('Slack thread: https://acme.slack.com/archives/C_DEV/p1.0')
  expect(prompt).toContain('The thread so far:\n@Max: Prod alerts fire every 5 min')
  expect(prompt).not.toContain('find why\n\n@Sara')
  expect(posts().at(-1)).toMatchObject({ channel: 'C_DEV', thread_ts: '1.0' })
  expect(posts().at(-1)?.text).toMatch(
    /^Started <slayzone:\/\/task\/t1\|find why> in SlayZone Deploy\./
  )

  // It finishes: one message in the thread, with its last words, after the settle.
  replies.t1 = 'The alert threshold is 1s; raised it to 5s.'
  inNeedsYou.add('t1')
  service.onNeedsYouEntered({ taskId: 't1', kind: 'ready' as NeedsYouNoticeKind })
  expect(posts()).toHaveLength(1)
  await fireTimers()
  expect(posts().at(-1)).toEqual({
    channel: 'C_DEV',
    thread_ts: '1.0',
    text: '<@U_SARA> <slayzone://task/t1|find why> finished.\n> The alert threshold is 1s; raised it to 5s.',
    unfurl_links: 'false',
    unfurl_media: 'false'
  })
  expect((await findRun(db, 't1'))?.notifiedKind).toBe('ready')

  // A later entry (it asks): a long reply is quoted line by line, clipped.
  replies.t1 = `Which one?\n${'x'.repeat(2000)}`
  service.onNeedsYouLeft('t1')
  service.onNeedsYouEntered({ taskId: 't1', kind: 'asks' })
  await fireTimers()
  const asked = posts().at(-1)?.text ?? ''
  expect(
    asked.startsWith(
      '<@U_SARA> <slayzone://task/t1|find why> needs your input.\n> Which one?\n> xxx'
    )
  ).toBe(true)
  expect(asked.endsWith('x…')).toBe(true)
  expect(asked.length).toBeLessThan(1600)
})

test('a Needs-you entry that leaves within the settle, or a task with no run, posts nothing', async () => {
  await db.run(`INSERT INTO tasks (id, project_id, title) VALUES ('tx', 'p-main', 'x')`)
  inNeedsYou.add('tx')
  service.onNeedsYouEntered({ taskId: 'tx', kind: 'asks' })
  await fireTimers()
  expect(posts()).toEqual([])
})

test('a /slay run posts a visible message and reports to its thread; refuses where the bot is not', async () => {
  await setMainProjectId(db, 'p-main')
  await slash('U_SARA', 'C_GEN', 'run summarize the week')
  expect(posts()[0]).toMatchObject({
    channel: 'C_GEN',
    text: '<@U_SARA> started a SlayZone agent: summarize the week'
  })
  expect(await findRun(db, 't1')).toMatchObject({ threadTs: '9.1' })
  expect(lastResponse()).toBe(
    'Started <slayzone://task/t1|summarize the week> in Main. It answers in the thread.'
  )

  refuse['chat.postMessage'] = 'not_in_channel'
  await slash('U_SARA', 'C_PRIV', 'run x')
  expect(lastResponse()).toBe(
    'Invite @SlayZone to this channel first, so the agent can answer here.'
  )
  expect(created).toHaveLength(1)
})

test('a run needs more than edit access', async () => {
  await slash('U_SARA', 'C_GEN', 'run -p Normain do it')
  expect(lastResponse()).toBe('You may not run agents in Normain Ops.')
  expect(started).toEqual([])
})

// ── link ────────────────────────────────────────────────────────────────────

test('link and unlink need manage on the project', async () => {
  await slash('U_MAX', 'C_GEN', 'link Main')
  expect(lastResponse()).toBe('Only someone who manages Main can link a channel to it.')
  await slash('U_SARA', 'C_GEN', 'link Main')
  expect(lastResponse()).toBe('Tasks from this channel now go to Main.')
  expect(await getChannelProjectId(db, 'C_GEN')).toBe('p-main')
  expect(await service.channelLinks()).toMatchObject([
    { channelId: 'C_GEN', channelName: 'general', projectName: 'Main' }
  ])
  await slash('U_MAX', 'C_GEN', 'unlink')
  expect(lastResponse()).toBe('Only someone who manages Main can unlink it.')
  await slash('U_SARA', 'C_GEN', 'unlink')
  expect(await getChannelProjectId(db, 'C_GEN')).toBeNull()
})

// ── settings ────────────────────────────────────────────────────────────────

test('status follows the tokens; setTokens checks them with Slack before storing', async () => {
  expect((await service.status()).state).toMatchObject({ kind: 'connecting' })
  socketMessage?.(Buffer.from(JSON.stringify({ type: 'hello' })))
  expect((await service.status()).state).toMatchObject({ kind: 'connected', botUserId: 'U_BOT' })
  await service.clearTokens()
  expect((await service.status()).state).toEqual({ kind: 'unconfigured' })
  expect(credentials.size).toBe(0)

  await expect(service.setTokens({ botToken: 'nope', appToken: 'xapp-1' })).rejects.toThrow(/xoxb-/)
  refuse['apps.connections.open'] = 'invalid_auth'
  await expect(service.setTokens({ botToken: 'xoxb-2', appToken: 'xapp-2' })).rejects.toThrow(
    /app-level token \(invalid_auth\)/
  )
  expect(credentials.size).toBe(0)
  delete refuse['apps.connections.open']
  expect((await service.setTokens({ botToken: ' xoxb-2 ', appToken: 'xapp-2' })).state.kind).toBe(
    'connecting'
  )
  expect(credentials.get('slack:bot-token')).toBe('xoxb-2')

  unavailable = 'no sign-in'
  await service.clearTokens()
  await service.setTokens({ botToken: 'xoxb-3', appToken: 'xapp-3' })
  expect((await service.status()).state).toEqual({ kind: 'unavailable', reason: 'no sign-in' })
})

test('the main project must exist', async () => {
  await expect(service.setMainProject('p-gone')).rejects.toThrow('No such project.')
  await service.setMainProject('p-ops')
  expect((await service.status()).mainProjectId).toBe('p-ops')
  await db.run(`DELETE FROM projects WHERE id = 'p-ops'`)
  expect((await service.status()).mainProjectId).toBeNull()
})
