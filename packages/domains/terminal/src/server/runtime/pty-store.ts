import { getPtyHostBridge, type PtySessionWindow } from '../pty-host'
import type { SlayzoneDb } from '@slayzone/platform'
import { refuseNoComputer } from '@slayzone/platform/hub-switch-refusal'
import { recordDiagnosticEvent } from '@slayzone/diagnostics/server'
import {
  createPty,
  writePty,
  submitPty,
  resizePty,
  getPtySize,
  killPty,
  killPtysByTaskId,
  touchPty,
  interruptPty,
  prioritizePty,
  requestPtyMove,
  ackEnsureAlive,
  hasLivePty,
  getBuffer,
  clearBuffer,
  getBufferSince,
  watchPtyOutput,
  listPtys,
  getState,
  setDatabase,
  setTerminalTheme,
  testExecutionContext,
  setPtyCreateCapture,
  takePtyCreateOpts,
  takePtyKillCalls,
  type PtyCreateResult
} from './pty-manager'
import { listSessions, getSessionState, listChatSessionEntries } from './session-registry'
import { createDbPtySpawnLookups, mapAgentRow, type PtySpawnLookups } from './pty-data-ops'
import type { TaskSessionStore } from './task-session-store'
import {
  claimWarmShell,
  getWarmStatus,
  setProjectTabCounts,
  warmAdoptionSettled
} from './warm-process-manager'
import { resolveSpawnTarget } from './spawn-target'
import { isComputerNotConnected } from './computer-not-connected'
import { awaitPtyOperation, getPtyBackend, onPtyBackendChange } from './pty-backend'
import { createKeyedSerializer } from './keyed-serializer'
import { createUnattachedSessions, type UnattachedLaunchResolver } from './unattached-sessions'
import { runDoctor } from './runtime-doctor'
import { getAdapter, type ExecutionContext } from '../adapters'
import type {
  AgentId,
  AgentDefinition,
  CcsSyncResult,
  CreateAgentDefinitionInput,
  UpdateAgentDefinitionInput
} from '@slayzone/terminal-contracts'
import { parseCcsAuthList, planCcsSync } from '../ccs-agents'
import { DEFAULT_AGENTS } from '@slayzone/terminal-contracts'
import { parseShellArgs } from '../adapters/flag-parser'
import { resolveUserShell, setShellOverride } from '@slayzone/platform'

/**
 * Whether a command's binary is on PATH where agents start — the caller's computer
 * (the hub wires `exec.run`). None wired: "connect a computer"; the hub's own PATH
 * says nothing about that machine.
 */
export type TerminalCommandProbe = (
  bin: string
) => Promise<{ found: boolean; path?: string; error?: string }>
let commandProbe: TerminalCommandProbe = async () => refuseNoComputer({ op: 'agents.test' })
export function setTerminalCommandProbe(next: TerminalCommandProbe | null): void {
  commandProbe = next ?? (async () => refuseNoComputer({ op: 'agents.test' }))
}

/**
 * `ccs auth list --json` (`CCS_AUTH_LIST_ARGV`) run on a computer — the given one,
 * else the caller's. The hub wires `exec.run`; none wired: "connect a computer".
 * Status 127 = no `ccs` on that computer.
 */
export type CcsProfilesProbe = (
  computerId?: string
) => Promise<{ status: number | null; stdout: string; stderr: string; timedOut: boolean }>
let ccsProfilesProbe: CcsProfilesProbe = async () => refuseNoComputer({ op: 'agents.sync_ccs' })
export function setCcsProfilesProbe(next: CcsProfilesProbe | null): void {
  ccsProfilesProbe = next ?? (async () => refuseNoComputer({ op: 'agents.sync_ccs' }))
}

/**
 * Injectable spawn-time lookups (hub/computer split, wave 2, Model A). Default
 * `null` → each `createPtyOps` builds the db-backed impl below, so behavior is
 * byte-identical. A later wave calls `setPtySpawnLookups` at boot (BEFORE
 * `createPtyOps`) to route spawn-time reads — including `resolveComputerId` —
 * through the hub RPC. Swap only at a boot quiesce point (no in-flight spawn).
 */
