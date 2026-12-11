import { mkdtempSync, realpathSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, test, vi } from 'vitest'
import { createTestHarness } from '../../../shared/test-utils/ipc-harness'
import { createDbChatDataOps } from '@slayzone/terminal/server'
import { taskSessionStore } from './test-session-store'
import { createFixtureChatRuntime } from '../../computer/src/project-scope.fixture'
import { createComputerChatServices } from './computer-chat'
import { chatUnavailableMessage } from '@slayzone/terminal-contracts'
import { HubDialer, createMemoryCredentialStore } from '@slayzone/computer-transport/client'
import { HubToComputerMethods as M } from '@slayzone/computer-transport/shared'
import { currentRequestAbort, runWithRequestAbort } from '@slayzone/platform/request-abort'
import { currentSecurityContext, runWithSecurityContext } from '@slayzone/platform/security-log'
import { currentPathScope, runInPathScope } from '@slayzone/platform/path-scope'
import { startLoopbackHub } from '../../../domains/computer-transport/src/testing/loopback'
import type { SlayzoneDb } from '@slayzone/platform'
import type { HubChatOwnership } from '@slayzone/chat-runtime/server'
import { assertChatControlScope, isChatControlRequest } from '../../computer/src/chat-control-scope'
import { ChatControlForbiddenError, createChatControlAuthorizer } from './chat-control-authority'

test.each(['before', 'during'])(
  'default gateway owner cleanup escapes %s caller abort, retaining actor and task scope',
  async (when) => {
    const h = await createTestHarness()
    const hub = await startLoopbackHub()
    const controller = new AbortController()
    const fault = new Error('fixture caller aborted')
    const scope = { kind: 'task' as const, taskId: 'task', projectId: null }
    const identity = { id: 'c', taskId: 'task', tabId: 'tab', mode: 'claude-chat', epoch: 1 }
    const actor = {
      userId: 'authorized-user',
      route: 'test default abort cleanup',
      pathScope: scope
    }
    const requests: Array<{ kind: string; token?: string; identity?: unknown }> = []
    let entered!: () => void, reply: ((value: unknown) => void) | undefined
    const preparing = new Promise<void>((resolve) => {
      entered = resolve
    })
    const dialer = new HubDialer({
      url: hub.url,
      identity: {
        name: 'abort-cleanup',
        platform: `${process.platform}-${process.arch}`,
        version: 'test',
        capabilities: [],
        chatControlInvocations: true,
        chatControlLeases: true
      },
      credentialStore: createMemoryCredentialStore(),
      joinToken: 'jt-valid',
      onHubRequest: async (method, raw, receivedActor) => {
        expect(receivedActor).toEqual(actor)
        expect(method).toBe(M.chatRequest)
        const request = raw as (typeof requests)[number]
        requests.push(request)
        expect(request.identity).toEqual(identity)
        if (request.kind === 'control.prepare') {
          entered()
          return new Promise((resolve) => {
            reply = resolve
          })
        }
        if (request.kind === 'control.cancel') return { ok: true }
        throw new Error('No durable invocation is allowed after caller abort')
      }
    })
    let result: Promise<unknown> | undefined
    try {
      dialer.start()
      const { computerId } = await dialer.events.once('connected')
      h.db.exec(
        "INSERT INTO projects(id,name,color) VALUES('p','P','#000'); INSERT INTO tasks(id,project_id,title) VALUES('task','p','T'); INSERT INTO terminal_tabs(id,task_id,mode,position) VALUES('tab','task','claude-chat',0)"
      )
      const services = createComputerChatServices({
        db: h.slayDb,
        legacyData: createDbChatDataOps(h.slayDb, taskSessionStore),
        attachments: { read: async () => new Uint8Array() },
        request: (pc, request) => hub.gateway.request(pc, M.chatRequest, request),
        chatControlInvocations: (id) =>
          hub.gateway.listComputers().find((c) => c.computerId === id)?.chatControlInvocations ===
          true,
        chatControlLeases: (id) =>
          hub.gateway.listComputers().find((c) => c.computerId === id)?.chatControlLeases === true,
        resolveComputer: async () => computerId,
        defaultComputer: async () => computerId,
        hasLiveTask: async () => false,
        gate: async (_pc, taskId) => {
          expect(taskId).toBe('task')
          expect(currentSecurityContext()?.actor).toBe(actor.userId)
          expect(currentPathScope()).toEqual(scope)
        }
      })
      await services.ownership.register({ ...identity, computerId })
      const authorized = <T>(work: () => T) =>
        runWithSecurityContext({ actor: actor.userId, ip: null, route: actor.route }, () =>
          runInPathScope(scope, work)
        )
      if (when === 'before') controller.abort(fault)
      result = authorized(() =>
        runWithRequestAbort(controller.signal, async () => {
          try {
            return await services.relay.ops.interrupt({
              taskId: 'task',
              tabId: 'tab',
              mode: 'claude-chat',
              cwd: '/tmp'
            })
          } finally {
            expect(currentRequestAbort()).toBe(controller.signal)
            expect(currentSecurityContext()?.actor).toBe(actor.userId)
            expect(currentPathScope()).toEqual(scope)
          }
        })
      )
      void result.catch(() => undefined)
      if (when === 'during') {
        await preparing
        controller.abort(fault)
      }
      const failure = await result.catch((error) => error)
      const cancellations = requests.filter((r) => r.kind === 'control.cancel')
      expect(cancellations).toHaveLength(1)
      expect(failure).toBe(fault)
      expect(requests.filter((r) => r.kind === 'control.prepare')).toHaveLength(
        when === 'during' ? 1 : 0
      )
      if (when === 'during') {
        expect(cancellations[0].token).toBe(requests[0].token)
        reply!({
          available: true,
          token: requests[0].token,
          spawnId: 'old',
          acknowledged: true,
          pendingDurability: true
        })
      }
      expect(requests.some((r) => r.kind === 'invoke')).toBe(false)
      expect(await authorized(() => hub.gateway.request(computerId, M.ping, {}))).toEqual({
        ts: expect.any(Number)
      })
    } finally {
      reply?.({ available: false })
      await result?.catch(() => undefined)
      await dialer.stop()
      await hub.close()
      h.cleanup()
    }
  }
)

