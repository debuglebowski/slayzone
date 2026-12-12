import { mkdtempSync, realpathSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, test } from 'vitest'
import { createComputerChatRuntime } from './computer-runtime'
// Fails the test on a lifecycle model / runtime disagreement.
import '../../../terminal/src/server/runtime/chat-lifecycle-strict-testkit'

function fixture() {
  const dir = mkdtempSync(join(realpathSync(tmpdir()), 'chat-tab-state-ownership-'))
  const runtime = createComputerChatRuntime({
    stateDir: dir,
    hubScope: 'test',
    computerId: 'pc',
    transport: {
      spawn: () => {
        throw new Error('Provider execution forbidden')
      }
    }
  })
  const first = { id: 'first', taskId: 'task', tabId: 'tab', mode: 'claude-chat', epoch: 1 }
  const bootstrap = (identity: typeof first) =>
    runtime.bootstrap({
      identity,
      projectId: null,
      cwd: dir,
      revision: 1,
      providerConfig: {},
      defaultFlags: null,
      env: {}
    })
  bootstrap(first)
  return {
    runtime,
    first,
    bootstrap,
    async close() {
      await runtime.close()
      rmSync(dir, { recursive: true, force: true })
    }
  }
}
const scope = (owner: { id: string; epoch: number; mode: string }) => ({
  expectedMode: owner.mode,
  expectedOwnership: { id: owner.id, epoch: owner.epoch }
})

test('reset preserves a read-only conversation preview for the cleared tab only', async () => {
  const f = fixture()
  const r = f.runtime
  const other = { ...f.first, id: 'other', tabId: 'other-tab' }
  const firstConversation = 'd84279fe-30c3-4f4e-9cdb-42ed808a2a57'
  const otherConversation = '6dc39b12-9ecf-49fe-8afa-9d396a394282'
  try {
    f.bootstrap(other)
    for (const [tab, conversationId] of [
      [f.first, firstConversation],
      [other, otherConversation]
    ] as const) {
      await r.local.data.recordConversation({
        taskId: tab.taskId,
        tabId: tab.tabId,
        mode: tab.mode,
        conversationId,
        origin: 'user-selected'
      })
    }
    await r.local.data.persistChatEvent(f.first.tabId, 0, {
      kind: 'user-message',
      id: 'prompt',
      text: 'Open the changelog'
    })
    await r.local.data.persistChatEvent(f.first.tabId, 1, {
      kind: 'assistant-text',
      messageId: 'response',
      text: 'The changelog is open.'
    })
    await r.ops.reset({ taskId: f.first.taskId, tabId: f.first.tabId, mode: f.first.mode, cwd: '' })
    expect(
      await r.local.data.getCurrentConversationId(f.first.taskId, f.first.mode, f.first.tabId)
    ).toBeNull()
    expect(await r.local.data.getCurrentConversationId(other.taskId, other.mode, other.tabId)).toBe(
      otherConversation
    )
    expect(await r.ops.getBufferSince(f.first.tabId, -1)).toEqual([])
    expect(
      await r.invoke({
        route: { id: f.first.id, epoch: f.first.epoch },
        target: 'ops',
        method: 'conversationPreview',
        args: [f.first.tabId, f.first.mode, firstConversation]
      })
    ).toEqual({
      messages: [
        { role: 'user', text: 'Open the changelog' },
        { role: 'assistant', text: 'The changelog is open.' }
      ],
      truncated: false
    })
    expect(await r.ops.conversationPreview(other.tabId, other.mode, firstConversation)).toBeNull()
  } finally {
    await f.close()
  }
})

