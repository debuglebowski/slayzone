/** Online controller. All native/composed storage lives on its canonical worker. */
import { AsyncLocalStorage } from 'node:async_hooks'
import { randomUUID } from 'node:crypto'
import { relative, join, isAbsolute, sep } from 'node:path'
import { deserializeError } from '@slayzone/platform/sqlite-worker'
import {
  createChatTransport,
  createConversationRegistry,
  createChatOps,
  createChatQueueRuntime,
  type PreparedChatControl
} from '@slayzone/terminal/runtime'
import {
  parseChatInvocation,
  chatProcessControlSchema,
  chatControlPreparationSchema,
  CHAT_CONTROL_PREPARATION_LEASE_MS,
  type ChatInvocation,
  type ChatTabTransition,
  type ConversationIdentity
} from '../shared'
import type { ChatBootstrap } from './local-data'
import type { ComputerChatRuntimeOptions } from './computer-runtime'
import { openChatStorageOwner } from './storage-owner'
import { createComputerStoreClient } from './computer-store-client'
import { createChatInvoker } from './invocation'
import { createChatTaskAdmission } from './task-admission'
import { createArtifactPublicationClient } from './artifact-publication-client'
import { createUploadStaging } from './upload-staging'
import { computerArtifactRequestSchema, artifactMethodSchemas } from './artifacts'
import {
  publicationIntentSchema,
  attachmentPublicationRequest,
  type InspectPublication
} from './artifact-publication-protocol'
import type { ComputerChatRequest } from './computer-request'
import type { OnlineStoreData, HostCall, StoreNotification } from './computer-store-protocol'

export type OpenComputerChatRuntimeOptions = Omit<
  ComputerChatRuntimeOptions,
  'maintenance' | 'dataImports' | 'blobBackfill' | 'markerBackfill' | 'compaction'
> &
  OnlineStoreData & {
    workerPath: string
    holdHistoryRead?(): () => void
  }