let injectedSpawnLookups: PtySpawnLookups | null = null
export function setPtySpawnLookups(lookups: PtySpawnLookups | null): void {
  injectedSpawnLookups = lookups
}

export interface PtyCreateOpts {
  sessionId: string
  cwd: string
  conversationId?: string | null
  existingConversationId?: string | null
  mode?: AgentId
  initialPrompt?: string | null
  providerFlags?: string | null
  executionContext?: ExecutionContext | null
  cols?: number
  rows?: number
  /** The creating tab is on screen: its agent starts first (see `CreatePtyOptions.foreground`). */
  foreground?: boolean
  /**
   * Hub-internal (never from a client — the router drops it): take over the session
   * the computer already runs under this id instead of starting one. See
   * `CreatePtyOptions.attach` and ./unattached-sessions.
   */
  attach?: { computerId: string; spawnId: string; signal?: AbortSignal }
}

/**
 * How a tab's agent is launched, from the hub's records — the composition root
 * wires it (the task domain resolves tasks and tabs). Unset: sessions a previous
 * hub run left on a computer are surfaced, not adopted.
 */
let unattachedLaunchResolver: UnattachedLaunchResolver | null = null
export function setUnattachedLaunchResolver(next: UnattachedLaunchResolver | null): void {
  unattachedLaunchResolver = next
}

/**
 * Transport-agnostic PTY operations (IPC → tRPC migration, slice 3 / P17).
 *
 * Single implementation of every `pty:*` / `agents*` / `session:*` /
 * `chat:list` handler body, so the IPC handlers (`registerPtyHandlers`) and the
 * tRPC `pty` router both delegate here — no duplicated logic while both
 * transports coexist (renderer cutover is slice 5). Mirrors the chat/task
 * `createXOps` pattern; injected into the transport layer via `setPtyDeps`.
 *
 * `warmSetProjectTabCounts` is per-window state: the IPC handler keys it by
 * `event.sender.id`, the tRPC proc by `ctx.windowId` (same webContents id).
 * Window-close cleanup is the hub's: it clears a window's counts once that
 * window's last `/trpc` socket stays closed (apps/hub warm-window-sockets.ts).
 */