test('a later main tab never adopts a sole legacy tab’s cached conversation', async () => {
  const f = fixture()
  const r = f.runtime
  const main = { ...f.first, id: 'main', tabId: f.first.taskId }
  const conversationId = 'c7d1d249-680c-40ea-8203-ead5dba06971'
  try {
    await r.local.data.recordConversation({
      taskId: f.first.taskId,
      tabId: f.first.tabId,
      mode: f.first.mode,
      conversationId,
      origin: 'user-selected',
      legacyJsonField: 'chatConversationId'
    })
    f.bootstrap(main)
    expect(
      await r.local.data.getCurrentConversationId(main.taskId, main.mode, main.tabId)
    ).toBeNull()
    expect(await r.local.data.getCurrentConversationId(main.taskId, main.mode, f.first.tabId)).toBe(
      conversationId
    )
  } finally {
    await f.close()
  }
})

test('scoped empty tab state exposes current ownership without changing legacy null reads', async () => {
  const f = fixture(),
    r = f.runtime
  try {
    expect(await r.ops.getTabState('tab')).toBeNull()
    expect(
      await r.invoke({
        route: { id: f.first.id, epoch: 1 },
        target: 'ops',
        method: 'getTabState',
        args: ['tab', { expectedMode: 'claude-chat' }]
      })
    ).toEqual({
      draft: { text: '', attachments: [], rev: 0 },
      scroll: null,
      ownership: { id: f.first.id, epoch: 1 }
    })
    await expect(
      r.invoke({
        route: { id: f.first.id, epoch: 1 },
        target: 'ops',
        method: 'getTabState',
        args: ['tab', { expectedMode: 'codex-chat' }]
      })
    ).rejects.toThrow(/provider changed/)
  } finally {
    await f.close()
  }
})

test('same-provider round trip fences old draft and scroll saves by identity, including direct data writes', async () => {
  const f = fixture(),
    r = f.runtime
  try {
    await r.ops.saveTabDraft('tab', { text: 'original Claude draft', attachments: [] })
    const codex = { ...f.first, id: 'codex', mode: 'codex-chat' }
    await r.transitionTab({
      id: 'switch-1',
      from: f.first,
      to: { ...f.first, tabId: 'archived-claude', epoch: 2 },
      next: codex
    })
    f.bootstrap(codex)
    const current = { ...f.first, id: 'new-claude' }
    await r.transitionTab({
      id: 'switch-2',
      from: codex,
      to: { ...codex, tabId: 'archived-codex', epoch: 2 },
      next: current
    })
    f.bootstrap(current)
    await r.ops.saveTabDraft('tab', { text: 'new Claude edits', attachments: [] })
    await r.ops.saveTabScroll('tab', { atBottom: false, key: 'current', offsetPx: 42 })
    for (const method of ['saveTabDraft', 'saveTabScroll'] as const) {
      const value =
        method === 'saveTabDraft' ? { text: 'late old edit', attachments: [] } : { atBottom: true }
      await expect(
        r.invoke({
          route: { id: current.id, epoch: current.epoch },
          target: 'ops',
          method,
          args: ['tab', value, scope(f.first)],
          operationId: `stale-${method}`
        })
      ).rejects.toThrow(/ownership changed/)
      expect(r.storage.receipt(current.id, `stale-${method}`)).toBeNull()
    }
    await expect(
      r.local.data.saveTabDraft(
        'tab',
        { text: 'late direct write', attachments: [] },
        scope(f.first)
      )
    ).rejects.toThrow(/ownership changed/)
    await expect(
      r.local.data.saveTabScroll('tab', { atBottom: true }, scope(f.first))
    ).rejects.toThrow(/ownership changed/)
    expect(await r.ops.getTabState('tab')).toMatchObject({
      draft: { text: 'new Claude edits' },
      scroll: { atBottom: false, key: 'current', offsetPx: 42 }
    })
    await expect(
      r.local.data.saveTabDraft(
        'archived-claude',
        { text: 'stale epoch', attachments: [] },
        scope(f.first)
      )
    ).rejects.toThrow(/ownership changed/)
    await expect(
      r.ops.saveTabDraft('tab', { text: 'valid new edit', attachments: [] }, scope(current))
    ).resolves.toHaveProperty('rev')
    expect((await r.ops.getTabState('tab'))?.draft.text).toBe('valid new edit')
  } finally {
    await f.close()
  }
})