export async function openComputerChatRuntime(opts: OpenComputerChatRuntimeOptions) {
  let closing: Promise<void> | null = null,
    stopped = false,
    failure: Error | null = null
  const context = new AsyncLocalStorage<string>()
  const publication = new AsyncLocalStorage<ConversationIdentity>()
  const bindings = new Map<string, ConversationIdentity>()
  type Prepared = {
    identity: ConversationIdentity
    call: ChatInvocation
    input: string
    control: PreparedChatControl
    cancelled: boolean
    committing: boolean
    lease?: ReturnType<typeof setTimeout>
    unwatchPhysical?: () => void
    work?: Promise<unknown>
  }
  const prepared = new Map<string, Prepared>()
  const committing = new AsyncLocalStorage<Prepared>()
  let resumeQueue = (_tab: string) => {
    // Replaced once the queue runtime has been initialized.
  }
  const sameIdentity = (a: ConversationIdentity | undefined, b: ConversationIdentity) =>
    !!a && (['id', 'taskId', 'tabId', 'mode', 'epoch'] as const).every((key) => a[key] === b[key])
  const isControlled = (tab: string) => [...prepared.values()].some((p) => p.identity.tabId === tab)
  function releasePrepared(token: string, entry: Prepared) {
    clearTimeout(entry.lease)
    entry.unwatchPhysical?.()
    entry.control.close()
    if (prepared.get(token) === entry) prepared.delete(token)
    if (!closing && !stopped && !failure) resumeQueue(entry.identity.tabId)
  }
  function renewPrepared(token: string, entry: Prepared) {
    clearTimeout(entry.lease)
    if (entry.committing) return
    entry.lease = setTimeout(() => {
      if (prepared.get(token) !== entry || entry.committing) return
      entry.cancelled = true
      releasePrepared(token, entry)
    }, CHAT_CONTROL_PREPARATION_LEASE_MS)
    entry.lease.unref?.()
  }
  function cancelPreparedControls(taskId?: string, onlyUncommitted = false, tabId?: string) {
    for (const [token, entry] of prepared) {
      if (taskId && entry.identity.taskId !== taskId) continue
      if (tabId && entry.identity.tabId !== tabId) continue
      if (onlyUncommitted && entry.committing) continue
      entry.cancelled = true
      entry.control.close()
      if (!entry.committing) releasePrepared(token, entry)
    }
  }
  let publicationVersion = 0
  const bind = (identity: ConversationIdentity) => {
    bindings.set(identity.tabId, identity)
  }
  const forgetTask = (taskId: string) => {
    for (const [tab, identity] of bindings) if (identity.taskId === taskId) bindings.delete(tab)
  }
  const locks = new Map<
    string,
    {
      taskId: string
      tabId: string
      conversationId: string
      done: Promise<void>
      release(): void
      info: ReturnType<ReturnType<typeof createChatTransport>['getSessionInfo']>
    }
  >()
  const lockedTasks = new Map<string, Promise<void>>()
  const lockedTabs = new Map<string, string>()
  const active = new Map<string, Set<{ conversationId: string; done: Promise<void> }>>()
  const tagged = new Map<string, Set<Promise<unknown>>>()
  let onFailureAdmission: { close(): void } | undefined
  let onFailurePublication: { close(): Promise<void> } | undefined
  let onFailureUploads: { close(): Promise<void> } | undefined
  let onFailureTransport: Pick<ReturnType<typeof createChatTransport>, 'shutdownAll'> | undefined
  let onFailureQueue: Pick<ReturnType<typeof createChatQueueRuntime>, 'close'> | undefined
  let onFailureInvoke: Pick<ReturnType<typeof createChatInvoker>, 'settleAll'> | undefined
  const latchFailure = (error: unknown) => {
    failure ??= error instanceof Error ? error : new Error(String(error))
    cancelPreparedControls()
    // Revoke permits already awaiting preparation, without releasing physical leases.
    onFailureAdmission?.close()
    void onFailureUploads?.close().catch(() => undefined)
    void onFailurePublication?.close().catch(() => undefined)
  }
  let hostCall: ((request: HostCall) => Promise<unknown>) | null = null
  let notification: ((value: StoreNotification) => void) | null = null
  const storage = await openChatStorageOwner({
    stateDir: opts.stateDir,
    hubScope: opts.hubScope,
    workerPath: opts.workerPath,
    online: {
      computerId: opts.computerId,
      hostTurnGit: !!opts.turnGit,
      hostHeal: !!opts.healIo,
      blobBackfill: opts.blobBackfill,
      markerBackfill: opts.markerBackfill,
      compaction: opts.compaction
    },
    onHostRequest: async (request) => {
      if (hostCall) return hostCall(request)
      if (request.group === 'quiesce') return false
      throw new Error('Online controller is not ready')
    },
    onStoreNotification: (value) => notification?.(value),
    onUnexpectedExit: (error) => {
      latchFailure(error)
      for (const lock of locks.values()) lock.release()
    }
  })
  let ownerExited = false
  void storage.exited.then(() => {
    ownerExited = true
  })
  try {
    if (failure) throw failure
    const taskAdmission = createChatTaskAdmission(async (taskId) => {
      while (lockedTasks.has(taskId)) await lockedTasks.get(taskId)
      if (failure || stopped || closing) throw failure ?? new Error('Chat runtime is shutting down')
      await remote.control.taskActive(taskId)
    })
    onFailureAdmission = taskAdmission
    const remote = createComputerStoreClient(storage, {
      before: (group, method, args) => {
        if (
          (group === 'local' && method === 'bootstrap') ||
          (group === 'control' &&
            [
              'applyLifecycle',
              'deleteConversation',
              'forgetConversation',
              'prepareErasure',
              'relocateProject'
            ].includes(method)) ||
          (group === 'transfers' && method === 'finish') ||
          (group === 'sessionMoves' &&
            ['exportTask', 'forgetTask', 'forgetConversation'].includes(method)) ||
          (group === 'requests' &&
            ['migration.activate', 'sessionMove.forget'].includes(
              (args[0] as { kind?: string })?.kind ?? ''
            ))
        )
          publicationVersion++
      },
      resumeToken: (group, method, args) =>
        context.getStore() ??
        ((group === 'timeline' ||
          (group === 'local' && method.startsWith('data.')) ||
          (group === 'control' && method === 'agentState')) &&
        typeof args[0] === 'string'
          ? lockedTabs.get(args[0])
          : undefined),
      issued(work, token) {
        if (!token) return
        let set = tagged.get(token)
        if (!set) {
          set = new Set()
          tagged.set(token, set)
        }
        set.add(work)
        void work.then(
          () => set!.delete(work),
          () => set!.delete(work)
        )
      }
    })
    const uploads = createUploadStaging(storage.dir, {
      automatic: true,
      onSweepError: () => opts.log?.('chat upload expiry deferred; cleanup will retry'),
      registerLifetime: () => storage.maintenance.registerSecondary('main upload staging'),
      readOwner: async (route) => {
        if (failure || stopped || closing)
          throw failure ?? new Error('Chat runtime is shutting down')
        const owner = await remote.control.uploadOwner(route)
        if (failure || stopped || closing || taskAdmission.blocked(owner.taskId))
          throw failure ?? new Error('Upload task admission is closed')
        return owner
      }
    })
    onFailureUploads = uploads
    await uploads.ready()
    const artifactPublication = createArtifactPublicationClient(storage, {
      assertCurrent(ctx) {
        if (failure || stopped || closing || taskAdmission.blocked(ctx.taskId))
          throw failure ?? new Error('Artifact publication admission is closed')
      },
      failure: latchFailure
    })
    onFailurePublication = artifactPublication
    async function runPublication(input: InspectPublication, request?: { signal?: AbortSignal }) {
      if (request?.signal?.aborted) throw new Error('Artifact request aborted')
      const execution = artifactPublication.start(input, uploads)
      const abort = () => {
        void execution.cancel('request-aborted').catch(() => undefined)
      }
      request?.signal?.addEventListener('abort', abort, { once: true })
      if (request?.signal?.aborted) abort()
      try {
        const settled = await execution.result
        if (settled.outcome.kind !== 'committed') throw deserializeError(settled.outcome.error)
        return settled.outcome.value.result
      } finally {
        request?.signal?.removeEventListener('abort', abort)
      }
    }
    const drain = async (token: string) => {
      // A completed reader open can enqueue its first bounded page in a microtask.
      // isolation: fatal — One lease barrier must retain admission until every accepted operation drains.
      while (tagged.get(token)?.size) await Promise.allSettled([...(tagged.get(token) ?? [])])
    }
    const local = remote.local
    const conversations = createConversationRegistry()
    const transitions = new Set<string>()
    const transitionPromises = new Map<string, Promise<ChatTabTransition['to']>>()
    const userInputSessions = new Set<string>()
    const backend = opts.transport?.backend
    const transport = createChatTransport(
      {
        ...opts.transport,
        beforeSpawn: async (tabId) => {
          const owner = await remote.control.spawnOwner(tabId)
          bind(owner.identity)
          if (taskAdmission.blocked(owner.identity.taskId) || transitions.has(tabId))
            throw new Error('Task work admission is closed')
          await opts.transport?.beforeSpawn?.(tabId)
        },
        userInputTracker: {
          mark: (id) => {
            userInputSessions.add(id)
          },
          clear: (id) => {
            userInputSessions.delete(id)
          },
          has: (id) => userInputSessions.has(id)
        },
        diagnostic: (tabId, event) => {
          void remote.control.diagnostic(tabId, event).then(
            (saved) => {
              if (saved) opts.transport?.diagnostic?.(tabId, event)
            },
            (error) => {
              latchFailure(error)
            }
          )
        },
        ...(backend
          ? {
              backend: new Proxy(backend, {
                get(target, key) {
                  if (key === 'spawn')
                    return async (spec: Parameters<typeof backend.spawn>[0]) => {
                      const permit = await taskAdmission.acquire(spec.taskId)
                      try {
                        permit.assert()
                        return await backend.spawn(spec)
                      } finally {
                        permit.release()
                      }
                    }
                  const value = Reflect.get(target, key, target)
                  return typeof value === 'function' ? value.bind(target) : value
                }
              })
            }
          : {}),
        attachmentReader: remote.attachments.reader,
        workspaceStore: remote.workspaceStore
      },
      conversations
    )
    onFailureTransport = transport
    const queueRuntime = createChatQueueRuntime({
      ...transport,
      ensureSpawned: async (tabId) => {
        if (transitions.has(tabId) || lockedTabs.has(tabId))
          throw new Error('Chat provider transition is pending')
        return transport.ensureSpawned(tabId)
      },
      dispatchUserMessage: async (tabId, message) => {
        if (transitions.has(tabId) || lockedTabs.has(tabId))
          throw new Error('Chat provider transition is pending')
        await remote.control.spawnOwner(tabId)
        if (transitions.has(tabId) || lockedTabs.has(tabId))
          throw new Error('Chat provider transition is pending')
        return transport.dispatchUserMessage(tabId, message)
      },
      getSessionTerminalState: (tabId) =>
        transitions.has(tabId) || lockedTabs.has(tabId)
          ? null
          : transport.getSessionTerminalState(tabId),
      isReadyForQueuedMessage: (tabId) =>
        !isControlled(tabId) &&
        !transitions.has(tabId) &&
        !lockedTabs.has(tabId) &&
        transport.isReadyForQueuedMessage(tabId)
    })
    onFailureQueue = queueRuntime
    resumeQueue = (tab) => {
      void queueRuntime.drainChatQueue(null, tab, local.queue).catch(() => {
        // A concurrent lifecycle close owns admission; its queue stays stored.
      })
    }
    const ops = createChatOps({
      dataOps: local.data,
      sessionReader: opts.sessionReader,
      onStateChange: opts.transport?.onStateChange,
      transport,
      conversations,
      notifyQueueChanged: queueRuntime.notifyChatQueueChanged
    })
    const queueOps = queueRuntime.createChatQueueOps(null, local.queue, local.data.attachments)
    const invoke = createChatInvoker({
      storage,
      local,
      ops,
      queueOps,
      holdHistoryRead: opts.holdHistoryRead,
      execute: async (_call, work) => {
        const entry = committing.getStore()
        if (!entry) return work()
        if (
          entry.cancelled ||
          failure ||
          stopped ||
          closing ||
          taskAdmission.blocked(entry.identity.taskId) ||
          transitions.has(entry.identity.tabId) ||
          !sameIdentity(bindings.get(entry.identity.tabId), entry.identity)
        )
          throw failure ?? new Error('Chat control authority changed before durable continuation')
        return entry.control.run(work)
      }
    })
    onFailureInvoke = invoke
    const changed = (tabId: string) => {
      queueRuntime.notifyChatQueueChanged(tabId)
      transport.chatEvents.emit('threads-changed', tabId)
      transport.chatEvents.emit('pinned-messages-changed', tabId)
    }
    notification = (message) => {
      if (stopped || closing) return
      if (message.type === 'metadata') {
        const failed = () =>
          console.error('[chat] Metadata consumer failed; retained update awaits acknowledgement')
        try {
          void Promise.resolve(opts.onMetadata?.(message.update)).catch(failed)
        } catch {
          failed()
        }
      } else if (message.type === 'sessions') {
        if (message.owner)
          publication.run(message.owner, () =>
            transport.chatEvents.emit('sessions-changed', message.tabId)
          )
      } else if (message.type === 'changed') {
        if (message.owner) publication.run(message.owner, () => changed(message.tabId))
      } else if (message.type === 'log') opts.log?.(message.line)
      else if (message.type === 'failure') {
        latchFailure(deserializeError(message.error))
      }
    }
    hostCall = async (request) => {
      if (request.group === 'turnGit' || request.group === 'heal') {
        const target = request.group === 'turnGit' ? opts.turnGit : opts.healIo
        if (!target)
          throw new Error(
            request.group === 'turnGit'
              ? 'Agent turns are unavailable on this computer'
              : 'Conversation heal is unavailable on this computer'
          )
        const method = target[request.method as keyof typeof target] as (
          ...args: unknown[]
        ) => unknown
        return Reflect.apply(method, target, request.args)
      }
      if (request.group === 'test-tab') {
        if (process.env.PLAYWRIGHT !== '1') throw new Error('Test-only host control unavailable')
        if (request.action === 'busy') return !!transport.getSessionInfo(request.tabId)?.pid
        return transport.removeSession(request.tabId)
      }
      if (request.group === 'quiesce') {
        const { owner, token } = request,
          i = owner.identity
        const info = transport.getSessionInfo(i.tabId)
        if (
          closing ||
          stopped ||
          failure ||
          lockedTasks.has(i.taskId) ||
          active.has(i.taskId) ||
          taskAdmission.blocked(i.taskId) ||
          taskAdmission.busy(i.taskId) ||
          opts.hasExternalTaskWork?.(i.taskId) ||
          (info?.pid && !info.ended) ||
          transport.isTurnOpen(i.tabId) ||
          transport
            .listChatSessions()
            .some(
              (s) => s.taskId === i.taskId && !['dead', 'error', 'hibernated'].includes(s.state)
            )
        )
          return false
        let resolve: () => void = () => undefined
        const done = new Promise<void>((r) => {
          resolve = r
        })
        const release = () => {
          lockedTasks.delete(i.taskId)
          lockedTabs.delete(i.tabId)
          locks.delete(token)
          tagged.delete(token)
          resolve()
        }
        locks.set(token, {
          taskId: i.taskId,
          tabId: i.tabId,
          conversationId: i.id,
          done,
          release,
          info
        })
        lockedTasks.set(i.taskId, done)
        lockedTabs.set(i.tabId, token)
        try {
          await context.run(token, () => transport.removeSession(i.tabId))
          await drain(token)
          return true
        } catch (error) {
          release()
          throw error
        }
      }
      const lock = locks.get(request.token)
      if (!lock) return
      try {
        if (
          request.resume &&
          !closing &&
          !stopped &&
          !failure &&
          !taskAdmission.blocked(lock.taskId) &&
          lock.info
        ) {
          const info = lock.info
          await context.run(request.token, () =>
            ops.hydrate({ taskId: info.taskId, tabId: lock.tabId, mode: info.mode, cwd: info.cwd })
          )
          await drain(request.token)
        }
      } finally {
        lock.release()
      }
    }
    async function access<T>(id: string, work: () => Promise<T>): Promise<T> {
      const owner = await storage.conversation(id)
      const taskId = owner?.identity.taskId ?? id
      while (lockedTasks.has(taskId)) await lockedTasks.get(taskId)
      if (stopped || closing || failure) throw failure ?? new Error('Chat runtime is shutting down')
      if (taskAdmission.blocked(taskId)) throw new Error('Task work admission is closed')
      let finish!: () => void
      const call = {
        conversationId: id,
        done: new Promise<void>((resolve) => {
          finish = resolve
        })
      }
      let calls = active.get(taskId)
      if (!calls) {
        calls = new Set()
        active.set(taskId, calls)
      }
      calls.add(call)
      try {
        return await work()
      } finally {
        calls.delete(call)
        if (!calls.size) active.delete(taskId)
        finish()
      }
    }
    function drainCalls(taskId?: string, conversationId?: string) {
      // Admission is closed by the caller before this snapshot; accepted callbacks
      // retain their owner until they finish, including reads and file preparation.
      const calls = [...active].flatMap(([task, calls]) =>
        taskId && task !== taskId
          ? []
          : [...calls]
              .filter((call) => !conversationId || call.conversationId === conversationId)
              .map((call) => call.done)
      )
      return Promise.all(calls)
    }
    async function removeTaskSessions(taskId: string) {
      const live = new Set(
        transport
          .listChatSessions()
          .filter((s) => s.taskId === taskId)
          .map((s) => s.sessionId.slice(taskId.length + 1))
      )
      const ending = [...live].map((tabId) => transport.removeSession(tabId))
      // Stop live controllers before store IO; also drain lazy hydrated projections.
      for (const owner of await storage.listForTask(taskId)) {
        if (!live.has(owner.identity.tabId))
          ending.push(transport.removeSession(owner.identity.tabId))
        live.add(owner.identity.tabId)
      }
      await Promise.all(ending)
      await Promise.all([...live].map((tabId) => queueRuntime.settleTab(tabId)))
      await drainCalls(taskId)
    }

    const erasing = new Map<
      string,
      { revision: number; work: Promise<{ taskId: string; revision: number; erased: true }> }
    >()
    async function eraseOnce(
      taskId: string,
      revision: number,
      stopExternal?: () => Promise<void>
    ): Promise<{ taskId: string; revision: number; erased: true }> {
      cancelPreparedControls(taskId)
      const block = taskAdmission.block(taskId)
      uploads.revokeTask(taskId)
      try {
        const ending = removeTaskSessions(taskId)
        await artifactPublication.cancelTask(taskId)
        await block.ready
        await ending
        const applied = await remote.control.prepareErasure(taskId, revision)
        return await uploads.withTaskErasure(taskId, async () => {
          await stopExternal?.()
          const { compact } = await remote.control.finishErasure(taskId)
          // Stale copies of the erased rows go only with a whole-file rewrite, and the
          // erasure is not done before it finished. Unfenced: no durable reply (a chat
          // open) waits minutes behind it.
          if (compact) await remote.erasureRewrite()
          await remote.control.completeErasure(taskId, compact)
          forgetTask(taskId)
          return { taskId, revision: applied.revision, erased: true as const }
        })
      } finally {
        block.release()
      }
    }

    return {
      storage,
      transport,
      conversations,
      ops,
      queueOps,
      events: transport.chatEvents,
      queueEvents: queueRuntime.chatQueueEvents,
      ...remote,
      uploads,
      artifacts: {
        ...remote.artifacts,
        async invoke(raw: unknown, request?: { signal?: AbortSignal }) {
          const req = computerArtifactRequestSchema.parse(raw)
          if (req.method !== 'uploadArtifactBlob' && req.method !== 'writeArtifactContent')
            return remote.artifacts.invoke(req)
          if (!req.operationId) throw new Error('Artifact mutation requires an operation id')
          const args = artifactMethodSchemas[req.method].parse(req.args)
          const intent = publicationIntentSchema.parse({ method: req.method, args })
          return runPublication({ route: req.route, operationId: req.operationId, intent }, request)
        }
      },
      artifactPublication,
      putStagedAttachment(
        req: Extract<ComputerChatRequest, { kind: 'attachment.put' }>,
        request?: { signal?: AbortSignal }
      ) {
        if (!req.staged || req.data !== undefined)
          throw new Error('Attachment put requires staged bytes')
        return runPublication(attachmentPublicationRequest(req.route, req.ref, req.staged), request)
      },
      authority: { scope: storage.readScope },
      taskAdmission,
      cancelPreparedControls,
      async prepareControl(input: unknown) {
        const req = chatControlPreparationSchema.parse(input),
          identity = req.identity
        if (req.kind === 'control.cancel') {
          const entry = prepared.get(req.token)
          if (entry && !sameIdentity(entry.identity, identity))
            throw new Error('Chat control token ownership mismatch')
          // Authenticated owner cleanup remains valid after admission closes. A
          // caller cannot cancel already committing work or erase its receipt.
          if (entry && !entry.committing) {
            entry.cancelled = true
            releasePrepared(req.token, entry)
          }
          return { ok: true }
        }
        if (
          failure ||
          stopped ||
          closing ||
          lockedTabs.has(identity.tabId) ||
          transitions.has(identity.tabId) ||
          taskAdmission.blocked(identity.taskId) ||
          !sameIdentity(bindings.get(identity.tabId), identity)
        )
          throw failure ?? new Error('Chat control ownership/admission mismatch')
        if (req.kind === 'control.renew') {
          const entry = prepared.get(req.token)
          if (!entry || entry.cancelled || !sameIdentity(entry.identity, identity))
            throw new Error('Chat control lease is stale')
          renewPrepared(req.token, entry)
          return { ok: true }
        }
        const call = parseChatInvocation(req.value),
          first = call.args[0]
        if (
          call.controlToken ||
          call.target !== 'ops' ||
          !['interrupt', 'abortAndPop', 'kill', 'remove'].includes(call.method) ||
          call.route.id !== identity.id ||
          call.route.epoch !== identity.epoch ||
          (typeof first === 'string'
            ? first !== identity.tabId
            : !first ||
              typeof first !== 'object' ||
              (first as { tabId: string }).tabId !== identity.tabId ||
              (first as { taskId: string }).taskId !== identity.taskId ||
              (first as { mode: string }).mode !== identity.mode)
        )
          throw new Error('Chat control invocation ownership mismatch')
        const fingerprint = JSON.stringify(call)
        let existing = [...prepared].find(
          ([, p]) => p.call.operationId === call.operationId && p.identity.id === identity.id
        )
        if (existing && existing[1].input !== fingerprint)
          throw new Error('Control operation id reused with different input')
        if (req.token && prepared.has(req.token) && existing?.[0] !== req.token)
          throw new Error('Chat control token is already owned')
        if (existing && req.token && existing[0] !== req.token)
          throw new Error('Chat control request token changed')
        if (!existing) {
          const control = transport.prepareDurableControl(
            identity.tabId,
            call.method as 'interrupt' | 'abortAndPop' | 'kill' | 'remove'
          )
          if (!control) return { available: false }
          const token = req.token ?? randomUUID(),
            entry: Prepared = {
              identity: { ...identity },
              call,
              input: fingerprint,
              control,
              cancelled: false,
              committing: false
            }
          prepared.set(token, entry)
          renewPrepared(token, entry)
          entry.unwatchPhysical = control.onPhysicalExit(() => {
            if (
              !entry.committing &&
              !control.ownsPhysicalStop?.() &&
              prepared.get(token) === entry
            ) {
              entry.cancelled = true
              releasePrepared(token, entry)
            }
          })
          existing = [token, entry]
        }
        const [token, entry] = existing
        try {
          let acknowledged = true
          try {
            await entry.control.acknowledged
          } catch (error) {
            if (['kill', 'remove'].includes(entry.call.method)) throw error
            acknowledged = false
          }
          if (
            entry.cancelled ||
            prepared.get(token) !== entry ||
            failure ||
            stopped ||
            closing ||
            !sameIdentity(bindings.get(identity.tabId), identity) ||
            taskAdmission.blocked(identity.taskId)
          )
            throw failure ?? new Error('Chat control authority changed before acknowledgement')
          return {
            available: true,
            acknowledged,
            token,
            spawnId: entry.control.spawnId,
            pendingDurability: true
          }
        } catch (error) {
          releasePrepared(token, entry)
          throw error
        }
      },
      publicationVersion: () => publicationVersion,
      publicationOwner(tabId: string) {
        const identity = publication.getStore() ?? bindings.get(tabId)
        return identity?.tabId === tabId ? { identity } : null
      },
      async processControl(input: unknown) {
        const req = chatProcessControlSchema.parse(input),
          identity = req.identity
        const bound = bindings.get(identity.tabId)
        if (
          failure ||
          stopped ||
          closing ||
          lockedTabs.has(identity.tabId) ||
          transitions.has(identity.tabId) ||
          taskAdmission.blocked(identity.taskId)
        )
          throw failure ?? new Error('Chat control admission is closed')
        // Main owns this live process binding. Every replacement/lifecycle closes
        // admission synchronously; this is not a cached filesystem permission.
        if (
          !bound ||
          (['id', 'taskId', 'tabId', 'mode', 'epoch'] as const).some(
            (key) => bound[key] !== identity[key]
          )
        )
          throw new Error('Chat control ownership identity mismatch')
        const result = await transport.controlSession(identity.tabId, req.spawnId, req.action)
        if (
          failure ||
          stopped ||
          closing ||
          bindings.get(identity.tabId) !== bound ||
          lockedTabs.has(identity.tabId) ||
          transitions.has(identity.tabId) ||
          taskAdmission.blocked(identity.taskId)
        )
          throw failure ?? new Error('Chat control authority changed before acknowledgement')
        return result
      },
      diagnosticsConfig: () => remote.control.diagnosticsConfig(),
      configureDiagnostics: (value: { enabled: boolean; verbose: boolean }) =>
        remote.control.configureDiagnostics(value),
      bootstrap: async (value: ChatBootstrap) => {
        if (closing || stopped) throw new Error('Chat runtime is shutting down')
        await local.bootstrap(value)
        bind(await local.owner(value.identity.tabId))
      },
      captureHook: remote.prompts.capture,
      prompts: remote.prompts.list,
      promptSummaries: remote.prompts.summaries,
      invoke: (input: unknown, originalInput?: unknown) => {
        const parsed = parseChatInvocation(input)
        if (
          !parsed.controlToken &&
          parsed.target === 'ops' &&
          [
            'restart',
            'reset',
            'takeOver',
            'continueInTerminal',
            'releaseConversation',
            'kill',
            'remove'
          ].includes(parsed.method)
        ) {
          const owner = [...bindings.values()].find(
            (o) => o.id === parsed.route.id && o.epoch === parsed.route.epoch
          )
          if (owner) cancelPreparedControls(owner.taskId, false, owner.tabId)
        }
        const run = (receiptOnly = false) =>
          access(parsed.route.id, async () => {
            const call = parseChatInvocation(input),
              owner = await storage.conversation(call.route.id)
            if (owner?.state === 'active' && owner.identity.epoch === call.route.epoch)
              bind(owner.identity)
            if (
              receiptOnly &&
              (await storage.receipt(call.route.id, call.operationId!))?.state !== 'delivered'
            )
              throw new Error(
                'Chat control token is stale or mismatched; completion is unconfirmed'
              )
            return invoke(call)
          })
        if (!parsed.controlToken) return run()
        const entry = prepared.get(parsed.controlToken)
        const original = parseChatInvocation(originalInput ?? input)
        delete original.controlToken
        if (!entry) return run(true)
        if (entry.cancelled || entry.input !== JSON.stringify(original))
          return Promise.reject(new Error('Chat control token is stale or mismatched'))
        if (entry.work) return entry.work
        entry.committing = true
        clearTimeout(entry.lease)
        const work = committing
          .run(entry, () => run())
          .finally(() => releasePrepared(parsed.controlToken!, entry))
        entry.work = work
        return work
      },
      retention: {
        ...remote.retention,
        days: () => remote.control.retentionDays(),
        access,
        isPruning: (id: string) =>
          lockedTasks.has(id) ||
          [...locks.values()].some((lock) => lock.tabId === id || lock.conversationId === id)
      },
      async assertTaskActive(taskId: string) {
        const permit = await taskAdmission.acquire(taskId)
        try {
          permit.assert()
        } finally {
          permit.release()
        }
      },
      async transitionTab(value: ChatTabTransition) {
        cancelPreparedControls(value.from.taskId)
        const pending = transitionPromises.get(value.from.id)
        if (pending) return pending
        publicationVersion++
        transitions.add(value.from.tabId)
        uploads.revokeConversation(value.from.id)
        const block = taskAdmission.block(value.from.taskId)
        const work = (async () => {
          await artifactPublication.cancelConversation(value.from.id)
          await block.ready
          await storage.prepareTabTransition(value)
          if (await storage.getRecord(value.from.id, 'settings', `tab-transition:${value.id}`))
            return (await storage.conversation(value.from.id))!.identity
          await queueRuntime.settleTab(value.from.tabId)
          await transport.quiesceSession(value.from.tabId)
          await invoke.settle(value.from.id)
          const identity = await storage.commitTabTransition(value)
          bindings.delete(value.from.tabId)
          bind(identity)
          return identity
        })().finally(() => {
          transitions.delete(value.from.tabId)
          transitionPromises.delete(value.from.id)
          block.release()
        })
        transitionPromises.set(value.from.id, work)
        return work
      },
      async deleteConversation(identity: ConversationIdentity) {
        cancelPreparedControls(identity.taskId)
        uploads.revokeConversation(identity.id)
        const block = taskAdmission.block(identity.taskId)
        try {
          const ending = transport.removeSession(identity.tabId)
          await artifactPublication.cancelConversation(identity.id)
          await block.ready
          await ending
          await queueRuntime.settleTab(identity.tabId)
          await drainCalls(identity.taskId, identity.id)
          const parents = await remote.control.deleteConversation(identity)
          await uploads.eraseConversation(identity.taskId, identity.id)
          bindings.delete(identity.tabId)
          for (const id of parents) transport.chatEvents.emit('threads-changed', id)
        } finally {
          block.release()
        }
      },
      /**
       * The hub owns this chat on another computer at `supersededEpoch`: this older
       * copy goes (no tombstone), as a deletion stops its tab first. Answers whether
       * it went; a copy not held at exactly that epoch stays.
       */
      async forgetConversation(identity: ConversationIdentity, supersededEpoch: number) {
        const held = await storage.conversation(identity.id)
        if (
          held?.state !== 'active' ||
          held.identity.epoch !== identity.epoch ||
          held.identity.tabId !== identity.tabId ||
          supersededEpoch <= identity.epoch
        )
          return { forgotten: false }
        cancelPreparedControls(identity.taskId, false, identity.tabId)
        uploads.revokeConversation(identity.id)
        const block = taskAdmission.block(identity.taskId)
        try {
          const ending = transport.removeSession(identity.tabId)
          await artifactPublication.cancelConversation(identity.id)
          await block.ready
          await ending
          await queueRuntime.settleTab(identity.tabId)
          await drainCalls(identity.taskId, identity.id)
          const forgotten = await remote.control.forgetConversation(identity, supersededEpoch)
          if (forgotten) {
            await uploads.eraseConversation(identity.taskId, identity.id)
            bindings.delete(identity.tabId)
          }
          return { forgotten }
        } finally {
          block.release()
        }
      },
      async applyTaskLifecycle(
        taskId: string,
        state: 'active' | 'paused' | 'deleted',
        revision: number
      ) {
        const previous = await storage.taskLifecycle(taskId)
        if (previous.state === 'deleted') {
          uploads.revokeTask(taskId)
          await artifactPublication.cancelTask(taskId)
          const applied = await remote.control.applyLifecycle(taskId, state, revision)
          await uploads.eraseTask(taskId)
          return applied
        }
        if (previous.revision >= revision) return previous
        const block = taskAdmission.block(taskId)
        // A preparation may have arrived during the fresh worker read above.
        // Revoke it only after this current transition owns admission.
        if (state !== 'active') cancelPreparedControls(taskId)
        uploads.revokeTask(taskId)
        try {
          const ending = state === 'active' ? Promise.resolve() : removeTaskSessions(taskId)
          await artifactPublication.cancelTask(taskId)
          await block.ready
          await ending
          const applied = await remote.control.applyLifecycle(taskId, state, revision)
          if (applied.state === 'deleted') await uploads.eraseTask(taskId)
          if (applied.state !== 'active') forgetTask(taskId)
          return applied
        } finally {
          block.release()
        }
      },
      eraseTask(taskId: string, revision: number, stopExternal?: () => Promise<void>) {
        // A repeat of an erasure still running (the hub retries one that outlived its
        // request timeout: the rewrite of a large store takes minutes) joins it. A new
        // run would queue one more whole-file rewrite per retry and never answer in time.
        const running = erasing.get(taskId)
        if (running && running.revision >= revision) return running.work
        const work = (async () => {
          await running?.work.catch(() => undefined)
          return eraseOnce(taskId, revision, stopExternal)
        })()
        const entry = { revision, work }
        erasing.set(taskId, entry)
        void work
          .finally(() => {
            if (erasing.get(taskId) === entry) erasing.delete(taskId)
          })
          .catch(() => undefined)
        return work
      },
      async relocateProject(projectId: string, source: string, target: string) {
        const state = await remote.control.projectState(projectId)
        const sessions = state.records
          .map((r) => transport.getSessionInfo((r.value as ChatBootstrap).identity.tabId))
          .filter((v): v is NonNullable<typeof v> => !!v)
        if (sessions.some((s) => s.pid !== null && !s.ended))
          throw new Error('Stop running chat agents before relocating the project.')
        await Promise.all(sessions.map((s) => transport.removeSession(s.tabId)))
        await remote.control.relocateProject(projectId, source, target)
        for (const info of sessions) {
          const suffix = relative(source, info.cwd)
          const cwd =
            suffix === '' ||
            (!isAbsolute(suffix) && suffix !== '..' && !suffix.startsWith(`..${sep}`))
              ? join(target, suffix)
              : info.cwd
          await ops.hydrate({ taskId: info.taskId, tabId: info.tabId, mode: info.mode, cwd })
        }
      },
      close() {
        return (closing ??= (async () => {
          taskAdmission.close()
          cancelPreparedControls()
          const closingUploads = uploads.close()
          void closingUploads.catch(() => undefined)
          const errors: unknown[] = []
          const attempt = async (work: () => unknown) => {
            try {
              await work()
            } catch (error) {
              errors.push(error)
            }
          }
          // Start physical process control before any owner IO. Its eventual
          // drain/anonymous-file close still waits for the accepted durable tail.
          const stopping = attempt(() => transport.shutdownAll())
          await attempt(() => storage.db.namedTxn('chatStorage.prepareClose', {}))
          await attempt(() => artifactPublication.close())
          await attempt(() => remote.control.prepareClose())
          await attempt(() => queueRuntime.close())
          await stopping
          await attempt(() => invoke.settleAll())
          await attempt(() => drainCalls())
          await attempt(() => closingUploads)
          await attempt(() => storage.close())
          stopped = true
          for (const lock of locks.values()) lock.release()
          if (errors.length === 1) throw errors[0]
          if (errors.length)
            throw new AggregateError(errors, 'Chat runtime cleanup failed', { cause: errors[0] })
        })())
      }
    }
  } catch (error) {
    stopped = true
    notification = null
    failure ??= error instanceof Error ? error : new Error(String(error))
    const errors: unknown[] = [error]
    const attempt = async (work: () => unknown) => {
      try {
        await work()
      } catch (cleanupError) {
        errors.push(cleanupError)
      }
    }
    // Every acquired resource is attempted, even if an earlier ready/close failed.
    // Controllers drain while their canonical native owner is still available.
    await attempt(() => onFailureAdmission?.close())
    await attempt(() => onFailurePublication?.close())
    await attempt(() => onFailureQueue?.close())
    await attempt(async () => {
      const result = await onFailureTransport?.shutdownAll()
      if (result && (result.errors.length || result.timedOut))
        throw new AggregateError(result.errors, 'Startup transport cleanup failed', {
          cause: result
        })
    })
    await attempt(() => onFailureInvoke?.settleAll())
    await attempt(() => onFailureUploads?.close())
    await attempt(() => storage.close())
    if (!ownerExited) {
      // A generic close rejection cannot prove physical retirement. Retire only
      // this factory's owner; exit is independent of lease-dependent cleanup.
      const terminating = Promise.resolve().then(() => storage.terminate())
      void terminating.catch(() => undefined)
      await storage.exited
      await attempt(() => terminating)
    }
    await storage.exited
    hostCall = null
    for (const lock of locks.values()) lock.release()
    if (errors.length > 1)
      throw new AggregateError(errors, 'Online runtime startup cleanup failed', { cause: error })
    throw error
  }
}
export type OnlineComputerChatRuntime = Awaited<ReturnType<typeof openComputerChatRuntime>>
