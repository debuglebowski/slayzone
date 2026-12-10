/**
 * `agentMessage.send` (SuperSlay's message window): what you type reaches a task's
 * agent as typed, under the id you gave it — a chat agent queues it (the reply names
 * the queue's tab, where the id waits until the agent takes it), a terminal takes it
 * at once. An agent that cannot take it says why.
 * Run with: ELECTRON_RUN_AS_NODE=1 ./node_modules/.bin/electron node_modules/vitest/vitest.mjs run --config packages/shared/test-utils/vitest.harness.config.ts packages/domains/task/src/server/agent-message-router.test.ts
 */
import { beforeEach, describe, expect, it } from 'vitest'
import { createTestHarness } from '../../../../shared/test-utils/ipc-harness.js'
import {
  agentMessageRouter,
  setAgentMessageRouterDeps,
  type AgentMessageDelivery
} from './agent-message-router'

const h = await createTestHarness()
const projectId = crypto.randomUUID()
h.db
  .prepare('INSERT INTO projects (id, name, color, path) VALUES (?, ?, ?, ?)')
  .run(projectId, 'Alpha', '#000', '/tmp/alpha')
const task = (title: string): string => {
  const id = crypto.randomUUID()
  h.db
    .prepare(
      'INSERT INTO tasks (id, project_id, title, status, priority, "order") VALUES (?, ?, ?, ?, ?, ?)'
    )
    .run(id, projectId, title, 'in_progress', 3, 0)
  return id
}
const ctx = { db: h.slayDb, principal: { userId: 'u1', role: 'owner', scopes: ['full'] } } as never
const agentMessage = agentMessageRouter.createCaller(ctx)

let sent: { taskId: string; text: string; messageId: string; attachments?: unknown[] }[] = []
let reply: AgentMessageDelivery = { kind: 'pty' }
let failure: (Error & { status?: number }) | null = null
let chatTarget = ''

beforeEach(() => {
  sent = []
  reply = { kind: 'pty' }
  failure = null
  setAgentMessageRouterDeps({
    send: async (taskId, text, messageId, attachments) => {
      if (failure) throw failure
      sent.push({ taskId, text, messageId, ...(attachments ? { attachments } : {}) })
      return reply
    },
    target: async (taskId) =>
      taskId === chatTarget
        ? { kind: 'chat', tabId: 'tab-1', mode: 'claude-chat' }
        : { kind: 'pty', mode: 'claude-code' }
  })
})

describe('agentMessage.send', () => {
  it('a terminal agent takes it at once, as typed', async () => {
    const t = task('Orchestrator')
    const id = crypto.randomUUID()
    await expect(
      agentMessage.send({ taskId: t, text: 'Status?\nAnd the PR?', messageId: id })
    ).resolves.toEqual({ kind: 'pty' })
    expect(sent).toEqual([{ taskId: t, text: 'Status?\nAnd the PR?', messageId: id }])
  })

  it('a chat agent queues it under your id, on the tab named', async () => {
    const t = task('Chat orchestrator')
    const id = crypto.randomUUID()
    reply = { kind: 'chat', tabId: 'tab-1', messageId: id }
    await expect(agentMessage.send({ taskId: t, text: 'Hi', messageId: id })).resolves.toEqual({
      kind: 'chat',
      tabId: 'tab-1',
      messageId: id
    })
  })

  it('a blank message is a BAD_REQUEST and goes nowhere', async () => {
    const t = task('Blank')
    await expect(
      agentMessage.send({ taskId: t, text: '  \n ', messageId: crypto.randomUUID() })
    ).rejects.toMatchObject({ code: 'BAD_REQUEST' })
    expect(sent).toEqual([])
  })

  it('an agent that cannot take it is a CONFLICT with the reason', async () => {
    const t = task('Stopped')
    failure = Object.assign(new Error('The agent is not running'), { status: 409 })
    await expect(
      agentMessage.send({ taskId: t, text: 'Hi', messageId: crypto.randomUUID() })
    ).rejects.toMatchObject({ code: 'CONFLICT', message: 'The agent is not running' })
  })

  it('an unknown task is NOT_FOUND', async () => {
    await expect(
      agentMessage.send({
        taskId: crypto.randomUUID(),
        text: 'Hi',
        messageId: crypto.randomUUID()
      })
    ).rejects.toMatchObject({ code: 'NOT_FOUND' })
    expect(sent).toEqual([])
  })
})

describe('agentMessage.send with files', () => {
  const shot = {
    artifactId: 'art-1',
    name: 'shot.png',
    kind: 'image' as const,
    mediaType: 'image/png' as const,
    size: 12
  }

  it('passes the files on with the text', async () => {
    const t = task('With files')
    const id = crypto.randomUUID()
    await agentMessage.send({ taskId: t, text: 'Look', messageId: id, attachments: [shot] })
    expect(sent).toEqual([{ taskId: t, text: 'Look', messageId: id, attachments: [shot] }])
  })

  it('files without text are a message', async () => {
    const t = task('Files only')
    const id = crypto.randomUUID()
    await agentMessage.send({ taskId: t, text: '', messageId: id, attachments: [shot] })
    expect(sent).toEqual([{ taskId: t, text: '', messageId: id, attachments: [shot] }])
  })

  it('no text and no files is a BAD_REQUEST', async () => {
    const t = task('Nothing')
    await expect(
      agentMessage.send({ taskId: t, text: ' ', messageId: crypto.randomUUID(), attachments: [] })
    ).rejects.toMatchObject({ code: 'BAD_REQUEST' })
    expect(sent).toEqual([])
  })
})

describe('agentMessage.target', () => {
  it("a chat agent: its tab and mode (where files are uploaded, how they're sent)", async () => {
    chatTarget = task('Chat target')
    await expect(agentMessage.target({ taskId: chatTarget })).resolves.toEqual({
      kind: 'chat',
      tabId: 'tab-1',
      mode: 'claude-chat'
    })
  })

  it('a terminal agent: its mode', async () => {
    const t = task('Pty target')
    await expect(agentMessage.target({ taskId: t })).resolves.toEqual({
      kind: 'pty',
      mode: 'claude-code'
    })
  })

  it('an unknown task is NOT_FOUND', async () => {
    await expect(agentMessage.target({ taskId: crypto.randomUUID() })).rejects.toMatchObject({
      code: 'NOT_FOUND'
    })
  })
})