test('first chat read migrates legacy history then all writes stay on its computer', async () => {
  const h = await createTestHarness(),
    dir = mkdtempSync(join(realpathSync(tmpdir()), 'chat-services-'))
  const pc = createFixtureChatRuntime({
    taskFolder: () => dir,
    stateDir: dir,
    hubScope: 'hub',
    computerId: () => 'pc',
    getProjectPaths: () => null,
    ctx: {
      config: {
        hubUrl: 'ws://hub/computers',
        name: 'test',
        allowedRoots: [realpathSync(tmpdir())],
        capabilities: ['proc']
      },
      dialer: { notify: () => true },
      log: () => {}
    }
  })
  try {
    h.db.prepare("INSERT INTO projects(id,name,color) VALUES('p','Project','#000')").run()
    h.db
      .prepare('INSERT INTO tasks(id,project_id,title,has_worktree) VALUES(?,?,?,1)')
      .run('task', 'p', 'Task')
    h.db
      .prepare(
        "INSERT INTO terminal_tabs(id,task_id,mode,position) VALUES('tab','task','claude-chat',0)"
      )
      .run()
    h.db
      .prepare(
        "INSERT INTO chat_tab_state(tab_id,draft_text,rev,updated_at) VALUES('tab','legacy-private',3,123)"
      )
      .run()
    let live = false
    const requests: unknown[] = []
    const services = createComputerChatServices({
      db: h.slayDb,
      legacyData: {
        ...createDbChatDataOps(h.slayDb, taskSessionStore),
        buildMcpEnv: async () => ({})
      },
      attachments: { read: async () => new Uint8Array() },
      request: (_pc, request) => {
        requests.push(request)
        return pc.request(JSON.parse(JSON.stringify(request)))
      },
      resolveComputer: async () => 'pc',
      defaultComputer: async () => 'pc',
      retentionDays: 2,
      hasLiveTask: async () => live
    })
    expect(await services.relay.ops.getTabState('tab')).toMatchObject({
      draft: { text: 'legacy-private', rev: 3 }
    })
    expect(requests).toContainEqual({ kind: 'retention.configure', days: 2 })
    expect(requests).toContainEqual({
      kind: 'diagnostics.configure',
      enabled: true,
      verbose: false
    })
    expect(h.db.prepare('SELECT count(*) AS n FROM chat_tab_state').get()).toEqual({ n: 0 })
    await services.relay.ops.saveTabDraft('tab', { text: 'new-private', attachments: [] })
    expect(await services.relay.ops.getTabState('tab')).toMatchObject({
      draft: { text: 'new-private', rev: 4 }
    })
    expect(await services.relay.ops.getInfo('tab', undefined)).toBeNull()
    const owner = await services.ownership.forTab('tab')
    expect(owner).toMatchObject({
      computerId: 'pc',
      state: 'active',
      epoch: 2,
      cleanupPending: false
    })
    h.db
      .prepare(
        "INSERT INTO terminal_tabs(id,task_id,mode,position) VALUES('second','task','claude-chat',1)"
      )
      .run()
    live = true
    await Promise.all([
      services.relay.ops.getTabState('second'),
      services.relay.ops.getTabState('second')
    ])
    expect(await services.ownership.forTab('second')).toMatchObject({
      state: 'active',
      epoch: 1,
      computerId: 'pc'
    })
    h.db
      .prepare(
        "INSERT INTO terminal_tabs(id,task_id,mode,position) VALUES('third','task','claude-chat',2)"
      )
      .run()
    h.db
      .prepare(
        "INSERT INTO chat_tab_state(tab_id,draft_text,updated_at) VALUES('third','idle migration private',1)"
      )
      .run()
    await services.migrateIdleComputer('pc')
    expect(await services.ownership.forTab('third')).toBeNull()
    live = false
    await services.migrateIdleComputer('pc')
    expect(await services.ownership.forTab('third')).toMatchObject({
      state: 'active',
      computerId: 'pc',
      cleanupPending: false
    })
    expect(h.db.prepare("SELECT 1 FROM chat_tab_state WHERE tab_id='third'").get()).toBeUndefined()
    expect(JSON.stringify(h.db.prepare('SELECT * FROM chat_ownership').all())).not.toContain(
      'private'
    )
    await services.captureHook({
      agentId: 'claude-code',
      mode: 'claude-code',
      hookEvent: 'UserPromptSubmit',
      taskId: 'task',
      sessionId: 'provider',
      raw: { prompt: 'computer-only hook marker' }
    })
    expect(await pc.request({ kind: 'prompts', taskId: 'task' })).toMatchObject([
      { text: 'computer-only hook marker' }
    ])
    try {
      vi.stubEnv('PLAYWRIGHT', 'true')
      await expect(services.testing.seedEvents('tab', 0, [])).rejects.toThrow(/test-only/i)
      vi.stubEnv('PLAYWRIGHT', '1')
      await services.testing.seedEvents('tab', 0, [
        { kind: 'assistant-text', messageId: 'seed', text: 'computer-only seeded marker' }
      ])
      expect(await services.testing.readEvents('tab', -1, 1)).toMatchObject([
        { seq: 0, event: { text: 'computer-only seeded marker' } }
      ])
      expect((await services.testing.projection('tab', 'read')).lastSeq).toBe(0)
      await services.testing.seedPrompts('task', [
        {
          id: 'seed-prompt',
          agentId: 'claude-code',
          text: 'computer-only seeded prompt',
          cliSessionId: 'provider',
          createdAt: 1
        }
      ])
      expect(h.db.prepare('SELECT count(*) AS n FROM chat_events').get()).toEqual({ n: 0 })
      // The hub keeps no prompt table at all (robustness plan §9, v207).
      expect(
        h.db
          .prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='agent_prompts'")
          .get()
      ).toBeUndefined()
    } finally {
      vi.unstubAllEnvs()
    }
  } finally {
    await pc.close()
    h.cleanup()
    rmSync(dir, { recursive: true, force: true })
  }
})

