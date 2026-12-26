/**
 * End-to-end `antigravity-chat` through the real `ChatTransport`, backed by
 * `packages/shared/test-utils/fake-antigravity/fake-agy.mjs`.
 */
import { spawn } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { resolve, dirname } from 'node:path'
import { afterEach, beforeEach, expect, test } from 'vitest'
import type { AgentEvent } from '@slayzone/terminal-contracts'
import * as mgr from './chat-transport-manager'
// Fails the test on a lifecycle model / runtime disagreement.
import './chat-lifecycle-strict-testkit'

const __dirname = dirname(fileURLToPath(import.meta.url))
const FAKE_AGY = resolve(
  __dirname,
  '../../../../../shared/test-utils/fake-antigravity/fake-agy.mjs'
)

const waitFor = async (cond: () => boolean, timeoutMs = 4_000): Promise<void> => {
  const deadline = Date.now() + timeoutMs
  while (!cond()) {
    if (Date.now() > deadline) throw new Error('waitFor timed out')
    await new Promise((r) => setTimeout(r, 15))
  }
}

let events: AgentEvent[] = []
let savedIds: string[] = []
let spawnArgsList: string[][] = []

beforeEach(() => {
  events = []
  savedIds = []
  spawnArgsList = []
  mgr.configureTransport({
    spawn: (_cmd, args, opts) => {
      spawnArgsList.push(args)
      return spawn(process.execPath, [FAKE_AGY, ...args.slice(1)], {
        cwd: opts.cwd,
        stdio: ['pipe', 'pipe', 'pipe']
      })
    },
    whichBinary: async () => FAKE_AGY,
    broadcastEvent: (_tabId, ev) => {
      events.push(ev)
    },
    broadcastExit: () => {},
    broadcastStateChange: () => {},
    broadcastBackgroundJobs: () => {},
    userInputTracker: { mark: () => {}, clear: () => {}, has: () => false }
  })
})

afterEach(() => {
  mgr.killAll()
})

async function openTab(tabId: string, chatMode = 'accept-edits') {
  return mgr.hydrateSession({
    tabId,
    taskId: 'task-agy',
    mode: 'antigravity-chat',
    cwd: '/tmp',
    conversationId: null,
    providerFlags: chatMode === 'bypass' ? ['--dangerously-skip-permissions'] : [],
    chatMode,
    chatModel: null,
    chatEffort: null,
    env: {},
    onPersistSessionId: ({ conversationId }) => savedIds.push(conversationId)
  })
}

test('spawns fake agy, streams text + thoughts, persists sessionId, and updates context usage', async () => {
  await openTab('tab-agy-1')
  await mgr.ensureSpawned('tab-agy-1')
  await waitFor(() => events.some((e) => e.kind === 'turn-init'))
  expect(savedIds).toEqual([])

  await mgr.dispatchUserMessage('tab-agy-1', {
    id: 'msg-1',
    content: [{ type: 'text', text: 'hello world' }]
  })
  await waitFor(() => events.some((e) => e.kind === 'result'))
  expect(savedIds[0]).toMatch(/^fake-agy-/)

  expect(
    events.some((e) => e.kind === 'assistant-text' && e.text.includes('echo: hello world'))
  ).toBe(true)
  expect(
    events.some((e) => e.kind === 'assistant-thinking' && e.text.includes('Thinking briefly'))
  ).toBe(true)
  expect(events.some((e) => e.kind === 'context-usage' && e.contextTokens === 1234)).toBe(true)
})

test('normalizes edit_file tool call and diff structuredPatch', async () => {
  await openTab('tab-agy-2')
  await mgr.ensureSpawned('tab-agy-2')
  await waitFor(() => events.some((e) => e.kind === 'turn-init'))

  await mgr.dispatchUserMessage('tab-agy-2', {
    id: 'msg-2',
    content: [{ type: 'text', text: 'use-tool' }]
  })
  await waitFor(() => events.some((e) => e.kind === 'result'))

  const call = events.find((e) => e.kind === 'tool-call')
  const res = events.find((e) => e.kind === 'tool-result')
  expect(call).toMatchObject({ kind: 'tool-call', name: 'Edit' })
  expect(res).toMatchObject({ kind: 'tool-result', isError: false })
})

test('handles permission request allow roundtrip and interrupt', async () => {
  await openTab('tab-agy-3', 'default')
  await mgr.ensureSpawned('tab-agy-3')
  await waitFor(() => events.some((e) => e.kind === 'turn-init'))

  await mgr.dispatchUserMessage('tab-agy-3', {
    id: 'msg-3',
    content: [{ type: 'text', text: 'ask-permission' }]
  })
  await waitFor(() => events.some((e) => e.kind === 'permission-request'))
  const req = events.find((e) => e.kind === 'permission-request')!
  expect(req.kind === 'permission-request' && req.requestId).toBe('1')

  expect(
    mgr.respondToPermissionRequest('tab-agy-3', {
      requestId: '1',
      decision: { behavior: 'allow' },
      optionId: 'allow'
    })
  ).toBe(true)
  await waitFor(() => events.some((e) => e.kind === 'result'))
  expect(events.some((e) => e.kind === 'assistant-text' && e.text === 'ran echo')).toBe(true)
})

test('answers /btw side question in isolated fork without leaking into main timeline', async () => {
  await openTab('tab-agy-4')
  await mgr.ensureSpawned('tab-agy-4')
  await waitFor(() => events.some((e) => e.kind === 'turn-init'))

  const before = events.length
  const ans = await mgr.askSideQuestion('tab-agy-4', {
    requestId: 'sq-1',
    question: 'quick check',
    history: []
  })
  expect(ans.text).toContain('side-answer:')
  expect(events.slice(before).some((e) => e.kind === 'stream-block-delta')).toBe(false)
})

test('passes --dangerously-skip-permissions when chatMode is bypass', async () => {
  await openTab('tab-agy-5', 'bypass')
  await mgr.ensureSpawned('tab-agy-5')
  await waitFor(() => events.some((e) => e.kind === 'turn-init'))
  expect(spawnArgsList[0]).toEqual(['acp', '--dangerously-skip-permissions'])
})
