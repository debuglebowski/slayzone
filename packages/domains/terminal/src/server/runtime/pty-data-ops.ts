import type { SlayzoneDb } from '@slayzone/platform'
import { recordedProjectRoot } from '@slayzone/computers/server'
import type { AgentId, AgentDefinition, UsageProviderConfig } from '@slayzone/terminal-contracts'
import { buildMcpEnv as buildMcpEnvDb, type RemoteMcpEnv } from '../mcp-env'
import type { TaskSessionStore } from './task-session-store'

/**
 * Hub/computer split (wave 1): the PTY runtime's DB touchpoints, pulled behind
 * ops interfaces so the exec-side call sites (pty-manager, and pty-store's
 * spawn paths) reference an interface instead of raw SQL. The `createDb*`
 * factories are the default implementations — they run the SAME queries the
 * call sites ran before, so behavior is byte-for-byte unchanged.
 *
 * Decoupling depth is deliberately staged: pty-manager no longer holds a db
 * handle at all (only the ledger; wave 2 swaps in a remote-backed impl via
 * `setPtySessionLedger` without touching call sites). pty-store still holds
 * the raw db — its `PtySpawnLookups` impl is db-backed and built once at
 * composition (`createPtyOps`), and `agents` CRUD stays on raw db by
 * design (hub data, not exec-side runtime state). Wave 2 adds the lookups
 * injection seam when the computer actually loses its local DB.
 */

/**
 * Session-provenance ledger consumed by createPty. Ordering contract
 * (session-provenance race): `recordPendingSpawn` MUST be awaited before the
 * agent process starts, `prunePendingSpawns` is fire-and-forget on exit, and
 * `bindSessionToTask` fires only when adopting a pre-warmed pooled agent.
 */
export interface PtySessionLedger {
  /** Spawn-intent anchor — durable BEFORE the child process can race ahead. */
  recordPendingSpawn(args: {
    /** The computer the agent runs on: it holds the task's sessions. */
    computerId: string | null
    taskId: string
    mode: string
    /** The spawning tab (main tab id = task id). */
    tabId: string
    /** `null` = fresh spawn without a pre-minted id (agent mints its own). */
    expectedSessionId: string | null
    usedResume: boolean
    spawnToken?: string
  }): Promise<string>
  /** Drop the pending rows one PTY wrote (by id) — called on its exit, best-effort. */
  prunePendingSpawns(scope: { computerId: string | null; ids: string[] }): Promise<number>
  /** A tab's display name (its label; "Main" for the main tab), or null if gone. */
  tabLabel(taskId: string, tabId: string): Promise<string | null>
  /** Bind a pooled agent session to a task+tab (set-once). True if it bound. */
  bindSessionToTask(args: {
    computerId: string | null
    sessionId: string
    taskId: string
    tabId: string
  }): Promise<boolean>
  /**
   * Task-scoped MCP env for agent subprocesses (SLAYZONE_TASK_ID etc.).
   *
   * `remote` (hub/computer split, wave 3): a resolved hub target when this
   * session's pty runs on a computer — replaces the loopback hook URL/MCP port
   * with the hub's endpoint + a scoped bearer. Absent/`null` (every local
   * spawn, today's only path) => byte-identical loopback env.
   */
  buildMcpEnv(
    taskId: string | undefined,
    mode?: AgentId,
    remote?: RemoteMcpEnv | null
  ): Promise<Record<string, string>>
}

/** Default local-DB ledger — same SQL as before the split (the injected
 *  task-owned `taskStore` ops + mcp-env). */
export function createDbPtySessionLedger(
  db: SlayzoneDb,
  taskStore: TaskSessionStore
): PtySessionLedger {
  return {
    recordPendingSpawn: ({ computerId, ...args }) => taskStore.recordPendingSpawn(computerId, args),
    prunePendingSpawns: ({ computerId, ids }) => taskStore.prunePendingSpawns(computerId, { ids }),
    bindSessionToTask: ({ computerId, ...args }) => taskStore.bindSessionToTask(computerId, args),
    tabLabel: async (taskId, tabId) => {
      const row = await db.get<{ label: string | null; is_main: number }>(
        'SELECT label, is_main FROM terminal_tabs WHERE id = ? AND task_id = ?',
        [tabId, taskId]
      )
      if (!row) return null
      return row.label || (row.is_main ? 'Main' : null)
    },
    buildMcpEnv: (taskId, mode, remote) => buildMcpEnvDb(db, taskId, mode, undefined, remote)
  }
}