test('storage compaction: an older computer is unsupported without being asked; a current one answers', async () => {
  const h = await createTestHarness(),
    dir = mkdtempSync(join(realpathSync(tmpdir()), 'chat-storage-'))
  const pc = createFixtureChatRuntime({
    taskFolder: () => dir,
    stateDir: dir,
    hubScope: 'hub',
    computerId: () => 'pc',
    getProjectPaths: () => null,
    ctx: {
      config: {
        hubUrl: 'ws://hub/computers',
        name: 'test',
        allowedRoots: [realpathSync(tmpdir())],
        capabilities: ['proc']
      },
      dialer: { notify: () => true },
      log: () => {}
    }
  })
  try {
    const requests: Array<{ kind?: string }> = []
    let supports = false
    const services = createComputerChatServices({
      db: h.slayDb,
      legacyData: {
        ...createDbChatDataOps(h.slayDb, taskSessionStore),
        buildMcpEnv: async () => ({})
      },
      attachments: { read: async () => new Uint8Array() },
      request: (_pc, request) => {
        requests.push(request as { kind?: string })
        return pc.request(JSON.parse(JSON.stringify(request)))
      },
      resolveComputer: async () => 'pc',
      defaultComputer: async () => 'pc',
      admitComputer: async () => undefined,
      chatStorageCompaction: () => supports,
      hasLiveTask: async () => false
    })
    const storageRequests = () => requests.filter((r) => String(r.kind).startsWith('storage.'))
    expect(await services.computers.storageStatus('pc')).toEqual({ supported: false })
    await expect(services.computers.compactStorage('pc')).rejects.toThrow(/update this computer/i)
    await expect(services.computers.cancelStorageCompaction('pc')).rejects.toThrow(
      /update this computer/i
    )
    expect(storageRequests()).toEqual([])

    supports = true
    expect(await services.computers.storageStatus('pc')).toMatchObject({
      supported: true,
      autoVacuum: 'none'
    })
    await expect(services.computers.compactStorage('pc')).rejects.toThrow(/backfill/i)
    await services.computers.cancelStorageCompaction('pc')
    expect(storageRequests().map((r) => r.kind)).toEqual([
      'storage.status',
      'storage.compact',
      'storage.cancel'
    ])
  } finally {
    await pc.close()
    h.cleanup()
    rmSync(dir, { recursive: true, force: true })
  }
})