export function createPtyOps(db: SlayzoneDb, taskStore: TaskSessionStore) {
  // Wires the pty-manager's session ledger (hub/computer wave 1: the runtime's
  // DB touchpoints go through an injected ops interface, db-backed by default;
  // the task-side ledger writes go through the task-owned `taskStore`).
  setDatabase(db, taskStore)
  // Spawn-time reads (mode row, task→project, computer assignment) — same queries,
  // behind the seam. Injectable (wave 2) so a computer-aware impl can replace the
  // db default; unset → the db-backed impl (byte-identical). The agents
  // CRUD below stays on the raw db: that's hub data.
  const lookups = injectedSpawnLookups ?? createDbPtySpawnLookups(db)

  // Agent definitions CRUD
  const agentsList = async (): Promise<AgentDefinition[]> => {
    const rows = await db.prepare('SELECT * FROM agents ORDER BY "order" ASC').all()
    return rows.map(mapAgentRow)
  }

  const agentsTest = async (
    command: string
  ): Promise<{ ok: boolean; error?: string; detail?: string }> => {
    const parts = parseShellArgs(command)
    const bin = parts[0]
    if (!bin) return { ok: false, error: 'No command provided' }
    // On the computer agents start on; no computer = the refusal, not "not found".
    const probed = await commandProbe(bin)
    return probed.found
      ? { ok: true, detail: probed.path ?? '' }
      : { ok: false, error: 'Command not found', detail: probed.error ?? '' }
  }

  const agentsGet = async (id: string): Promise<AgentDefinition | null> => {
    const row = await db.prepare('SELECT * FROM agents WHERE id = ?').get(id)
    return row ? mapAgentRow(row) : null
  }

  const agentsCreate = async (input: CreateAgentDefinitionInput): Promise<AgentDefinition> => {
    const id = input.id
    await db
      .prepare(
        `
      INSERT INTO agents (id, label, type, initial_command, resume_command, headless_command, default_flags, enabled, is_builtin, "order", pattern_working, pattern_error, usage_config)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?, ?)
    `
      )
      .run(
        id,
        input.label,
        input.type,
        input.initialCommand ?? null,
        input.resumeCommand ?? null,
        input.headlessCommand ?? null,
        input.defaultFlags ?? null,
        input.enabled !== false ? 1 : 0,
        input.order ?? 0,
        input.patternWorking ?? null,
        input.patternError ?? null,
        input.usageConfig ? JSON.stringify(input.usageConfig) : null
      )
    const row = await db.prepare('SELECT * FROM agents WHERE id = ?').get(id)
    return mapAgentRow(row)
  }

  const agentsUpdate = async (
    id: string,
    updates: UpdateAgentDefinitionInput
  ): Promise<AgentDefinition | null> => {
    const builtinRow = (await db
      .prepare('SELECT is_builtin, source FROM agents WHERE id = ?')
      .get(id)) as { is_builtin: number; source: string | null } | undefined
    const isBuiltin = Boolean(builtinRow?.is_builtin)
    // A synced agent's label and commands are its sync's (rewritten every run).
    const isSynced = builtinRow?.source != null

    const sets: string[] = []
    const params: unknown[] = []

    if (updates.label !== undefined && !isBuiltin && !isSynced) {
      sets.push('label = ?')
      params.push(updates.label)
    }
    if (updates.type !== undefined && !isBuiltin && !isSynced) {
      sets.push('type = ?')
      params.push(updates.type)
    }
    if (updates.initialCommand !== undefined && !isBuiltin && !isSynced) {
      sets.push('initial_command = ?')
      params.push(updates.initialCommand)
    }
    if (updates.resumeCommand !== undefined && !isBuiltin && !isSynced) {
      sets.push('resume_command = ?')
      params.push(updates.resumeCommand ?? null)
    }
    if (updates.headlessCommand !== undefined && !isSynced) {
      sets.push('headless_command = ?')
      params.push(updates.headlessCommand ?? null)
    }
    if (updates.defaultFlags !== undefined) {
      sets.push('default_flags = ?')
      params.push(updates.defaultFlags)
    }
    if (updates.enabled !== undefined) {
      sets.push('enabled = ?')
      params.push(updates.enabled ? 1 : 0)
    }
    if (updates.order !== undefined) {
      sets.push(' "order" = ?')
      params.push(updates.order)
    }
    if (updates.patternWorking !== undefined) {
      sets.push('pattern_working = ?')
      params.push(updates.patternWorking ?? null)
    }
    if (updates.patternError !== undefined) {
      sets.push('pattern_error = ?')
      params.push(updates.patternError ?? null)
    }
    if (updates.usageConfig !== undefined) {
      sets.push('usage_config = ?')
      params.push(updates.usageConfig ? JSON.stringify(updates.usageConfig) : null)
    }

    if (sets.length > 0) {
      sets.push("updated_at = datetime('now')")
      params.push(id)
      await db.prepare(`UPDATE agents SET ${sets.join(', ')} WHERE id = ?`).run(...params)
    }

    const updatedRow = await db.prepare('SELECT * FROM agents WHERE id = ?').get(id)
    return updatedRow ? mapAgentRow(updatedRow) : null
  }

  const agentsDelete = async (id: string): Promise<boolean> => {
    const deleteRow = (await db
      .prepare('SELECT is_builtin, source FROM agents WHERE id = ?')
      .get(id)) as { is_builtin: number; source: string | null } | undefined
    // Built-ins cannot be deleted; nor can a synced agent (its next sync would
    // re-add it) — it is disabled instead.
    if (deleteRow?.is_builtin || deleteRow?.source != null) {
      return false
    }
    await db.prepare('DELETE FROM agents WHERE id = ?').run(id)
    return true
  }

  /**
   * Two agents per CCS account profile on the computer (`ccs-agents.ts`): a
   * terminal and a chat one. New ones are added (enabled, with the matching
   * built-in Claude agent's current default flags), every listed one gets the
   * current templates, a gone profile's are disabled. Only profile names cross
   * from the computer.
   */
  const agentsSyncCcs = async (computerId?: string): Promise<CcsSyncResult> => {
    const r = await ccsProfilesProbe(computerId)
    if (r.status === 127) return { status: 'not-installed' }
    if (r.timedOut) return { status: 'failed', error: 'ccs timed out' }
    const profiles = r.status === 0 ? parseCcsAuthList(r.stdout) : null
    if (!profiles) {
      const firstLine = r.stderr.trim().split(/\r?\n/)[0]?.slice(0, 200) ?? ''
      return {
        status: 'failed',
        error: r.status === 0 ? 'unrecognised ccs output' : firstLine || `exit ${r.status}`
      }
    }
    const rows = (await db
      .prepare(`SELECT id, enabled FROM agents WHERE source = 'ccs'`)
      .all()) as { id: string; enabled: number }[]
    const plan = planCcsSync(
      profiles,
      rows.map((row) => ({ id: row.id, enabled: Boolean(row.enabled) }))
    )
    const flagRows = (await db
      .prepare(`SELECT id, default_flags FROM agents WHERE id IN ('claude-code', 'claude-chat')`)
      .all()) as { id: string; default_flags: string | null }[]
    const defaultFlagsOf = (builtin: string): string | null =>
      flagRows.find((f) => f.id === builtin)?.default_flags ??
      DEFAULT_AGENTS.find((a) => a.id === builtin)?.defaultFlags ??
      null
    const maxOrder = (await db.prepare('SELECT MAX("order") AS m FROM agents').get()) as
      | { m: number | null }
      | undefined
    const ops: { type: 'run'; sql: string; params: unknown[] }[] = []
    // An id a user agent already has is left to it: that agent is not synced.
    plan.add.forEach((t, i) => {
      ops.push({
        type: 'run',
        sql: `INSERT OR IGNORE INTO agents (id, label, type, initial_command, resume_command, headless_command, default_flags, enabled, is_builtin, "order", source, source_ref)
              VALUES (?, ?, ?, ?, ?, ?, ?, 1, 0, ?, 'ccs', ?)`,
        params: [
          t.id,
          t.label,
          t.type,
          t.initialCommand,
          t.resumeCommand,
          t.headlessCommand,
          defaultFlagsOf(t.flagsFrom),
          (maxOrder?.m ?? 0) + 1 + i,
          t.profile
        ]
      })
    })
    for (const t of plan.refresh) {
      ops.push({
        type: 'run',
        sql: `UPDATE agents SET label = ?, type = ?, initial_command = ?, resume_command = ?, headless_command = ?,
                source_ref = ?, enabled = CASE WHEN source_missing = 1 THEN 1 ELSE enabled END, source_missing = 0,
                updated_at = datetime('now')
              WHERE id = ? AND source = 'ccs'`,
        params: [
          t.label,
          t.type,
          t.initialCommand,
          t.resumeCommand,
          t.headlessCommand,
          t.profile,
          t.id
        ]
      })
    }
    for (const id of plan.disable) {
      ops.push({
        type: 'run',
        sql: `UPDATE agents SET enabled = 0, source_missing = 1, updated_at = datetime('now') WHERE id = ? AND source = 'ccs'`,
        params: [id]
      })
    }
    if (ops.length > 0) await db.batchTxn(ops)
    return { status: 'synced', profiles, added: plan.add.length, disabled: plan.disable.length }
  }

  const agentsRestoreDefaults = async (): Promise<void> => {
    const insertSql = `
        INSERT OR IGNORE INTO agents (id, label, type, initial_command, resume_command, headless_command, default_flags, enabled, is_builtin, "order")
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1, ?)
      `
    const ops = DEFAULT_AGENTS.map((mode) => ({
      type: 'run' as const,
      sql: insertSql,
      params: [
        mode.id,
        mode.label,
        mode.type,
        mode.initialCommand ?? null,
        mode.resumeCommand ?? null,
        mode.headlessCommand ?? null,
        mode.defaultFlags ?? null,
        mode.enabled ? 1 : 0,
        mode.order
      ]
    }))
    await db.batchTxn(ops)
  }

  const agentsResetToDefaultState = async (): Promise<void> => {
    const insertSql = `
        INSERT INTO agents (id, label, type, initial_command, resume_command, headless_command, default_flags, enabled, is_builtin, "order")
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1, ?)
      `
    const ops = [
      { type: 'run' as const, sql: 'DELETE FROM agents', params: [] as unknown[] },
      ...DEFAULT_AGENTS.map((mode) => ({
        type: 'run' as const,
        sql: insertSql,
        params: [
          mode.id,
          mode.label,
          mode.type,
          mode.initialCommand ?? null,
          mode.resumeCommand ?? null,
          mode.headlessCommand ?? null,
          mode.defaultFlags ?? null,
          mode.enabled ? 1 : 0,
          mode.order
        ] as unknown[]
      }))
    ]
    await db.batchTxn(ops)
  }

  /**
   * Create a PTY. `win` is supplied by the IPC handler from the invoking
   * `event.sender`; the tRPC path omits it and we fall back to the focused/first
   * window (PTY output now fans out via `ptyEvents`, so the window is only
   * needed for legacy `redirectSessionWindow()` codepaths).
   */
  // One start or adoption per session id at a time: a tab's start and the hub's
  // adoption of that tab's running agent never interleave (review H2) — the later one
  // sees what the earlier one registered (and binds to it, never replaces it).
  const oneAtATime = createKeyedSerializer()
  // A stop is also the next start's intent, even when the computer is offline or
  // its first list has not landed. Only a successful ordinary create consumes it.
  // Tokens preserve a newer stop that arrives while a create is being prepared.
  const replaceNext = new Map<string, object>()
  const ptyCreate = (
    opts: PtyCreateOpts,
    win?: PtySessionWindow | null
  ): Promise<PtyCreateResult> =>
    oneAtATime(opts.sessionId, async () => {
      const signal = opts.attach?.signal
      signal?.throwIfAborted()
      const replacement = replaceNext.get(opts.sessionId)
      if (replacement && opts.attach) {
        return {
          success: false,
          code: 'attach-refused',
          attachRefusal: 'not-adoptable',
          error: 'This session was stopped; its next start must launch a new process.'
        }
      }
      const result = await awaitPtyOperation(
        () => ptyCreateNow(opts, win, replacement !== undefined),
        signal
      ).catch((err: unknown): PtyCreateResult => {
        // What the start needs from the task's computer first (its session ledger).
        if (opts.attach || !isComputerNotConnected(err)) throw err
        return { success: false, error: (err as Error).message, unavailable: 'computer-offline' }
      })
      if (result.success && replacement && replaceNext.get(opts.sessionId) === replacement) {
        replaceNext.delete(opts.sessionId)
      }
      return result
    })

  const ptyCreateNow = async (
    opts: PtyCreateOpts,
    win?: PtySessionWindow | null,
    replace = false
  ): Promise<PtyCreateResult> => {
    const signal = opts.attach?.signal
    signal?.throwIfAborted()
    const host = getPtyHostBridge()
    const targetWin = win ?? host.getFocusedWindow() ?? host.getAllWindows()[0]
    if (!targetWin) return { success: false, error: 'No window found' }

    let providerArgs: string[] = []
    try {
      providerArgs = parseShellArgs(opts.providerFlags)
    } catch (err) {
      console.warn('[pty:create] Invalid provider flags, ignoring:', (err as Error).message)
    }

    // Look up mode info to get type, templates, and default flags
    const modeId = opts.mode || 'claude-code'

    const modeInfo = (await awaitPtyOperation(() => lookups.getAgent(modeId), signal)) ?? undefined

    // Warm-process pool: if a warm agent was reserved for THIS task at create (it
    // booted with the task's id) and the spawn matches it (default mode,
    // project-root cwd, fresh start, same flags, same computer), adopt it instead of
    // cold-spawning. A miss is silent — createPty cold-spawns exactly as before.
    //
    // Claiming is gated on a RESOLVED computer, the inverse of the old rule. It used
    // to fire only when `computerId == null`, because the pool was hub-local — which
    // meant the hub booted the agent itself in precisely the case that is supposed
    // to raise "no computer available". The pool now lives on the computer, so a claim
    // needs a computer rather than the absence of one.
    let warmClaim: ReturnType<typeof claimWarmShell> = null
    // The computer, project and folder, decided here on the hub (spawn-target.ts).
    // `projectId` also travels in the spawn spec so the computer can use its own
    // record when the hub knows no folder (see PtySpawnSpec.projectId).
    const { taskId, projectId, computerId, cwd } = await awaitPtyOperation(
      () =>
        resolveSpawnTarget(opts.sessionId, opts.cwd, {
          ...lookups,
          resolveComputerId: (taskId) =>
            lookups.resolveComputerId(taskId, {
              mode: modeId,
              conversationId: opts.existingConversationId,
              sessionId: opts.sessionId
            })
        }),
      signal
    )
    if (opts.attach && computerId !== opts.attach.computerId) {
      // The task runs on another computer now: its tab is not this process's to own.
      return {
        success: false,
        code: 'attach-refused',
        attachRefusal: 'task-elsewhere',
        error: `The task runs on another computer now (${computerId ?? 'none'}).`
      }
    }
    if (taskId && !opts.attach) {
      if (computerId != null) {
        warmClaim = claimWarmShell({
          taskId,
          mode: modeId,
          cwd,
          resuming: !!opts.existingConversationId,
          computerId,
          // The warm agent baked the mode's default flags; only adopt it when
          // this spawn's flags match (else cold-spawn with the right flags).
          flags: opts.providerFlags ?? null
        })
      }
    }

    const created = createPty({
      win: targetWin,
      sessionId: opts.sessionId,
      ...(replace ? { takeOver: false } : {}),
      computerId,
      projectId,
      cwd,
      conversationId: opts.conversationId,
      existingConversationId: opts.existingConversationId,
      mode: modeId as AgentId,
      initialPrompt: opts.initialPrompt,
      providerArgs,
      executionContext: opts.executionContext,
      type: modeInfo?.type,
      initialCommand: modeInfo?.initialCommand,
      resumeCommand: modeInfo?.resumeCommand,
      defaultFlags: modeInfo?.defaultFlags,
      patternWorking: modeInfo?.patternWorking,
      patternError: modeInfo?.patternError,
      cols: opts.cols,
      rows: opts.rows,
      foreground: opts.foreground === true,
      adoptPty: warmClaim ?? undefined,
      ...(opts.attach ? { attach: opts.attach } : {})
    })
    // The claimed warm agent holds its pool slot until the computer has rekeyed it
    // (or the adoption failed): only then may the pool re-arm on that computer.
    const claimedFor = warmClaim ? taskId : null
    if (claimedFor) {
      void created.catch(() => undefined).then(() => warmAdoptionSettled(claimedFor))
    }
    return created
  }

  // Sessions a previous hub run left running on a computer: adopted into their
  // tabs, or surfaced (./unattached-sessions). Follows whichever backend is installed.
  const unattached = createUnattachedSessions({
    backend: getPtyBackend,
    resolve: (target) => unattachedLaunchResolver?.(target) ?? Promise.resolve(null),
    create: (launch) =>
      ptyCreate({
        sessionId: launch.sessionId,
        cwd: launch.cwd,
        mode: launch.mode as AgentId,
        providerFlags: launch.providerFlags ?? null,
        executionContext: (launch.executionContext ?? null) as ExecutionContext | null,
        attach: launch.attach
      })
  })
  unattached.start()
  const unsubscribeBackend = onPtyBackendChange(() => unattached.start())
  const unattachedList = () => unattached.list()
  const unattachedAttach = (computerId: string, sessionId: string) =>
    unattached.attach(computerId, sessionId)
  const unattachedKill = (computerId: string, sessionId: string) =>
    unattached.kill(computerId, sessionId)
  const onUnattachedChange = (cb: () => void) => unattached.onChange(cb)
  // Called only on confirmed deletion. A later kill (tab close deletes first)
  // rechecks the database below, so disposal needs no permanent tombstone set.
  const ptyDisposeSession = (sessionId: string) => {
    replaceNext.delete(sessionId)
    unattached.cancelAdoptions(sessionId)
    if (hasLivePty(sessionId)) killPty(sessionId)
  }
  const ptyDisposeTask = (taskId: string) => {
    for (const sessionId of replaceNext.keys()) {
      if (sessionId.startsWith(`${taskId}:`)) ptyDisposeSession(sessionId)
    }
    unattached.cancelTaskAdoptions(taskId)
    // Covers deletion immediately after the atomic manager ownership commit too.
    killPtysByTaskId(taskId)
  }
  const discardDeletedIntent = async (sessionId: string, token: object) => {
    const parts = sessionId.split(':')
    if (parts.length !== 2 || !parts[0] || !parts[1]) return
    try {
      const live = await db.get(
        `SELECT 1 AS live FROM tasks t WHERE t.id = ? AND t.deleted_at IS NULL
         AND (? = t.id OR EXISTS (SELECT 1 FROM terminal_tabs tab WHERE tab.id = ? AND tab.task_id = t.id))`,
        [parts[0], parts[1], parts[1]]
      )
      if (!live && replaceNext.get(sessionId) === token) replaceNext.delete(sessionId)
    } catch {
      // Unknown is not deletion; keep a valid offline tab's intent on DB failure.
    }
  }

  const ptyTestExecutionContext = (context: ExecutionContext) => testExecutionContext(context)
  const ptyWrite = (sessionId: string, data: string, writeId?: string) =>
    writePty(sessionId, data, writeId)
  const ptySubmit = (sessionId: string, text: string) => submitPty(sessionId, text)
  const ptyResize = (sessionId: string, cols: number, rows: number) =>
    resizePty(sessionId, cols, rows)
  const ptyGetSize = (sessionId: string) => getPtySize(sessionId)
  // Every "new conversation / new process" flow (restart, reset, respawn, Start fresh,
  // changed flags) kills the tab's session before starting it again. With nothing
  // tracked here, the agent the computer still runs from a previous hub run is what
  // must end — else the new start would take that old agent over (review M2).
  const ptyKill = async (sessionId: string): Promise<boolean> => {
    const token = {}
    replaceNext.set(sessionId, token)
    const controller = new AbortController()
    const timer = setTimeout(
      () => controller.abort(new Error('Terminal cleanup timed out after 5000ms.')),
      5_000
    )
    unattached.cancelAdoptions(sessionId)
    try {
      return await awaitPtyOperation(async () => {
        const cleanup = async () => {
          if (killPty(sessionId)) return true
          const outcome = await unattached.killBySession(sessionId, controller.signal)
          controller.signal.throwIfAborted()
          // Either adoption path may have won while this waited.
          if (outcome === 'attached' || outcome === 'not-stopped') return killPty(sessionId)
          return outcome === 'stopped'
        }
        const [stopped] = await Promise.all([cleanup(), discardDeletedIntent(sessionId, token)])
        return stopped
      }, controller.signal)
    } catch (err) {
      recordDiagnosticEvent({
        level: 'warn',
        source: 'pty',
        event: 'pty.orphan_kill_failed',
        sessionId,
        message: 'Could not stop an untracked terminal session; the next start will replace it.',
        payload: { error: err instanceof Error ? err.message : String(err) }
      })
      return false
    } finally {
      clearTimeout(timer)
      controller.abort(new Error('Terminal cleanup finished.'))
    }
  }
  const ptyTouch = (sessionId: string) => touchPty(sessionId)
  const ptyInterrupt = (sessionId: string) => interruptPty(sessionId)
  const ptyPrioritize = (sessionId: string) => prioritizePty(sessionId)
  const ptyRequestMove = (sessionId: string, cwd: string, now?: boolean) =>
    requestPtyMove(sessionId, cwd, { now })
  const ptyAckEnsureAlive = (reqId: number, result: 'ok' | 'already-alive' | 'error') =>
    ackEnsureAlive(reqId, result)
  // Live, not merely registered: an exited session lingers ~100ms to drain its
  // output, and every caller of `exists` is deciding whether to write or respawn.
  const ptyExists = (sessionId: string) => hasLivePty(sessionId)
  const ptyGetBuffer = (sessionId: string) => getBuffer(sessionId)
  const ptyClearBuffer = (sessionId: string) => clearBuffer(sessionId)
  const ptyGetBufferSince = (sessionId: string, afterSeq: number) =>
    getBufferSince(sessionId, afterSeq)
  const ptyList = () => listPtys()
  const ptyWatchOutput = (target: readonly string[] | 'all') => watchPtyOutput(target)
  const chatList = () => listChatSessionEntries()
  const ptyGetState = (sessionId: string) => getState(sessionId)
  const sessionList = () => listSessions()
  const sessionGetState = (sessionId: string) => getSessionState(sessionId)
  const ptySetTheme = (theme: {
    foreground: string
    background: string
    cursor: string
    ansi?: readonly string[]
  }) => setTerminalTheme(theme)

  /** Doctor. With `taskId`, the computer that task's agents start on answers for
   *  itself — node-pty, shell, binaries (runtime-doctor.ts). */
  const ptyValidate = async (mode: AgentId, taskId?: string) => {
    const modeInfo = (await lookups.getAgent(mode)) ?? undefined
    const adapter = getAdapter({
      mode,
      type: modeInfo?.type,
      patterns: {
        working: modeInfo?.patternWorking,
        error: modeInfo?.patternError
      }
    })
    const requirements = adapter.doctorRequirements ?? []
    // A plain shell needs nothing checked (and Doctor is not offered for one).
    if (requirements.length === 0) return []
    return runDoctor({
      requirements,
      computerId: taskId ? await lookups.resolveComputerId(taskId) : null,
      backend: getPtyBackend(),
      // The shell pty-manager will ask the computer to spawn (the override, if set).
      shell: resolveUserShell()
    })
  }

  const ptySetShellOverride = (value: string | null) => setShellOverride(value)

  // Warm-process gate: a window's full per-project open-task-tab snapshot.
  // Idempotent (full snapshot each time) so dropped messages self-heal.
  const warmSetProjectTabCounts = (
    windowId: number,
    counts: Record<string, number>,
    focusedProjectId?: string | null
  ): void => setProjectTabCounts(windowId, counts, focusedProjectId)

  return {
    agentsList,
    agentsSyncCcs,
    dispose: () => {
      unsubscribeBackend()
      unattached.stop()
      replaceNext.clear()
    },
    agentsTest,
    agentsGet,
    agentsCreate,
    agentsUpdate,
    agentsDelete,
    agentsRestoreDefaults,
    agentsResetToDefaultState,
    ptyCreate,
    unattachedList,
    unattachedAttach,
    unattachedKill,
    onUnattachedChange,
    setCreateCapture: setPtyCreateCapture,
    takeCreateOpts: takePtyCreateOpts,
    takeKillCalls: takePtyKillCalls,
    warmStatus: getWarmStatus,
    ptyTestExecutionContext,
    ptyWrite,
    ptySubmit,
    ptyResize,
    ptyGetSize,
    ptyKill,
    ptyDisposeSession,
    ptyDisposeTask,
    ptyTouch,
    ptyInterrupt,
    ptyPrioritize,
    ptyRequestMove,
    ptyAckEnsureAlive,
    ptyExists,
    ptyGetBuffer,
    ptyClearBuffer,
    ptyGetBufferSince,
    ptyWatchOutput,
    ptyList,
    chatList,
    ptyGetState,
    sessionList,
    sessionGetState,
    ptySetTheme,
    ptyValidate,
    ptySetShellOverride,
    warmSetProjectTabCounts
  }
}
