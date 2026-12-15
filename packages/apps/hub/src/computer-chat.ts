import { type ByteRangePage, collectByteRanges } from '@slayzone/platform/bounded-reads'
import { currentRequestAbort, runWithRequestAbort } from '@slayzone/platform/request-abort'
import { withUploadedBytes } from './computer-uploads'
import { createChatControlAuthorizer } from './chat-control-authority'
import { CHAT_READ_OPERATIONS, type ChatOperation } from '@slayzone/chat-runtime/shared'
import type { ChatDeps } from '@slayzone/terminal/server'
import { createHash, randomUUID } from 'node:crypto'
import type { SlayzoneDb } from '@slayzone/platform'
import { legacyChatTables } from '@slayzone/platform/legacy-chat-tables'
import {
  classifyFault,
  createAsyncFaultLedger,
  forEachIsolated,
  toError
} from '@slayzone/platform/isolation'
import { AgentHistoryOfflineError } from '@slayzone/agent-turns/server'
import {
  legacyCodexChatPromptSummaries,
  type TaskMoveSessionsDelegate
} from '@slayzone/task/server'
import {
  CHAT_SUPPORTED_MODES,
  chatModeSqlPredicate,
  defaultChatModeSettingKey,
  defaultChatModelSettingKey,
  defaultChatEffortSettingKey,
  agentHookPrompt,
  isPromptCaptureMode,
  type ResolvedAgentHook,
  terminalAgentIdForChat,
  type ChatComputerOps,
  type ChatAttachment,
  type UserContentBlock,
  type AgentWaitingOn,
  type ChatWaitProgress
} from '@slayzone/terminal-contracts'
import {
  applyComputerRetirements,
  type RetirementReport,
  chatComputer,
  ChatUnavailableError,
  ChatHeldByAnotherComputerError,
  createChatRecovery,
  createChatAvailability,
  chatHistoryGeneration,
  type ComputerChatInventory,
  createChatLifecycle,
  createChatFolderDeletions,
  createChatOwnershipStore,
  createChatMigration,
  createLegacyChatSource,
  legacyChatTabContentSql,
  legacyChatTaskContentSql,
  legacySessionAmbiguous,
  createHubChatRelay,
  isStorageOnlyChatOwner,
  terminalStorageAgentId,
  type ChatComputerRequest,
  type HubChatOwnership,
  type ChatBootstrap,
  type LegacyChatDiagnostics,
  createChatMigrationAttachmentReader,
  mergeSessionLedgers,
  type SessionLedgerBundle,
  isolateItem,
  isComputerUnreachable,
  checkHubChatConsistency
} from '@slayzone/chat-runtime/hub'
import type {
  ChatDataOps,
  ChatAttachmentReader,
  ChatTerminalState
} from '@slayzone/terminal/runtime'
import { defaultConversationRegistry } from '@slayzone/terminal/hub'
import { computerStanding, type TakeoverCandidate } from '@slayzone/computers/server'
import { DECISIVE_HANDOFF_KINDS } from './computer-data-handoff'

/** `quiesce` refused: the task's agents run, so its history migration waits. */
class ChatMigrationDeferredError extends Error {}

/**
 * An agent start named a provider session another task's chat owns. Two tasks must
 * never drive one transcript, so the start is refused — naming the owner, so the
 * user can continue there or start fresh here. Rare since one task per provider
 * session (agent-sessions.ts `NOT_CLAIMED_ELSEWHERE_SQL`) keeps another task's
 * session out of this task's resume target: an explicit id (a stale resume hint)
 * is what still reaches it.
 */
export class ProviderSessionOwnedElsewhereError extends Error {
  readonly code = 'provider-session-owned-elsewhere'
  constructor(
    readonly ownerTaskId: string,
    ownerTitle: string | null
  ) {
    super(
      `This session belongs to task "${ownerTitle?.trim() || ownerTaskId}". Continue it there, or start a fresh session here.`
    )
    this.name = 'ProviderSessionOwnedElsewhereError'
  }
}

/**
 * An agent start named a provider session, and a computer that may hold it (the
 * computer of one of the task's chats, or the one the task resolves to) cannot be
 * reached while no reachable computer holds it. Work waits for its computer
 * (robustness plan decisions): starting it elsewhere would silently fork the
 * session or start fresh. Refused, naming the offline computer(s).
 */
export class ProviderSessionHolderOfflineError extends Error {
  readonly code = 'provider-session-holder-offline'
  constructor(readonly computerNames: string[]) {
    const names = computerNames.map((n) => `"${n}"`).join(', ')
    super(
      `The computer holding this session (${names}) is offline. Reconnect it to continue the session, or start a fresh session.`
    )
    this.name = 'ProviderSessionHolderOfflineError'
  }
}

/**
 * Owner states whose hub source rows are still the conversation's history: not
 * migrated ('legacy') or copied but not yet activated ('copying', 'verified').
 * An 'active' owner's history is on its computer; hub rows left by a pending
 * cleanup are already superseded.
 */
const HUB_HISTORY_STATES: ReadonlySet<HubChatOwnership['state']> = new Set([
  'legacy',
  'copying',
  'verified'
])

/** A streaming sha256 (bounded reads verify what they assemble). */
function sha256Hasher() {
  const h = createHash('sha256')
  return {
    update: (b: Uint8Array) => {
      h.update(b)
    },
    digest: () => h.digest('hex')
  }
}