test('durable ownership gates reject legacy writes and retention deletes during copying', async () => {
  const h = await createTestHarness()
  try {
    h.db.prepare("INSERT INTO projects(id,name,color) VALUES('p','Project','#000')").run()
    h.db.prepare("INSERT INTO tasks(id,project_id,title) VALUES('task','p','Task')").run()
    h.db
      .prepare(
        "INSERT INTO terminal_tabs(id,task_id,mode,position) VALUES('tab','task','claude-chat',0)"
      )
      .run()
    h.db
      .prepare(
        "INSERT INTO chat_tab_state(tab_id,draft_text,updated_at) VALUES('tab','original',1)"
      )
      .run()
    h.db
      .prepare(
        "INSERT INTO chat_ownership(id,task_id,tab_id,mode,epoch,state) VALUES('c','task','tab','claude-chat',1,'copying')"
      )
      .run()
    h.db.prepare("INSERT INTO chat_tab_bindings(tab_id,conversation_id) VALUES('tab','c')").run()
    expect(() =>
      h.db.prepare("UPDATE chat_tab_state SET draft_text='lost' WHERE tab_id='tab'").run()
    ).toThrow(/owned|migrat/i)
    expect(() => h.db.prepare("DELETE FROM chat_tab_state WHERE tab_id='tab'").run()).toThrow(
      /migrat/i
    )
    expect(() =>
      h.db
        .prepare(
          "INSERT INTO chat_attachment_messages(task_id,message_id,attachments) VALUES('task','late','[]')"
        )
        .run()
    ).toThrow(/owned|migrat/i)
    h.db.prepare("UPDATE chat_ownership SET state='active' WHERE id='c'").run()
    expect(() => h.db.prepare("DELETE FROM chat_tab_state WHERE tab_id='tab'").run()).not.toThrow()
  } finally {
    h.cleanup()
  }
})

test('existing task artifacts are sealed onto the computer before saving a draft', async () => {
  const h = await createTestHarness(),
    dir = mkdtempSync(join(realpathSync(tmpdir()), 'chat-sealed-'))
  const pc = createFixtureChatRuntime({
    taskFolder: () => dir,
    stateDir: dir,
    hubScope: 'hub',
    computerId: () => 'pc',
    getProjectPaths: () => null,
    ctx: {
      config: {
        hubUrl: 'ws://hub/computers',
        name: 'test',
        allowedRoots: [realpathSync(tmpdir())],
        capabilities: ['proc']
      },
      dialer: { notify: () => true },
      log: () => {}
    }
  })
  try {
    h.db.prepare("INSERT INTO projects(id,name,color) VALUES('p','Project','#000')").run()
    h.db
      .prepare('INSERT INTO tasks(id,project_id,title,has_worktree) VALUES(?,?,?,1)')
      .run('task', 'p', 'Task')
    h.db
      .prepare(
        "INSERT INTO terminal_tabs(id,task_id,mode,position) VALUES('tab','task','claude-chat',0)"
      )
      .run()
    const { createArtifactStore } = await import('@slayzone/task-artifacts/server')
    const file = await createArtifactStore(dir).uploadArtifactBlob(h.slayDb, {
      taskId: 'task',
      title: 'context.txt',
      bytes: Buffer.from('private context')
    })
    const bytes = Buffer.from('private context')
    const services = createComputerChatServices({
      db: h.slayDb,
      legacyData: {
        ...createDbChatDataOps(h.slayDb, taskSessionStore),
        buildMcpEnv: async () => ({})
      },
      attachments: { read: async () => bytes },
      request: (_pc, request) => pc.request(request),
      resolveComputer: async () => 'pc',
      defaultComputer: async () => 'pc',
      hasLiveTask: async () => false
    })
    await services.relay.ops.saveTabDraft('tab', {
      text: '',
      attachments: [
        {
          artifactId: file!.id,
          name: 'context.txt',
          kind: 'text',
          mediaType: 'text/plain',
          size: bytes.length
        }
      ]
    })
    const draft = await services.relay.ops.getTabState('tab')
    expect(draft?.draft.attachments[0].contentHash).toMatch(/^[a-f0-9]{64}$/)
    const owner = await services.ownership.forTab('tab')
    expect(
      await pc.request({
        kind: 'attachment.read',
        route: { id: owner!.id, epoch: owner!.epoch },
        ref: draft!.draft.attachments[0]
      })
    ).toEqual({ data: bytes.toString('base64') })
    expect(h.db.prepare('SELECT count(*) AS n FROM chat_tab_state').get()).toEqual({ n: 0 })
  } finally {
    await pc.close()
    h.cleanup()
    rmSync(dir, { recursive: true, force: true })
  }
})