/**
 * Spawn-time reads consumed by pty-store's `ptyCreate`/`ptyValidate`: resolve
 * the agent row (templates, patterns, flags) and the task's project
 * (warm-pool claim key).
 */
export interface PtySpawnLookups {
  getAgent(id: string): Promise<AgentDefinition | null>
  getTaskProjectId(taskId: string): Promise<string | null>
  /**
   * Hub/computer split (wave 2, Model A): the computer a task's PTY should spawn on,
   * or `null` for hub-local (today's only path). The db default ALWAYS returns
   * null; a later wave injects a computer-aware impl via `setPtySpawnLookups` so
   * `ptyCreate` can route the spawn (and gate warm-pool adoption to local).
   */
  resolveComputerId(
    taskId: string,
    context?: { mode?: string; conversationId?: string | null; sessionId?: string }
  ): Promise<string | null>
  /**
   * The computer a project's work runs on when no task says otherwise (the
   * project-wide agent panel): its default computer, else — with the hub's
   * computer-aware impl — the connected default.
   */
  resolveProjectComputerId(projectId: string): Promise<string | null>
  /**
   * The project's folder on that computer as the hub knows it (confirmed, or
   * pending delivery), or null when it knows none.
   */
  getProjectRoot(projectId: string, computerId: string): Promise<string | null>
}

/**
 * A `agents` row exactly as SQLite hands it back: snake_case columns,
 * booleans still 0/1, and `usage_config` still a JSON string. `mapAgentRow` is
 * the one place that shape is known, so it stays local to this module.
 */
interface AgentRow {
  id: string
  label: string
  type: string
  initial_command: string | null
  resume_command: string | null
  headless_command: string | null
  default_flags: string | null
  enabled: number
  is_builtin: number
  order: number
  pattern_working: string | null
  pattern_error: string | null
  usage_config: string | null
  source: string | null
  source_ref: string | null
  source_missing: number | null
}

/**
 * Map a raw `agents` row to the shared AgentDefinition shape.
 *
 * Takes `unknown` because every caller feeds it straight from `db.prepare(...)`,
 * whose result the DB bridge types as `unknown`; the row shape is asserted once
 * here rather than at each of the five call sites.
 */
export function mapAgentRow(row: unknown): AgentDefinition {
  const r = row as AgentRow
  let usageConfig: UsageProviderConfig | null = null
  if (r.usage_config) {
    try {
      usageConfig = JSON.parse(r.usage_config) as UsageProviderConfig
    } catch {
      /* ignore corrupt */
    }
  }
  return {
    id: r.id,
    label: r.label,
    type: r.type,
    initialCommand: r.initial_command,
    resumeCommand: r.resume_command,
    headlessCommand: r.headless_command ?? null,
    defaultFlags: r.default_flags,
    enabled: Boolean(r.enabled),
    isBuiltin: Boolean(r.is_builtin),
    order: r.order,
    patternWorking: r.pattern_working,
    patternError: r.pattern_error,
    usageConfig,
    source: r.source === 'ccs' ? 'ccs' : null,
    sourceRef: r.source_ref ?? null,
    sourceMissing: Boolean(r.source_missing)
  }
}

/** Default local-DB lookups — same SQL the ptyCreate/ptyValidate sites ran inline. */
export function createDbPtySpawnLookups(db: SlayzoneDb): PtySpawnLookups {
  return {
    getAgent: async (id) => {
      const row = await db.prepare('SELECT * FROM agents WHERE id = ?').get(id)
      return row ? mapAgentRow(row) : null
    },
    getTaskProjectId: async (taskId) => {
      const row = (await db.prepare('SELECT project_id FROM tasks WHERE id = ?').get(taskId)) as
        | { project_id?: string }
        | undefined
      return row?.project_id ?? null
    },
    // Hub-local by default — no computer assignment exists yet. Wave 2's
    // computer-aware lookups impl overrides this via `setPtySpawnLookups`.
    resolveComputerId: async () => null,
    resolveProjectComputerId: async (projectId) => {
      const row = await db.get<{ d: string | null }>(
        'SELECT default_computer_id AS d FROM projects WHERE id = ?',
        [projectId]
      )
      return row?.d ?? null
    },
    getProjectRoot: (projectId, computerId) => recordedProjectRoot(db, projectId, computerId)
  }
}
