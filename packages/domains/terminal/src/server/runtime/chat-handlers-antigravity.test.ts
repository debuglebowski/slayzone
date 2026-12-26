/**
 * Antigravity chat (`antigravity-chat`) through the chat ops:
 *  - modes ('plan', 'default', 'accept-edits', 'auto', 'bypass') without Claude auto-mode gating
 *  - inspectPermissions skips flag-based safety check
 *  - CLI-listed models/efforts drive getModels/setModel/setEffort
 *  - async cli-command-details populates stored slash-command snapshot
 */
import { afterEach, expect, test } from 'vitest'
import type Database from 'better-sqlite3'
import type { ChatModelInfo } from '@slayzone/terminal-contracts'
import { createChatOps } from './chat-handlers'
import { createDbChatDataOps } from './chat-data-ops'
import { createFakeTaskSessionStore } from './fake-task-session-store'
import * as mgr from './chat-transport-manager'
import {
  createSlayzoneDbAdapter,
  createTestHarness
} from '../../../../../shared/test-utils/ipc-harness.js'
import './chat-lifecycle-strict-testkit'

const AGY_MODELS: ChatModelInfo[] = [
  {
    id: 'gemini-4-neon',
    label: 'Gemini Neon',
    supportsEffort: true,
    isDefault: true,
    defaultEffort: 'high',
    efforts: [
      { id: 'low', label: 'Low' },
      { id: 'high', label: 'High' }
    ]
  },
  {
    id: 'gemini-pro-orchestrator-neon',
    label: 'Orchestrator (Neon)',
    supportsEffort: false,
    isDefault: false,
    efforts: []
  }
]

afterEach(() => {
  mgr.__resetForTests()
  mgr.resetTransportDeps()
})

async function setup(providerConfig: Record<string, unknown> = {}) {
  mgr.__resetForTests()
  mgr.resetTransportDeps()
  const db: Database.Database = (await createTestHarness()).db
  db.prepare(
    "INSERT OR IGNORE INTO projects (id, name, color) VALUES ('proj-1', 'P', '#000')"
  ).run()
  db.prepare(
    "INSERT INTO tasks (id, project_id, title, provider_config) VALUES ('task-agy', 'proj-1', 'T', ?)"
  ).run(JSON.stringify({ 'antigravity-chat': providerConfig }))
  const data = createDbChatDataOps(createSlayzoneDbAdapter(db), createFakeTaskSessionStore())
  const ops = createChatOps({ dataOps: data })
  return { db, data, ops }
}

test('getMode/setMode allow auto without Claude opt-in and preserve default/accept-edits/bypass', async () => {
  const { ops } = await setup()
  const o = { tabId: 'tab-agy', taskId: 'task-agy', mode: 'antigravity-chat', cwd: '/tmp' }
  await mgr.hydrateSession({ ...o, conversationId: null, providerFlags: [] })
  expect(await ops.getMode('task-agy', 'antigravity-chat')).toBe('accept-edits')

  for (const mode of ['default', 'auto', 'bypass', 'accept-edits'] as const) {
    await ops.setMode({ ...o, chatMode: mode })
    expect(await ops.getMode('task-agy', 'antigravity-chat')).toBe(mode)
  }
})

test('inspectPermissions skips flag-based safety check for antigravity-chat', async () => {
  const { ops } = await setup()
  expect(await ops.inspectPermissions('task-agy', 'antigravity-chat')).toEqual({
    ok: true,
    hasSkipPerms: false,
    hasPermissionMode: false,
    permissionModeValue: null
  })
})

test('getModels/getModel/setModel/setEffort use CLI-listed models for antigravity-chat', async () => {
  const { ops, data } = await setup()
  expect(await ops.getModels('task-agy', 'antigravity-chat')).toEqual([])

  await data.saveCliModels('task-agy', 'antigravity-chat', AGY_MODELS)
  expect(await ops.getModels('task-agy', 'antigravity-chat')).toEqual(AGY_MODELS)
  expect(await ops.getModel('task-agy', 'antigravity-chat')).toBe('gemini-4-neon')

  const o = { tabId: 'tab-agy-m', taskId: 'task-agy', mode: 'antigravity-chat', cwd: '/tmp' }
  await mgr.hydrateSession({ ...o, conversationId: null, providerFlags: [] })

  await ops.setModel({ ...o, chatModel: 'gemini-pro-orchestrator-neon' })
  expect(await ops.getModel('task-agy', 'antigravity-chat')).toBe('gemini-pro-orchestrator-neon')

  await ops.setEffort({ ...o, chatEffort: 'low' })
  expect(await ops.getEffort('task-agy', 'antigravity-chat')).toBe('low')
})

test('cli-command-details populates stored slash-command snapshot when turn-init had none', async () => {
  const { ops, data } = await setup()
  await ops.hydrate({
    tabId: 'tab-agy-cmds',
    taskId: 'task-agy',
    mode: 'antigravity-chat',
    cwd: '/tmp'
  })
  mgr.chatEvents.emit(
    'event',
    'tab-agy-cmds',
    {
      kind: 'cli-command-details',
      commands: [
        { name: 'compact', description: 'Compact conversation', argumentHint: '' },
        { name: 'usage', description: 'Show quota usage', argumentHint: '' }
      ]
    },
    0
  )
  await new Promise((r) => setTimeout(r, 30))
  const snap = await data.getCliSnapshot('task-agy', 'antigravity-chat')
  expect(snap?.slashCommands).toEqual(['compact', 'usage'])
  expect(await data.getCliCommandDetails('task-agy', 'antigravity-chat')).toEqual({
    compact: { description: 'Compact conversation', argumentHint: '' },
    usage: { description: 'Show quota usage', argumentHint: '' }
  })
})