test('Trash state and final deletion remain durable after task rows disappear', async () => {
  const h = await createTestHarness()
  try {
    h.db.prepare("INSERT INTO projects(id,name,color) VALUES('p','Project','#000')").run()
    h.db.prepare("INSERT INTO tasks(id,project_id,title) VALUES('task','p','Task')").run()
    h.db
      .prepare(
        "INSERT INTO chat_ownership(id,task_id,tab_id,mode,computer_id,epoch,state) VALUES('c','task','tab','claude-chat','pc',1,'active')"
      )
      .run()
    h.db.prepare("UPDATE tasks SET deleted_at=datetime('now') WHERE id='task'").run()
    expect(
      h.db.prepare("SELECT state FROM chat_task_lifecycle WHERE task_id='task'").get()
    ).toEqual({ state: 'paused' })
    expect(h.db.prepare("SELECT state FROM chat_ownership WHERE id='c'").get()).toEqual({
      state: 'active'
    })
    h.db.prepare("UPDATE tasks SET deleted_at=NULL WHERE id='task'").run()
    expect(
      h.db.prepare("SELECT state FROM chat_task_lifecycle WHERE task_id='task'").get()
    ).toEqual({ state: 'active' })
    h.db.prepare("DELETE FROM tasks WHERE id='task'").run()
    expect(
      h.db.prepare("SELECT state FROM chat_task_lifecycle WHERE task_id='task'").get()
    ).toEqual({ state: 'deleted' })
    expect(h.db.prepare("SELECT state,epoch FROM chat_ownership WHERE id='c'").get()).toEqual({
      state: 'deleted',
      epoch: 2
    })
    expect(h.db.prepare('SELECT computer_id,epoch FROM chat_deletion_targets').all()).toEqual([
      { computer_id: 'pc', epoch: 2 }
    ])
  } finally {
    h.cleanup()
  }
})

test('a retirement asked for while a pass runs is applied: the caller never joins a pass that read before its change', async () => {
  const h = await createTestHarness()
  try {
    h.db.exec(
      "INSERT INTO projects(id,name,color) VALUES('p','P','#000'); INSERT INTO tasks(id,project_id,title) VALUES('task','p','Task'); INSERT INTO terminal_tabs(id,task_id,mode,position) VALUES('tab','task','claude-chat',0)"
    )
    // The hub-start pass reads computer_retirements, and its answer is held until the
    // computer below was deleted: it read the table before that deletion.
    let release!: () => void
    const gate = new Promise<void>((r) => {
      release = r
    })
    let held = false
    const db = new Proxy(h.slayDb, {
      get(target, key, receiver) {
        const value = Reflect.get(target, key, receiver)
        if (key !== 'all' || typeof value !== 'function') return value
        return async (sql: string, ...rest: unknown[]) => {
          const rows = await value.call(target, sql, ...rest)
          if (!held && sql.includes('FROM computer_retirements')) {
            held = true
            await gate
          }
          return rows
        }
      }
    }) as typeof h.slayDb
    const services = createComputerChatServices({
      db,
      legacyData: {
        ...createDbChatDataOps(h.slayDb, taskSessionStore),
        buildMcpEnv: async () => ({})
      },
      attachments: { read: async () => Buffer.alloc(0) },
      request: async (pc) => {
        throw new Error(`computer '${pc}' is not connected`)
      },
      resolveComputer: async () => 'gone',
      defaultComputer: async () => 'gone',
      hasLiveTask: async () => false
    })
    await vi.waitFor(() => expect(held).toBe(true))
    await services.ownership.register({
      id: 'store',
      taskId: 'task',
      tabId: 'tab',
      mode: 'claude-chat',
      computerId: 'gone',
      epoch: 1
    })
    h.db
      .prepare(
        "INSERT INTO computer_retirements(computer_id,successor_id,reason,retired_at) VALUES('gone',NULL,'deleted',1)"
      )
      .run()
    const asked = services.computerRemoved('gone')
    release()
    await asked
    expect(
      h.db
        .prepare('SELECT 1 AS ok FROM chat_unavailable_owners WHERE conversation_id=?')
        .get('store')
    ).toEqual({ ok: 1 })
  } finally {
    h.cleanup()
  }
})