export function createComputerChatServices(opts: {
  db: SlayzoneDb
  diagnostics?: LegacyChatDiagnostics
  legacyData: ChatDataOps
  attachments: ChatAttachmentReader & {
    readForMigration?: ReturnType<typeof createChatMigrationAttachmentReader>
  }
  request: ChatComputerRequest
  resolveComputer(taskId: string): Promise<string | null>
  resolveAvailabilityComputer?(taskId: string): Promise<string | null>
  connected?(computerId: string): boolean
  /** Clock for how long a recovery has run (tests). */
  now?(): number
  recovering?(computerId: string): boolean
  chatRuntimeReady?(computerId: string): boolean
  chatControlInvocations?(computerId: string): boolean
  chatControlLeases?(computerId: string): boolean
  /**
   * May the caller control this owner's live chat (relay `authorizeControl`)? Default:
   * `createChatControlAuthorizer` — the access decision the `chat.kill` gate makes.
   */
  authorizeControl?(owner: HubChatOwnership): Promise<void>
  /** Authorized owner cleanup must run outside caller abort ALS, retaining security/path scope. */
  controlCleanupRequest?: ChatComputerRequest
  controlSignal?(): AbortSignal | undefined
  /** Whether the computer answers chat history in bounded pages (its `chatHistoryPages`). */
  chatHistoryPages?(computerId: string): boolean
  /** Whether the computer answers a task's prompt summaries in one request (FU5). */
  promptSummariesAll?(computerId: string): boolean
  /** Whether the computer slices timeline pages by rows (its `chatTimelineRowSlices`). */
  chatTimelineRowSlices?(computerId: string): boolean
  /** Whether the computer compacts its chat store on request (its `chatStorageCompaction`). */
  chatStorageCompaction?(computerId: string): boolean
  /** Whether the computer answers bounded byte reads (`bytes.read`, its `boundedReads`). */
  boundedReads?(computerId: string): boolean
  defaultComputer(): Promise<string | null>
  gate?(computerId: string, taskId: string): Promise<void>
  /**
   * Deliver to `computerId` whatever the hub still holds of the task (the computer
   * data handoff) before a relayed history read there — as the direct link's task
   * grant does — so a read right after boot never misses rows still staged here.
   * With `kinds`, only those (a chat invoke waits for its settings, not history).
   */
  flushTask?(taskId: string, computerId: string, kinds?: readonly string[]): Promise<void>
  admitComputer?(computerId: string): Promise<void>
  retentionDays?: number
  /** A reserved provider switch was superseded: record a diagnostics event. */
  onProviderTransitionSuperseded?(info: {
    id: string
    conversationId: string
    taskId: string
    reason: string
  }): void
  diagnosticsConfig?(): { enabled: boolean; verbose: boolean }
  hasLiveTask(taskId: string): Promise<boolean>
  beforeInvoke?(owner: HubChatOwnership, method: string, args: unknown[]): Promise<void>
  onTasksChanged?(taskId: string): void
  /** A task's sessions changed on its computer (its session ledger, §9). */
  onSessionsChanged?(taskId: string): void
  onState?(
    sessionId: string,
    state: ChatTerminalState,
    previous: ChatTerminalState,
    hasUserInput: boolean
  ): void | Promise<void>
  onBackgroundJobs?(
    sessionId: string,
    count: number,
    detail?: { subagents?: number }
  ): void | Promise<void>
  onWaitingOn?(
    sessionId: string,
    waitingOn: AgentWaitingOn | undefined,
    awaitingUser: boolean
  ): void | Promise<void>
}) {
  const ownership = createChatOwnershipStore(opts.db)
  const folderDeletions = createChatFolderDeletions(opts.db)
  const lifecycle = createChatLifecycle({ db: opts.db, request: opts.request })
  const request = lifecycle.request
  /**
   * Conversations the last pass on their computer could not reconcile, and why.
   * Each is fenced on its own: its chat refuses with the error (opening it again
   * re-runs recovery), its task refuses agents, and its metadata is not re-read.
   * Every other conversation on the computer keeps working. A new recovery pass
   * of the computer starts with none.
   */
  const fences = new Map<string, { computerId: string; error: Error }>()
  /**
   * Takeover candidates: conversations a computer (the holder) reported that the hub
   * assigns to another, unretired computer (the owner) — possibly that computer
   * enrolled again under a new id. The user decides (`computers.replace`); recovery
   * never adopts them. Re-decided by every recovery pass of the holder, like fences.
   */
  const takeovers = new Map<string, TakeoverCandidate>()
  const fence = (computerId: string, conversationId: string | null, error: Error) => {
    if (!conversationId) return
    fences.set(conversationId, {
      computerId,
      error: new Error(`This chat could not be recovered: ${error.message}`, { cause: error })
    })
    if (error instanceof ChatHeldByAnotherComputerError)
      takeovers.set(conversationId, {
        conversationId,
        taskId: error.taskId,
        ownerComputerId: error.ownerComputerId,
        holderComputerId: error.holderComputerId
      })
  }
  const conversationFence = (id: string) => fences.get(id)?.error
  /**
   * The owner check, plus the one task-level fence: a task whose paused/deleted
   * state the last lifecycle pass could not deliver to this computer.
   */
  const assertTaskDelivered = (computerId: string, taskId: string, stopsOnly = false) => {
    const failure = lifecycle.taskFailure(computerId, taskId, stopsOnly)
    if (failure)
      throw new Error(
        `This task's state could not be delivered to its computer: ${failure.message}`,
        {
          cause: failure
        }
      )
  }
  const gate = async (computerId: string, taskId: string) => {
    assertTaskDelivered(computerId, taskId)
    await opts.gate?.(computerId, taskId)
  }
  const recovery = createChatRecovery({
    db: opts.db,
    request: opts.request,
    onConversationFailure: fence,
    gate: opts.gate,
    recoverTabTransitions: (computerId, identity, transitions) =>
      relay.recoverProviderTransitions(computerId, identity, transitions)
  })
  /**
   * Idempotent; one pass at a time, shared by concurrent callers. `fresh`: the caller
   * just changed the retirements (a computer was removed), so a pass already running
   * may have read them before the change: another pass follows it. Recovery callers
   * change nothing and share the running pass.
   */
  let retiring: Promise<RetirementReport> | null = null
  let retireAgain = false
  /** Resolves with the last pass's report: what it could not apply is still owed. */
  function retireComputers(retire: { fresh?: boolean } = {}): Promise<RetirementReport> {
    if (retiring) {
      if (retire.fresh) retireAgain = true
      return retiring
    }
    retiring = (async () => {
      try {
        let report: RetirementReport = { failed: new Map() }
        do {
          retireAgain = false
          try {
            report = await applyComputerRetirements(opts.db)
          } catch (error) {
            // A fresh pass asked meanwhile still runs; otherwise the callers see it.
            if (!retireAgain) throw error
            console.error(
              '[chat] applying computer retirements failed; a fresh pass follows:',
              error
            )
          }
        } while (retireAgain)
        return report
      } finally {
        // In the body, not a later `.finally`: a caller arriving after the last check
        // starts a new pass instead of joining one that already ended.
        retiring = null
      }
    })()
    return retiring
  }
  // Hub start: a computer removed while the hub was down stops blocking now.
  void retireComputers().catch((error: unknown) =>
    console.error('[chat] applying computer retirements failed:', error)
  )
  const recovered = new Map<string, Promise<void>>()
  const recoveryFinished = new Set<string>()
  const now = opts.now ?? Date.now
  /** Per computer: when its running recovery started, and the step it is at. */
  const recoveryProgress = new Map<
    string,
    {
      startedAt: number
      step: NonNullable<ChatWaitProgress['step']>
      done?: number
      total?: number
    }
  >()
  const recoveryNonce = randomUUID()
  /** Computers recovered at least once since hub start. Their first recovery is the baseline. */
  const recoveredOnce = new Set<string>()
  /** Per conversation: how many recoveries found it changed. Bumping it reloads only its chat. */
  const historyMarks = new Map<string, number>()
  const historyGeneration = (computerId: string, conversationId: string, epoch: number) =>
    chatHistoryGeneration(
      `${recoveryNonce}:${computerId}:${historyMarks.get(conversationId) ?? 0}`,
      conversationId,
      epoch
    )
  /**
   * Conversations a client may hold stale history for: the computer saved events
   * the hub did not relay without a gap, or the hub re-read their metadata. An
   * older computer reports no sequence: always changed. Clients reload these, so
   * afterwards every conversation's history counts as complete.
   */
  function changedConversations(
    inventory: readonly ComputerChatInventory[],
    restoredMetadata: ReadonlySet<string>
  ): Set<string> {
    const changed = new Set<string>()
    for (const entry of inventory) {
      if (entry.state !== 'active') continue
      const id = entry.identity.id,
        seq = entry.historySeq
      if (relay.history.behind(id, seq) || restoredMetadata.has(id)) changed.add(id)
      if (seq !== undefined) relay.history.settle(id, seq)
    }
    return changed
  }
  function invalidateRecovery(computerId: string) {
    recovered.delete(computerId)
    recoveryFinished.delete(computerId)
    recoveryProgress.delete(computerId)
  }
  function recoverComputer(computerId: string, force = false) {
    if (opts.chatRuntimeReady?.(computerId) === false) {
      invalidateRecovery(computerId)
      return Promise.reject(
        new Error(
          'Computer update pending. Stop its running agents to finish the update before opening chat.'
        )
      )
    }
    if (force && recoveryFinished.has(computerId)) invalidateRecovery(computerId)
    const existing = recovered.get(computerId)
    if (existing) return existing
    // Conversations whose migration failed this pass. One damaged legacy
    // conversation stays fenced on its own (its task refuses agents and its chat
    // reports the error, retried on the next pass) instead of failing recovery
    // for every task on the computer.
    const unfinished = new Set<string>()
    // This pass re-decides every fence of this computer, and what it holds of others.
    for (const [id, f] of fences) if (f.computerId === computerId) fences.delete(id)
    for (const [id, t] of takeovers) if (t.holderComputerId === computerId) takeovers.delete(id)
    let inventory: ComputerChatInventory[] = []
    let restoredMetadata: ReadonlySet<string> = new Set()
    /** Shown to chats waiting on this pass (only while it is the computer's pass). */
    const stepTo = (
      step: NonNullable<ChatWaitProgress['step']>,
      counts?: { done: number; total: number }
    ): void => {
      const current = recoveryProgress.get(computerId)
      if (recovered.get(computerId) !== work || !current) return
      recoveryProgress.set(computerId, { startedAt: current.startedAt, step, ...counts })
    }
    // Work still addressed to a re-enrolled or removed computer moves or is
    // retired first: this pass must never wait on a computer that is gone.
    // The pass on a computer that can answer: reconcile, deliver, configure.
    const connectedPass = (): Promise<void> =>
      Promise.resolve()
        .then(() => relay.resumeProviderTransitions(computerId))
        .then(() => recovery.reconcile(computerId))
        .then((items) => {
          // An entry without a valid identity was already skipped (and logged).
          inventory = items.filter((entry) => typeof entry?.identity?.id === 'string')
        })
        // Every task's lifecycle the computer holds, against the hub's (tasks
        // without chats too): rebases either side's restore before delivery.
        .then(() => lifecycle.reconcile(computerId))
        .then(() => lifecycle.sync(computerId))
        .then(() => relay.resumeInitializations(computerId))
        .then(async () => {
          // A hub CAS can commit before the destination receives activation. Do
          // not request active metadata from that still-prepared destination.
          const owners = await opts.db.all<{ id: string }>(
            `SELECT id FROM chat_ownership o WHERE (
              (destination_computer_id=? AND state IN ('copying','verified')) OR
              (computer_id=? AND state='active' AND cleanup_pending=1)) AND NOT EXISTS(
                SELECT 1 FROM chat_unavailable_owners u WHERE u.conversation_id=o.id AND u.computer_id=o.computer_id AND u.epoch=o.epoch) ORDER BY id`,
            [computerId, computerId]
          )
          for (const [index, owner] of owners.entries()) {
            stepTo('moving', { done: index, total: owners.length })
            await isolateItem(
              `migration of conversation ${owner.id} to computer ${computerId}`,
              () => migration.ensure(owner.id, computerId),
              () => unfinished.add(owner.id)
            )
          }
          stepTo('syncing')
        })
        // Migrated chats hold their settings now: the hub's starting values go.
        .then(() => relay.settleStartingValues(computerId))
        .then(() => folderDeletions.recover(computerId, opts.request, opts.gate))
        .then(async () => {
          const reported = new Map(inventory.map((entry) => [entry.identity.id, entry]))
          restoredMetadata = await relay.drainMetadata(
            computerId,
            true,
            new Set([
              ...unfinished,
              ...[...fences].filter(([, f]) => f.computerId === computerId).map(([id]) => id)
            ]),
            reported
          )
        })
        .then(() => lifecycle.sync(computerId))
        .then(async () => {
          stepTo('finishing')
          await opts.request(computerId, {
            kind: 'diagnostics.configure',
            ...(opts.diagnosticsConfig?.() ?? { enabled: true, verbose: false })
          })
          await opts.request(computerId, {
            kind: 'retention.configure',
            days: opts.retentionDays ?? 0
          })
          // Drift the passes failed to prevent or repair shows in the logs, not
          // only later as a tab that will not open. Never blocks recovery.
          await checkHubChatConsistency(opts.db)
            .then((violations) => {
              for (const v of violations)
                console.warn(`[chat] consistency: ${v.rule} (${v.ids.join(', ')}): ${v.detail}`)
            })
            .catch((error: unknown) => console.warn('[chat] consistency check failed:', error))
          if (recovered.get(computerId) === work) {
            const first = !recoveredOnce.has(computerId)
            const changed = changedConversations(inventory, restoredMetadata)
            recoveredOnce.add(computerId)
            recoveryFinished.add(computerId)
            recoveryProgress.delete(computerId)
            if (!first) {
              for (const id of changed) historyMarks.set(id, (historyMarks.get(id) ?? 0) + 1)
              await relay.notifyReplayRequired(computerId, changed, (id, epoch) =>
                historyGeneration(computerId, id, epoch)
              )
            }
          }
        })
    const work: Promise<void> = retireComputers()
      .then(async (report) => {
        const standing = await computerStanding(opts.db, computerId)
        // Removed for good (deleted, or gone missing): there is nothing to reconcile
        // and nothing can be delivered. Its chats wait visibly (applyComputerRetirements).
        if (standing.kind === 'removed') {
          // Its retirement is still owed: this pass is not kept, the next one retries it.
          const failure = report.failed.get(computerId)
          if (failure) throw failure
          // Finished like a connected pass: a forced recovery runs it again.
          if (recovered.get(computerId) === work) recoveryFinished.add(computerId)
          return
        }
        // Re-enrolled: the same machine under its successor's id, whose own pass this
        // is (never kept under the gone id: nothing can connect as it).
        if (standing.kind === 'successor') {
          if (recovered.get(computerId) === work) invalidateRecovery(computerId)
          await recoverComputer(standing.id, force)
          return
        }
        await connectedPass()
      })
      .catch((error) => {
        if (recovered.get(computerId) === work) invalidateRecovery(computerId)
        throw error
      })
    recovered.set(computerId, work)
    recoveryProgress.set(computerId, { startedAt: now(), step: 'checking' })
    return work
  }
  /**
   * A computer was removed (deleted, replaced by its successor, or revoked): its cached
   * recovery pass is stale (a later recovery must apply its retirement, not return the
   * old result), and the chat work naming it is moved or retired now — by a pass that
   * reads the change (`fresh`), never one already running.
   *
   * Deleted or replaced (a retirement is recorded): every connected computer holding
   * chats it owned recovers again at once, so it adopts them (a successor's own, a
   * deleted owner's) without waiting for a reconnect; one not connected adopts on its
   * next connect. Revoked records none: its work waits for it, nothing is adopted.
   */
  async function computerRemoved(computerId: string): Promise<void> {
    invalidateRecovery(computerId)
    await retireComputers({ fresh: true })
    if (
      !(await opts.db.get('SELECT 1 FROM computer_retirements WHERE computer_id=?', [computerId]))
    )
      return
    const holders = new Set(
      [...takeovers.values()]
        .filter((t) => t.ownerComputerId === computerId)
        .map((t) => t.holderComputerId)
    )
    for (const holder of holders) {
      if (opts.connected && !opts.connected(holder)) continue
      await isolateItem(`recovery of computer ${holder} after ${computerId} was removed`, () =>
        // A pass already running may have applied the retirements before this one.
        (recovered.get(holder) ?? Promise.resolve())
          .catch(() => {
            // That pass's failure is its own (logged by it); this one runs regardless.
          })
          .then(() => recoverComputer(holder, true))
      )
    }
  }
  async function bootstrap(owner: HubChatOwnership): Promise<ChatBootstrap> {
    const task = await opts.db.get<{ project_id: string | null }>(
      'SELECT project_id FROM tasks WHERE id=?',
      [owner.taskId]
    )
    if (!task) throw new Error('Chat task no longer exists')
    if (isStorageOnlyChatOwner(owner))
      return {
        identity: {
          id: owner.id,
          taskId: owner.taskId,
          tabId: owner.tabId,
          mode: owner.mode,
          epoch:
            owner.epoch +
            (owner.tabId.startsWith('task-content:') && owner.state !== 'active' ? 1 : 0)
        },
        projectId: null,
        cwd: '',
        providerConfig: {},
        defaultFlags: null,
        env: {},
        revision: (await ownership.get(owner.id))
          ? await ownership.settingsRevision(
              owner.id,
              owner.tabId.startsWith('task-content:') ? 'task-content-v1' : 'artifact-store-v1'
            )
          : 0
      }
    const computerId = owner.destinationComputerId ?? owner.computerId
    if (!computerId) throw new Error('Chat computer is unassigned')
    const terminalAgentId = terminalStorageAgentId(owner.mode)
    const values = {
      identity: {
        id: owner.id,
        taskId: owner.taskId,
        tabId: owner.tabId,
        mode: owner.mode,
        epoch: owner.epoch + (owner.state === 'active' ? 0 : 1)
      },
      projectId: task.project_id,
      // The hub keeps no task path (§9 7e): the computer starts the chat in the task's
      // own folder there (worktree, else base dir, else its project's folder).
      cwd: '',
      providerConfig: await opts.legacyData.readProviderConfig(owner.taskId, owner.mode),
      settings: Object.fromEntries(
        await Promise.all(
          // The base chat modes', and this chat's own (a CCS profile's has its own defaults).
          [...new Set<string>([...CHAT_SUPPORTED_MODES, owner.mode])]
            .flatMap((mode) => [
              defaultChatModeSettingKey(mode),
              defaultChatModelSettingKey(mode),
              defaultChatEffortSettingKey(mode)
            ])
            // The task's project's own chat defaults, else the hub's.
            .map(async (key) => [key, await opts.legacyData.readSetting(key, owner.taskId)])
        )
      ),
      terminalProviderConfig: await opts.legacyData.readProviderConfig(
        owner.taskId,
        terminalAgentId
      ),
      defaultFlags: await opts.legacyData.getModeDefaultFlags(owner.mode),
      env: await opts.legacyData.buildMcpEnv(owner.taskId, owner.mode, computerId)
    }
    // `providerConfig` carries hub-owned spawn flags plus a new chat's starting
    // values; chat settings and the chat session id are the computer's alone
    // (robustness plan §9, decision 2): it never takes them from here again.
    const hash = createHash('sha256').update(JSON.stringify(values)).digest('hex')
    return {
      ...values,
      revision: (await ownership.get(owner.id))
        ? await ownership.settingsRevision(owner.id, hash)
        : 0
    }
  }
  /** Computer a legacy owner's provider session ran on. One definition for the
   * migration, its session election, and the terminal-resume ambiguity fence:
   * if they disagreed, a session could be elected in one and fenced in another. */
  // Where a legacy (hub-era) tab's agent ran: v196's record, not the legacy table.
  const sessionComputer = async (owner: HubChatOwnership) => {
    const recorded = (await legacyChatTables(opts.db))
      ? await opts.db.get<{ computer_id: string }>(
          'SELECT computer_id FROM chat_legacy_tab_computers WHERE tab_id=?',
          [owner.tabId]
        )
      : undefined
    return recorded?.computer_id ?? opts.resolveComputer(owner.taskId)
  }
  const source = createLegacyChatSource({
    diagnostics: opts.diagnostics,
    freezeMetadata: (owner, migrationId, candidate) =>
      request(owner.destinationComputerId!, {
        kind: 'migration.checkpoint',
        identity: {
          id: owner.id,
          taskId: owner.taskId,
          tabId: owner.tabId,
          mode: owner.mode,
          epoch: owner.epoch
        },
        migrationId,
        ...(candidate ? { candidate } : {})
      }) as Promise<import('@slayzone/chat-runtime/shared').ChatRecord[] | null>,
    db: opts.db,
    bootstrap: async (owner) => ({ ...(await bootstrap(owner)), env: {}, revision: 0 }),
    readAttachment: (_owner, ref) => opts.attachments.read(ref),
    readPinnedAttachment: opts.attachments.readForMigration,
    collectReleasedAttachments: opts.attachments.readForMigration?.collectGarbage,
    resolveSessionComputer: sessionComputer,
    quiesce: async (owner) => {
      if (await opts.hasLiveTask(owner.taskId))
        throw new ChatMigrationDeferredError(
          'Chat migration waits for this task’s agents to stop. Stop agents, then reopen chat.'
        )
    }
  })
  async function sealAttachments(owner: HubChatOwnership, method: string, args: unknown[]) {
    const route = { id: owner.id, epoch: owner.epoch },
      pc = owner.computerId!
    // The sender's own upload: cancelled with its request.
    const signal = currentRequestAbort()
    const operation =
      method === 'send'
        ? (args[1] as { id?: string })?.id
        : method === 'push'
          ? (args[3] as { id?: string })?.id
          : method === 'update'
            ? (args[2] as string)
            : undefined
    const transfer = operation ?? randomUUID()
    async function seal(ref: ChatAttachment): Promise<ChatAttachment> {
      if (ref.contentHash) {
        const existing = (await request(pc, { kind: 'attachment.has', route, ref })) as {
          present: boolean
        }
        if (existing.present) return ref
      }
      const localArtifact = await opts.db.get<{ conversation_id: string }>(
        'SELECT conversation_id FROM chat_artifact_locations WHERE artifact_id=?',
        [ref.artifactId]
      )
      if (localArtifact) {
        const original = await ownership.get(localArtifact.conversation_id)
        if (!original || original.taskId !== owner.taskId || original.computerId !== pc)
          throw new Error('Chat file belongs to another computer')
        return request(pc, {
          kind: 'artifact.invoke',
          value: { route, method: 'seal', args: [ref], operationId: randomUUID() }
        }) as Promise<ChatAttachment>
      }
      const artifact = (await opts.legacyData.attachments.artifacts([ref.artifactId])).get(
        ref.artifactId
      )
      if (!artifact || artifact.taskId !== owner.taskId)
        throw new Error('Attachment does not belong to this task')
      const hash = ref.contentHash ?? artifact.contentHash
      if (!hash || !(await opts.legacyData.attachments.hasVersion(ref.artifactId, hash)))
        throw new Error('Attachment version is missing')
      const pinned = { ...ref, contentHash: hash },
        bytes = await opts.attachments.read(pinned)
      return withUploadedBytes(
        {
          computerId: pc,
          bounded: opts.boundedReads?.(pc) === true,
          send: (body) => request(pc, body, signal),
          source: bytes,
          owner: {
            route,
            operationId: createHash('sha256')
              .update(JSON.stringify([transfer, ref.artifactId, hash]))
              .digest('hex')
          }
        },
        (bytes) =>
          request(
            pc,
            {
              kind: 'attachment.put',
              route,
              ref: pinned,
              ...bytes
            },
            signal
          )
      ) as Promise<ChatAttachment>
    }
    async function content(blocks: UserContentBlock[] | undefined) {
      if (blocks)
        for (const b of blocks) if (b.type === 'attachment') b.attachment = await seal(b.attachment)
    }
    if (method === 'send') await content((args[1] as { content: UserContentBlock[] }).content)
    if (method === 'push')
      await content((args[3] as { content?: UserContentBlock[] } | undefined)?.content)
    if (method === 'update') await content((args[1] as { content: UserContentBlock[] }).content)
    if (method === 'saveTabDraft') {
      const draft = args[1] as { attachments: ChatAttachment[] }
      for (let i = 0; i < draft.attachments.length; i++)
        draft.attachments[i] = await seal(draft.attachments[i])
    }
  }
  const migration = createChatMigration({
    ownership,
    source,
    request,
    putAttachment: (pc, route, ref, bytes, operationId) =>
      withUploadedBytes(
        {
          computerId: pc,
          bounded: opts.boundedReads?.(pc) === true,
          send: (body) => request(pc, body),
          source: bytes,
          owner: { route, operationId }
        },
        (bytes) => request(pc, { kind: 'attachment.put', route, ref, ...bytes })
      )
  })
  /**
   * Is the hub still the source of this task's legacy chat history (its unmigrated
   * chat events)? Task-wide content migrates with the task's
   * `chat_legacy_task_authority` owner; until that owner activates, the hub's legacy
   * rows are the only copy. Without an authority owner the task has none.
   */
  async function hubHoldsTaskHistory(taskId: string) {
    const authority = await opts.db.get<{ conversation_id: string }>(
      'SELECT conversation_id FROM chat_legacy_task_authority WHERE task_id=?',
      [taskId]
    )
    if (!authority) return true
    const owner = await ownership.get(authority.conversation_id)
    return !!owner && HUB_HISTORY_STATES.has(owner.state)
  }
  /**
   * The computers holding a task's prompt history (robustness plan §9: only there,
   * since v207 even the prompts the hub once held). Reading first runs the task's
   * legacy migration, as every history read does. While that migration is deferred
   * (its agents run, often for days after an upgrade restarts them) the prompts are
   * read anyway, from the computers already holding them: they never wait on it.
   * `deferred`: the task's legacy chat events are still the hub's (its legacy Codex
   * chat prompts count in the session summaries).
   */
  async function promptComputers(
    taskId: string
  ): Promise<{ computers: Set<string>; deferred: boolean }> {
    try {
      const owners = await relay.ensurePromptTask(taskId)
      return { computers: new Set(owners.map((o) => o.computerId!)), deferred: false }
    } catch (error) {
      if (isComputerUnreachable(error)) throw new AgentHistoryOfflineError()
      if (!(error instanceof ChatMigrationDeferredError)) throw error
      const pc = await opts.resolveComputer(taskId)
      const known = (await ownership.forTask(taskId)).flatMap((o) =>
        o.state === 'active' && o.computerId ? [o.computerId] : []
      )
      return {
        computers: new Set([...known, ...(pc ? [pc] : [])]),
        deferred: await hubHoldsTaskHistory(taskId)
      }
    }
  }
  /** One request to a computer holding history; one not connected = offline (no hub copy). */
  async function historyRequest(computerId: string, taskId: string, value: unknown) {
    try {
      await opts.gate?.(computerId, taskId)
      await opts.flushTask?.(taskId, computerId)
      return await request(computerId, value)
    } catch (error) {
      if (isComputerUnreachable(error)) throw new AgentHistoryOfflineError()
      throw error
    }
  }
  async function computerPromptSummaries(taskId: string, conversationIds: string[]) {
    const { computers, deferred } = await promptComputers(taskId)
    type Summary = { conversationId: string; count: number; firstPrompt: string; firstAt: number }
    const result = new Map<string, Summary>()
    const wanted = new Set(conversationIds)
    for (const computerId of computers) {
      // One request for the whole task where the computer can (FU5: each request is a
      // summaries read of the whole task); 500 ids at a time for an older computer.
      const requests = !conversationIds.length
        ? []
        : opts.promptSummariesAll?.(computerId)
          ? [{ kind: 'prompt.summaries', taskId, all: true }]
          : Array.from({ length: Math.ceil(conversationIds.length / 500) }, (_, i) => ({
              kind: 'prompt.summaries',
              taskId,
              conversationIds: conversationIds.slice(i * 500, i * 500 + 500)
            }))
      for (const value of requests) {
        const summaries = (await historyRequest(computerId, taskId, value)) as Summary[]
        for (const summary of summaries) {
          if (!wanted.has(summary.conversationId)) continue
          const prior = result.get(summary.conversationId)
          if (!prior) result.set(summary.conversationId, summary)
          else
            result.set(summary.conversationId, {
              ...(prior.firstAt <= summary.firstAt ? prior : summary),
              count: prior.count + summary.count
            })
        }
      }
    }
    // In the order asked for (as the 500-id requests answered).
    const merged: Array<{ conversationId: string; count: number; firstPrompt: string }> = [
      ...wanted
    ].flatMap((id) => {
      const summary = result.get(id)
      return summary ? [summary] : []
    })
    if (!deferred) return merged
    // Codex chat prompts of conversations still waiting in the hub's legacy chat
    // events: the larger count of the two sources stands (they overlap once moved).
    const legacy = new Map(
      (await legacyCodexChatPromptSummaries(opts.db, taskId, conversationIds)).map((s) => [
        s.conversationId,
        s
      ])
    )
    const out = merged.map((s) => {
      const l = legacy.get(s.conversationId)
      legacy.delete(s.conversationId)
      return l && l.count > s.count ? l : s
    })
    return [...out, ...legacy.values()]
  }
  async function computerPrompts(taskId: string, agentId?: string) {
    const { computers } = await promptComputers(taskId)
    const excluded = (
      await opts.db.all<{ mode: string; conversation_id: string }>(
        'SELECT mode,conversation_id FROM session_deletions WHERE task_id=?',
        [taskId]
      )
    ).map((r) => ({ mode: r.mode, conversationId: r.conversation_id }))
    const result = new Map<
      string,
      {
        id: string
        task_id: string
        agent_id: string
        cli_session_id: string | null
        text: string
        created_at: number
      }
    >()
    for (const computerId of computers) {
      const prompts = (await historyRequest(computerId, taskId, {
        kind: 'prompts',
        taskId,
        agentId,
        excluded
      })) as Array<{
        id: string
        task_id: string
        agent_id: string
        cli_session_id: string | null
        text: string
        created_at: number
      }>
      for (const prompt of prompts) result.set(prompt.id, prompt)
    }
    return [...result.values()].sort(
      (a, b) => a.created_at - b.created_at || a.id.localeCompare(b.id)
    )
  }
  /** One (task, mode) configuration as the chat's computer holds it (the only copy). */
  const computerProviderConfig = async (
    owner: HubChatOwnership,
    mode: string
  ): Promise<{
    conversationId?: string | null
    chatConversationId?: string | null
    chatConversationTabId?: string
  }> => {
    if (!owner.computerId) return {}
    return ((await request(owner.computerId, {
      kind: 'taskData',
      taskId: owner.taskId,
      request: { kind: 'providerConfig', mode }
    })) ?? {}) as {
      conversationId?: string | null
      chatConversationId?: string | null
      chatConversationTabId?: string
    }
  }
  /**
   * The chat holding a provider session, as the computers answer (robustness plan
   * §9, v208: the hub keeps no provider bindings). Asked: every computer holding an
   * active chat of the task for that provider, and the computer the task resolves
   * to. A computer that cannot be reached cannot answer: when no reachable one holds
   * the session, the start is refused naming it (ProviderSessionHolderOfflineError)
   * — never started where the task resolves, which would fork the session.
   */
  const sessionChatOwner = async (
    taskId: string,
    mode: string,
    sessionId: string
  ): Promise<HubChatOwnership | null> => {
    const provider = terminalStorageAgentId(mode)
    // The computers that may hold it, as the hub answers each (`computerStanding`): a
    // re-enrolled one is asked under its successor's id; a removed one is never asked
    // (it never answers) — if it was the only one, the session is gone with it.
    const computers = new Set<string>()
    let removed = false
    const candidate = async (id: string) => {
      const standing = await computerStanding(opts.db, id)
      if (standing.kind === 'removed') removed = true
      else computers.add(standing.id)
    }
    for (const o of await ownership.forTask(taskId))
      if (
        o.state === 'active' &&
        o.computerId &&
        !isStorageOnlyChatOwner(o) &&
        terminalStorageAgentId(o.mode) === provider
      )
        await candidate(o.computerId)
    const resolved = await opts.resolveComputer(taskId)
    if (resolved) await candidate(resolved)
    const offline: string[] = []
    for (const pc of computers) {
      let found: { conversationId: string } | null
      try {
        found = (await request(pc, {
          kind: 'ledger',
          value: { op: 'chatSessionOwner', args: { sessionId, mode } }
        })) as { conversationId: string } | null
      } catch (error) {
        if (isComputerUnreachable(error)) {
          offline.push(pc)
          continue
        }
        throw error
      }
      if (!found) continue
      const owner = await ownership.get(found.conversationId)
      if (owner && (await chatComputer(opts.db, owner))?.id === pc) return owner
    }
    if (offline.length) {
      const names: string[] = []
      for (const id of offline)
        names.push(
          (
            await opts.db.get<{ name: string | null }>('SELECT name FROM computers WHERE id=?', [
              id
            ])
          )?.name?.trim() || id
        )
      throw new ProviderSessionHolderOfflineError(names)
    }
    // No computer that can answer holds it, and one that may have was removed: it is
    // gone with that computer (as before, never started elsewhere as if it were new).
    if (removed) throw new ChatUnavailableError('computer-removed')
    return null
  }
  /** Before per-tab chat ids, a task's original or sole tab owned the provider entry. */
  const ownsLegacyProviderEntry = async (owner: HubChatOwnership): Promise<boolean> => {
    const tabs = await opts.db.all<{ id: string }>(
      `SELECT id FROM terminal_tabs WHERE task_id = ? AND mode = ?
       AND id NOT IN (SELECT id FROM chat_threads)
       ORDER BY (id = ?) DESC, position LIMIT 2`,
      [owner.taskId, owner.mode, owner.taskId]
    )
    return tabs[0]?.id === owner.tabId && (owner.tabId === owner.taskId || tabs.length === 1)
  }

  /** The provider conversation of this tab on the chat's computer. */
  const computerTabSession = async (
    owner: HubChatOwnership,
    mode: string,
    tabId = owner.tabId
  ): Promise<string | null> => {
    if (!owner.computerId) return null
    return ((await request(owner.computerId, {
      kind: 'ledger',
      value: {
        op: 'getCurrentConversationId',
        args: { taskId: owner.taskId, mode, tabId }
      }
    })) ?? null) as string | null
  }

  const computerChatConversation = async (owner: HubChatOwnership): Promise<string | null> => {
    const session = await computerTabSession(owner, owner.mode)
    if (session || !(await ownsLegacyProviderEntry(owner))) return session
    const config = await computerProviderConfig(owner, owner.mode)
    if (config.chatConversationTabId && config.chatConversationTabId !== owner.tabId) return null
    return config.chatConversationId ?? null
  }

  const computerHandoffConversation = async (
    owner: HubChatOwnership,
    mode: string
  ): Promise<string | null> => {
    const session = await computerTabSession(owner, mode)
    if (session || owner.tabId === owner.taskId || !(await ownsLegacyProviderEntry(owner)))
      return session
    return computerTabSession(owner, mode, owner.taskId)
  }

  const relay = createHubChatRelay({
    ...opts,
    controlSignal: opts.controlSignal ?? currentRequestAbort,
    // The caller is authorized for the chat's owner before the relay stamps its task
    // scope on a control frame (no confused deputy).
    authorizeControl: opts.authorizeControl ?? createChatControlAuthorizer(opts.db),
    // Owner cleanup takes the stop-control route its prepare/renew took
    // (`stopRequest`), only outside the caller's abort ALS: an aborted caller
    // must not refuse its own cancel locally. Security/path scope is kept.
    controlCleanupRequest:
      opts.controlCleanupRequest ??
      ((computerId, request) =>
        runWithRequestAbort(undefined, () => opts.request(computerId, request))),
    gate,
    onConversationFailure: fence,
    conversationFence,
    onSessionsChanged: (taskId) => opts.onSessionsChanged?.(taskId),
    request,
    stopRequest: opts.request,
    ownership,
    hasLegacyTaskContent: async (taskId) =>
      opts.diagnostics?.hasTask
        ? opts.diagnostics.hasTask(taskId)
        : ((await opts.diagnostics?.tasks()) ?? []).includes(taskId),
    resolveMigrationComputer: sessionComputer,
    recoverComputer,
    bootstrap,
    migrate: migration.ensure,
    quiesceProvider: async (owner) => {
      // Every session id lives only on the chat's computer (robustness plan §9):
      // the chat's in its configuration, the terminal's in its session ledger.
      const chat = await computerChatConversation(owner)
      const terminal = await computerTabSession(owner, terminalStorageAgentId(owner.mode))
      for (const session of [chat, terminal])
        if (
          session &&
          defaultConversationRegistry.isConversationLive('terminal', owner.taskId, session)
        )
          await defaultConversationRegistry.releaseConversation('terminal', owner.taskId, session)
    },
    beforeInvoke: async (owner, method, args) => {
      // An existing chat (restored after an upgrade, reopened) reads and starts with
      // its saved settings and the task's paths and session ledger: what the hub
      // still stages of them reaches its computer first (S4). Never its history.
      await opts.flushTask?.(owner.taskId, owner.computerId!, DECISIVE_HANDOFF_KINDS)
      await sealAttachments(owner, method, args)
      if (
        CHAT_READ_OPERATIONS.has(method as ChatOperation) ||
        ['hydrate', 'kill', 'hibernate', 'remove'].includes(method)
      ) {
        await opts.beforeInvoke?.(owner, method, args)
        return
      }
      // Which provider session a command acts on matters only while a terminal of
      // the task runs one: the two sides must never drive one transcript. Whether
      // the session is this computer's is the computer's own check (it refuses a
      // session its ledger does not hold — robustness plan §9, v208), so the hub
      // reads the chat's session id there only when a terminal could collide.
      const first = args[0] as { conversationId?: string } | undefined
      const native = method === 'switchConversation' ? first?.conversationId : undefined
      const terminalLive = defaultConversationRegistry.liveConversations('terminal', owner.taskId)
      const terminalAgentId = terminalAgentIdForChat(owner.mode)
      const session =
        terminalLive?.length === 0
          ? null
          : (native ??
            (['continueInChat', 'takeOver'].includes(method)
              ? terminalAgentId
                ? await computerHandoffConversation(owner, terminalAgentId)
                : null
              : await computerChatConversation(owner)))
      if (session) {
        if (defaultConversationRegistry.isConversationLive('terminal', owner.taskId, session)) {
          if (['continueInChat', 'takeOver', 'switchConversation'].includes(method))
            await defaultConversationRegistry.releaseConversation('terminal', owner.taskId, session)
          else if (
            ![
              'continueInTerminal',
              'getInfo',
              'getReplay',
              'getReplayPage',
              'readBlob',
              'openTimeline',
              'timelinePages',
              'toolDetail',
              'searchTimeline',
              'getTabState',
              'saveTabDraft',
              'saveTabScroll',
              'listThreads',
              // A thread's own conversation, not the one the terminal runs.
              'setThreadClosed'
            ].includes(method)
          ) {
            const context = await bootstrap(owner)
            await request(owner.computerId!, {
              kind: 'invoke',
              value: {
                route: { id: owner.id, epoch: owner.epoch },
                target: 'ops',
                method: 'refuseStart',
                operationId: randomUUID(),
                args: [
                  { tabId: owner.tabId, taskId: owner.taskId, mode: owner.mode, cwd: context.cwd }
                ]
              }
            })
            throw new Error(
              'This conversation is running in the terminal. Continue in chat to stop it there first.'
            )
          }
        }
      }
      await opts.beforeInvoke?.(owner, method, args)
    }
  })
  function requireStorageCompaction(computerId: string) {
    if (!opts.chatStorageCompaction?.(computerId))
      throw new Error('Update this computer to reclaim its chat storage')
  }
  async function computerRequest(computerId: string, body: unknown, signal?: AbortSignal) {
    if (!opts.admitComputer) throw new Error('Computer backup access is not configured')
    await opts.admitComputer(computerId)
    await recoverComputer(computerId)
    return request(computerId, body, signal)
  }
  /**
   * An attachment's or archived file's bytes from a computer, range by range
   * (`bytes.read`, ≤ 256 KiB each) and verified against their content hash; null
   * when the computer answers only whole reads (the caller asks for those).
   */
  async function readRanges(
    computerId: string,
    source: Record<string, unknown>,
    /** The reader's own cancellation (a hub-to-hub move passes none). */
    signal?: AbortSignal
  ): Promise<{ bytes: Buffer; name?: string } | null> {
    if (!opts.boundedReads?.(computerId)) return null
    let name: string | undefined
    let asked = source
    const bytes = await collectByteRanges(
      async (offset, length) => {
        const page = (await computerRequest(
          computerId,
          { kind: 'bytes.read', source: asked, offset, length },
          signal
        )) as ByteRangePage & { name?: string }
        name ??= page.name
        // A live attachment named without its hash: its etag IS the hash, so later
        // ranges name it (the computer resolves it once per read, not per range).
        const ref = asked.ref as { contentHash?: string } | undefined
        if (
          asked.type === 'attachment' &&
          ref &&
          !ref.contentHash &&
          /^[0-9a-f]{64}$/.test(page.etag)
        )
          asked = { ...asked, ref: { ...ref, contentHash: page.etag } }
        return page
      },
      { sha256: { expect: 'etag', create: sha256Hasher } }
    )
    return { bytes: Buffer.from(bytes), ...(name !== undefined ? { name } : {}) }
  }
  /** The project a task is in on this hub (the computer finds its folder for it). */
  async function moveProjectOf(taskId: string): Promise<string> {
    const row = await opts.db.get<{ project_id: string }>(
      'SELECT project_id FROM tasks WHERE id = ?',
      [taskId]
    )
    if (!row) throw new Error(`Task ${taskId} is not on this hub`)
    return row.project_id
  }
  /** The computer this hub keeps a moved-in task's sessions on. */
  async function moveComputerOf(taskId: string): Promise<string> {
    const computerId = await opts.resolveComputer(taskId)
    if (!computerId) throw new Error('This task has no computer to keep its sessions on.')
    await opts.gate?.(computerId, taskId)
    return computerId
  }
  function moveSessionsFor(destination?: string): TaskMoveSessionsDelegate {
    const moveTargetComputer = async (taskId: string) => {
      if (!destination) return moveComputerOf(taskId)
      await opts.gate?.(destination, taskId)
      return destination
    }
    return {
      forComputer: (computerId: string) => moveSessionsFor(computerId),
      async exportTask(moveId, taskId, only) {
        // Chats whose history still sits in this hub's own tables (older versions), or whose
        // migration to a computer is not finished, go to their computer first: only what a
        // computer holds can be exported.
        const owners = await ownership.forTask(taskId)
        const tables = await legacyChatTables(opts.db)
        if (
          owners.some((o) => !['active', 'deleted'].includes(o.state) || o.cleanupPending) ||
          (await opts.db.get(
            `SELECT 1 FROM terminal_tabs t WHERE t.task_id = ? AND ${legacyChatTabContentSql(tables)}`,
            [taskId]
          ))
        )
          await relay.migrateWholeTask(taskId)
        const computers = new Set<string>(only ?? [])
        if (!only) {
          for (const o of await ownership.forTask(taskId))
            if (o.state === 'active' && o.computerId) computers.add(o.computerId)
          const home = await opts.resolveComputer(taskId)
          if (home) computers.add(home)
        }
        const transfers: Array<{
          computerId: string
          manifest: Parameters<TaskMoveSessionsDelegate['begin']>[1]
        }> = []
        const ledgers: SessionLedgerBundle[] = []
        for (const computerId of [...computers].sort()) {
          await opts.gate?.(computerId, taskId)
          const exported = (await computerRequest(computerId, {
            kind: 'sessionMove.export',
            moveId,
            taskId
          })) as {
            transfers: (typeof transfers)[number]['manifest'][]
            ledger: SessionLedgerBundle
          }
          for (const manifest of exported.transfers) transfers.push({ computerId, manifest })
          ledgers.push(exported.ledger)
        }
        return { transfers, ledger: mergeSessionLedgers(ledgers) }
      },
      async read(input) {
        const r = (await computerRequest(input.computerId, {
          kind: 'sessionMove.read',
          moveId: input.moveId,
          conversationId: input.conversationId,
          offset: input.offset,
          length: input.length
        })) as { data: string }
        return r.data
      },
      async readAttachment(input) {
        const ranged = await readRanges(input.computerId, {
          type: 'attachment',
          route: { id: input.conversationId, epoch: input.epoch },
          ref: input.ref
        })
        if (ranged) return ranged.bytes.toString('base64')
        const r = (await computerRequest(input.computerId, {
          kind: 'attachment.read',
          route: { id: input.conversationId, epoch: input.epoch },
          ref: input.ref
        })) as { data: string }
        return r.data
      },
      async discard(moveId, taskIds) {
        const computers = new Set<string>()
        for (const taskId of taskIds) {
          for (const o of await ownership.forTask(taskId))
            if (o.computerId) computers.add(o.computerId)
          const home = await opts.resolveComputer(taskId).catch(() => null)
          if (home) computers.add(home)
        }
        for (const computerId of computers)
          await computerRequest(computerId, { kind: 'sessionMove.discard', moveId }).catch(
            () => undefined
          )
      },
      async holders(taskId) {
        const computers = new Set<string>()
        for (const o of await ownership.forTask(taskId))
          if (o.state === 'active' && o.computerId) computers.add(o.computerId)
        const tracked = await opts.db.all<{ computer_id: string }>(
          'SELECT computer_id FROM chat_task_computers WHERE task_id = ?',
          [taskId]
        )
        for (const r of tracked) computers.add(r.computer_id)
        return [...computers].sort()
      },
      async forgetOn(taskId, computerId) {
        await opts.gate?.(computerId, taskId)
        await computerRequest(computerId, { kind: 'sessionMove.forget', taskId })
      },
      async forget(taskIds) {
        for (const taskId of taskIds) {
          const computers = new Set<string>()
          for (const o of await ownership.forTask(taskId))
            if (o.computerId) computers.add(o.computerId)
          const home = await opts.resolveComputer(taskId).catch(() => null)
          if (home) computers.add(home)
          for (const computerId of [...computers].sort())
            await computerRequest(computerId, { kind: 'sessionMove.forget', taskId })
        }
      },
      async files(moveId, taskId, only) {
        void moveId
        const projectId = await moveProjectOf(taskId)
        const computers = new Set<string>(only ?? [])
        if (!only) {
          for (const o of await ownership.forTask(taskId))
            if (o.state === 'active' && o.computerId) computers.add(o.computerId)
          const home = await opts.resolveComputer(taskId)
          if (home) computers.add(home)
        }
        const files: Awaited<ReturnType<TaskMoveSessionsDelegate['files']>> = []
        const seen = new Set<string>()
        for (const computerId of [...computers].sort()) {
          await opts.gate?.(computerId, taskId)
          const listed = (await computerRequest(computerId, {
            kind: 'sessionMove.files',
            taskId,
            projectId
          })) as { files: Array<Omit<(typeof files)[number], 'computerId'>> }
          for (const file of listed.files) {
            const key = JSON.stringify(file.ref)
            if (seen.has(key)) continue
            seen.add(key)
            files.push({ ...file, computerId })
          }
        }
        return files
      },
      async readFile(input) {
        return (await computerRequest(input.computerId, {
          kind: 'sessionMove.fileRead',
          taskId: input.taskId,
          projectId: await moveProjectOf(input.taskId),
          ref: input.ref,
          offset: input.offset,
          length: input.length
        })) as { data: string; eof: boolean }
      },
      async missingFiles(taskId, entries) {
        const pc = await moveTargetComputer(taskId)
        const answer = (await computerRequest(pc, {
          kind: 'sessionMove.fileMissing',
          taskId,
          projectId: await moveProjectOf(taskId),
          entries
        })) as { missing: Awaited<ReturnType<TaskMoveSessionsDelegate['missingFiles']>> }
        return answer.missing
      },
      async writeFile(input) {
        const pc = await moveTargetComputer(input.taskId)
        await computerRequest(pc, {
          kind: 'sessionMove.fileWrite',
          taskId: input.taskId,
          projectId: await moveProjectOf(input.taskId),
          ref: input.ref,
          offset: input.offset,
          data: input.data,
          ...(input.complete ? { complete: input.complete } : {})
        })
      },
      computerOf: moveTargetComputer,
      async begin(taskId, manifest) {
        const pc = await moveTargetComputer(taskId)
        const begun = (await computerRequest(pc, { kind: 'transfer.begin', manifest })) as {
          id: string
          offset: number
        }
        return { transferId: begun.id, offset: begun.offset }
      },
      async chunk(taskId, transferId, offset, data) {
        const pc = await moveTargetComputer(taskId)
        await computerRequest(pc, { kind: 'transfer.chunk', id: transferId, offset, data })
      },
      async finish(taskId, transferId) {
        const pc = await moveTargetComputer(taskId)
        const staged = (await computerRequest(pc, { kind: 'transfer.finish', id: transferId })) as {
          id: string
          epoch: number
        }
        const verified = (await computerRequest(pc, {
          kind: 'migration.verify',
          id: staged.id
        })) as { missing: Array<Parameters<TaskMoveSessionsDelegate['putAttachment']>[0]['ref']> }
        return { conversationId: staged.id, epoch: staged.epoch, missing: verified.missing }
      },
      async putAttachment(input) {
        const pc = await moveTargetComputer(input.taskId)
        const route = { id: input.conversationId, epoch: input.epoch }
        await withUploadedBytes(
          {
            computerId: pc,
            bounded: opts.boundedReads?.(pc) === true,
            send: (body) => computerRequest(pc, body),
            source: Buffer.from(input.data, 'base64'),
            owner: {
              route,
              operationId: createHash('sha256')
                .update(JSON.stringify(['session-move', route, input.ref]))
                .digest('hex')
            }
          },
          (bytes) =>
            computerRequest(pc, {
              kind: 'attachment.put',
              route,
              ref: input.ref,
              ...bytes
            })
        )
      },
      async activate(input) {
        const pc = await moveTargetComputer(input.taskId)
        const left = (await computerRequest(pc, {
          kind: 'migration.verify',
          id: input.conversationId
        })) as { missing: unknown[] }
        if (left.missing.length) throw new Error('The chat is still missing attachments.')
        await computerRequest(pc, {
          kind: 'migration.activate',
          id: input.conversationId,
          epoch: input.epoch,
          migrationId: input.migrationId,
          hash: input.hash
        })
      },
      async importLedger(taskId, ledger) {
        const pc = await moveTargetComputer(taskId)
        const result = (await computerRequest(pc, {
          kind: 'data.import',
          value: {
            kind: 'session-ledger-move',
            items: [{ key: `session-ledger-move:${taskId}`, taskId, value: ledger }]
          }
        })) as { rejected: Array<{ message: string }> }
        if (result.rejected.length) throw new Error(result.rejected[0].message)
      },
      async settle(computerId) {
        invalidateRecovery(computerId)
        await recoverComputer(computerId, true)
      }
    }
  }
  const computers: ChatComputerOps = {
    listBackups: (pc) =>
      computerRequest(pc, { kind: 'backup.list' }) as ReturnType<ChatComputerOps['listBackups']>,
    createBackup: (pc, id) =>
      computerRequest(pc, { kind: 'backup.create', id }) as ReturnType<
        ChatComputerOps['createBackup']
      >,
    deleteBackup: async (pc, id) => {
      await computerRequest(pc, { kind: 'backup.delete', id })
    },
    restoreBackup: (pc, backupId, archiveId) =>
      computerRequest(pc, { kind: 'backup.restore', backupId, archiveId }) as ReturnType<
        ChatComputerOps['restoreBackup']
      >,
    backupSettings: (pc) =>
      computerRequest(pc, { kind: 'backup.settings' }) as ReturnType<
        ChatComputerOps['backupSettings']
      >,
    configureBackups: async (pc, settings) => {
      await computerRequest(pc, { kind: 'backup.configure', settings })
    },
    // An older computer knows no storage requests: never asked, reported unsupported.
    storageStatus: async (pc) =>
      opts.chatStorageCompaction?.(pc)
        ? ((await computerRequest(pc, { kind: 'storage.status' })) as Awaited<
            ReturnType<ChatComputerOps['storageStatus']>
          >)
        : { supported: false },
    compactStorage: async (pc) => {
      requireStorageCompaction(pc)
      return (await computerRequest(pc, { kind: 'storage.compact' })) as Awaited<
        ReturnType<ChatComputerOps['compactStorage']>
      >
    },
    cancelStorageCompaction: async (pc) => {
      requireStorageCompaction(pc)
      await computerRequest(pc, { kind: 'storage.cancel' })
    },
    listArchives: (pc) =>
      computerRequest(pc, { kind: 'archive.list' }) as ReturnType<ChatComputerOps['listArchives']>,
    archiveConversations: (pc, archiveId) =>
      computerRequest(pc, { kind: 'archive.conversations', archiveId }) as ReturnType<
        ChatComputerOps['archiveConversations']
      >,
    archiveRead: (pc, archiveId, conversationId, afterSeq) =>
      computerRequest(pc, {
        kind: 'archive.read',
        archiveId,
        conversationId,
        afterSeq
      }) as ReturnType<ChatComputerOps['archiveRead']>,
    archiveRecords: (pc, archiveId, conversationId, afterCursor) =>
      computerRequest(pc, {
        kind: 'archive.records',
        archiveId,
        conversationId,
        afterCursor
      }) as ReturnType<ChatComputerOps['archiveRecords']>,
    archiveAttachment: async (pc, archiveId, conversationId, ref) => {
      const ranged = await readRanges(
        pc,
        { type: 'archive.attachment', archiveId, conversationId, ref },
        currentRequestAbort()
      )
      if (ranged) return { data: ranged.bytes.toString('base64') }
      return computerRequest(pc, {
        kind: 'archive.attachment',
        archiveId,
        conversationId,
        ref
      }) as ReturnType<ChatComputerOps['archiveAttachment']>
    },
    archiveBlob: (pc, archiveId, conversationId, sha256, offset) =>
      computerRequest(pc, {
        kind: 'archive.blob',
        archiveId,
        conversationId,
        sha256,
        offset
      }) as ReturnType<ChatComputerOps['archiveBlob']>,
    archiveFile: async (pc, archiveId, conversationId, artifactId, contentHash) => {
      const ranged = await readRanges(
        pc,
        { type: 'archive.file', archiveId, conversationId, artifactId, contentHash },
        currentRequestAbort()
      )
      if (ranged) return { name: ranged.name ?? '', data: ranged.bytes.toString('base64') }
      return computerRequest(pc, {
        kind: 'archive.file',
        archiveId,
        conversationId,
        artifactId,
        contentHash
      }) as ReturnType<ChatComputerOps['archiveFile']>
    }
  }
  return {
    testing: {
      async seedEvents(tabId, fromSeq, events) {
        if (process.env.PLAYWRIGHT !== '1') throw new Error('test-only handler unavailable')
        const owner = await relay.ensureTab(tabId)
        for (const event of events)
          if (event.kind === 'user-message' && Array.isArray(event.content))
            await sealAttachments(owner, 'send', [tabId, event])
        await request(owner.computerId!, {
          kind: 'test.seedEvents',
          route: { id: owner.id, epoch: owner.epoch },
          fromSeq,
          events
        })
      },
      async storageSlack(tabId, megabytes) {
        if (process.env.PLAYWRIGHT !== '1') throw new Error('test-only handler unavailable')
        const owner = await relay.ensureTab(tabId)
        return request(owner.computerId!, {
          kind: 'test.storageSlack',
          route: { id: owner.id, epoch: owner.epoch },
          megabytes
        })
      },
      async readEvents(tabId, afterSeq, limit) {
        if (process.env.PLAYWRIGHT !== '1') throw new Error('test-only handler unavailable')
        const owner = await relay.ensureTab(tabId)
        return request(owner.computerId!, {
          kind: 'test.readEvents',
          route: { id: owner.id, epoch: owner.epoch },
          afterSeq,
          limit
        }) as ReturnType<NonNullable<ChatDeps['testing']>['readEvents']>
      },
      async projection(tabId, action) {
        if (process.env.PLAYWRIGHT !== '1') throw new Error('test-only handler unavailable')
        const owner = await relay.ensureTab(tabId)
        return request(owner.computerId!, {
          kind: 'test.projection',
          route: { id: owner.id, epoch: owner.epoch },
          action
        }) as ReturnType<NonNullable<ChatDeps['testing']>['projection']>
      },
      async seedPrompts(taskId, prompts) {
        if (process.env.PLAYWRIGHT !== '1') throw new Error('test-only handler unavailable')
        const pc = await opts.resolveComputer(taskId),
          owners = await relay.ensurePromptTask(taskId),
          owner = owners.find((o) => o.computerId === pc)
        if (!owner) throw new Error('Test prompt storage is unavailable')
        await opts.gate?.(pc!, taskId)
        await request(pc!, {
          kind: 'test.seedPrompts',
          route: { id: owner.id, epoch: owner.epoch },
          prompts
        })
      },
      async providerConfig(tabId) {
        if (process.env.PLAYWRIGHT !== '1') throw new Error('test-only handler unavailable')
        const owner = await relay.ensureTab(tabId)
        return (await computerProviderConfig(owner, owner.mode)) as Record<string, unknown>
      }
    } satisfies NonNullable<ChatDeps['testing']>,
    /**
     * Chat settings of chats a computer owns (robustness plan §9, decision 2): a task
     * update carrying them (a template applied) changes them there; the hub keeps
     * no copy. Installed as the task domain's `ChatSettingsDelegate`.
     */
    /**
     * A moved task's agent sessions, between this hub's computers and another hub's
     * (cross-hub move, `copy-sessions`): the app relays; each call asks one computer,
     * through the same admission and recovery every computer request here passes.
     */
    taskMoveSessions: moveSessionsFor(),
    chatSettings: {
      async ownedModes(taskId: string): Promise<ReadonlySet<string>> {
        const rows = await opts.db.all<{ mode: string }>(
          `SELECT DISTINCT mode FROM chat_ownership WHERE task_id=? AND state IN ('active','copying','verified')
            AND tab_id NOT LIKE 'artifact-store:%' AND tab_id<>'task-content:'||task_id`,
          [taskId]
        )
        return new Set(rows.map((r) => r.mode))
      },
      async apply(taskId: string, mode: string, settings: Record<string, unknown>) {
        const owner = await opts.db.get<{ tab_id: string; computer_id: string | null }>(
          `SELECT tab_id,computer_id FROM chat_ownership WHERE task_id=? AND mode=? AND state IN ('active','copying','verified')
            AND tab_id NOT LIKE 'artifact-store:%' AND tab_id<>'task-content:'||task_id
            ORDER BY epoch DESC,id LIMIT 1`,
          [taskId, mode]
        )
        if (!owner) throw new Error('The chat is no longer on a computer')
        // The computer resolves the chat's folder itself (the hub keeps no task path).
        const target = { tabId: owner.tab_id, taskId, mode, cwd: '' }
        if (typeof settings.chatMode === 'string')
          await relay.ops.setMode({ ...target, chatMode: settings.chatMode })
        if (typeof settings.chatModel === 'string')
          await relay.ops.setModel({ ...target, chatModel: settings.chatModel })
        if (typeof settings.chatEffort === 'string')
          await relay.ops.setEffort({ ...target, chatEffort: settings.chatEffort })
        if (typeof settings.chatCollaboration === 'string')
          await relay.ops.setCollaboration({
            ...target,
            chatCollaboration: settings.chatCollaboration
          })
        if (typeof settings.chatFastMode === 'boolean')
          await relay.ops.setFastMode({ ...target, chatFastMode: settings.chatFastMode })
      }
    },
    computers,
    /** A computer was deleted or re-enrolled: move or retire the chat work naming it. */
    retireComputers,
    computerRemoved,
    /** Conversations a computer holds that the hub assigns to another (see `takeovers`). */
    takeoverCandidates: (): TakeoverCandidate[] => [...takeovers.values()],
    availability: createChatAvailability({
      historyGeneration,
      db: opts.db,
      ownership,
      resolveComputer: opts.resolveAvailabilityComputer ?? opts.resolveComputer,
      connected: opts.connected ?? (() => false),
      recovering: opts.recovering,
      historyRecovering: (id) => recovered.has(id) && !recoveryFinished.has(id),
      historyProgress: (id): ChatWaitProgress | undefined => {
        const p = recoveryProgress.get(id)
        if (!p || !recovered.has(id) || recoveryFinished.has(id)) return undefined
        return {
          phase: 'recovering',
          step: p.step,
          elapsedMs: Math.max(0, now() - p.startedAt),
          ...(p.total !== undefined ? { done: p.done, total: p.total } : {})
        }
      },
      chatRuntimeReady: opts.chatRuntimeReady,
      hasLiveTask: opts.hasLiveTask,
      gate: opts.gate,
      heldBy: (conversationId, ownerId) => {
        const t = takeovers.get(conversationId)
        return t?.ownerComputerId === ownerId ? t.holderComputerId : null
      },
      conversationFence
    }),
    async migrateIdleComputer(computerId: string) {
      await recoverComputer(computerId)
      // Dropped once every chat migrated (§9 Phase 8): unowned chat tabs still register.
      const tables = await legacyChatTables(opts.db)
      const tasks = new Set(
        (
          await opts.db.all<{ task_id: string }>(
            `SELECT DISTINCT t.task_id FROM terminal_tabs t LEFT JOIN chat_tab_bindings b ON b.tab_id=t.id LEFT JOIN chat_ownership o ON o.id=b.conversation_id
              WHERE (${chatModeSqlPredicate('t.mode')} OR ${legacyChatTabContentSql(tables)})
              AND (o.id IS NULL OR o.state IN ('legacy','copying','verified') OR o.cleanup_pending=1)
              UNION SELECT task.id AS task_id FROM tasks task WHERE ${legacyChatTaskContentSql(tables)}`
          )
        ).map((t) => t.task_id)
      )
      const ledger = createAsyncFaultLedger(opts.db, { origin: 'hub', computerId })
      // One task's diagnostics that cannot be cleaned (a damaged row, a busy
      // checkpoint) is recorded and retried on its backoff; the migration and the
      // later maintenance stages still run for every other task.
      await forEachIsolated(
        (await opts.diagnostics?.tasks()) ?? [],
        {
          pass: 'hub-legacy-diagnostics-cleanup',
          key: (task) => task,
          taskId: (task) => task,
          ledger,
          isFatal: isComputerUnreachable
        },
        async (task) => {
          const deleted = await opts.db.get(
            "SELECT 1 FROM chat_task_lifecycle WHERE task_id=? AND state='deleted'",
            [task]
          )
          if (deleted && opts.diagnostics) {
            await opts.diagnostics.cleanup(task, await opts.diagnostics.freeze(task))
          } else tasks.add(task)
        }
      )
      // A fault on a task that no longer has chat to migrate (it became active another
      // way, e.g. a move brought its chats) is never revisited by the loop below: clear
      // it here or it stays under Needs attention forever. One fault that cannot be
      // cleared is logged and retried next pass; the others are still cleared. No
      // ledger here: a failure to clear a fault is not itself recorded as a fault.
      await forEachIsolated(
        await opts.db.all<{ item_key: string }>(
          "SELECT item_key FROM item_faults WHERE origin='hub' AND computer_id=? AND pass='hub-legacy-chat-migration'",
          [computerId]
        ),
        {
          pass: 'hub-legacy-chat-migration-fault-sweep',
          key: (row) => row.item_key,
          taskId: (row) => row.item_key,
          isFatal: isComputerUnreachable
        },
        async ({ item_key }) => {
          if (!tasks.has(item_key)) await ledger.clear('hub-legacy-chat-migration', item_key)
        }
      )
      for (const taskId of tasks) {
        try {
          if (await opts.hasLiveTask(taskId)) continue
          // Arriving by a move: its chats come with the move. Not a failure; the first
          // pass after the move commits migrates whatever is still legacy.
          if (await ownership.arriving(taskId)) {
            await ledger.clear('hub-legacy-chat-migration', taskId)
            continue
          }
          const owners = await ownership.forTask(taskId)
          const tab = await opts.db.get<{ id: string }>(
            `SELECT t.id FROM terminal_tabs t LEFT JOIN chat_tab_bindings b ON b.tab_id=t.id LEFT JOIN chat_ownership o ON o.id=b.conversation_id WHERE t.task_id=?
              AND (${chatModeSqlPredicate('t.mode')} OR ${legacyChatTabContentSql(tables)})
              AND (o.id IS NULL OR o.state IN ('legacy','copying','verified') OR o.cleanup_pending=1) ORDER BY t.created_at,t.id LIMIT 1`,
            [taskId]
          )
          const recorded =
            tab && tables
              ? await opts.db.get<{ computer_id: string }>(
                  'SELECT computer_id FROM chat_legacy_tab_computers WHERE tab_id=?',
                  [tab.id]
                )
              : null
          const pc =
            owners.find((o) => o.state !== 'deleted' && o.destinationComputerId)
              ?.destinationComputerId ??
            recorded?.computer_id ??
            (await opts.resolveComputer(taskId))
          if (pc !== computerId) {
            // Migrates to another computer: this computer's fault for it no longer applies.
            await ledger.clear('hub-legacy-chat-migration', taskId)
            continue
          }
          if (tab) await relay.ensureTab(tab.id)
          else if (await opts.db.get('SELECT 1 FROM tasks WHERE id=?', [taskId]))
            await relay.ensurePromptTask(taskId)
          await ledger.clear('hub-legacy-chat-migration', taskId)
        } catch (error) {
          // A disconnected computer: every later task would fail the same way. Stop
          // here (not a fault); the next pass after reconnect retries them all.
          if (isComputerUnreachable(error)) break
          // An active or unplaced task remains fenced and retries next pass; recorded
          // (never silent) so a task that can never migrate shows under Needs attention.
          const failure = toError(error)
          console.error(`[chat] legacy migration of task ${taskId} failed; continuing:`, failure)
          await ledger.record(
            {
              pass: 'hub-legacy-chat-migration',
              itemKey: taskId,
              taskId,
              kind: classifyFault(failure),
              error: failure
            },
            Date.now()
          )
        }
      }
    },
    async captureHook(hook: ResolvedAgentHook, reportedComputer?: string | null) {
      if (!hook.taskId || !agentHookPrompt(hook) || !isPromptCaptureMode(hook.agentId)) return
      // The computer that ran the agent reported the hook: its prompt is stored there.
      const pc = reportedComputer ?? (await opts.resolveComputer(hook.taskId))
      if (!pc) throw new Error('Prompt storage computer is unavailable')
      await opts.gate?.(pc, hook.taskId)
      await recoverComputer(pc)
      await lifecycle.track(hook.taskId, pc)
      await request(pc, { kind: 'hook.capture', hook })
    },
    async stopTask(taskId: string) {
      await Promise.all(
        (await ownership.forTask(taskId))
          .filter(
            (o) => o.state === 'active' && o.computerId && !o.tabId.startsWith('artifact-store:')
          )
          .map(async (owner) => {
            if (await ownership.unavailable(owner.id)) return
            await opts.gate?.(owner.computerId!, owner.taskId)
            const stop =
              opts.chatRuntimeReady?.(owner.computerId!) === false ? opts.request : request
            await stop(owner.computerId!, {
              kind: 'invoke',
              value: {
                route: { id: owner.id, epoch: owner.epoch },
                target: 'ops',
                method: 'kill',
                args: [owner.tabId],
                operationId: randomUUID()
              }
            })
          })
      )
    },
    async resetForTest() {
      recovered.clear()
      recoveryFinished.clear()
      recoveryProgress.clear()
      await relay.resetCaches()
    },
    async artifactOwner(taskId: string, preferredComputer?: string) {
      const named = preferredComputer ?? (await opts.resolveComputer(taskId))
      if (!named) throw new Error('Artifact computer is unavailable')
      // Never a store on a removed computer (nothing is ever delivered there); a
      // re-enrolled one's is its successor's.
      const standing = await computerStanding(opts.db, named)
      if (standing.kind === 'removed') throw new ChatUnavailableError('computer-removed')
      const pc = standing.id
      await opts.gate?.(pc, taskId)
      await recoverComputer(pc)
      const existing = (await ownership.forTask(taskId)).find(
        (o) => o.state === 'active' && o.computerId === pc && o.tabId.startsWith('artifact-store:')
      )
      if (existing) {
        const unavailable = await ownership.unavailable(existing.id)
        if (unavailable) throw new ChatUnavailableError(unavailable.reason)
        return existing
      }
      const identity = {
        id: `artifact-store:${createHash('sha256')
          .update(JSON.stringify([taskId, pc]))
          .digest('hex')}`,
        taskId,
        tabId: `artifact-store:${createHash('sha256')
          .update(JSON.stringify([taskId, pc]))
          .digest('hex')}`,
        mode: 'claude-chat',
        epoch: 1,
        computerId: pc
      }
      await lifecycle.track(taskId, pc)
      return relay.initializeOwner(await ownership.reserveBootstrap(identity))
    },
    recoverComputer,
    ownership,
    invalidateRecovery,
    folderDeletions,
    migration,
    relay,
    lifecycle,
    async resolvePtyComputer(
      taskId: string,
      context?: { mode?: string; conversationId?: string | null }
    ) {
      // Storage-only owners never fence agent starts (see the migration fence
      // below): an agent neither resumes from nor writes into their history, so
      // their missing history surfaces where it is read, not here.
      const assertTaskHistory = async () => {
        for (const o of await ownership.forTask(taskId)) {
          if (o.state !== 'active' || isStorageOnlyChatOwner(o)) continue
          const missing = await ownership.unavailable(o.id)
          if (missing) throw new ChatUnavailableError(missing.reason)
          const fenced = conversationFence(o.id)
          if (fenced) throw fenced
        }
      }
      const lifecycleState = await opts.db.get<{ state: string }>(
        'SELECT state FROM chat_task_lifecycle WHERE task_id=?',
        [taskId]
      )
      if (lifecycleState && lifecycleState.state !== 'active')
        throw new Error('This task is paused or deleted. Restore it before starting an agent.')
      // A storage-only owner has no tab to reopen and no provider session for an
      // agent to resume: its pending migration fences nothing an agent touches
      // (terminal prompts land in the computer's own store, v187 triggers refuse
      // legacy writes once a migration starts, cleanup removes only copied rows)
      // and retries when the task is idle. Chat-tab owners fence.
      const chatOwners = (await ownership.forTask(taskId)).filter((o) => !isStorageOnlyChatOwner(o))
      const chatLabel = async (o: HubChatOwnership) =>
        (
          await opts.db.get<{ label: string | null }>(
            'SELECT label FROM terminal_tabs WHERE id=? AND task_id=?',
            [o.tabId, taskId]
          )
        )?.label?.trim() || null
      // Copy/verify, or an active owner whose legacy cleanup is still owed:
      // opening that chat runs the migration to completion.
      const migrating = chatOwners.find(
        (o) =>
          o.state === 'copying' ||
          o.state === 'verified' ||
          (o.state !== 'deleted' && o.cleanupPending)
      )
      if (migrating) {
        const label = await chatLabel(migrating)
        throw new Error(
          label
            ? `Chat history migration is pending for "${label}". Open that chat to finish it, then start this agent.`
            : 'Chat history migration is pending for a chat in this task. Open that chat to finish it, then start this agent.'
        )
      }
      // A deleted chat stays pending until every computer that held it
      // acknowledges the deletion, which happens when that computer connects.
      const deleting = chatOwners.find((o) => o.state === 'deleted' && o.cleanupPending)
      if (deleting) {
        const label = await chatLabel(deleting)
        throw new Error(
          label
            ? `Deleted chat "${label}" is still being removed from its computer. Reconnect that computer, then start this agent.`
            : 'A deleted chat is still being removed from its computer. Reconnect that computer, then start this agent.'
        )
      }
      const native =
        context?.conversationId ??
        (context?.mode
          ? await opts.legacyData.getCurrentConversationId(taskId, context.mode)
          : null)
      let owner =
        native && context?.mode ? await sessionChatOwner(taskId, context.mode, native) : null
      if (
        !owner &&
        native &&
        context?.mode &&
        (await legacySessionAmbiguous(opts.db, taskId, context.mode, native, sessionComputer))
      )
        throw new Error(
          'Original computer for this historical provider session is ambiguous. Open its original chat before continuing.'
        )
      if (owner) {
        // Recovery repoints a re-enrolled owner; read it again after.
        await recoverComputer(owner.computerId!)
        owner = (await ownership.get(owner.id)) ?? owner
        await assertTaskHistory()
        if ((await chatComputer(opts.db, owner))?.kind === 'removed')
          throw new ChatUnavailableError('computer-removed')
        await lifecycle.sync(owner.computerId!)
        if (owner.taskId !== taskId) {
          const ownerTask = await opts.db.get<{ title: string | null }>(
            'SELECT title FROM tasks WHERE id=?',
            [owner.taskId]
          )
          throw new ProviderSessionOwnedElsewhereError(owner.taskId, ownerTask?.title ?? null)
        }
        if (owner.state !== 'active' || !owner.computerId)
          throw new Error('Provider session ownership is unavailable')
        await gate(owner.computerId, taskId)
        return owner.computerId
      }
      const placed = await opts.resolveComputer(taskId)
      const standing = placed ? await computerStanding(opts.db, placed) : null
      if (standing?.kind === 'removed') throw new ChatUnavailableError('computer-removed')
      const computerId = standing?.id ?? null
      if (computerId) {
        // Chat recovery guards this task's own chat history on the computer. A
        // task with none there must not inherit another conversation's (or a
        // broken chat store's) recovery failure: native agents and shells start.
        // Storage-only owners (task files, legacy prompt history) are not chat
        // an agent resumes from: their failures surface where they are read.
        const ownsChat = async () =>
          (await ownership.forTask(taskId)).some(
            (o) =>
              o.state !== 'deleted' &&
              !isStorageOnlyChatOwner(o) &&
              (o.computerId === computerId || o.destinationComputerId === computerId)
          )
        await recoverComputer(computerId).catch(async (error: unknown) => {
          if (await ownsChat()) throw error
        })
        await assertTaskHistory()
        await lifecycle.track(taskId, computerId)
        // Same split for lifecycle: the full sync also delivers chat-store state
        // (reactivation, conversation/folder deletions). Without chat there, only
        // the pause/delete fence that stops native work is required.
        await lifecycle.sync(computerId).catch(async (error: unknown) => {
          if (await ownsChat()) throw error
          await lifecycle.syncNative(computerId)
        })
        // A chat task needs all its state delivered (its history depends on
        // it); native work only an undelivered pause or delete.
        assertTaskDelivered(computerId, taskId, !(await ownsChat()))
      }
      return computerId
    },
    async promptSummaries(
      taskId: string,
      conversationIds: string[]
    ): Promise<Array<{ conversationId: string; count: number; firstPrompt: string }>> {
      if (!conversationIds.length) return []
      return computerPromptSummaries(taskId, conversationIds)
    },
    async prompts(taskId: string, agentId?: string) {
      return computerPrompts(taskId, agentId)
    }
  }
}