test.each(Array.from({ length: 30 }, (_, depth) => depth))(
  'a removal arriving while a retirement pass ends still gets its own pass (no lost wakeup, %i microtasks in)',
  async (depth) => {
    const h = await createTestHarness()
    try {
      h.db.exec(
        "INSERT INTO projects(id,name,color) VALUES('p','P','#000'); INSERT INTO tasks(id,project_id,title) VALUES('task','p','Task'); INSERT INTO terminal_tabs(id,task_id,mode,position) VALUES('tab','task','claude-chat',0)"
      )
      const services = createComputerChatServices({
        db: h.slayDb,
        legacyData: {
          ...createDbChatDataOps(h.slayDb, taskSessionStore),
          buildMcpEnv: async () => ({})
        },
        attachments: { read: async () => Buffer.alloc(0) },
        request: async (pc) => {
          throw new Error(`computer '${pc}' is not connected`)
        },
        resolveComputer: async () => 'gone',
        defaultComputer: async () => 'gone',
        hasLiveTask: async () => false
      })
      await services.ownership.register({
        id: 'store',
        taskId: 'task',
        tabId: 'tab',
        mode: 'claude-chat',
        computerId: 'gone',
        epoch: 1
      })
      // The pass that reads no retirement yet; the removal lands `depth` microtasks
      // after its last read resolves, so one depth falls between the pass's final
      // check and the moment it stops counting as running.
      let lastRead!: Promise<unknown>
      const read = h.slayDb.all.bind(h.slayDb)
      h.slayDb.all = ((sql: string, ...rest: unknown[]) => {
        const p = (read as (s: string, ...r: unknown[]) => Promise<unknown>)(sql, ...rest)
        if (sql.includes('FROM computer_retirements')) lastRead = p
        return p
      }) as typeof h.slayDb.all
      const running = services.retireComputers()
      await vi.waitFor(() => expect(lastRead).toBeDefined())
      let chain: Promise<unknown> = lastRead
      for (let i = 0; i < depth; i++) chain = chain.then(() => {})
      const removal = chain.then(() => {
        h.db
          .prepare(
            "INSERT INTO computer_retirements(computer_id,successor_id,reason,retired_at) VALUES('gone',NULL,'deleted',1)"
          )
          .run()
        return services.computerRemoved('gone')
      })
      await running
      await removal
      expect(
        h.db
          .prepare('SELECT 1 AS ok FROM chat_unavailable_owners WHERE conversation_id=?')
          .get('store')
      ).toEqual({ ok: 1 })
    } finally {
      h.cleanup()
    }
  }
)

/** Services over `db` whose every computer is unreachable, with one chat on 'gone'. */
async function removedComputerServices(
  h: Awaited<ReturnType<typeof createTestHarness>>,
  db = h.slayDb
) {
  h.db.exec(
    "INSERT INTO projects(id,name,color) VALUES('p','P','#000'); INSERT INTO tasks(id,project_id,title) VALUES('task','p','Task'); INSERT INTO terminal_tabs(id,task_id,mode,position) VALUES('tab','task','claude-chat',0)"
  )
  const services = createComputerChatServices({
    db,
    legacyData: {
      ...createDbChatDataOps(h.slayDb, taskSessionStore),
      buildMcpEnv: async () => ({})
    },
    attachments: { read: async () => Buffer.alloc(0) },
    request: async (pc) => {
      throw new Error(`computer '${pc}' is not connected`)
    },
    resolveComputer: async () => 'gone',
    defaultComputer: async () => 'gone',
    hasLiveTask: async () => false
  })
  // The hub-start pass is over: the retirement below is applied only by recovery.
  await services.retireComputers()
  await services.ownership.register({
    id: 'store',
    taskId: 'task',
    tabId: 'tab',
    mode: 'claude-chat',
    computerId: 'gone',
    epoch: 1
  })
  h.db
    .prepare(
      "INSERT INTO computer_retirements(computer_id,successor_id,reason,retired_at) VALUES('gone',NULL,'deleted',1)"
    )
    .run()
  return services
}

test('a removed computer whose retirement failed once is retired by its next recovery', async () => {
  const h = await createTestHarness()
  try {
    // Its retirement fails once (a transient write failure), then works.
    let failures = 1
    const db = new Proxy(h.slayDb, {
      get(target, key, receiver) {
        const value = Reflect.get(target, key, receiver)
        if (key !== 'batchTxn' || typeof value !== 'function') return value
        return async (ops: Array<{ sql: string }>, ...rest: unknown[]) => {
          if (failures > 0 && ops.some((op) => op.sql.includes('INTO chat_unavailable_owners'))) {
            failures--
            throw new Error('database is locked')
          }
          return value.call(target, ops, ...rest)
        }
      }
    }) as typeof h.slayDb
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {})
    const services = await removedComputerServices(h, db)
    // The failed pass is not kept as this computer's recovery…
    await expect(services.recoverComputer('gone')).rejects.toThrow('database is locked')
    // …so the next one (an open forcing it, as ensureTab does) applies the retirement.
    await services.recoverComputer('gone', true)
    expect(
      h.db
        .prepare('SELECT 1 AS ok FROM chat_unavailable_owners WHERE conversation_id=?')
        .get('store')
    ).toEqual({ ok: 1 })
    errors.mockRestore()
  } finally {
    h.cleanup()
  }
})

test('a removed computer recovered once is recovered again when forced', async () => {
  const h = await createTestHarness()
  try {
    const services = await removedComputerServices(h)
    await services.recoverComputer('gone')
    // Something re-addressed work to it after that pass (a stale writer): a forced
    // recovery retires it again instead of returning the finished pass.
    h.db.prepare("INSERT INTO chat_task_computers(task_id,computer_id) VALUES('task','gone')").run()
    await services.recoverComputer('gone', true)
    expect(
      h.db.prepare("SELECT count(*) AS n FROM chat_task_computers WHERE computer_id='gone'").get()
    ).toEqual({ n: 0 })
  } finally {
    h.cleanup()
  }
})

test('a retirement pass that failed is logged even when a fresh pass follows it', async () => {
  const h = await createTestHarness()
  try {
    let release!: () => void
    const gate = new Promise<void>((r) => {
      release = r
    })
    let reads = 0
    const db = new Proxy(h.slayDb, {
      get(target, key, receiver) {
        const value = Reflect.get(target, key, receiver)
        if (key !== 'all' || typeof value !== 'function') return value
        return async (sql: string, ...rest: unknown[]) => {
          // The first pass after setup reads, waits for the fresh request, then fails.
          if (sql.includes('FROM computer_retirements') && ++reads === 2) {
            await gate
            throw new Error('retirements unreadable')
          }
          return value.call(target, sql, ...rest)
        }
      }
    }) as typeof h.slayDb
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {})
    const services = await removedComputerServices(h, db)
    const first = services.retireComputers()
    await vi.waitFor(() => expect(reads).toBe(2))
    const fresh = services.retireComputers({ fresh: true })
    release()
    await Promise.all([first, fresh])
    expect(
      errors.mock.calls.some((call) =>
        call.some((arg) => arg instanceof Error && arg.message === 'retirements unreadable')
      )
    ).toBe(true)
    errors.mockRestore()
  } finally {
    h.cleanup()
  }
})

test('A: a terminal agent resuming a session of a chat on a removed computer gets the removal, not "not connected"', async () => {
  const h = await createTestHarness()
  try {
    const services = await removedComputerServices(h)
    await expect(
      services.resolvePtyComputer('task', { mode: 'claude-code', conversationId: 'session-1' })
    ).rejects.toThrow(chatUnavailableMessage('computer-removed'))
  } finally {
    h.cleanup()
  }
})

test('A: task files on a removed computer are refused with the removal, and nothing is recorded on it', async () => {
  const h = await createTestHarness()
  try {
    const services = await removedComputerServices(h)
    const written = () =>
      h.db
        .prepare(
          "SELECT (SELECT count(*) FROM chat_task_computers WHERE computer_id='gone') AS tracked, (SELECT count(*) FROM chat_bootstrap_reservations WHERE computer_id='gone') AS reserved, (SELECT count(*) FROM chat_ownership WHERE tab_id LIKE 'artifact-store:%') AS stores"
        )
        .get()
    const before = written()
    await expect(services.artifactOwner('task')).rejects.toThrow(
      chatUnavailableMessage('computer-removed')
    )
    await expect(services.artifactOwner('task', 'gone')).rejects.toThrow(
      chatUnavailableMessage('computer-removed')
    )
    expect(written()).toEqual(before)
    expect(before).toMatchObject({ reserved: 0, stores: 0 })
  } finally {
    h.cleanup()
  }
})

/**
 * Task 3ee12d11: `slay tasks update B --agent …` (REST `PATCH /api/tasks/B`, from task
 * A's terminal) and the desktop Stop button open no path scope. Over the real gateway
 * and dialer, the computer's own control check (`assertChatControlScope`) must admit
 * every control frame — the relay stamps the owner task's scope — and the production
 * default authorizer must refuse a caller who may not control that chat, before any
 * frame leaves the hub.
 */
async function controlOverGateway(
  caller: { actor: string | null },
  /** Default: none passed — the services' production default authorizer. */
  authorizer?: (db: SlayzoneDb) => (owner: HubChatOwnership) => Promise<void>
) {
  const h = await createTestHarness()
  const dir = mkdtempSync(join(realpathSync(tmpdir()), 'chat-control-scope-'))
  const hub = await startLoopbackHub()
  // The computer's real chat runtime; its dispatcher's control check in front of it.
  const pc = createFixtureChatRuntime({
    taskFolder: () => dir,
    stateDir: dir,
    hubScope: 'hub',
    computerId: () => 'pc',
    getProjectPaths: () => null,
    ctx: {
      config: {
        hubUrl: 'ws://hub/computers',
        name: 'test',
        allowedRoots: [realpathSync(tmpdir())],
        capabilities: ['proc']
      },
      dialer: { notify: () => true },
      log: () => {}
    }
  })
  const frames: Array<{ kind: string; pathScope: unknown; refused?: string }> = []
  const dialer = new HubDialer({
    url: hub.url,
    identity: {
      name: 'cli-agent-switch',
      platform: `${process.platform}-${process.arch}`,
      version: 'test',
      capabilities: [],
      chatControlInvocations: true,
      chatControlLeases: true
    },
    credentialStore: createMemoryCredentialStore(),
    joinToken: 'jt-valid',
    onHubRequest: async (method, raw, actor) => {
      expect(method).toBe(M.chatRequest)
      const frame: (typeof frames)[number] = {
        kind: (raw as { kind: string }).kind,
        pathScope: (actor as { pathScope?: unknown }).pathScope
      }
      frames.push(frame)
      if (isChatControlRequest(raw)) {
        try {
          assertChatControlScope(actor as never, raw)
        } catch (error) {
          frame.refused = (error as Error).message
          throw error
        }
      }
      return pc.request(raw)
    }
  })
  dialer.start()
  const { computerId } = await dialer.events.once('connected')
  h.db.exec(
    "INSERT INTO projects(id,name,color,owner_user_id) VALUES('p','P','#000','user-owner'); INSERT INTO tasks(id,project_id,title) VALUES('task-a','p','A'); INSERT INTO tasks(id,project_id,title) VALUES('task-b','p','B'); INSERT INTO terminal_tabs(id,task_id,mode,position,owner_user_id) VALUES('tab-b','task-b','claude-chat',0,'user-owner')"
  )
  const services = createComputerChatServices({
    db: h.slayDb,
    legacyData: {
      ...createDbChatDataOps(h.slayDb, taskSessionStore),
      buildMcpEnv: async () => ({})
    },
    attachments: { read: async () => new Uint8Array() },
    request: (id, request) => hub.gateway.request(id, M.chatRequest, request),
    chatControlInvocations: (id) =>
      hub.gateway.listComputers().find((c) => c.computerId === id)?.chatControlInvocations === true,
    chatControlLeases: (id) =>
      hub.gateway.listComputers().find((c) => c.computerId === id)?.chatControlLeases === true,
    resolveComputer: async () => computerId,
    defaultComputer: async () => computerId,
    retentionDays: 2,
    hasLiveTask: async () => false,
    ...(authorizer ? { authorizeControl: authorizer(h.slayDb) } : {})
  })
  // Task B's chat opened on the computer, idle, never messaged (2nd repro, 4428d08c).
  await services.relay.ops.getTabState('tab-b')
  expect(await services.ownership.forTab('tab-b')).toMatchObject({ state: 'active', computerId })
  // The exact call `switchMainAgentMode` makes for a chat main agent, from REST.
  const kill = () =>
    runWithSecurityContext(
      { actor: caller.actor, ip: null, route: 'PATCH /api/tasks/task-b' },
      () => services.relay.ops.kill('tab-b')
    )
  const controlFrames = () => frames.filter((f) => isChatControlRequest({ kind: f.kind }))
  const close = async () => {
    await dialer.stop()
    await hub.close()
    await pc.close()
    h.cleanup()
    rmSync(dir, { recursive: true, force: true })
  }
  return { frames, controlFrames, kill, close }
}

test('CLI agent switch of another task: control frames carry its task scope and the computer admits them', async () => {
  const { controlFrames, kill, close } = await controlOverGateway({ actor: null })
  try {
    expect(currentPathScope()).toBeUndefined()
    await kill()
    const control = controlFrames()
    expect(control.map((f) => f.kind)).toContain('control.prepare')
    for (const frame of control) {
      expect(frame.refused).toBeUndefined()
      expect(frame.pathScope).toMatchObject({ kind: 'task', taskId: 'task-b', projectId: 'p' })
    }
  } finally {
    await close()
  }
})

test('login hub: a caller who may not control the chat sends zero frames to the computer', async () => {
  const { controlFrames, kill, close } = await controlOverGateway(
    { actor: 'user-stranger' },
    (db) => createChatControlAuthorizer(db, () => true)
  )
  try {
    await expect(kill()).rejects.toBeInstanceOf(ChatControlForbiddenError)
    expect(controlFrames()).toEqual([])
  } finally {
    await close()
  }
})

test("a chat waiting on its computer's recovery is told the step and how long it has run", async () => {
  const h = await createTestHarness()
  try {
    h.db.exec(
      "INSERT INTO projects(id,name,color) VALUES('p','P','#000'); INSERT INTO tasks(id,project_id,title) VALUES('task','p','Task'); INSERT INTO terminal_tabs(id,task_id,mode,position) VALUES('tab','task','claude-chat',0)"
    )
    const clock = { now: 1_000 }
    let fail!: (error: Error) => void
    const held = new Promise<never>((_, reject) => {
      fail = reject
    })
    const services = createComputerChatServices({
      db: h.slayDb,
      legacyData: {
        ...createDbChatDataOps(h.slayDb, taskSessionStore),
        buildMcpEnv: async () => ({})
      },
      attachments: { read: async () => Buffer.alloc(0) },
      // The computer is connected but slow: every request waits.
      request: () => held,
      connected: () => true,
      resolveComputer: async () => 'pc',
      defaultComputer: async () => 'pc',
      hasLiveTask: async () => false,
      now: () => clock.now
    })
    const recovery = services.recoverComputer('pc')
    clock.now = 4_500
    expect(await services.availability('tab')).toMatchObject({
      historyWaiting: true,
      waitProgress: { phase: 'recovering', step: 'checking', elapsedMs: 3_500 }
    })
    fail(new Error('computer went away'))
    await expect(recovery).rejects.toThrow('computer went away')
    const after = await services.availability('tab')
    expect(after.historyWaiting).toBeUndefined()
    expect(after.waitProgress).toBeUndefined()
  } finally {
    h.cleanup()
  }
})
